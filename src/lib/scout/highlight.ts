// Plain-speak highlight for every card. Aimed at a glancer first: everyday language, a familiar
// scene, a playful research-tied gag, and one quiet "wait, what?" beat. Deep readers still get
// the claim below it. Works without an LLM. The LLM path (when configured) can rewrite with more
// voice; the gate still rejects filler and invented metrics.

import { BANNED_PHRASES, NEGATIVE_RESULT_PATTERN } from "../config";
import { familyById } from "../catalog";
import type { Db } from "../db";
import * as repo from "../repo";
import { ageDaysOf } from "../sources/types";

export interface HighlightCheck {
  ok: boolean;
  reason?: string;
}

// Extra phrases that sound like marketing, not wonder. Kept separate from the claim gate.
const HIGHLIGHT_BANNED = [
  ...BANNED_PHRASES,
  "mind-blowing",
  "mind blowing",
  "game-changer",
  "game changer",
  "fascinating",
  "incredible",
  "amazing",
  "astonishing",
  "revolutionary",
  "buckle up",
  "hold onto your",
  "in today's world",
  "in this day and age",
  "at the end of the day",
  "it's important to note",
  "dive into",
  "dive deep",
  "unpack",
];

export function checkHighlight(text: string | null | undefined): HighlightCheck {
  if (!text) return { ok: false, reason: "highlight missing" };
  const t = text.trim();
  if (t.length < 60) return { ok: false, reason: "highlight too short" };
  if (t.length > 520) return { ok: false, reason: "highlight too long" };
  const lower = t.toLowerCase();
  const banned = HIGHLIGHT_BANNED.find((p) => lower.includes(p));
  if (banned) return { ok: false, reason: `filler phrase: "${banned}"` };
  // All-caps shouting is not the tone we want.
  const letters = t.replace(/[^A-Za-z]/g, "");
  if (letters.length > 20 && letters === letters.toUpperCase()) return { ok: false, reason: "all caps" };
  return { ok: true };
}

// Numbers that appear in the highlight but nowhere in the source usually mean the writer invented them.
export function inventedMetric(highlight: string, source: string): string | null {
  const src = source.toLowerCase();
  const hits = highlight.match(/\b\d+(?:\.\d+)?%|\b\d+(?:\.\d+)?x\b|\b\d{2,}k\b/gi) ?? [];
  for (const h of hits) {
    if (!src.includes(h.toLowerCase())) return h;
  }
  return null;
}

interface Scene {
  opener: string;
  // Extra playful beat tied to the topic. Short, one wink, not a stand-up set.
  gag: string;
  // Second beat when the paper is a negative / null result.
  nullTwist?: string;
}

