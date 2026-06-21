import pc from "picocolors";

export function printOpenRouterStreamEvent(raw: string, _debug: boolean): void {
  const line = raw.trim();
  if (!line) return;

  // Lifecycle / system lines
  if (line.startsWith("[openrouter] ")) {
    const text = line.slice("[openrouter] ".length).trim();
    if (
      text.startsWith("API error") ||
      text.startsWith("Request failed") ||
      text.startsWith("Request timed out") ||
      text.startsWith("No API key")
    ) {
      console.log(pc.red(`error: ${text}`));
      return;
    }
    if (text.startsWith("Run completed")) {
      console.log(pc.blue(text));
      return;
    }
    console.log(pc.gray(text));
    return;
  }

  // Streamed assistant content
  console.log(pc.green(line));
}
