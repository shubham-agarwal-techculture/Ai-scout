import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { completeJson } from "@/lib/llm";

const Reply = z.object({ ok: z.literal(true), n: z.number() });

function chat(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("completeJson", () => {
  beforeEach(() => {
    process.env.LLM_API_KEY = "test-key";
    process.env.LLM_BASE_URL = "https://llm.example.test/v1";
  });
  afterEach(() => {
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    vi.restoreAllMocks();
  });

  it("validates the reply against the schema", async () => {
    const fetchImpl = vi.fn(async () => chat(JSON.stringify({ ok: true, n: 3 })));
    const out = await completeJson(Reply, "system", "user", { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(out).toEqual({ ok: true, n: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries once with the validation error when the first reply is wrong", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(chat(JSON.stringify({ ok: false })))
      .mockResolvedValueOnce(chat(JSON.stringify({ ok: true, n: 1 })));
    const out = await completeJson(Reply, "system", "user", { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(out.n).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    expect(retryBody.messages[1].content).toMatch(/previous reply was not valid/);
  });

  it("gives up after the retry instead of returning unchecked output", async () => {
    const fetchImpl = vi.fn(async () => chat("not json at all"));
    await expect(completeJson(Reply, "system", "user", { fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(/invalid after retry/);
  });

  it("refuses to run without a key", async () => {
    delete process.env.LLM_API_KEY;
    await expect(completeJson(Reply, "s", "u")).rejects.toThrow(/LLM_API_KEY/);
  });
});
