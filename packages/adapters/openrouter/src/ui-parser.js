/**
 * OpenRouter adapter UI parser — contract version 1.x
 *
 * This file is served as raw JavaScript to the Paperclip UI so it can parse
 * adapter stdout lines into TranscriptEntry objects without shipping a full
 * React component. It must be self-contained (no imports).
 *
 * Contract: export a default function parseStdoutLine(line, ts) that returns
 * an array of TranscriptEntry-shaped objects.
 */

/**
 * @param {string} line
 * @param {string} ts
 * @returns {Array<{kind: string, ts: string, text?: string, delta?: boolean}>}
 */
export function parseStdoutLine(line, ts) {
  const trimmed = line.trim();
  if (!trimmed) return [];

  // Lifecycle / system lines emitted by the adapter
  if (trimmed.startsWith("[openrouter] ")) {
    const text = trimmed.slice("[openrouter] ".length).trim();
    if (!text) return [];

    // Error lines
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

export default parseStdoutLine;
