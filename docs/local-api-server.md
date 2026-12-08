# Local API server

PocketPal can serve the loaded model over an OpenAI-compatible HTTP API. By default only apps on the same device can reach it (`127.0.0.1`); turn on **Allow other devices on the network** to serve other devices too. This page lists what the server accepts. The code lives in `src/services/localApiServer/`.

## Endpoints

| Method | Path | |
|---|---|---|
| `GET` | `/v1/models` | The loaded model. |
| `POST` | `/v1/chat/completions` | Chat completion, streamed or not. |

Any other path returns `404`, and a wrong method returns `405`.

## Authentication

If you set an API key, send it as `Authorization: Bearer <key>`. A missing or wrong key returns `401`.

Web pages can't call the server, with or without a key: it sends no CORS headers. If no API key is set, a request that carries an `Origin` header is refused with `403`.

## Chat completion request

| Field | Notes |
|---|---|
| `messages` | Required, non-empty. Roles `system`, `user`, `assistant`, and `tool`. Content supports strings, `text` parts, and inline `image_url` parts. Assistant history can carry `tool_calls`, and tool messages include a `tool_call_id`. |
| `max_tokens` / `max_completion_tokens` | Default 1024, capped at 2048. |
| `tools` | OpenAI function definitions. The loaded model needs a tool-capable chat template. PocketPal preserves the function name supplied by the client. |
| `tool_choice` | `auto`, `none`, `required`, or a named function. |
| `parallel_tool_calls` | Controls parallel calls where supported by the model template. |
| `stream` | `true` streams server-sent events. |
| `stream_options.include_usage` | Adds token usage to the stream. |
| `stop` | A string or an array of strings, added to the model's own stop words. |
| `temperature`, `top_p`, `top_k`, `min_p`, `seed` | Sampling. |
| `frequency_penalty`, `presence_penalty`, `repeat_penalty` | Penalties. |
| `response_format` | Passed through to the model. |
| `chat_template_kwargs.enable_thinking` | JSON `true` or `false` turns reasoning on or off for this request. A string such as `"false"` is ignored. |

Sampling, penalty and thinking fields you leave out use the app's **Chat Generation Settings (Preset)**, not the settings of the chat you have open, so toggling thinking in an open chat does not change what the API does. `max_tokens` and `stop` don't come from the Preset: left out, they mean 1024 tokens and only the stop words in the model's settings. To control thinking per request, send `chat_template_kwargs`:

```json
{
  "messages": [{"role": "user", "content": "Reply with exactly: ok"}],
  "max_tokens": 64,
  "chat_template_kwargs": {"enable_thinking": false}
}
```

With thinking on, reasoning counts against `max_tokens` and is returned in `reasoning_content`, separate from `content`. If reasoning uses the whole budget, `finish_reason` is `"length"` and `content` can be empty.

## Tools and vision

The API returns tool calls for the client to execute, with `finish_reason: "tool_calls"` for completed calls. Send the assistant message and a `role: "tool"` result with the matching ID in the next request. In a stream, the complete tool calls arrive in an indexed delta near the end.

Use an OpenAI `image_url` part with a `data:image/png;base64,...` or `data:image/jpeg;base64,...` URL. Images need a local vision model with its projector loaded. Turn off the text-only memory capacity profile and reload the model before using vision. The total request limit is 6 MiB, and each image is limited to 8,388,608 pixels. Remote URLs and local file paths are rejected. To send a web image, fetch it in your client and send it inline.

## Not supported

These are rejected with `400` instead of being silently ignored:

- Audio and other content parts beyond text and inline images
- `n` other than 1
- `logprobs: true`
