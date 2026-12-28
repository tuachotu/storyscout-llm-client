# StoryScout LLM Client

Provider-neutral TypeScript interfaces for text and structured LLM generation, with an OpenAI
Responses API adapter.

StoryScout applications supply prompts, schemas and model choices through the shared
`LlmClient` interface. The adapter translates requests, handles provider errors through
`LlmError` and returns the generated text or parsed value with provider, model and
available request and token usage metadata.

## Usage

```ts
import { OpenAiLlmClient, type LlmClient } from '@storyscout/llm-client';

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) throw new Error('Missing OpenAI key');

const client: LlmClient = new OpenAiLlmClient({
  apiKey,
  defaultModel: 'your-model-id',
});

// In a service, build this object from each incoming request.
const identity = { clientId: 'homepro', userId: 'user-123' };
const result = await client.generateText({
  ...identity,
  instructions: 'Correct grammar without changing the voice.',
  input: 'Manuscript text',
});
```

## Request identification

Both generation methods require these fields on every call.

| Field      | Agent header  | Accepted value                                                                                               |
| ---------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `clientId` | `X-Client-Id` | 1–64 lowercase ASCII letters, digits, underscores or hyphens. Use a stable application ID such as `homepro`. |
| `userId`   | `X-User-Id`   | A nonblank string of at most 200 Unicode code points. The original string is preserved.                      |

The calling service authenticates the user. Supply an opaque, non-sensitive ID.
The library checks the format without decoding tokens, looking up users or checking
a client registry. Invalid or missing IDs raise `LlmError` with code `INVALID_REQUEST`
before any provider call. IDs are never truncated.

When migrating from the earlier v2 proposal, remove `clientName` from initialization.
Reuse the same client across callers and pass both IDs with each request.
See [decision 001](docs/decisions/001-client-and-user-identification.md) for the rationale.

### Agent service integration (#012)

The planned localhost endpoint accepts a request like this one.

```http
POST /v1/agent/invoke HTTP/1.1
Host: 127.0.0.1
Content-Type: application/json
X-Client-Id: homepro
X-User-Id: user-123

{"message":"When should I change my furnace filter?"}
```

The agent service reads the headers, maps them to the fields above and returns HTTP
400 for missing or malformed IDs. This library accepts TypeScript objects. It does
not parse HTTP. The local service uses no inbound API key. Anyone able to reach the
listener can supply these headers, so they provide attribution only. The host must
still provide a nonempty OpenAI API key and default model at construction.

### Structured output

```ts
const answer = await client.generateStructured({
  ...identity,
  input: 'Is the filter washable?',
  schemaName: 'filter',
  schema: {
    type: 'object',
    properties: { washable: { type: 'boolean' } },
    required: ['washable'],
    additionalProperties: false,
  },
});
```

Use `generateStructured` with a JSON Schema and an optional runtime validator for typed JSON.
Pass `input`, `schemaName` and `schema`, then read the result from `value`. For plain text,
read `result.text`. The OpenAI adapter sends `store: false` by default. Set
`storeResponses: true` to opt in.

For structured output, `input` also accepts a nonempty, ordered array of
`ConversationMessage` objects. Supply prior turns followed by the current question.

```ts
const input = [
  { role: 'user', content: 'What is a haiku?' },
  { role: 'assistant', content: 'A short form of Japanese poetry.' },
  { role: 'user', content: 'Can you give an example?' },
] as const;
```

Pass trusted instructions separately in `instructions`. Only `user` and `assistant`
roles with nonblank string content are accepted. The adapter forwards only those two
fields and preserves order and whitespace. Invalid messages fail with
`INVALID_REQUEST` before a provider call. `generateText` still takes a string.

## Observability in v2

Only the host reads the key from its environment. Both IDs are logged verbatim
on success and failure. Invalid IDs are omitted from validation failure logs.
Keep names, email addresses, credentials and prompt content out of IDs and model
names. The adapter does not send the identity fields to OpenAI.
Each generation writes one JSON line through `console.info` on success or
`console.error` on failure. Duration includes validation and output parsing.

```json
{"event":"llm.completed","clientId":"fixture","userId":"user-123","provider":"openai","operation":"text","model":"test-model","durationMs":12,"response":{"id":"resp_1","model":"test-model","status":"completed","usage":{"input_tokens":10,"output_tokens":2,"total_tokens":12}}}
{"event":"llm.failed","clientId":"fixture","userId":"user-123","provider":"openai","operation":"text","model":"test-model","durationMs":8,"error":{"code":"TIMEOUT","retryable":true}}
```

Logs include known operational response fields and the provider's complete usage
object when available. Returned token counts keep the v1 shape. Unknown fields,
custom metadata, prompts, schemas, output, credentials, raw headers and error
messages are excluded. Treat caught exceptions and their causes as sensitive.

## Versioning

Version 1.0.0 establishes the shared public interface. Under semantic versioning,
patches fix bugs, minor versions add compatible functionality and major versions
signal breaking changes. The default branch, `main`, tracks the latest stable version.
For the previous API, pin `v1.0.0` for a reproducible checkout. See the
[release notes](RELEASE_NOTES.md) for checkout and build instructions.

## Development

Use Node.js 22.13+ within the 22.x line or Node.js 24+. From the client directory run

```sh
npm ci
npm run check
```

The check runs TypeScript checks, lint, formatting checks, tests and compilation.
The package is private. Build locally to generate JavaScript and declarations in
`dist/`. Preserve the sibling directory name `LLMCient` for existing consumers
that resolve `file:../LLMCient`.
