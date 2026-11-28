import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMemoryDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { absoluteHttpUrl, fillImages, figureFromArxivHtml, pageImage, resolveFigureSrc } from "@/lib/sources/images";
import { fileExtension, figuresDir, illustrationConfig, illustrationPrompt, makeIllustrator, readFigure } from "@/lib/sources/imagegen";
import { candidate } from "./fixtures";

const ARXIV_HTML = `
<html><body>
<img src="/static/arxiv-logo.png" />
<figure id="S1.F1" class="ltx_figure"><img src="x1.png" class="ltx_graphics" alt="fig" /></figure>
<figure id="S2.F2" class="ltx_figure"><img src="x2.png" class="ltx_graphics" /></figure>
</body></html>`;

// Same shape as a real LaTeXML page: Figure 2 is an SVG <object> that appears first in the document.
const LATEXML_HTML = `
<figure id="S3.F2" class="ltx_figure"><object type="image/svg+xml" data="2507.11357v1/concept.svg" class="ltx_graphics" width="476" height="101"></object>
<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 2: </span>Models with independence assumption are confident.</figcaption></figure>
<figure id="S1.F1" class="ltx_figure"><img src="2507.11357v1/XOR_example.png" class="ltx_graphics" width="429" height="130" alt="Refer to caption">
<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 1: </span>Overview of the XOR shortcut.</figcaption></figure>
<figure id="S4.F3" class="ltx_figure"><img src="icon-tiny.png" width="32" height="32" /></figure>`;

describe("absoluteHttpUrl", () => {
  it("resolves relative links and rejects non-web schemes", () => {
    expect(absoluteHttpUrl("x1.png", "https://arxiv.org/html/2401.10001v1/")).toBe("https://arxiv.org/html/2401.10001v1/x1.png");
    expect(absoluteHttpUrl("javascript:alert(1)", "https://example.org/")).toBeNull();
    expect(absoluteHttpUrl("data:image/png;base64,AAAA", "https://example.org/")).toBeNull();
  });
});

describe("figureFromArxivHtml", () => {
  it("returns the first real figure and skips logos outside figures", () => {
    expect(figureFromArxivHtml(ARXIV_HTML, "https://arxiv.org/html/2401.10001v1/")).toBe("https://arxiv.org/html/2401.10001v1/x1.png");
  });

  it("prefers Figure 1 over an earlier SVG figure, and skips tiny images", () => {
    // The page URL has no trailing slash, as arXiv serves it. The src is relative to /html/.
    expect(figureFromArxivHtml(LATEXML_HTML, "https://arxiv.org/html/2507.11357v1")).toBe("https://arxiv.org/html/2507.11357v1/XOR_example.png");
  });

  it("falls back to an SVG <object> when it is the only figure", () => {
    const onlySvg = LATEXML_HTML.split('<figure id="S1.F1"')[0];
    expect(figureFromArxivHtml(onlySvg, "https://arxiv.org/html/2507.11357v1")).toBe("https://arxiv.org/html/2507.11357v1/concept.svg");
  });

  it("resolves bare names against the paper directory and ID-prefixed paths against /html/", () => {
    expect(resolveFigureSrc("x1.png", "https://arxiv.org/html/2401.10001v1")).toBe("https://arxiv.org/html/2401.10001v1/x1.png");
    expect(resolveFigureSrc("2401.10001v1/x1.png", "https://arxiv.org/html/2401.10001v1")).toBe("https://arxiv.org/html/2401.10001v1/x1.png");
    expect(resolveFigureSrc("figs/a.png", "https://arxiv.org/html/2401.10001v1/")).toBe("https://arxiv.org/html/2401.10001v1/figs/a.png");
    // arXiv may serve the page without a version suffix while the figures carry one.
    expect(resolveFigureSrc("2401.10001v1/x1.png", "https://arxiv.org/html/2401.10001")).toBe("https://arxiv.org/html/2401.10001v1/x1.png");
  });

  it("returns null for a page without figures", () => {
    expect(figureFromArxivHtml("<html><body><p>no figures</p></body></html>", "https://arxiv.org/html/x/")).toBeNull();
  });
});

