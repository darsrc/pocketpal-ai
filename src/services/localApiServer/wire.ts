import type {
  RNLlamaMessagePart,
  RNLlamaOAICompatibleMessage,
  ToolCall,
} from 'llama.rn';

import {isSupportedInlineImage} from './imageInput';

import {
  ApiCompletionParams,
  CompletionParams,
  CompletionResult,
  toApiCompletionParams,
} from '../../utils/completionTypes';

export const DEFAULT_MAX_TOKENS = 1024;
export const MAX_TOKENS_LIMIT = 2048;

export interface WireError {
  status: number;
  message: string;
  type: string;
  code: string;
}

export interface ValidatedChat {
  messages: RNLlamaOAICompatibleMessage[];
  nPredict: number;
  stop: string[] | undefined;
  sampling: Partial<CompletionParams>;
  responseFormat: CompletionParams['response_format'] | undefined;
  enableThinking: boolean | undefined;
  stream: boolean;
  includeUsage: boolean;
  hasImages: boolean;
  tools?: object[];
  toolChoice?: 'auto' | 'none' | 'required';
  parallelToolCalls?: boolean;
}

export type ValidatedChatRequest =
  | {ok: true; request: ValidatedChat}
  | {ok: false; error: WireError};

type Json = Record<string, unknown>;

const ROLES = new Set(['system', 'user', 'assistant', 'tool']);

const SAMPLING_FIELDS: [string, keyof CompletionParams][] = [
  ['temperature', 'temperature'],
  ['top_p', 'top_p'],
  ['top_k', 'top_k'],
  ['min_p', 'min_p'],
  ['seed', 'seed'],
  ['frequency_penalty', 'penalty_freq'],
  ['presence_penalty', 'penalty_present'],
  ['repeat_penalty', 'penalty_repeat'],
];

class RequestError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid_request' | 'unsupported_parameter',
  ) {
    super(message);
  }
}

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPresent = (value: unknown) => value !== undefined && value !== null;

function unsupported(name: string): never {
  throw new RequestError(`${name} is not supported`, 'unsupported_parameter');
}

function invalid(message: string): never {
  throw new RequestError(message, 'invalid_request');
}

function rejectUnsupported(body: Json) {
  if (isPresent(body.n) && body.n !== 1) {
    unsupported('n');
  }
  if (body.logprobs === true) {
    unsupported('logprobs');
  }
}

type ChatMessage = RNLlamaOAICompatibleMessage & {
  tool_calls?: ToolCall[];
  tool_call_id?: string;
};

function messageContent(content: unknown): string | RNLlamaMessagePart[] {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    invalid('message content must be a string or an array of parts');
  }
  const parts: RNLlamaMessagePart[] = content.map(part => {
    if (!isObject(part)) {
      invalid('message parts must be objects');
    }
    if (part.type === 'image_url') {
      const url = isObject(part.image_url) ? part.image_url.url : undefined;
      if (typeof url !== 'string' || !isSupportedInlineImage(url)) {
        invalid(
          'image_url requires a supported inline base64 PNG or JPEG within the image size limit',
        );
      }
      return {type: 'image_url', image_url: {url}};
    }
    if (part.type !== 'text') {
      unsupported('non-text content parts other than image_url');
    }
    if (typeof part.text !== 'string') {
      invalid('text parts need a string text');
    }
    return {type: 'text', text: part.text};
  });
  return parts.some(part => part.type === 'image_url')
    ? parts
    : parts.map(part => part.text).join('');
}

function functionName(value: unknown): string {
  if (
    !isObject(value) ||
    typeof value.name !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(value.name)
  ) {
    invalid(
      'function name must contain 1 to 64 letters, digits, underscores or hyphens',
    );
  }
  return value.name;
}

function historyToolCalls(value: unknown): ToolCall[] {
  if (!Array.isArray(value) || value.length === 0) {
    invalid('assistant tool_calls must be a non-empty array');
  }
  return value.map(call => {
    if (
      !isObject(call) ||
      call.type !== 'function' ||
      typeof call.id !== 'string' ||
      !call.id ||
      !isObject(call.function) ||
      typeof call.function.arguments !== 'string'
    ) {
      invalid('tool_calls require an id and a function with string arguments');
    }
    return {
      type: 'function',
      id: call.id,
      function: {
        name: functionName(call.function),
        arguments: call.function.arguments,
      },
    };
  });
}

