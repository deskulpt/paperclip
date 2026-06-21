import type { TranscriptEntry } from "@paperclipai/adapter-utils";

// OpenRouter adapter streams content directly as plain text deltas to stdout.
// The adapter also emits structured [openrouter] prefix lines for lifecycle events.

export function parseOpenRouterStdoutLine(line: string, ts: string): TranscriptEntry[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  // Lifecycle / system lines emitted by the adapter
  if (trimmed.startsWith("[openrouter] ")) {
    const text = trimmed.slice("[openrouter] ".length).trim();
    if (!text) return [];

    // Errors go to stderr kind
    if (
      text.startsWith("API error") ||
      text.startsWith("Request failed") ||
      text.startsWith("Request timed out") ||
      text.startsWith("No API key")
    ) {
      return [{ kind: "stderr", ts, text }];
    }

    return [{ kind: "system", ts, text }];
  }

  // All other lines are streamed assistant content deltas
  return [{ kind: "assistant", ts, text: line, delta: true }];
}
