import https from "node:https";
import http from "node:http";
import type { AdapterExecutionContext, AdapterExecutionResult } from "@paperclipai/adapter-utils";
import {
  asNumber,
  asString,
  buildPaperclipEnv,
  parseObject,
  readPaperclipIssueWorkModeFromContext,
  renderPaperclipWakePrompt,
  stringifyPaperclipWakePayload,
  joinPromptSections,
  renderTemplate,
  DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
} from "@paperclipai/adapter-utils/server-utils";
import {
  OPENROUTER_API_BASE,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_OPENROUTER_TEMPERATURE,
  DEFAULT_OPENROUTER_MAX_TOKENS,
} from "../index.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface OpenRouterMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface OpenRouterRequest {
  model: string;
  messages: OpenRouterMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stream: boolean;
}

interface OpenRouterUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

interface OpenRouterChoice {
  message?: {
    role: string;
    content: string | null;
  };
  delta?: {
    role?: string;
    content?: string | null;
  };
  finish_reason: string | null;
  index: number;
}

interface OpenRouterResponse {
  id: string;
  model: string;
  choices: OpenRouterChoice[];
  usage?: OpenRouterUsage;
}

interface OpenRouterStreamChunk {
  id: string;
  model: string;
  choices: OpenRouterChoice[];
  usage?: OpenRouterUsage;
}

interface OpenRouterErrorResponse {
  error?: {
    message?: string;
    code?: number | string;
    type?: string;
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function resolveApiKey(config: Record<string, unknown>, envConfig: Record<string, unknown>): string | null {
  // 1. Explicit apiKey in adapter config
  const configKey = nonEmpty(config.apiKey);
  if (configKey) return configKey;

  // 2. OPENROUTER_API_KEY in adapter env block
  const envKey = nonEmpty(envConfig.OPENROUTER_API_KEY);
  if (envKey) return envKey;

  // 3. Host environment variable
  return nonEmpty(process.env.OPENROUTER_API_KEY);
}

function buildRequestBody(input: {
  model: string;
  messages: OpenRouterMessage[];
  temperature: number;
  maxTokens: number;
  topP: number;
  stream: boolean;
}): OpenRouterRequest {
  return {
    model: input.model,
    messages: input.messages,
    temperature: input.temperature,
    max_tokens: input.maxTokens,
    top_p: input.topP,
    stream: input.stream,
  };
}

function buildMessages(input: {
  systemPrompt: string | null;
  userPrompt: string;
}): OpenRouterMessage[] {
  const messages: OpenRouterMessage[] = [];
  if (input.systemPrompt) {
    messages.push({ role: "system", content: input.systemPrompt });
  }
  messages.push({ role: "user", content: input.userPrompt });
  return messages;
}

// ---------------------------------------------------------------------------
// HTTP helpers (no external dependencies)
// ---------------------------------------------------------------------------

function makeHttpsRequest(
  url: string,
  options: {
    method: string;
    headers: Record<string, string>;
    body: string;
    timeoutMs: number;
  },
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === "https:";
    const lib = isHttps ? https : http;

    const req = lib.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: options.method,
        headers: {
          ...options.headers,
          "Content-Length": Buffer.byteLength(options.body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      },
    );

    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error("Request timed out"));
    });

    req.on("error", reject);
    req.write(options.body);
    req.end();
  });
}

function makeStreamingRequest(
  url: string,
  options: {
    method: string;
    headers: Record<string, string>;
    body: string;
    timeoutMs: number;
    onChunk: (chunk: string) => void;
  },
): Promise<{ statusCode: number; finalBody: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === "https:";
    const lib = isHttps ? https : http;

    const req = lib.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: options.method,
        headers: {
          ...options.headers,
          "Content-Length": Buffer.byteLength(options.body),
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const bodyChunks: Buffer[] = [];

        res.on("data", (chunk: Buffer) => {
          bodyChunks.push(chunk);
          options.onChunk(chunk.toString("utf8"));
        });

        res.on("end", () => {
          resolve({
            statusCode,
            finalBody: Buffer.concat(bodyChunks).toString("utf8"),
          });
        });

        res.on("error", reject);
      },
    );

    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error("Request timed out"));
    });

    req.on("error", reject);
    req.write(options.body);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// SSE / streaming parser
