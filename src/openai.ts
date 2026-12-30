import OpenAI from 'openai';

import { LlmError } from './errors.js';
import type {
  GenerationMetadata,
  LlmClient,
  MessageContent,
  MessagePart,
  StructuredGenerationRequest,
  StructuredGenerationResult,
  TextGenerationRequest,
  TextGenerationResult,
} from './types.js';

export interface OpenAiLlmClientOptions {
  apiKey: string;
  defaultModel: string;
  storeResponses?: boolean;
}

interface ResponsesApi {
  create(
    body: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<OpenAiResponse>;
}

interface OpenAiResponse {
  id: string;
  model: string;
  status?: string;
  output_text?: string;
  incomplete_details?: { reason?: string } | null;
  reasoning?: OpenAI.Responses.Response['reasoning'];
  text?: OpenAI.Responses.Response['text'];
  conversation?: OpenAI.Responses.Response['conversation'];
  error?: { code?: string; message?: string } | null;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  } | null;
}

export class OpenAiLlmClient implements LlmClient {
  private readonly responses: ResponsesApi;
  private readonly defaultModel: string;
  private readonly storeResponses: boolean;

  constructor(options: OpenAiLlmClientOptions, responses?: ResponsesApi) {
    if (!options.apiKey?.trim()) {
      throw new LlmError('INVALID_REQUEST', 'An OpenAI API key is required');
    }
    if (!options.defaultModel.trim()) {
      throw new LlmError('INVALID_REQUEST', 'A default OpenAI model is required');
    }
    this.defaultModel = options.defaultModel;
    this.storeResponses = options.storeResponses ?? false;
    this.responses = responses ?? new OpenAI({ apiKey: options.apiKey, logLevel: 'off' }).responses;
  }

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    return this.run('text', request, {}, (text, info) => ({ text, ...info }));
  }

  async generateStructured<T>(
    request: StructuredGenerationRequest<T>,
  ): Promise<StructuredGenerationResult<T>> {
    return this.run(
      'structured',
      request,
      {
        text: {
          format: {
            type: 'json_schema',
            name: request.schemaName,
            strict: true,
            schema: request.schema,
          },
        },
      },
      (text, info) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch (error) {
          throw new LlmError('INVALID_STRUCTURED_OUTPUT', 'Provider returned invalid JSON', {
            cause: error,
          });
        }
        let value: T;
        try {
          value = request.validate ? request.validate(parsed) : (parsed as T);
        } catch (error) {
          throw new LlmError(
            'INVALID_STRUCTURED_OUTPUT',
            'Provider output did not match the requested schema',
            { cause: error },
          );
        }
        return { value, ...info };
      },
    );
  }

  private async run<T>(
    operation: 'text' | 'structured',
    request: TextGenerationRequest,
    extra: Record<string, unknown>,
    finish: (text: string, info: GenerationMetadata) => T,
  ): Promise<T> {
    const start = performance.now();
    const model = request.model ?? this.defaultModel;
    const { clientId, userId } = request;
    const validClient = typeof clientId === 'string' && /^[a-z0-9_-]{1,64}$/.test(clientId);
    const validUser =
      typeof userId === 'string' &&
      userId.length <= 400 &&
      userId.trim().length > 0 &&
      Array.from(userId).length <= 200;
    let response: OpenAiResponse | undefined;
    let failure: LlmError | undefined;
    let providerError: InstanceType<typeof OpenAI.APIError> | undefined;
    try {
      if (!validClient) throw new LlmError('INVALID_REQUEST', 'Invalid clientId');
      if (!validUser) throw new LlmError('INVALID_REQUEST', 'Invalid userId');
      validateRequest(request);
      if (
        operation === 'structured' &&
        !(
          'schemaName' in request &&
          typeof request.schemaName === 'string' &&
          request.schemaName.trim()
        )
      ) {
        throw new LlmError('INVALID_REQUEST', 'A structured-output schema name is required');
      }
      response = await this.responses.create(
        compact({
          model,
          input:
            typeof request.input === 'string'
              ? request.input
              : [
                  {
                    role: 'user',
                    content: request.input.map((part) =>
                      part.type === 'text'
                        ? { type: 'input_text', text: part.text }
                        : { type: 'input_image', image_url: part.url, detail: 'auto' },
                    ),
                  },
                ],
          instructions: request.instructions,
          max_output_tokens: request.maxOutputTokens,
          temperature: request.temperature,
          store: this.storeResponses,
          ...extra,
        }),
        request.signal ? { signal: request.signal } : undefined,
      );
      return finish(requireOutputText(response), metadata(response, model));
    } catch (error) {
      failure = normalizeError(error);
      if (error instanceof OpenAI.APIError) providerError = error;
      throw failure;
    } finally {
      try {
        const line = JSON.stringify({
          event: failure ? 'llm.failed' : 'llm.completed',
          clientId: validClient ? clientId : undefined,
          userId: validUser ? userId : undefined,
          provider: 'openai',
          operation,
          model,
          durationMs: performance.now() - start,
          response: response && responseMetadata(response),
          error: failure && {
            code: failure.code,
            retryable: failure.retryable,
            status: providerError?.status,
            requestId: providerError?.requestID,
            providerCode: safeCode(providerError?.code ?? response?.error?.code),
            type: safeCode(providerError?.type),
          },
        });
        if (failure) console.error(line);
        else console.info(line);
      } catch {
        // Logging must never replace the generation result or its original error.
      }
    }
  }
}

