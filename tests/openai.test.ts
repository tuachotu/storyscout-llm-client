import { describe, expect, it, vi } from 'vitest';
import OpenAI from 'openai';

import { LlmError, OpenAiLlmClient } from '../src/index.js';

describe('OpenAiLlmClient', () => {
  it('maps a text request and defaults to non-stored responses', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'resp_1',
      model: 'test-model',
      status: 'completed',
      output_text: ' edited text ',
      usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
    });
    const client = new OpenAiLlmClient(
      { clientName: 'fixture', apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );

    await expect(client.generateText({ input: 'draft', instructions: 'Edit it' })).resolves.toEqual(
      {
        text: 'edited text',
        provider: 'openai',
        model: 'test-model',
        requestId: 'resp_1',
        usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
      },
    );
    expect(create).toHaveBeenCalledWith(
      {
        model: 'test-model',
        input: 'draft',
        instructions: 'Edit it',
        store: false,
      },
      undefined,
    );
  });

  it('maps strict structured output and a request model override', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'resp_2',
      model: 'override-model',
      status: 'completed',
      output_text: '{"answer":"yes"}',
    });
    const client = new OpenAiLlmClient(
      { clientName: 'fixture', apiKey: 'synthetic-key', defaultModel: 'default-model' },
      { create },
    );
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['answer'],
      properties: { answer: { type: 'string' } },
    };

    const result = await client.generateStructured({
      input: 'question',
      model: 'override-model',
      schemaName: 'answer',
      schema,
      validate: (value) => value as { answer: string },
    });

    expect(result.value).toEqual({ answer: 'yes' });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'override-model',
        text: { format: { type: 'json_schema', name: 'answer', strict: true, schema } },
      }),
      undefined,
    );
  });

  it('normalizes invalid JSON', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'resp_3',
      model: 'test-model',
      status: 'completed',
      output_text: 'not json',
    });
    const client = new OpenAiLlmClient(
      { clientName: 'fixture', apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );

    await expect(
      client.generateStructured({ input: 'x', schemaName: 'x', schema: {} }),
    ).rejects.toMatchObject({ code: 'INVALID_STRUCTURED_OUTPUT' } satisfies Partial<LlmError>);
  });

  it('rejects incomplete responses', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'resp_4',
      model: 'test-model',
      status: 'incomplete',
      output_text: '',
    });
    const client = new OpenAiLlmClient(
      { clientName: 'fixture', apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );

    await expect(client.generateText({ input: 'x' })).rejects.toMatchObject({
      code: 'INCOMPLETE_RESPONSE',
    } satisfies Partial<LlmError>);
  });

  it('normalizes provider timeouts', async () => {
    const create = vi.fn().mockRejectedValue(new OpenAI.APIConnectionTimeoutError());
    const client = new OpenAiLlmClient(
      { clientName: 'fixture', apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );
    await expect(client.generateText({ input: 'x' })).rejects.toMatchObject({
      code: 'TIMEOUT',
      retryable: true,
    } satisfies Partial<LlmError>);
  });
});

describe('observability', () => {
  const options = { clientName: 'fixture', apiKey: 'synthetic-key', defaultModel: 'test-model' };
  it('requires host credentials and caller identification', () => {
    for (const invalid of [{ apiKey: '' }, { clientName: ' ' }]) {
      expect(() => new OpenAiLlmClient({ ...options, ...invalid })).toThrow(LlmError);
    }
  });
  it('preserves full usage without logging content on success or parsing failure', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const usage = {
        input_tokens: 8,
        input_tokens_details: { cached_tokens: 4 },
        output_tokens_details: { reasoning_tokens: 2 },
        total_tokens: 12,
      };
      const create = vi.fn().mockResolvedValue({
        id: 'resp_5',
        model: 'test-model',
        status: 'completed',
        created_at: 123,
        usage,
        output_text: 'private-output',
        output: [{ text: 'private-output' }],
        metadata: { note: 'private-note' },
        instructions: 'private-instructions',
        tools: [{ description: 'private-tool' }],
      });
      const client = new OpenAiLlmClient(options, { create });
      await client.generateText({ input: 'private-input' });
      await expect(
        client.generateStructured({
          input: 'private-input',
          schemaName: 'private-schema',
          schema: {},
        }),
      ).rejects.toThrow(LlmError);
      for (const [spy, event] of [
        [info, 'llm.completed'],
        [failure, 'llm.failed'],
      ] as const) {
        expect(spy).toHaveBeenCalledTimes(1);
        const line = spy.mock.calls[0]![0] as string;
        expect(line).not.toMatch(/private-|synthetic-key/);
        expect(JSON.parse(line)).toMatchObject({
          event,
          clientName: 'fixture',
          durationMs: expect.any(Number) as unknown,
          response: { usage, created_at: 123 },
        });
      }
    } finally {
      vi.restoreAllMocks();
    }
  });
  it('reports safe provider error details only', async () => {
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const create = vi
        .fn()
        .mockRejectedValue(
          new OpenAI.APIError(
            429,
            { code: 'rate_limit_exceeded', type: 'requests', message: 'private-input' },
            'synthetic-key',
            new Headers({ 'x-request-id': 'req_fixture', authorization: 'synthetic-key' }),
          ),
        );
      await expect(
        new OpenAiLlmClient(options, { create }).generateText({ input: 'private-input' }),
      ).rejects.toThrow(LlmError);
      const line = failure.mock.calls[0]![0] as string;
      expect(line).not.toMatch(/private-|synthetic-key/);
      expect(JSON.parse(line)).toMatchObject({
        event: 'llm.failed',
        error: {
          code: 'RATE_LIMITED',
          status: 429,
          retryable: true,
          providerCode: 'rate_limit_exceeded',
          requestId: 'req_fixture',
        },
      });
    } finally {
      vi.restoreAllMocks();
    }
  });
});