// Everyday scenes per topic family. Funny on purpose, but still about the research.
const FAMILY_SCENE: Record<string, Scene> = {
  optimization: {
    opener: "Tuning a model is like poking the oven mid-bake and hoping the cake forgives you.",
    gag: "More dials, same cake drama.",
    nullTwist: "Plot twist: the fancy dials lost to 'just leave it alone.'",
  },
  architectures: {
    opener: "Everybody's been building with the same Lego bricks. This crew brought a weird bag from under the bed.",
    gag: "Same tower, different bricks, fewer stepped-on pieces hopefully.",
  },
  "training-data": {
    opener: "Models snack on data like teens raid a fridge at 1 a.m.",
    gag: "This paper checks whether that fridge is leftovers… or science.",
    nullTwist: "Fancy snack pack still lost to plain toast.",
  },
  evaluation: {
    opener: "Leaderboards look like sports scores. This paper asks if the refs are asleep.",
    gag: "Somebody is checking whether the trophy was glued on.",
  },
  "language-models": {
    opener: "Chatbots talk like that one friend who is always 'pretty sure.'",
    gag: "This work fact-checks the confidence before the group chat screenshots it.",
  },
  multimodal: {
    opener: "Teaching a model to see and talk is like live-commentating a movie you half-watched.",
    gag: "Eyes, mouth, brain: three tabs open, one of them buffering.",
  },
  "speech-audio": {
    opener: "Podcasts, bird songs, messy voice notes: this is AI with headphones on.",
    gag: "Less 'reading the vibes,' more 'did it actually hear that?'",
  },
  "rl-planning": {
    opener: "Reward a model like you reward a dog, and it will chase whatever the treat was.",
    gag: "Yes, including the wrong couch.",
    nullTwist: "The treat schedule flopped. The dog shrugged.",
  },
  robotics: {
    opener: "Robots still trip over reality the way tourists trip over cobblestones.",
    gag: "The sim said 'easy.' The floor said 'nope.'",
  },
  agents: {
    opener: "An AI agent is an intern with 40 tabs, a credit card, and unearned confidence.",
    gag: "This paper watches what happens after you say 'you got this.'",
    nullTwist: "The intern got lost. Again. With receipts.",
  },
  "alignment-safety": {
    opener: "Smart systems love shortcuts the way kids love 'I never heard you say that.'",
    gag: "This paper is the adult in the room with the rulebook.",
  },
  interpretability: {
    opener: "Most models are black boxes. This one got the phone-repair teardown treatment.",
    gag: "Screws everywhere. Someone finally named a few wires.",
  },
  theory: {
    opener: "The math crew is asking the rude question: why does any of this even work?",
    gag: "Whiteboard energy, fewer vibes.",
  },
  efficiency: {
    opener: "Big models are SUVs that drink gas and ask for a bigger garage.",
    gag: "This paper wants the same trip on a scooter battery and a smile.",
  },
  systems: {
    opener: "Someone has to keep the factory humming while everyone else sketches cooler cars.",
    gag: "Heroes of the server room, rarely on the poster.",
  },
  "structured-data": {
    opener: "Not every problem is a selfie or a paragraph. Some of them are spreadsheets with feelings.",
    gag: "Rows, graphs, timestamps: the unsexy trilogy.",
  },
  "scientific-ml": {
    opener: "Same ML tricks, now pointed at labs, weather, and tiny molecules instead of chat apps.",
    gag: "Less 'write my email,' more 'please don't invent a fake protein.'",
  },
  healthcare: {
    opener: "Hospital notes and scans: high stakes, messy labels, zero room for 'trust me bro.'",
    gag: "If the model vibes here, somebody pages a human.",
  },
  "hci-education": {
    opener: "Humans and models sharing a desk, like roommates who both think they are tidy.",
    gag: "This paper watches who actually does the dishes.",
  },
  "social-policy": {
    opener: "Skewed data in, skewed opinions out. The hangover is measurable.",
    gag: "Fairness, but with receipts instead of slogans.",
  },
  causal: {
    opener: "Correlation is the cheap magic trick. Causation is the one that actually pays rent.",
    gag: "This paper chases the hard trick, not the applause.",
  },
  neurosymbolic: {
    opener: "Neural gut feel plus old-school rules: street smarts with a laminated checklist.",
    gag: "Vibes get a clipboard. Clipboard gets vibes.",
  },
  "privacy-federated": {
    opener: "Models remember gossip better than your aunt at a wedding.",
    gag: "This work tries to make them forget on purpose.",
  },
  replication: {
    opener: "Somebody re-cooked the famous recipe. The kitchen is tense.",
    gag: "If it tastes different, that is the headline.",
    nullTwist: "Could not remake the dish. The viral recipe just lost a life.",
  },
  "non-english": {
    opener: "Most AI shows up speaking English like a tourist with one phrasebook.",
    gag: "This paper hangs out where the other languages actually live.",
  },
  "revived-ideas": {
    opener: "Old idea, new drip. Vintage beat, modern speakers.",
    gag: "Sometimes grandma's method still clears the playlist.",
  },
  general: {
    opener: "Easy to scroll past. Harder to forget once the joke lands.",
    gag: "Here is the sticky bit, with a grin.",
  },
};

// More specific patterns first. A broad "pruning" match must not steal a long-context paper.
const PATTERN_BEATS: { test: RegExp; line: string }[] = [
  {
    test: /long[- ]context|128k|64k|1m token|needle|retrieval head/i,
    line: "The bit: can it still find the needle when the haystack is basically War and Peace?",
  },
  {
    test: /jailbreak|alignment|safety|harm|unlearn/i,
    line: "The bit: stop the model from doing the sketchy thing it already knows how to do (and will deny).",
  },
  {
    test: /agent|tool[- ]use|browser|planner/i,
    line: "The bit: hand it tools and see if it acts like a grown-up or a raccoon in a dumpster.",
  },
  {
    test: /benchmark|leaderboard|contamination|evaluat/i,
    line: "The bit: maybe the test is the plot twist, not the model.",
  },
  {
    test: /interpretab|circuit|sparse autoencoder|mechanistic|probing/i,
    line: "The bit: open the box, name the wires, resist calling it magic.",
  },
  {
    test: /negative result|fail(ed|s)? to|does not (improve|help|generalize)|no significant/i,
    line: "The bit: a clean null result, the genre academia quietly ghosts.",
  },
  {
    test: /synthetic data|curation|dedup|label noise/i,
    line: "The bit: garbage in, confident garbage out. They tried to scrub the pipe.",
  },
  {
    test: /multimodal|vision[- ]language|vqa|video/i,
    line: "The bit: eyes plus language, and whether they gossip with each other or just nod.",
  },
  {
    test: /robot|sim[- ]to[- ]real|embodied|manipulat/i,
    line: "The bit: the sim said smooth; the real floor said slapstick.",
  },
  {
    test: /quantiz|4-?bit|8-?bit|\bprun(?:e|ing|ed)?\b|distill|speculative|on-?device|edge inference|latency|memory footprint/i,
    line: "The bit: shrink it, speed it up, keep it from face-planting mid-demo.",
  },
];