function toMessages(messages: unknown): ChatMessage[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    invalid('messages must be a non-empty array');
  }
  return messages.map(message => {
    if (
      !isObject(message) ||
      typeof message.role !== 'string' ||
      !ROLES.has(message.role)
    ) {
      invalid('each message needs a role of system, user, assistant or tool');
    }
    const calls =
      message.role === 'assistant' && isPresent(message.tool_calls)
        ? historyToolCalls(message.tool_calls)
        : undefined;
    const result: ChatMessage = {
      role: message.role,
      content:
        calls && !isPresent(message.content)
          ? ''
          : messageContent(message.content),
    };
    if (calls) {
      result.tool_calls = calls;
    }
    if (message.role === 'tool') {
      if (typeof message.tool_call_id !== 'string' || !message.tool_call_id) {
        invalid('tool messages require a tool_call_id');
      }
      result.tool_call_id = message.tool_call_id;
    }
    return result;
  });
}

function requestedTools(
  body: Json,
): Pick<ValidatedChat, 'tools' | 'toolChoice' | 'parallelToolCalls'> {
  const definitions = body.tools ?? [];
  if (!Array.isArray(definitions)) {
    invalid('tools must be an array of function definitions');
  }
  const names = new Set<string>();
  const tools = definitions.map(tool => {
    if (
      !isObject(tool) ||
      tool.type !== 'function' ||
      !isObject(tool.function)
    ) {
      invalid('tools must contain function definitions');
    }
    const name = functionName(tool.function);
    if (names.has(name)) {
      invalid('tool function names must be unique');
    }
    names.add(name);
    return tool;
  });
  const choice = body.tool_choice;
  const parallel = body.parallel_tool_calls;
  if (isPresent(parallel) && typeof parallel !== 'boolean') {
    invalid('parallel_tool_calls must be a boolean');
  }
  const parallelToolCalls =
    typeof parallel === 'boolean' ? parallel : undefined;
  if (isObject(choice) && choice.type === 'function') {
    const name = functionName(choice.function);
    if (!names.has(name)) {
      invalid('tool_choice names a function absent from tools');
    }
    return {
      tools: tools.filter(tool => functionName(tool.function) === name),
      toolChoice: 'required',
      parallelToolCalls: false,
    };
  }
  if (
    isPresent(choice) &&
    choice !== 'auto' &&
    choice !== 'none' &&
    choice !== 'required'
  ) {
    invalid('tool_choice must be auto, none, required or a named function');
  }
  if (choice === 'required' && !tools.length) {
    invalid('tool_choice required needs at least one tool');
  }
  return {
    tools: tools.length ? tools : undefined,
    toolChoice: tools.length
      ? ((choice as ValidatedChat['toolChoice']) ?? 'auto')
      : undefined,
    parallelToolCalls,
  };
}

function finiteOrAbsent(body: Json, name: string): number | undefined {
  const value = body[name];
  if (!isPresent(value)) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(`${name} must be a number`);
  }
  return value;
}

function maxTokens(body: Json): number {
  const requested =
    finiteOrAbsent(body, 'max_completion_tokens') ??
    finiteOrAbsent(body, 'max_tokens');
  if (requested === undefined || requested <= 0) {
    return DEFAULT_MAX_TOKENS;
  }
  return Math.min(MAX_TOKENS_LIMIT, Math.max(1, Math.floor(requested)));
}

function clientStop(stop: unknown): string[] | undefined {
  if (!isPresent(stop)) {
    return undefined;
  }
  const requested = typeof stop === 'string' ? [stop] : stop;
  if (
    !Array.isArray(requested) ||
    requested.some(word => typeof word !== 'string')
  ) {
    invalid('stop must be a string or an array of strings');
  }
  return requested as string[];
}

function sampling(body: Json): Partial<CompletionParams> {
  const fields: Json = {};
  for (const [name, key] of SAMPLING_FIELDS) {
    const value = finiteOrAbsent(body, name);
    if (value !== undefined) {
      fields[key] = value;
    }
  }
  return fields as Partial<CompletionParams>;
}

function requestedThinking(body: Json): boolean | undefined {
  const kwargs = body.chat_template_kwargs;
  if (isObject(kwargs) && typeof kwargs.enable_thinking === 'boolean') {
    return kwargs.enable_thinking;
  }
  return undefined;
}

/**
 * Checks an OpenAI chat-completion body without reading any app state. Fields
 * the server cannot honour are rejected, not dropped, so a client never
 * mistakes an ignored tool or image for a model that declined it.
 */