function safeCode(value: unknown) {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(value) ? value : undefined;
}

// Project known operational fields. Arbitrary metadata, tools and schemas can echo user input.
function responseMetadata(r: OpenAiResponse) {
  const fields = [
    'id',
    '_request_id',
    'object',
    'model',
    'status',
    'created_at',
    'completed_at',
    'service_tier',
    'temperature',
    'top_p',
    'top_logprobs',
    'parallel_tool_calls',
    'background',
    'store',
    'max_output_tokens',
    'max_tool_calls',
    'previous_response_id',
    'truncation',
    'tool_choice',
  ];
  return {
    ...Object.fromEntries(
      fields
        .map((k): [string, unknown] => [k, Reflect.get(r, k) as unknown])
        .filter(([, v]) => v === null || ['number', 'string', 'boolean'].includes(typeof v)),
    ),
    conversation_id: r.conversation?.id,
    incomplete_details: r.incomplete_details && { reason: safeCode(r.incomplete_details.reason) },
    reasoning: r.reasoning && { effort: r.reasoning.effort, summary: r.reasoning.summary },
    text: r.text && { format: r.text.format?.type, verbosity: r.text.verbosity },
    usage: r.usage,
  };
}

function validateRequest(request: { input: MessageContent; maxOutputTokens?: number }): void {
  const { input } = request;
  if (
    typeof input === 'string'
      ? !input.trim()
      : !Array.isArray(input) ||
        !input.length ||
        input.some((part: MessagePart) => {
          if (part?.type === 'text') return typeof part.text !== 'string' || !part.text.trim();
          if (part?.type !== 'image' || typeof part.url !== 'string' || !URL.canParse(part.url))
            return true;
          const u = new URL(part.url);
          return (
            u.protocol !== 'https:' ||
            !!u.username ||
            !!u.password ||
            !!u.hash ||
            !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(part.mimeType) ||
            (part.sizeBytes !== undefined &&
              (!Number.isSafeInteger(part.sizeBytes) || part.sizeBytes < 1))
          );
        })
  )
    throw new LlmError('INVALID_REQUEST', 'Invalid LLM input');
  if (request.maxOutputTokens !== undefined && request.maxOutputTokens < 1) {
    throw new LlmError('INVALID_REQUEST', 'maxOutputTokens must be positive');
  }
}

function requireOutputText(response: OpenAiResponse): string {
  if (response.status && response.status !== 'completed') {
    throw new LlmError(
      'INCOMPLETE_RESPONSE',
      response.error?.message ?? `Provider response ended with status ${response.status}`,
      { retryable: response.status !== 'failed' },
    );
  }
  const text = response.output_text?.trim();
  if (!text) throw new LlmError('INCOMPLETE_RESPONSE', 'Provider returned no output text');
  return text;
}

function metadata(response: OpenAiResponse, requestedModel: string): GenerationMetadata {
  const usage = response.usage
    ? {
        ...(response.usage.input_tokens === undefined
          ? {}
          : { inputTokens: response.usage.input_tokens }),
        ...(response.usage.output_tokens === undefined
          ? {}
          : { outputTokens: response.usage.output_tokens }),
        ...(response.usage.total_tokens === undefined
          ? {}
          : { totalTokens: response.usage.total_tokens }),
      }
    : undefined;
  return {
    provider: 'openai',
    model: response.model || requestedModel,
    requestId: response.id,
    ...(usage && Object.keys(usage).length > 0 ? { usage } : {}),
  };
}

function normalizeError(error: unknown): LlmError {
  if (error instanceof LlmError) return error;
  if (
    error instanceof OpenAI.APIConnectionTimeoutError ||
    error instanceof OpenAI.APIUserAbortError ||
    isAbortError(error)
  ) {
    return new LlmError('TIMEOUT', 'LLM request was aborted or timed out', {
      cause: error,
      retryable: true,
    });
  }
  if (error instanceof OpenAI.APIError) {
    if (
      error.status === 400 &&
      [
        'invalid_image_url',
        'image_download_failed',
        'failed_to_download_image',
        'invalid_image',
        'image_parse_error',
      ].includes(error.code ?? '')
    ) {
      // The SDK error may include the complete bearer URL.
      return new LlmError('IMAGE_UNAVAILABLE', 'Unable to read image');
    }
    if (error.status === 401 || error.status === 403) {
      return new LlmError('AUTHENTICATION_FAILED', 'OpenAI authentication failed', {
        cause: error,
      });
    }
    if (error.status === 429) {
      return new LlmError('RATE_LIMITED', 'OpenAI rate limit exceeded', {
        cause: error,
        retryable: true,
      });
    }
    if (error.status !== undefined && error.status >= 400 && error.status < 500) {
      return new LlmError('PROVIDER_REJECTED', 'OpenAI rejected the request', { cause: error });
    }
    return new LlmError('PROVIDER_FAILURE', 'OpenAI request failed', {
      cause: error,
      retryable: true,
    });
  }
  return new LlmError('PROVIDER_FAILURE', 'Unexpected LLM provider failure', {
    cause: error,
    retryable: true,
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}
