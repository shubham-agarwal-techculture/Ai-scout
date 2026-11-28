// Optional AI illustrations for items that have no real picture. Off unless IMAGE_API_KEY is set.
// Uses an OpenAI-compatible images endpoint (POST {base}/images/generations). The file is saved next
// to the database and served by /api/figures/[id]. Cards label it as AI-generated, never as the paper's figure.

import fs from "node:fs";
import path from "node:path";
import { familyById } from "../catalog";
import { dbPath } from "../db";
import type { ItemRow } from "../repo";
import type { Illustrate } from "./images";

export interface IllustrationConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  size: string;
  perRun: number;
}

export function illustrationConfig(env: Record<string, string | undefined> = process.env): IllustrationConfig | null {
  const apiKey = env.IMAGE_API_KEY?.trim();
  if (!apiKey) return null;
  const perRun = Math.max(0, Number(env.IMAGE_ILLUSTRATIONS_PER_RUN ?? 10) || 0);
  return {
    apiKey,
    baseUrl: (env.IMAGE_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: env.IMAGE_MODEL?.trim() || "gpt-image-1",
    size: env.IMAGE_SIZE?.trim() || "1536x1024",
    perRun,
  };
}

// Next to the database, so a custom SCOUT_DB_PATH keeps its figures with it.
export function figuresDir(): string {
  return path.join(path.dirname(dbPath()), "figures");
}

const FIGURE_TYPES: [ext: string, mime: string][] = [
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["webp", "image/webp"],
];

// Reads a saved illustration by item id. The id is validated here, so no path comes from a request.
export function readFigure(id: string): { bytes: Buffer; type: string } | null {
  if (!/^itm_[a-f0-9]+$/.test(id)) return null;
  for (const [ext, type] of FIGURE_TYPES) {
    const file = path.join(figuresDir(), `${id}.${ext}`);
    if (fs.existsSync(/*turbopackIgnore: true*/ file)) return { bytes: fs.readFileSync(/*turbopackIgnore: true*/ file), type };
  }
  return null;
}

// No text in the picture: image models render lettering badly, and invented numbers would look like data.
export function illustrationPrompt(title: string, family: string): string {
  return `Minimal flat editorial illustration with a muted ivory and sage palette. Abstract visual metaphor for the research topic "${family}": ${title}. No text, letters, numbers, logos, charts, or people.`;
}

export function fileExtension(bytes: Buffer): "png" | "jpg" | "webp" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

export function makeIllustrator(cfg: IllustrationConfig, fetchImpl: typeof fetch = fetch): Illustrate {
  return async (row: ItemRow) => {
    const family = familyById(row.topic_family)?.name ?? "general AI research";
    const res = await fetchImpl(`${cfg.baseUrl}/images/generations`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: cfg.model, prompt: illustrationPrompt(row.title, family), size: cfg.size, n: 1 }),
      signal: AbortSignal.timeout(120_000),
    });
    // The status code is enough for the run's error note. The body can echo request details, so it is not stored.
    if (!res.ok) throw new Error(`image provider returned ${res.status}`);

    const json = (await res.json()) as { data?: { b64_json?: string; url?: string }[] };
    const first = json.data?.[0];
    let bytes: Buffer;
    if (first?.b64_json) {
      bytes = Buffer.from(first.b64_json, "base64");
    } else if (first?.url) {
      const img = await fetchImpl(first.url, { signal: AbortSignal.timeout(60_000) });
      if (!img.ok) throw new Error(`image download returned ${img.status}`);
      bytes = Buffer.from(await img.arrayBuffer());
    } else {
      throw new Error("image provider returned no image");
    }

    const ext = fileExtension(bytes);
    if (!ext) throw new Error("image provider returned a file that is not PNG, JPEG, or WebP");
    const dir = figuresDir();
    fs.mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    fs.writeFileSync(/*turbopackIgnore: true*/ path.join(dir, `${row.id}.${ext}`), bytes);
    return `/api/figures/${row.id}`;
  };
}
