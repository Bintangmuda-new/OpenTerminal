import { afterEach, describe, expect, it, vi } from "vitest";
import { MuseError, museChat, museEnabled } from "./muse.js";

const env = { ...process.env };
afterEach(() => { process.env = { ...env }; });

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe("museChat", () => {
  it("is disabled without MUSE_API_KEY", async () => {
    delete process.env.MUSE_API_KEY;
    expect(museEnabled()).toBe(false);
    await expect(museChat([{ role: "user", content: "hi" }], fakeFetch(200, {}))).rejects.toMatchObject({ status: 503 });
  });

  it("posts OpenAI-style request and returns text", async () => {
    process.env.MUSE_API_KEY = "test-key";
    process.env.MUSE_BASE_URL = "https://example.test/v1/";
    process.env.MUSE_MODEL = "muse-x";
    const f = fakeFetch(200, { choices: [{ message: { content: "hello" } }] });
    expect(await museChat([{ role: "user", content: "hi" }], f)).toBe("hello");
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://example.test/v1/chat/completions");
    expect(JSON.parse(init.body)).toMatchObject({ model: "muse-x", stream: false });
    expect(init.headers.Authorization).toBe("Bearer test-key");
  });

  it("maps rejected key to 503 without leaking it", async () => {
    process.env.MUSE_API_KEY = "secret-key";
    const err = await museChat([{ role: "user", content: "hi" }], fakeFetch(401, { error: { message: "bad" } })).catch((e) => e);
    expect(err).toBeInstanceOf(MuseError);
    expect(err.status).toBe(503);
    expect(err.message).not.toContain("secret-key");
  });

  it("rejects empty responses", async () => {
    process.env.MUSE_API_KEY = "k";
    await expect(museChat([{ role: "user", content: "hi" }], fakeFetch(200, { choices: [] }))).rejects.toMatchObject({ status: 502 });
  });
});
