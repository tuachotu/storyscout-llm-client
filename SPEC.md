# StoryScout LLM Client

## Compatibility

The [package](package.json) on main declares 2.0.0. The latest tagged release is v1.0.0. Pin that tag for callers using the earlier request shape. Upgrading requires both identity fields on every generation. See the [migration examples](README.md) and [release notes](RELEASE_NOTES.md).

The ESM package targets Node ^22.13.0 or >=24.0.0 and uses the OpenAI SDK ^5.23.2. Build with npm run build after installing locked dependencies. The host supplies credentials and selects models, prompts and schemas.

## Generation contract

The [TypeScript interface](src/types.ts) exposes generateText and generateStructured. The [Responses adapter](src/openai.ts) requires nonblank apiKey and defaultModel at construction. storeResponses defaults to false. The caller may override model and pass instructions, temperature, maxOutputTokens and an AbortSignal.

Both methods require nonblank input, clientId matching `^[a-z0-9_-]{1,64}$` and a nonblank userId of at most 200 Unicode code points. These IDs attribute calls in logs. The adapter does not send them as provider request fields or authenticate them.

- Text generation returns text. Structured generation requires schema and a nonblank schemaName, requests strict JSON Schema output and parses the returned JSON into value. Supply validate for local runtime checks. Without it the generic type alone provides no local schema validation.
- Both results include provider and model, with requestId and token counts when available. [LlmError](src/errors.ts) carries a code and retryable flag. Empty output, invalid JSON and failed validation reject the call. The library adds no application retry loop.

## Logging and limits

Completion events use console.info and failures use console.error. Events include elapsed time, valid identity fields and selected operational metadata. Use opaque IDs because valid values are logged verbatim. The adapter excludes prompts, output text and credentials from these events. Logging failures do not change the generation result.

The package provides no HTTP listener, conversation store or session lifecycle. Callers supply all context for each request.

## MessageContent in unreleased 2.0.0

Input is a nonblank string or a nonempty array of MessagePart. Text parts carry nonblank text.
Image parts carry an HTTPS url without credentials or fragment, mimeType (image/png, image/jpeg,
image/webp or image/gif) and optional positive safe integer sizeBytes. The host enforces trusted
origins, count and byte budgets. The adapter preserves order in one user message, mapping text
to input_text and images to input_image with automatic detail. No metadata is inserted into
the prompt. Invalid inputs fail locally. Provider rejection follows the existing error contract.

Recognized image retrieval errors map to IMAGE_UNAVAILABLE without the provider error or URL. Other rejections retain existing error categories.
