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

const client: LlmClient = new OpenAiLlmClient({
  apiKey: process.env.OPENAI_API_KEY,
  defaultModel: 'your-model-id',
});

const result = await client.generateText({
  instructions: 'Correct grammar without changing the voice.',
  input: 'Manuscript text',
});
```

Use `generateStructured` with a JSON Schema and an optional runtime validator for typed JSON.
Pass `input`, `schemaName` and `schema`, then read the result from `value`. For plain text,
read `result.text`. The OpenAI adapter sends `store: false` by default. Set
`storeResponses: true` to opt in.

## Versioning

Version 1.0.0 establishes the shared public interface. Under semantic versioning,
patches fix bugs, minor versions add compatible functionality and major versions
signal breaking changes. The default branch, `main`, tracks the latest stable version.
After release, pin `v1.0.0` for a reproducible checkout. See the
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
