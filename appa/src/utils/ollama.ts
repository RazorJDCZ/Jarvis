const OLLAMA_HOSTS = new Set(["localhost", "127.0.0.1"]);
const OLLAMA_PORT = "11434";

/**
 * Appa deliberately limits model traffic to the local Ollama loopback service.
 * This keeps prompts on-device and mirrors the production CSP allowlist.
 */
export function localOllamaEndpoint(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:") return null;
    if (!OLLAMA_HOSTS.has(url.hostname.toLowerCase()) || url.port !== OLLAMA_PORT) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== "/" && url.pathname !== "") return null;
    return url.origin;
  } catch {
    return null;
  }
}
