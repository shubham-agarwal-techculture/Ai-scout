// Text normalization and similarity used by identity, dedup, and the claim gate.

export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokens(text: string): string[] {
  return normalizeTitle(text).split(" ").filter((t) => t.length > 1);
}

export function trigrams(text: string): Set<string> {
  const s = ` ${normalizeTitle(text)} `;
  const out = new Set<string>();
  for (let i = 0; i < s.length - 2; i++) out.add(s.slice(i, i + 3));
  return out;
}

function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function titleSimilarity(a: string, b: string): number {
  return jaccard(trigrams(a), trigrams(b));
}

// Token Jaccard distance (1 - similarity) between two abstracts. Used for progress gating.
export function abstractDistance(a: string, b: string): number {
  const sa = new Set(tokens(a));
  const sb = new Set(tokens(b));
  return 1 - jaccard(sa, sb);
}

export function surname(author: string): string {
  const parts = normalizeTitle(author).split(" ").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

export function sharesAuthor(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  const sa = new Set(a.map(surname));
  return b.some((x) => sa.has(surname(x)));
}

export function firstSentences(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// A sentence that says what the paper contributes: its own method, result, or survey scope.
const CONTRIBUTION = /\b(we|our|this (paper|work|study|survey|review|article))\b.*\b(propose|introduce|present|show|find|demonstrate|study|develop|evaluate|achieve|analy[sz]e|train|construct|survey|review|benchmark|prove|reveal)\w*|\b(outperform|improv|reduc|achiev|surpass)\w*/i;

export function excerptClaim(abstract: string): string | null {
  // Used when no LLM is available. Prefer a sentence that states what the work does or finds,
  // over background ("X has become the dominant paradigm"). Fall back to the first usable sentence.
  const usable = splitSentences(abstract).filter((x) => x.length >= 60 && x.length <= 320);
  return usable.find((x) => CONTRIBUTION.test(x)) ?? usable[0] ?? null;
}
