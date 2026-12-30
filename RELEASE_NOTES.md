# 2.0.0 — Observability (unreleased)

- Both generation methods accept ordered text and HTTPS image parts.
- Breaking change. Pass `apiKey` and `defaultModel` at construction. Supply `clientId` and `userId` on every generation. See the [host example](README.md#usage).
- Text and structured calls emit JSON completion or failure events with elapsed milliseconds,
  operational response metadata, full provider usage when available and normalized error details.
- Generated results retain the v1 interface. Logs exclude content and credentials.

# 1.0.0 — Initial shared release

This release establishes the existing TypeScript API as the shared StoryScout LLM
client baseline. It changes documentation and package version metadata only.

- Generate text or JSON Schema-constrained output with optional runtime validation.
- Use the OpenAI Responses API through the provider-neutral `LlmClient` interface.
- Override the default model per request, set output limits and cancel with an abort signal.
- Read provider, model, request ID and token counts when available. Handle errors with `LlmError`.

## Checkout and build

For the released v1 baseline, use the following commands.

```sh
git clone --branch v1.0.0 git@github.com:tuachotu/storyscout-llm-client.git LLMCient
cd LLMCient
```

With Node.js 22.13+ on the 22.x line or Node.js 24+, run these commands from the checkout.

```sh
npm ci
npm test
npm run build
```

The build produces `dist/index.js` and `dist/index.d.ts`. The tests use mocked responses.