// ---------------------------------------------------------------------------

function parseSSEChunks(rawChunks: string): {
  content: string;
  usage: OpenRouterUsage | null;
  finishReason: string | null;
  model: string | null;
} {
  let content = "";
  let usage: OpenRouterUsage | null = null;
  let finishReason: string | null = null;
  let model: string | null = null;

  const lines = rawChunks.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data: ")) continue;
    const data = trimmed.slice("data: ".length).trim();
    if (data === "[DONE]") continue;

    let parsed: OpenRouterStreamChunk | null = null;
    try {
      parsed = JSON.parse(data) as OpenRouterStreamChunk;
    } catch {
      continue;
    }

    if (parsed.model && !model) model = parsed.model;
    if (parsed.usage) usage = parsed.usage;

    for (const choice of parsed.choices ?? []) {
      const delta = choice.delta?.content;
      if (typeof delta === "string") content += delta;
      if (choice.finish_reason && !finishReason) finishReason = choice.finish_reason;
    }
  }

  return { content, usage, finishReason, model };
}

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

function classifyError(statusCode: number, body: string): {
  message: string;
  code: string;
  isRateLimit: boolean;
  retryNotBefore: string | null;
} {
  let errorMessage = `OpenRouter API error (HTTP ${statusCode})`;
  let errorCode = `openrouter_http_${statusCode}`;
  let isRateLimit = false;
  let retryNotBefore: string | null = null;

  try {
    const parsed = JSON.parse(body) as OpenRouterErrorResponse;
    if (parsed.error?.message) {
      errorMessage = parsed.error.message;
    }
    if (parsed.error?.code) {
      errorCode = `openrouter_${parsed.error.code}`;
    }
  } catch {
    // use defaults
  }

  if (statusCode === 429) {
    isRateLimit = true;
    errorCode = "openrouter_rate_limited";
    errorMessage = errorMessage || "OpenRouter rate limit exceeded. Please retry later.";
    // Back off 60 seconds on rate limit
    retryNotBefore = new Date(Date.now() + 60_000).toISOString();
  }

  if (statusCode === 402) {
    errorCode = "openrouter_insufficient_credits";
    errorMessage = "OpenRouter account has insufficient credits. Please top up at https://openrouter.ai/credits";
  }

  if (statusCode === 401 || statusCode === 403) {
    errorCode = "openrouter_auth_error";
    errorMessage = "OpenRouter authentication failed. Check your API key at https://openrouter.ai/keys";
  }

  return { message: errorMessage, code: errorCode, isRateLimit, retryNotBefore };
}

// ---------------------------------------------------------------------------
// Main execute function
// ---------------------------------------------------------------------------

