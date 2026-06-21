# @paperclipai/adapter-openrouter

OpenRouter adapter for [Paperclip](https://github.com/paperclipai/paperclip). Gives Paperclip agents access to 200+ models — including DeepSeek V3, DeepSeek R1, Hermes 3, Qwen, Llama, Mistral, Gemini, and more — through a single OpenRouter API key.

## Setup

### 1. Get an OpenRouter API key

Sign up at [openrouter.ai](https://openrouter.ai) and create an API key at [openrouter.ai/keys](https://openrouter.ai/keys).

### 2. Install the adapter

```bash
# In your Paperclip adapter plugin directory
npm install @paperclipai/adapter-openrouter
```

### 3. Configure the agent

Add the adapter to your Paperclip agent configuration:

```json
{
  "adapterType": "openrouter",
  "adapterConfig": {
    "apiKey": "sk-or-v1-...",
    "model": "deepseek/deepseek-chat-v3-0324",
    "temperature": 0.7,
    "maxTokens": 4096
  }
}
```

Alternatively, set `OPENROUTER_API_KEY` as an environment variable on the Paperclip server host or in the adapter `env` block — no need to store the key in the config directly.

## Supported Models

OpenRouter provides access to 200+ models. The adapter ships with a curated static list and supports dynamic model discovery via `listModels()` (fetches the live catalog from `https://openrouter.ai/api/v1/models`).

### Popular models

| Model ID | Description |
|---|---|
| `deepseek/deepseek-chat-v3-0324` | DeepSeek V3 — fast, capable, cost-effective |
| `deepseek/deepseek-r1` | DeepSeek R1 — reasoning model |
| `deepseek/deepseek-r1-0528` | DeepSeek R1 (May 2025 update) |
| `nousresearch/hermes-3-llama-3.1-405b` | Hermes 3 405B — instruction-tuned Llama |
| `nousresearch/hermes-3-llama-3.1-70b` | Hermes 3 70B |
| `qwen/qwen-2.5-72b-instruct` | Qwen 2.5 72B |
| `qwen/qwen-2.5-coder-32b-instruct` | Qwen 2.5 Coder 32B |
| `qwen/qwq-32b` | QwQ 32B — reasoning model |
| `meta-llama/llama-3.3-70b-instruct` | Llama 3.3 70B |
| `mistralai/mistral-large` | Mistral Large |
| `google/gemini-2.0-flash-001` | Gemini 2.0 Flash |
| `openai/gpt-4o` | GPT-4o (via OpenRouter) |
| `anthropic/claude-sonnet-4-5` | Claude Sonnet 4.5 (via OpenRouter) |

Browse the full catalog at [openrouter.ai/models](https://openrouter.ai/models).

## Configuration Reference

| Field | Type | Default | Description |
|---|---|---|---|
| `apiKey` | string | — | OpenRouter API key. Falls back to `OPENROUTER_API_KEY` env var. |
| `model` | string | `deepseek/deepseek-chat-v3-0324` | Model ID from the OpenRouter catalog. |
| `temperature` | number | `0.7` | Sampling temperature (0–2). Use `1` for reasoning models. |
| `maxTokens` | number | `4096` | Maximum tokens to generate. |
| `topP` | number | `1` | Top-p nucleus sampling. |
| `systemPrompt` | string | — | Optional system prompt override. |
| `promptTemplate` | string | — | Paperclip run prompt template. |
| `timeoutSec` | number | `120` | Request timeout in seconds. |
| `env` | object | — | Additional environment variables. |

## Cost Tracking

OpenRouter reports per-model pricing. The adapter surfaces token usage (`inputTokens`, `outputTokens`) in the run result so Paperclip can track costs. Check [openrouter.ai/models](https://openrouter.ai/models) for current per-token pricing.

## Notes on Reasoning Models

For reasoning/thinking models (DeepSeek R1, QwQ 32B):

- Set `temperature` to `1` (required by some providers)
- Avoid setting a `systemPrompt` — some reasoning models reject system prompts
- Expect longer response times due to chain-of-thought generation

## No-remote-git contract

Like every Paperclip adapter, this one treats the local execution-workspace cwd as the only persistence boundary across runs — no `git push` from runtime code, no assuming a `git remote` exists. See [`packages/adapters/AUTHORING.md`](../AUTHORING.md) for the full contract.

## License

MIT
