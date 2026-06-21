import https from "node:https";
import type { AdapterModel } from "@paperclipai/adapter-utils";
import { OPENROUTER_MODELS_URL, models as staticModels } from "../index.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface OpenRouterModelEntry {
  id: string;
  name?: string;
  description?: string;
  context_length?: number;
  pricing?: {
    prompt?: string;
    completion?: string;
  };
}

interface OpenRouterModelsResponse {
  data: OpenRouterModelEntry[];
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

let cachedModels: AdapterModel[] | null = null;
let cacheExpiresAt = 0;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function resetModelsCache(): void {
  cachedModels = null;
  cacheExpiresAt = 0;
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

function fetchModelsJson(timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(OPENROUTER_MODELS_URL);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method: "GET",
        headers: {
          "Accept": "application/json",
          "User-Agent": "paperclip-openrouter-adapter/0.1.0",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        res.on("error", reject);
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error("Models fetch timed out"));
    });

    req.on("error", reject);
    req.end();
  });
}

function parseModelsResponse(body: string): AdapterModel[] {
  let parsed: OpenRouterModelsResponse;
  try {
    parsed = JSON.parse(body) as OpenRouterModelsResponse;
  } catch {
    throw new Error("Failed to parse OpenRouter models response as JSON");
  }

  if (!Array.isArray(parsed.data)) {
    throw new Error("OpenRouter models response missing data array");
  }

  return parsed.data
    .filter((entry) => typeof entry.id === "string" && entry.id.trim().length > 0)
    .map((entry) => ({
      id: entry.id.trim(),
      label: (entry.name ?? entry.id).trim(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function listOpenRouterModels(options?: { timeoutMs?: number }): Promise<AdapterModel[]> {
  const now = Date.now();
  if (cachedModels && now < cacheExpiresAt) {
    return cachedModels;
  }

  try {
    const body = await fetchModelsJson(options?.timeoutMs ?? 10_000);
    const fetched = parseModelsResponse(body);
    cachedModels = fetched;
    cacheExpiresAt = now + CACHE_TTL_MS;
    return fetched;
  } catch {
    // Fall back to static list on any error
    return staticModels;
  }
}

export async function refreshOpenRouterModels(options?: { timeoutMs?: number }): Promise<AdapterModel[]> {
  resetModelsCache();
  return listOpenRouterModels(options);
}
