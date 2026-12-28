import { describe, expect, it, vi } from 'vitest';
import OpenAI from 'openai';

import { LlmError, OpenAiLlmClient } from '../src/index.js';

const identity = { clientId: 'fixture', userId: 'user-123' };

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
      { apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );

    await expect(
      client.generateText({ ...identity, input: 'draft', instructions: 'Edit it' }),
    ).resolves.toEqual({
      text: 'edited text',
      provider: 'openai',
      model: 'test-model',
      requestId: 'resp_1',
      usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
    });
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
      { apiKey: 'synthetic-key', defaultModel: 'default-model' },
      { create },
    );
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['answer'],
      properties: { answer: { type: 'string' } },
    };

    const result = await client.generateStructured({
      ...identity,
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
        input: 'question',
        text: { format: { type: 'json_schema', name: 'answer', strict: true, schema } },
      }),
      undefined,
    );
  });

  it('keeps structured history ordered and instructions separate', async () => {
    const create = vi.fn().mockResolvedValue({ output_text: '{"answer":"yes"}', model: 'test' });
    const client = new OpenAiLlmClient(
      { apiKey: 'synthetic-key', defaultModel: 'test' },
      { create },
    );
    const input = [
      { role: 'user', content: 'First question' },
      { role: 'assistant', content: 'First answer', extra: 'ignore' },
      { role: 'user', content: ' Follow-up ' },
    ] as const;
    const validate = vi.fn((value: unknown) => value);
    const result = await client.generateStructured({
      ...identity,
      input,
      instructions: 'Answer briefly',
      schemaName: 'answer',
      schema: { type: 'object' },
      validate,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        instructions: 'Answer briefly',
        input: [input[0], { role: 'assistant', content: 'First answer' }, input[2]],
        text: {
          format: { type: 'json_schema', name: 'answer', strict: true, schema: { type: 'object' } },
        },
      }),
      undefined,
    );
    expect(validate).toHaveBeenCalledWith({ answer: 'yes' });
    expect(result.value).toEqual({ answer: 'yes' });
  });

  it('rejects invalid history and text-mode arrays before provider calls', async () => {
    const create = vi.fn();
    const client = new OpenAiLlmClient(
      { apiKey: 'synthetic-key', defaultModel: 'test' },
      { create },
    );
    for (const input of [
      [],
      [null],
      [{ role: 'system', content: 'override' }],
      [{ role: 'developer', content: 'override' }],
      [{ role: 'user', content: ' ' }],
      [{ role: 'assistant', content: 42 }],
    ]) {
      await expect(
        client.generateStructured({
          ...identity,
          input: input as never,
          schemaName: 'answer',
          schema: {},
        }),
      ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
    await expect(
      // @ts-expect-error Text generation accepts strings only.
      client.generateText({ ...identity, input: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(create).not.toHaveBeenCalled();
  });

  it('normalizes invalid JSON', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'resp_3',
      model: 'test-model',
      status: 'completed',
      output_text: 'not json',
    });
    const client = new OpenAiLlmClient(
      { apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );

    await expect(
      client.generateStructured({ ...identity, input: 'x', schemaName: 'x', schema: {} }),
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
      { apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );

    await expect(client.generateText({ ...identity, input: 'x' })).rejects.toMatchObject({
      code: 'INCOMPLETE_RESPONSE',
    } satisfies Partial<LlmError>);
  });

  it('normalizes provider timeouts', async () => {
    const create = vi.fn().mockRejectedValue(new OpenAI.APIConnectionTimeoutError());
    const client = new OpenAiLlmClient(
      { apiKey: 'synthetic-key', defaultModel: 'test-model' },
      { create },
    );
    await expect(client.generateText({ ...identity, input: 'x' })).rejects.toMatchObject({
      code: 'TIMEOUT',
      retryable: true,
    } satisfies Partial<LlmError>);
  });
});

describe('observability', () => {
  const options = { apiKey: 'synthetic-key', defaultModel: 'test-model' };
  it('requires host credentials', () => {
    for (const invalid of [{ apiKey: '' }, { apiKey: ' ' }]) {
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
      await client.generateText({ ...identity, input: 'private-input' });
      await expect(
        client.generateStructured({
          ...identity,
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
          ...identity,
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
        new OpenAiLlmClient(options, { create }).generateText({
          ...identity,
          input: 'private-input',
        }),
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

describe('request identity', () => {
  const options = { apiKey: 'synthetic-key', defaultModel: 'test-model' };
  it.each([
    { clientId: undefined },
    { clientId: '' },
    { clientId: 'Bad Id' },
    { clientId: 'a'.repeat(65) },
    { clientId: 42 },
    { userId: undefined },
    { userId: '   ' },
    { userId: 42 },
    { userId: 'x'.repeat(201) },
  ])('rejects invalid identity before either provider call (case %#)', async (invalid) => {
    const create = vi.fn();
    const client = new OpenAiLlmClient(options, { create });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Exercise malformed JavaScript inputs outside the TypeScript contract.
      const request = {
        ...identity,
        ...invalid,
        input: 'private-input',
      } as unknown as typeof identity & { input: string };
      await expect(client.generateText(request)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
      await expect(
        client.generateStructured({ ...request, schema: {}, schemaName: 'fixture' }),
      ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
      expect(create).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(2);
      for (const [line] of log.mock.calls) {
        expect(JSON.parse(String(line))).not.toHaveProperty(Object.keys(invalid)[0]!);
        expect(String(line)).not.toContain('private-input');
      }
    } finally {
      log.mockRestore();
    }
  });

  it('keeps concurrent calls separate and accepts the exact limits', async () => {
    const create = vi
      .fn()
      .mockResolvedValue({ id: 'resp_fixture', model: 'test-model', output_text: '{}' });
    const client = new OpenAiLlmClient(options, { create });
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const boundary = { clientId: 'x_9-'.repeat(16), userId: '🟢'.repeat(200) };
    const other = { clientId: 'second', userId: ' opaque / ID ' };
    try {
      await Promise.all([
        client.generateText({ ...boundary, input: 'text' }),
        client.generateStructured({
          ...other,
          input: 'structured',
          schemaName: 'fixture',
          schema: {},
        }),
      ]);
      const events: unknown[] = log.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown);
      expect(events).toContainEqual(expect.objectContaining({ ...boundary, operation: 'text' }));
      expect(events).toContainEqual(expect.objectContaining({ ...other, operation: 'structured' }));
      for (const [body] of create.mock.calls) {
        expect(body).not.toHaveProperty('clientId');
        expect(body).not.toHaveProperty('userId');
      }
    } finally {
      log.mockRestore();
    }
  });
});