export function validateChatRequest(body: unknown): ValidatedChatRequest {
  try {
    if (!isObject(body)) {
      invalid('request body must be a JSON object');
    }
    rejectUnsupported(body);
    const streamOptions = body.stream_options;
    const messages = toMessages(body.messages);
    return {
      ok: true,
      request: {
        messages,
        hasImages: messages.some(
          message =>
            Array.isArray(message.content) &&
            message.content.some(part => part.type === 'image_url'),
        ),
        ...requestedTools(body),
        nPredict: maxTokens(body),
        stop: clientStop(body.stop),
        sampling: sampling(body),
        responseFormat: isObject(body.response_format)
          ? (body.response_format as CompletionParams['response_format'])
          : undefined,
        enableThinking: requestedThinking(body),
        stream: body.stream === true,
        includeUsage:
          isObject(streamOptions) && streamOptions.include_usage === true,
      },
    };
  } catch (error) {
    if (error instanceof RequestError) {
      return {
        ok: false,
        error: {
          status: 400,
          message: error.message,
          type: 'invalid_request_error',
          code: error.code,
        },
      };
    }
    throw error;
  }
}

export function buildChatParams(
  chat: ValidatedChat,
  base: CompletionParams,
  stopWords: string[] = [],
): ApiCompletionParams {
  const params: CompletionParams = {
    ...base,
    messages: chat.messages,
    n_predict: chat.nPredict,
    stop: chat.stop ? [...new Set([...stopWords, ...chat.stop])] : stopWords,
    ...chat.sampling,
    ...(chat.tools && {
      jinja: true,
      tools: chat.tools,
      tool_choice: chat.toolChoice,
      parallel_tool_calls: chat.parallelToolCalls,
    }),
  };
  if (chat.responseFormat) {
    params.response_format = chat.responseFormat;
  }
  const enableThinking = chat.enableThinking ?? base.enable_thinking;

  const apiParams = toApiCompletionParams(params);
  apiParams.reasoning_format = 'auto';
  if (enableThinking !== undefined) {
    apiParams.enable_thinking = enableThinking;
    apiParams.chat_template_kwargs = {
      ...apiParams.chat_template_kwargs,
      enable_thinking: enableThinking,
    };
  }
  return apiParams;
}

export interface CompletionIds {
  id: string;
  /** Unix seconds at request start. */
  created: number;
  model: string;
}

export function newCompletionIds(
  model: string,
  now: number = Date.now(),
): CompletionIds {
  const random = Math.random().toString(36).slice(2, 14);
  return {id: `chatcmpl-${random}`, created: Math.floor(now / 1000), model};
}

export function finishReason(
  result: CompletionResult,
): 'length' | 'stop' | 'tool_calls' {
  if (result.stopped_limit || result.context_full) {
    return 'length';
  }
  return result.tool_calls?.length ? 'tool_calls' : 'stop';
}

export function responseToolCalls(
  result: CompletionResult,
  ids: CompletionIds,
) {
  return (result.tool_calls ?? []).map((call, index) => ({
    ...call,
    id: call.id || `call_${ids.id}_${index}`,
    function: {
      ...call.function,
      arguments:
        typeof call.function.arguments === 'string'
          ? call.function.arguments
          : JSON.stringify(call.function.arguments ?? {}),
    },
  }));
}

export function usageOf(result: CompletionResult) {
  const promptTokens = result.tokens_evaluated ?? 0;
  const completionTokens = result.tokens_predicted ?? 0;
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
  };
}

export function toCompletion(result: CompletionResult, ids: CompletionIds) {
  return {
    id: ids.id,
    object: 'chat.completion',
    created: ids.created,
    model: ids.model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content:
            result.content ?? (result.tool_calls?.length ? null : result.text),
          ...(result.tool_calls?.length
            ? {tool_calls: responseToolCalls(result, ids)}
            : {}),
          ...(result.reasoning_content
            ? {reasoning_content: result.reasoning_content}
            : {}),
        },
        finish_reason: finishReason(result),
      },
    ],
    usage: usageOf(result),
  };
}

export interface ChunkDelta {
  role?: 'assistant';
  content?: string;
  reasoning_content?: string;
  tool_calls?: Array<ToolCall & {index: number}>;
}

export function toChunk(delta: ChunkDelta, ids: CompletionIds) {
  return {
    id: ids.id,
    object: 'chat.completion.chunk',
    created: ids.created,
    model: ids.model,
    choices: [{index: 0, delta, finish_reason: null}],
  };
}

export function toFinalChunk(
  result: CompletionResult,
  ids: CompletionIds,
  includeUsage: boolean,
) {
  return {
    id: ids.id,
    object: 'chat.completion.chunk',
    created: ids.created,
    model: ids.model,
    choices: [{index: 0, delta: {}, finish_reason: finishReason(result)}],
    ...(includeUsage ? {usage: usageOf(result)} : {}),
  };
}

export function errorBody(error: Omit<WireError, 'status'>) {
  return {
    error: {message: error.message, type: error.type, code: error.code},
  };
}
