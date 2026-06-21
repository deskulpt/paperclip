import https from "node:https";
import type {
  AdapterEnvironmentCheck,
  AdapterEnvironmentTestContext,
  AdapterEnvironmentTestResult,
} from "@paperclipai/adapter-utils";
import { asString, parseObject } from "@paperclipai/adapter-utils/server-utils";
import { OPENROUTER_API_BASE } from "../index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function summarizeStatus(checks: AdapterEnvironmentCheck[]): AdapterEnvironmentTestResult["status"] {
  if (checks.some((check) => check.level === "error")) return "fail";
  if (checks.some((check) => check.level === "warn")) return "warn";
  return "pass";
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function resolveApiKey(config: Record<string, unknown>, envConfig: Record<string, unknown>): string | null {
  return (
    nonEmpty(config.apiKey) ??
    nonEmpty(envConfig.OPENROUTER_API_KEY) ??
    nonEmpty(process.env.OPENROUTER_API_KEY)
  );
}

// ---------------------------------------------------------------------------
// Probe: call /auth/key to validate the API key
// ---------------------------------------------------------------------------

interface OpenRouterKeyInfo {
  data?: {
    label?: string;
    usage?: number;
    limit?: number | null;
    is_free_tier?: boolean;
    rate_limit?: {
      requests?: number;
      interval?: string;
    };
  };
  error?: {
    message?: string;
    code?: number | string;
  };
}

function probeApiKey(apiKey: string, timeoutMs: number): Promise<{
  ok: boolean;
  statusCode: number;
  info: OpenRouterKeyInfo | null;
  error: string | null;
}> {
  return new Promise((resolve) => {
    const parsed = new URL(`${OPENROUTER_API_BASE}/auth/key`);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname,
        method: "GET",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Accept": "application/json",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          const statusCode = res.statusCode ?? 0;
          let info: OpenRouterKeyInfo | null = null;
          try {
            info = JSON.parse(body) as OpenRouterKeyInfo;
          } catch {
            // ignore parse error
          }
          resolve({
            ok: statusCode >= 200 && statusCode < 300,
            statusCode,
            info,
            error: null,
          });
        });
        res.on("error", (err) => {
          resolve({ ok: false, statusCode: 0, info: null, error: err.message });
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve({ ok: false, statusCode: 0, info: null, error: "Request timed out" });
    });

    req.on("error", (err) => {
      resolve({ ok: false, statusCode: 0, info: null, error: err.message });
    });

    req.end();
  });
}

// ---------------------------------------------------------------------------
// testEnvironment
// ---------------------------------------------------------------------------

export async function testEnvironment(
  ctx: AdapterEnvironmentTestContext,
): Promise<AdapterEnvironmentTestResult> {
  const checks: AdapterEnvironmentCheck[] = [];
  const config = parseObject(ctx.config);
  const envConfig = parseObject(config.env);

  // 1. API key check
  const apiKey = resolveApiKey(config, envConfig);

  if (!apiKey) {
    checks.push({
      code: "openrouter_api_key_missing",
      level: "error",
      message: "OpenRouter API key is not configured.",
      hint: "Set apiKey in adapter config, or set OPENROUTER_API_KEY in the adapter env block or host environment. Get a key at https://openrouter.ai/keys",
    });
    return {
      adapterType: ctx.adapterType,
      status: summarizeStatus(checks),
      checks,
      testedAt: new Date().toISOString(),
    };
  }

  checks.push({
    code: "openrouter_api_key_present",
    level: "info",
    message: "OpenRouter API key is configured.",
  });

  // 2. Model check
  const model = asString(config.model, "").trim();
  if (!model) {
    checks.push({
      code: "openrouter_model_missing",
      level: "warn",
      message: "No model configured. A default model will be used.",
      hint: "Set adapterConfig.model to a model ID from https://openrouter.ai/models",
    });
  } else {
    checks.push({
      code: "openrouter_model_configured",
      level: "info",
      message: `Configured model: ${model}`,
    });
  }

  // 3. Probe the API key
  try {
    const probe = await probeApiKey(apiKey, 8_000);

    if (probe.ok && probe.info?.data) {
      const data = probe.info.data;
      const label = data.label ? ` (${data.label})` : "";
      const usageInfo =
        typeof data.usage === "number" && typeof data.limit === "number" && data.limit > 0
          ? ` — $${data.usage.toFixed(4)} used of $${data.limit.toFixed(2)} limit`
          : typeof data.usage === "number"
            ? ` — $${data.usage.toFixed(4)} used`
            : "";
      const freeTier = data.is_free_tier ? " [free tier]" : "";
      checks.push({
        code: "openrouter_api_key_valid",
        level: "info",
        message: `OpenRouter API key is valid${label}${freeTier}${usageInfo}.`,
      });

      if (data.rate_limit?.requests && data.rate_limit?.interval) {
        checks.push({
          code: "openrouter_rate_limit_info",
          level: "info",
          message: `Rate limit: ${data.rate_limit.requests} requests per ${data.rate_limit.interval}.`,
        });
      }
    } else if (probe.statusCode === 401 || probe.statusCode === 403) {
      checks.push({
        code: "openrouter_api_key_invalid",
        level: "error",
        message: "OpenRouter API key is invalid or unauthorized.",
        hint: "Verify your API key at https://openrouter.ai/keys",
      });
    } else if (probe.error) {
      checks.push({
        code: "openrouter_probe_network_error",
        level: "warn",
        message: `Could not reach OpenRouter API: ${probe.error}`,
        hint: "Verify network connectivity from the Paperclip server to openrouter.ai",
      });
    } else {
      checks.push({
        code: "openrouter_probe_unexpected",
        level: "warn",
        message: `OpenRouter API probe returned unexpected status ${probe.statusCode}.`,
        hint: "Check https://openrouter.ai/status for service health.",
      });
    }
  } catch (err) {
    checks.push({
      code: "openrouter_probe_failed",
      level: "warn",
      message: `OpenRouter API probe failed: ${err instanceof Error ? err.message : String(err)}`,
      hint: "Verify network connectivity from the Paperclip server to openrouter.ai",
    });
  }

  return {
    adapterType: ctx.adapterType,
    status: summarizeStatus(checks),
    checks,
    testedAt: new Date().toISOString(),
  };
}
