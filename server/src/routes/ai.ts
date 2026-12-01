import { Router } from "express";
import Anthropic from "@anthropic-ai/sdk";
import { MuseError, museChat, museEnabled } from "../muse.js";

export const aiRouter = Router();

// Uses ANTHROPIC_API_KEY (or an `ant auth login` profile) from the environment.
// If no credentials are configured, the endpoint reports the assistant as unavailable.
let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) client = new Anthropic();
  return client;
}

const SYSTEM = `You are the AI assistant inside OpenTerminal, a Bloomberg-style financial terminal.
You help the user interpret market data, charts, news, options chains and macro indicators.
Answer concisely and professionally, in the language the user writes in.
When market data is provided in the conversation as JSON context, ground your answer in it.
You are not a licensed financial advisor: never give personalized investment advice or tell the user what to buy or sell.`;

aiRouter.post("/chat", async (req, res) => {
  const { messages, context } = req.body ?? {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "messages array required" });
  }
  if (museEnabled()) {
    // MUSE is the agent whenever MUSE_API_KEY is configured.
    try {
      const contextMsg = context
        ? [{ role: "user" as const, content: `Current terminal context (JSON):
${JSON.stringify(context)}` }]
        : [];
      const clean = messages
        .filter((m: unknown): m is { role: "user" | "assistant"; content: string } =>
          !!m && typeof m === "object" &&
          ((m as { role?: unknown }).role === "user" || (m as { role?: unknown }).role === "assistant") &&
          typeof (m as { content?: unknown }).content === "string")
        .map((m: { role: "user" | "assistant"; content: string }) => ({ role: m.role, content: m.content }));
      if (clean.length === 0) return res.status(400).json({ error: "messages array required" });
      const text = await museChat([{ role: "system", content: SYSTEM }, ...contextMsg, ...clean]);
      return res.json({ text, agent: "muse" });
    } catch (err) {
      if (err instanceof MuseError) return res.status(err.status).json({ error: err.message });
      return res.status(502).json({ error: "MUSE agent error" });
    }
  }
  try {
    const contextBlock = context
      ? [{ role: "user" as const, content: `Current terminal context (JSON):\n${JSON.stringify(context)}` }]
      : [];
    const response = await getClient().messages.create({
      model: process.env.ANTHROPIC_MODEL ?? "claude-opus-4-8",
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      system: SYSTEM,
      messages: [...contextBlock, ...messages],
    });
    if (response.stop_reason === "refusal") {
      return res.json({ text: "The assistant declined to answer this request." });
    }
    const text = response.content
      .filter((b) => b.type === "text")
      .map((b) => ("text" in b ? b.text : ""))
      .join("");
    res.json({ text });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("api_key") || msg.includes("authentication")) {
      return res.status(503).json({ error: "AI assistant unavailable: set ANTHROPIC_API_KEY on the server." });
    }
    res.status(502).json({ error: msg });
  }
});
