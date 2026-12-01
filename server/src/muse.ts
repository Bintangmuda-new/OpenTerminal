// Connection to Meta's MUSE models through any OpenAI-compatible
// `/chat/completions` endpoint (Meta Model API, OpenRouter, NVIDIA NIM, ...).
// Uses Node's built-in fetch, so no extra dependency is needed.
//
// Env:
//   MUSE_API_KEY   required; enables MUSE as the AI agent
//   MUSE_BASE_URL  default https://api.meta.ai/v1
//   MUSE_MODEL     default muse-spark-1.1
//   MUSE_TIMEOUT_MS default 60000

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export class MuseError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "MuseError";
  }
}

export function museEnabled(): boolean {
  return Boolean(process.env.MUSE_API_KEY?.trim());
}

export function museConfig() {
  return {
    baseUrl: (process.env.MUSE_BASE_URL?.trim() || "https://api.meta.ai/v1").replace(/\/+$/, ""),
    model: process.env.MUSE_MODEL?.trim() || "muse-spark-1.1",
    timeoutMs: Number(process.env.MUSE_TIMEOUT_MS) > 0 ? Number(process.env.MUSE_TIMEOUT_MS) : 60_000,
  };
}

type CompletionResponse = {
  choices?: { message?: { content?: unknown }; finish_reason?: string }[];
  error?: { message?: string } | string;
};

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  // Some providers return content as an array of parts.
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === "object" && "text" in p && typeof p.text === "string" ? p.text : ""))
      .join("");
  }
  return "";
}

export async function museChat(messages: ChatMessage[], fetchImpl: typeof fetch = fetch): Promise<string> {
  const key = process.env.MUSE_API_KEY?.trim();
  if (!key) throw new MuseError("MUSE agent unavailable: set MUSE_API_KEY on the server.", 503);
  const { baseUrl, model, timeoutMs } = museConfig();

  let res: Response;
  try {
    res = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, stream: false }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new MuseError(timedOut ? "MUSE agent timed out." : "MUSE agent unreachable.", 502);
  }

  let body: CompletionResponse | null = null;
  try {
    body = (await res.json()) as CompletionResponse;
  } catch {
    // non-JSON body handled below
  }

  if (!res.ok) {
    // Never echo the key; only the provider's own error message.
    const detail = typeof body?.error === "string" ? body.error : body?.error?.message;
    if (res.status === 401 || res.status === 403) {
      throw new MuseError("MUSE agent unavailable: MUSE_API_KEY was rejected.", 503);
    }
    throw new MuseError(`MUSE agent error ${res.status}${detail ? `: ${detail}` : ""}`, 502);
  }

  const text = extractText(body?.choices?.[0]?.message?.content).trim();
  if (!text) throw new MuseError("MUSE agent returned an empty response.", 502);
  return text;
}
