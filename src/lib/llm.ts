// OpenAI-compatible chat client. Used by the LLM brain. Structured JSON out, validated with zod,
// with one retry on invalid output (PROMPT.md section 14).

import { z } from "zod";

export function llmEnabled(): boolean {
  return Boolean(process.env.LLM_API_KEY);
}

export function llmModel(): string {
  return process.env.LLM_MODEL ?? "gpt-4o-mini";
}

export async function completeJson<T>(
  schema: z.ZodType<T>,
  system: string,
  user: string,
  opts: { fetchImpl?: typeof fetch; retries?: number } = {},
): Promise<T> {
  const key = process.env.LLM_API_KEY;
  if (!key) throw new Error("LLM_API_KEY not set");
  const baseUrl = (process.env.LLM_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  let lastError = "";
  for (let attempt = 0; attempt <= (opts.retries ?? 1); attempt++) {
    const messages = [
      { role: "system", content: system },
      { role: "user", content: attempt === 0 ? user : `${user}\n\nYour previous reply was not valid for the schema (${lastError}). Reply with JSON only.` },
    ];
    const res = await doFetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: llmModel(), messages, response_format: { type: "json_object" }, temperature: 0.2 }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content ?? "";
    try {
      const parsed = JSON.parse(content);
      const result = schema.safeParse(parsed);
      if (result.success) return result.data;
      lastError = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    } catch (err) {
      lastError = err instanceof Error ? err.message : "invalid JSON";
    }
  }
  throw new Error(`LLM output invalid after retry: ${lastError}`);
}
