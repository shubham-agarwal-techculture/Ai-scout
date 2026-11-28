// Live smoke test of each search adapter. Run: npx tsx scripts/smoke-adapters.ts
import { searchArxiv } from "../src/lib/sources/arxiv";
import { searchOpenAlex, fetchArxivWorkRaw, mapWork } from "../src/lib/sources/openalex";
import { searchOpenReview } from "../src/lib/sources/others";
import { FILTERS } from "../src/lib/sources/index";

async function show(name: string, fn: () => Promise<unknown[]>) {
  try {
    const out = await fn();
    console.log(`\n== ${name}: ${out.length} leads`);
    console.log(JSON.stringify(out.slice(0, 2), null, 1).slice(0, 900));
  } catch (err) {
    console.log(`\n== ${name}: FAILED ${err instanceof Error ? err.message : err}`);
  }
}

(async () => {
  await show("arxiv frontier", () => searchArxiv("vision language model", { maxResults: 3 }));
  await show("openalex niche", () => searchOpenAlex("speech recognition", { maxResults: 3, filter: FILTERS.niche }));
  await show("openalex ignored", () => searchOpenAlex("negative results machine learning", { maxResults: 3, filter: FILTERS.ignored }));
  await show("openreview", () => searchOpenReview("reinforcement learning", { maxResults: 3 }));
  await show("arxiv enrich 1706.03762", async () => {
    const raw = await fetchArxivWorkRaw("1706.03762");
    const w = raw ? mapWork(raw, "enrichment") : null;
    return w ? [w] : [];
  });
})();
