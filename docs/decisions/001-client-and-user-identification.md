# 001 — Identify the application and user on each generation

Accepted on 2026-12-23 by the founder as an amendment to #011, before the v2 release.
This decision supersedes the constructor-level `clientName` in the [first v2 proposal](https://github.com/tuachotu/storyscout-llm-client/commit/c7d89f2deb14fb6ac4d6af42fcca478389df1690).

## Why the design changed

The original constructor assumed one application per client instance. The agent service
can reuse one instance across applications and concurrent users. A fixed name would
attribute every request to the same application. Changing shared state between calls
would risk mixing identities. A stable client ID already identifies the application,
so a separate display name adds no information needed for attribution.

## Decision

Require `clientId` and `userId` on every text and structured generation. Capture them
before awaiting the provider. Apply the [request limits](../../README.md#request-identification)
before sending anything. Reject missing or malformed identifiers instead of truncating
them or inventing a fallback. Truncation could give two users the same logged ID.

The calling service authenticates the user and supplies an opaque identifier. The library
checks shape only. It does not decode tokens, look up accounts or verify ownership.
Both identifiers appear in logs, so the caller must keep personal data and credentials
out of them. The adapter keeps these fields out of the provider request.

## Consequences for the agent service (#012)

The planned internal service listens on 127.0.0.1 and requires both identity headers.
Any process able to reach that listener can claim an identity. The IDs cannot establish
trust or grant access. The decision to omit inbound API key authentication applies
only to this local deployment. Revisit authentication before broader exposure.

The host still supplies the OpenAI API key for outbound calls. Consumers moving from
the earlier v2 proposal must remove `clientName` and pass both identifiers on each
call. The library does not read HTTP headers or set HTTP status codes. The service
owns that mapping. This decision records the integration contract without changing #012.