export async function execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
  const { runId, agent, config, context, onLog, onMeta } = ctx;

  const envConfig = parseObject(config.env);
  const apiKey = resolveApiKey(config, envConfig);

  if (!apiKey) {
    await onLog(
      "stderr",
      "[openrouter] No API key found. Set apiKey in adapter config or OPENROUTER_API_KEY environment variable.\n",
    );
    return {
      exitCode: 1,
      signal: null,
      timedOut: false,
      errorMessage:
        "OpenRouter API key is not configured. Set apiKey in adapter config or OPENROUTER_API_KEY environment variable.",
      errorCode: "openrouter_api_key_missing",
    };
  }

  const model = asString(config.model, DEFAULT_OPENROUTER_MODEL).trim() || DEFAULT_OPENROUTER_MODEL;
  const temperature = asNumber(config.temperature, DEFAULT_OPENROUTER_TEMPERATURE);
  const maxTokens = asNumber(config.maxTokens, DEFAULT_OPENROUTER_MAX_TOKENS);
  const topP = asNumber(config.topP, 1);
  const timeoutSec = asNumber(config.timeoutSec, 120);
  const timeoutMs = timeoutSec > 0 ? timeoutSec * 1000 : 120_000;
  const systemPromptOverride = nonEmpty(config.systemPrompt);

  // Build prompt
  const promptTemplate = asString(config.promptTemplate, DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE);
  const wakePrompt = renderPaperclipWakePrompt(context.paperclipWake, { resumedSession: false });
  const wakePayloadJson = stringifyPaperclipWakePayload(context.paperclipWake);

  const wakeTaskId =
    (typeof context.taskId === "string" && context.taskId.trim().length > 0 && context.taskId.trim()) ||
    (typeof context.issueId === "string" && context.issueId.trim().length > 0 && context.issueId.trim()) ||
    null;
  const wakeReason =
    typeof context.wakeReason === "string" && context.wakeReason.trim().length > 0
      ? context.wakeReason.trim()
      : null;
  const wakeCommentId =
    (typeof context.wakeCommentId === "string" && context.wakeCommentId.trim().length > 0 && context.wakeCommentId.trim()) ||
    (typeof context.commentId === "string" && context.commentId.trim().length > 0 && context.commentId.trim()) ||
    null;
  const approvalId =
    typeof context.approvalId === "string" && context.approvalId.trim().length > 0
      ? context.approvalId.trim()
      : null;
  const approvalStatus =
    typeof context.approvalStatus === "string" && context.approvalStatus.trim().length > 0
      ? context.approvalStatus.trim()
      : null;
  const issueWorkMode = readPaperclipIssueWorkModeFromContext(context);

  // Build env for template rendering
  const paperclipEnv = buildPaperclipEnv(agent);
  const env: Record<string, string> = { ...paperclipEnv };
  env.PAPERCLIP_RUN_ID = runId;
  if (wakeTaskId) env.PAPERCLIP_TASK_ID = wakeTaskId;
  if (issueWorkMode) env.PAPERCLIP_ISSUE_WORK_MODE = issueWorkMode;
  if (wakeReason) env.PAPERCLIP_WAKE_REASON = wakeReason;
  if (wakeCommentId) env.PAPERCLIP_WAKE_COMMENT_ID = wakeCommentId;
  if (approvalId) env.PAPERCLIP_APPROVAL_ID = approvalId;
  if (approvalStatus) env.PAPERCLIP_APPROVAL_STATUS = approvalStatus;
  if (wakePayloadJson) env.PAPERCLIP_WAKE_PAYLOAD_JSON = wakePayloadJson;

  const templateData = {
    agentId: agent.id,
    companyId: agent.companyId,
    runId,
    company: { id: agent.companyId },
    agent,
    run: { id: runId, source: "on_demand" },
    context,
  };

  const sessionHandoffNote = asString(context.paperclipSessionHandoffMarkdown, "").trim();
  const renderedPrompt = renderTemplate(promptTemplate, templateData);
  const userPrompt = joinPromptSections([wakePrompt, sessionHandoffNote, renderedPrompt]);

  const messages = buildMessages({
    systemPrompt: systemPromptOverride,
    userPrompt,
  });

  const requestBody = buildRequestBody({
    model,
    messages,
    temperature,
    maxTokens,
    topP,
    stream: true,
  });

  const headers: Record<string, string> = {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://github.com/paperclipai/paperclip",
    "X-Title": "Paperclip",
  };

  const endpoint = `${OPENROUTER_API_BASE}/chat/completions`;

  if (onMeta) {
    await onMeta({
      adapterType: "openrouter",
      command: endpoint,
      commandNotes: [
        `Model: ${model}`,
        `Temperature: ${temperature}`,
        `Max tokens: ${maxTokens}`,
        "Streaming: true",
      ],
      prompt: userPrompt,
      promptMetrics: {
        promptChars: userPrompt.length,
        wakePromptChars: wakePrompt.length,
        sessionHandoffChars: sessionHandoffNote.length,
        heartbeatPromptChars: renderedPrompt.length,
      },
      context,
    });
  }

  await onLog("stdout", `[openrouter] Calling model: ${model}\n`);

  const bodyJson = JSON.stringify(requestBody);
  let accumulatedContent = "";
  let finalUsage: OpenRouterUsage | null = null;
  let finalModel: string | null = null;
  let finishReason: string | null = null;
  let timedOut = false;
  let statusCode = 0;
  let rawResponseBody = "";

  try {
    const result = await makeStreamingRequest(endpoint, {
      method: "POST",
      headers,
      body: bodyJson,
      timeoutMs,
      onChunk: (chunk) => {
        rawResponseBody += chunk;
        // Parse SSE lines as they arrive and stream to log
        const lines = chunk.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data: ")) continue;
          const data = trimmed.slice("data: ".length).trim();
          if (data === "[DONE]") continue;

          let parsed: OpenRouterStreamChunk | null = null;
          try {
            parsed = JSON.parse(data) as OpenRouterStreamChunk;
          } catch {
            continue;
          }

          if (parsed.model && !finalModel) finalModel = parsed.model;
          if (parsed.usage) finalUsage = parsed.usage;

          for (const choice of parsed.choices ?? []) {
            const delta = choice.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
              accumulatedContent += delta;
              // Stream content to stdout as it arrives
              void onLog("stdout", delta);
            }
            if (choice.finish_reason && !finishReason) {
              finishReason = choice.finish_reason;
            }
          }
        }
      },
    });

    statusCode = result.statusCode;
  } catch (err) {
    if (err instanceof Error && err.message === "Request timed out") {
      timedOut = true;
      await onLog("stderr", `[openrouter] Request timed out after ${timeoutSec}s\n`);
      return {
        exitCode: null,
        signal: null,
        timedOut: true,
        errorMessage: `OpenRouter request timed out after ${timeoutSec} seconds.`,
        errorCode: "openrouter_timeout",
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    await onLog("stderr", `[openrouter] Request failed: ${message}\n`);
    return {
      exitCode: 1,
      signal: null,
      timedOut: false,
      errorMessage: `OpenRouter request failed: ${message}`,
      errorCode: "openrouter_request_failed",
    };
  }

  if (timedOut) {
    return {
      exitCode: null,
      signal: null,
      timedOut: true,
      errorMessage: `OpenRouter request timed out after ${timeoutSec} seconds.`,
      errorCode: "openrouter_timeout",
    };
  }

  // Handle non-2xx responses
  if (statusCode < 200 || statusCode >= 300) {
    const classified = classifyError(statusCode, rawResponseBody);
    await onLog("stderr", `[openrouter] API error (${statusCode}): ${classified.message}\n`);
    return {
      exitCode: 1,
      signal: null,
      timedOut: false,
      errorMessage: classified.message,
      errorCode: classified.code,
      ...(classified.retryNotBefore ? { retryNotBefore: classified.retryNotBefore } : {}),
    };
  }

  // If streaming didn't yield content (e.g. non-streaming fallback), parse the full body
  if (!accumulatedContent && rawResponseBody) {
    const parsed = parseSSEChunks(rawResponseBody);
    accumulatedContent = parsed.content;
    if (parsed.usage) finalUsage = parsed.usage;
    if (parsed.finishReason) finishReason = parsed.finishReason;
    if (parsed.model) finalModel = parsed.model;
  }

  const effectiveModel = finalModel ?? model;

  if (accumulatedContent) {
    await onLog("stdout", "\n");
  }

  await onLog(
    "stdout",
    `[openrouter] Run completed. Model: ${effectiveModel}, finish_reason: ${finishReason ?? "unknown"}\n`,
  );

  if (finalUsage) {
    await onLog(
      "stdout",
      `[openrouter] Usage: ${finalUsage.prompt_tokens} input tokens, ${finalUsage.completion_tokens} output tokens\n`,
    );
  }

  const usage = finalUsage
    ? {
        inputTokens: finalUsage.prompt_tokens,
        outputTokens: finalUsage.completion_tokens,
      }
    : undefined;

  return {
    exitCode: 0,
    signal: null,
    timedOut: false,
    usage,
    model: effectiveModel,
    provider: "openrouter",
    biller: "openrouter",
    billingType: "api",
    summary: accumulatedContent.trim().slice(0, 500) || undefined,
  };
}