describe("pageImage", () => {
  it("reads og:image with either attribute order and resolves relative URLs", () => {
    const a = `<head><meta property="og:image" content="/img/card.png"></head>`;
    const b = `<head><meta content="https://cdn.example.org/a.jpg?x=1&amp;y=2" name="twitter:image"></head>`;
    expect(pageImage(a, "https://blog.example.org/post")).toBe("https://blog.example.org/img/card.png");
    expect(pageImage(b, "https://blog.example.org/post")).toBe("https://cdn.example.org/a.jpg?x=1&y=2");
  });

  it("returns null when the page declares no preview image", () => {
    expect(pageImage("<head><title>x</title></head>", "https://example.org/")).toBeNull();
  });
});

describe("fillImages", () => {
  let db: ReturnType<typeof openMemoryDb>;

  beforeEach(() => {
    db = openMemoryDb();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("adds the image columns to a fresh database", () => {
    const cols = (db.prepare("PRAGMA table_info(research_items)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["image_url", "image_source", "image_checked_at"]));
  });

  it("stores a paper figure for arXiv items and records 'none' for items without one", async () => {
    const withFigure = candidate({ n: 1, arxivId: "2401.10001", arxivVersion: 1 });
    const withoutHtml = candidate({ n: 2, arxivId: "2401.10002", arxivVersion: 1 });
    repo.insertItem(db, withFigure, "run_t", null, "cold_start");
    repo.insertItem(db, withoutHtml, "run_t", null, "cold_start");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("2401.10001")) return new Response(ARXIV_HTML, { status: 200, headers: { "content-type": "text/html" } });
        return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
      }),
    );

    const first = await fillImages(db, 60_000);
    expect(first.checked).toBe(2);
    expect(first.illustrated).toBe(0);

    const rows = db.prepare("SELECT arxiv_id, image_url, image_source, image_checked_at FROM research_items ORDER BY arxiv_id").all() as {
      arxiv_id: string;
      image_url: string | null;
      image_source: string | null;
      image_checked_at: string | null;
    }[];
    expect(rows[0].image_url).toBe("https://arxiv.org/html/2401.10001v1/x1.png");
    expect(rows[0].image_source).toBe("paper_figure");
    expect(rows[1].image_url).toBeNull();
    expect(rows[1].image_checked_at).not.toBeNull();

    // A checked item is never looked up again.
    expect((await fillImages(db, 60_000)).checked).toBe(0);
  }, 20_000);

  it("does not show a site banner that another item already uses", async () => {
    const a = candidate({ n: 21, arxivId: null, primaryUrl: "https://blog.example.org/a", sourceAdapter: "web" });
    const b = candidate({ n: 22, arxivId: null, primaryUrl: "https://blog.example.org/b", sourceAdapter: "web" });
    repo.insertItem(db, a, "run_t", null, "cold_start");
    repo.insertItem(db, b, "run_t", null, "cold_start");

    const banner = `<head><meta property="og:image" content="https://blog.example.org/site-banner.png"></head>`;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(banner, { status: 200, headers: { "content-type": "text/html" } })));

    await fillImages(db, 60_000);
    const urls = (db.prepare("SELECT image_url FROM research_items ORDER BY primary_url").all() as { image_url: string | null }[]).map((r) => r.image_url);
    // The first item keeps the banner it found first; the second is rejected as a shared image.
    expect(urls.filter((u) => u !== null)).toHaveLength(1);
  }, 20_000);

  it("uses illustrations only within the run budget, and leaves the rest for a later run", async () => {
    repo.insertItem(db, candidate({ n: 31, arxivId: null, primaryUrl: "https://example.org/x1", sourceAdapter: "web" }), "run_t", null, "cold_start");
    repo.insertItem(db, candidate({ n: 32, arxivId: null, primaryUrl: "https://example.org/x2", sourceAdapter: "web" }), "run_t", null, "cold_start");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<head></head>", { status: 200, headers: { "content-type": "text/html" } })));

    const illustrate = vi.fn(async (row: { id: string }) => `/api/figures/${row.id}`);
    const result = await fillImages(db, 60_000, { illustrate, illustrationBudget: 1 });

    expect(illustrate).toHaveBeenCalledTimes(1);
    expect(result.illustrated).toBe(1);
    const sources = (db.prepare("SELECT image_source, image_checked_at FROM research_items ORDER BY primary_url").all() as {
      image_source: string | null;
      image_checked_at: string | null;
    }[]);
    expect(sources.filter((s) => s.image_source === "ai_illustration")).toHaveLength(1);
    expect(sources.filter((s) => s.image_checked_at === null)).toHaveLength(1);
  }, 20_000);

  it("stops illustrating for the run when the provider fails, and keeps the items for later", async () => {
    repo.insertItem(db, candidate({ n: 41, arxivId: null, primaryUrl: "https://example.org/y1", sourceAdapter: "web" }), "run_t", null, "cold_start");
    repo.insertItem(db, candidate({ n: 42, arxivId: null, primaryUrl: "https://example.org/y2", sourceAdapter: "web" }), "run_t", null, "cold_start");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<head></head>", { status: 200, headers: { "content-type": "text/html" } })));

    const illustrate = vi.fn(async () => {
      throw new Error("image provider returned 401");
    });
    const result = await fillImages(db, 60_000, { illustrate, illustrationBudget: 5 });

    expect(illustrate).toHaveBeenCalledTimes(1);
    expect(result.illustrationError).toBe("image provider returned 401");
    expect((db.prepare("SELECT COUNT(*) n FROM research_items WHERE image_checked_at IS NULL").get() as { n: number }).n).toBe(2);
  }, 20_000);
});