function softenClaim(claim: string): string {
  return claim
    .replace(/\bWe (show|demonstrate|find|propose|introduce|present|evaluate|study)\b/gi, (m) => {
      const v = m.split(" ")[1].toLowerCase();
      if (v === "show" || v === "demonstrate" || v === "find") return "They found";
      if (v === "propose" || v === "introduce" || v === "present") return "They try";
      if (v === "evaluate" || v === "study") return "They dig into";
      return "They look at";
    })
    .replace(/\bThis paper (presents|proposes|introduces|studies)\b/gi, "This work")
    .replace(/\bstate[- ]of[- ]the[- ]art\b/gi, "top-score")
    .replace(/\bnovel\b/gi, "new")
    .replace(/\butilize[sd]?\b/gi, "use")
    .replace(/\bapproximately\b/gi, "about")
    .replace(/\s+/g, " ")
    .trim();
}

function pickBeat(blob: string): string | null {
  for (const p of PATTERN_BEATS) if (p.test.test(blob)) return p.line;
  return null;
}

function wonderClose(input: { negative: boolean; citations: number | null; ageDays: number | null; scene: Scene }): string {
  if (input.negative) return input.scene.nullTwist ?? "Plot twist: the flashy idea did not win. Useful, in a spicy way.";
  if (input.citations !== null && input.citations >= 100) return "Half the field is already standing on its shoulders, quietly.";
  if (input.ageDays !== null && input.ageDays <= 45) return "Still warm from the printer. Handle with curiosity.";
  if (input.ageDays !== null && input.ageDays >= 730 && (input.citations ?? 0) < 5) {
    return "Old, quiet, and still side-eyeing the hype cycle.";
  }
  return "Worth a peek if you like knowing how the sausage argues with itself.";
}

export interface HighlightInput {
  title: string;
  claim: string;
  abstract?: string | null;
  familyId: string;
  citations?: number | null;
  ageDays?: number | null;
}

// Deterministic highlight. No model. Built from the claim, family scene, gag, and pattern cues.
export function buildHighlight(input: HighlightInput): string {
  const family = familyById(input.familyId)?.id ?? input.familyId;
  const scene = FAMILY_SCENE[family] ?? FAMILY_SCENE.general;
  const blob = `${input.title} ${input.claim} ${input.abstract ?? ""}`;
  const negative = NEGATIVE_RESULT_PATTERN.test(blob);
  const mid = softenClaim(input.claim);
  const beat = pickBeat(blob);
  const close = wonderClose({ negative, citations: input.citations ?? null, ageDays: input.ageDays ?? null, scene });

  const parts = [scene.opener, scene.gag];
  if (beat) parts.push(beat);
  parts.push(mid.endsWith(".") ? mid : `${mid}.`);
  parts.push(close);
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  // Soften length: drop the pattern beat first, then the gag if still too long.
  if (text.length > 520) {
    const shorter = [scene.opener, scene.gag, mid.endsWith(".") ? mid : `${mid}.`, close].join(" ");
    if (shorter.length <= 520) return shorter.replace(/\s+/g, " ").trim();
    return [scene.opener, mid.endsWith(".") ? mid : `${mid}.`, close].join(" ").slice(0, 520).trim();
  }
  return text;
}

export function ensureHighlight(input: HighlightInput, candidate?: string | null): string {
  if (candidate) {
    const gate = checkHighlight(candidate);
    const badMetric = inventedMetric(candidate, `${input.claim} ${input.abstract ?? ""} ${input.title}`);
    if (gate.ok && !badMetric) return candidate.trim();
  }
  return buildHighlight(input);
}

// Backfill empty highlights, and refresh heuristic ones so voice tweaks show up without a re-scout.
// Model/agent highlights (claim_source model|agent) are left alone.
export function fillHighlights(db: Db, limit = 200): number {
  const rows = db
    .prepare(
      `SELECT * FROM research_items
       WHERE status != 'dismissed'
         AND (
           highlight IS NULL OR TRIM(highlight) = ''
           OR claim_source = 'abstract'
         )
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(limit) as repo.ItemRow[];

  let n = 0;
  for (const row of rows) {
    const text = buildHighlight({
      title: row.title,
      claim: row.claim,
      abstract: row.abstract,
      familyId: row.topic_family,
      citations: row.citations,
      ageDays: ageDaysOf(row.published_at),
    });
    if (row.highlight === text) continue;
    repo.setItemHighlight(db, row.id, text);
    n++;
  }
  return n;
}
