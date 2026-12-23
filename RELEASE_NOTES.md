# 1.0.0 — Initial shared release (pending)

This release establishes the existing TypeScript API as the shared StoryScout LLM
client baseline. It changes documentation and package version metadata only.

- Generate text or JSON Schema-constrained output with optional runtime validation.
- Use the OpenAI Responses API through the provider-neutral `LlmClient` interface.
- Override the default model per request, set output limits and cancel with an abort signal.
- Read provider, model, request ID and token counts when available. Handle errors with `LlmError`.

## Checkout and build

For the current local candidate, run `git switch feature/008-llm-client-release`
in the existing client checkout. Once the immutable release tag is published,
use the following commands for a fresh checkout.

```sh
git clone --branch v1.0.0 git@github.com:tuachotu/storyscout-llm-client.git LLMCient
cd LLMCient
```

With Node.js 22.13+ on the 22.x line or Node.js 24+, run these commands from either checkout.

```sh
npm ci
npm test
npm run build
```

The build produces `dist/index.js` and `dist/index.d.ts`. The tests use mocked responses.