describe("illustrations", () => {
  const PNG_1x1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  );

  let dir: string;
  const previous = process.env.SCOUT_DB_PATH;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "scout-figs-"));
    process.env.SCOUT_DB_PATH = path.join(dir, "scout.db");
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.SCOUT_DB_PATH;
    else process.env.SCOUT_DB_PATH = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("is off unless IMAGE_API_KEY is set", () => {
    expect(illustrationConfig({})).toBeNull();
    expect(illustrationConfig({ IMAGE_API_KEY: "  " })).toBeNull();
    const cfg = illustrationConfig({ IMAGE_API_KEY: "k", IMAGE_ILLUSTRATIONS_PER_RUN: "3" });
    expect(cfg).toEqual({ apiKey: "k", baseUrl: "https://api.openai.com/v1", model: "gpt-image-1", size: "1536x1024", perRun: 3 });
  });

  it("forbids text in the prompt and names the topic", () => {
    const p = illustrationPrompt("Sparse heads", "Long context");
    expect(p).toContain("Long context");
    expect(p).toMatch(/No text/);
  });

  it("detects PNG, JPEG, and WebP by their bytes and rejects anything else", () => {
    expect(fileExtension(PNG_1x1)).toBe("png");
    expect(fileExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBe("jpg");
    expect(fileExtension(Buffer.from("RIFF0000WEBPVP8 ", "ascii"))).toBe("webp");
    expect(fileExtension(Buffer.from("<html>error</html>"))).toBeNull();
  });

  it("saves the generated file next to the database and returns its route", async () => {
    const db = openMemoryDb();
    const row = repo.findItem(db, repo.insertItem(db, candidate({ n: 51, arxivId: null, primaryUrl: "https://example.org/z" }), "run_t", null, "cold_start"))!;
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: PNG_1x1.toString("base64") }] }), { status: 200 }));

    const illustrate = makeIllustrator({ apiKey: "k", baseUrl: "https://provider.test/v1", model: "m", size: "1024x1024", perRun: 1 }, fetchImpl as unknown as typeof fetch);
    const url = await illustrate(row);

    expect(url).toBe(`/api/figures/${row.id}`);
    expect(fs.existsSync(path.join(figuresDir(), `${row.id}.png`))).toBe(true);
    expect(readFigure(row.id)?.type).toBe("image/png");
    expect(readFigure("../../etc/passwd")).toBeNull();
    const [target, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(target).toBe("https://provider.test/v1/images/generations");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
  });

  it("does not store a provider error body", async () => {
    const db = openMemoryDb();
    const row = repo.findItem(db, repo.insertItem(db, candidate({ n: 52, arxivId: null, primaryUrl: "https://example.org/w" }), "run_t", null, "cold_start"))!;
    const fetchImpl = vi.fn(async () => new Response("secret echo", { status: 401 }));
    const illustrate = makeIllustrator({ apiKey: "k", baseUrl: "https://provider.test/v1", model: "m", size: "1024x1024", perRun: 1 }, fetchImpl as unknown as typeof fetch);
    await expect(illustrate(row)).rejects.toThrow("image provider returned 401");
  });
});
