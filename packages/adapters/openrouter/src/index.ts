import type { AdapterModel, ServerAdapterModule } from "@paperclipai/adapter-utils";

export const type = "openrouter";
export const label = "OpenRouter";

export const OPENROUTER_API_BASE = "https://openrouter.ai/api/v1";
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

export const DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-chat-v3-0324";
export const DEFAULT_OPENROUTER_TEMPERATURE = 0.7;
export const DEFAULT_OPENROUTER_MAX_TOKENS = 4096;

export const models: AdapterModel[] = [
  // DeepSeek
  { id: "deepseek/deepseek-chat-v3-0324", label: "DeepSeek V3 (0324)" },
  { id: "deepseek/deepseek-r1", label: "DeepSeek R1" },
  { id: "deepseek/deepseek-r1-0528", label: "DeepSeek R1 (0528)" },
  { id: "deepseek/deepseek-r1-distill-llama-70b", label: "DeepSeek R1 Distill Llama 70B" },
  { id: "deepseek/deepseek-r1-distill-qwen-32b", label: "DeepSeek R1 Distill Qwen 32B" },
  // Hermes / NousResearch
  { id: "nousresearch/hermes-3-llama-3.1-405b", label: "Hermes 3 Llama 3.1 405B" },
  { id: "nousresearch/hermes-3-llama-3.1-70b", label: "Hermes 3 Llama 3.1 70B" },
  // Qwen
  { id: "qwen/qwen-2.5-72b-instruct", label: "Qwen 2.5 72B Instruct" },
  { id: "qwen/qwen-2.5-coder-32b-instruct", label: "Qwen 2.5 Coder 32B Instruct" },
  { id: "qwen/qwq-32b", label: "QwQ 32B" },
  // Meta Llama
  { id: "meta-llama/llama-3.3-70b-instruct", label: "Llama 3.3 70B Instruct" },
  { id: "meta-llama/llama-3.1-405b-instruct", label: "Llama 3.1 405B Instruct" },
  // Mistral
  { id: "mistralai/mistral-large", label: "Mistral Large" },
  { id: "mistralai/mistral-small", label: "Mistral Small" },
  { id: "mistralai/codestral-mamba", label: "Codestral Mamba" },
  // Google
  { id: "google/gemini-2.0-flash-001", label: "Gemini 2.0 Flash" },
  { id: "google/gemini-2.5-pro-preview", label: "Gemini 2.5 Pro Preview" },
  // OpenAI (via OpenRouter)
  { id: "openai/gpt-4o", label: "GPT-4o (via OpenRouter)" },
  { id: "openai/gpt-4o-mini", label: "GPT-4o Mini (via OpenRouter)" },
  { id: "openai/o3-mini", label: "o3-mini (via OpenRouter)" },
  // Anthropic (via OpenRouter)
  { id: "anthropic/claude-sonnet-4-5", label: "Claude Sonnet 4.5 (via OpenRouter)" },
  { id: "anthropic/claude-opus-4-5", label: "Claude Opus 4.5 (via OpenRouter)" },
];

export const agentConfigurationDoc = `# openrouter agent configuration

Adapter: openrouter

Use when:
- You want access to 200+ models through a single API key (DeepSeek, Hermes, Qwen, Llama, Mistral, Gemini, and more)
- You want cost-effective alternatives to direct OpenAI/Anthropic API access
- You want to use DeepSeek R1, DeepSeek V3, Hermes 3, or other open-weight models via API
- You want automatic fallback and load balancing across providers

Don't use when:
- You need a local CLI-based agent (use codex_local, claude_local, or grok_local)
- You need Paperclip-managed workspace skills or instructions staging
- You need session resumption across heartbeats

Core fields:
- apiKey (string, required): OpenRouter API key (or set OPENROUTER_API_KEY env var)
- model (string, required): OpenRouter model ID (e.g. deepseek/deepseek-chat-v3-0324)
- temperature (number, optional): Sampling temperature 0-2. Defaults to 0.7
- maxTokens (number, optional): Maximum tokens to generate. Defaults to 4096
- topP (number, optional): Top-p nucleus sampling. Defaults to 1
- systemPrompt (string, optional): Override the system prompt sent to the model
- promptTemplate (string, optional): Run prompt template
- env (object, optional): KEY=VALUE environment variables

Operational fields:
- timeoutSec (number, optional): Run timeout in seconds (default 120)

Notes:
- OpenRouter is OpenAI-compatible. The adapter calls https://openrouter.ai/api/v1/chat/completions.
- Set OPENROUTER_API_KEY in the adapter env or as a host environment variable.
- Use listModels() to fetch the current catalog of 200+ available models dynamically.
- Cost tracking is available per-model via OpenRouter's pricing metadata.
- Popular free/cheap models: deepseek/deepseek-chat-v3-0324, meta-llama/llama-3.3-70b-instruct.
- For reasoning/thinking models (DeepSeek R1, QwQ), set temperature to 1 and avoid system prompts.
- Get your API key at https://openrouter.ai/keys
`;

// ---------------------------------------------------------------------------
// External adapter plugin entry point
//
// The Paperclip plugin loader calls createServerAdapter() from the package's
// main entry to obtain the ServerAdapterModule. This avoids a circular
// dependency between index.ts and server/index.ts.
// ---------------------------------------------------------------------------

export function createServerAdapter(): ServerAdapterModule {
  // Use dynamic import so Node.js built-ins (node:https, etc.) are not
  // bundled into browser contexts. The plugin loader calls this function
  // server-side only; the ./ui subpath is what browser bundles consume.
  type ServerModule = {
    execute: ServerAdapterModule["execute"];
    testEnvironment: ServerAdapterModule["testEnvironment"];
    listOpenRouterModels: () => Promise<AdapterModel[]>;
    refreshOpenRouterModels: () => Promise<AdapterModel[]>;
  };

  let serverModulePromise: Promise<ServerModule> | null = null;

  const loadServer = (): Promise<ServerModule> => {
    if (!serverModulePromise) {
      serverModulePromise = import("./server/index.js") as Promise<ServerModule>;
    }
    return serverModulePromise;
  };

  return {
    type,
    execute: async (ctx) => {
      const mod = await loadServer();
      return mod.execute(ctx);
    },
    testEnvironment: async (ctx) => {
      const mod = await loadServer();
      return mod.testEnvironment(ctx);
    },
    models,
    listModels: async () => {
      const mod = await loadServer();
      return mod.listOpenRouterModels();
    },
    refreshModels: async () => {
      const mod = await loadServer();
      return mod.refreshOpenRouterModels();
    },
    agentConfigurationDoc,
    supportsLocalAgentJwt: false,
    supportsInstructionsBundle: false,
    requiresMaterializedRuntimeSkills: false,
  };
}
