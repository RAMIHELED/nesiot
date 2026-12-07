// Strict check of the customer the AI picked: a customer is chosen automatically only when the
// phone in the message matches. Names (full or partial, spelling-tolerant) only produce suggestions
// that the user confirms with one tap.

export type Cust = { id: string; name: string; phone: string | null; phone2?: string | null };

const GENERIC = new Set(["משפחת", "משפחה", "מר", "מרת", "גברת", "גב", "הגב", "הגברת", "אדון", "דר", "ד״ר", "family", "mr", "mrs", "ms", "dr"]);
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const phoneKey = (s: string | null | undefined) => {
  const d = digits(s);
  return d.startsWith("972") ? "0" + d.slice(3) : d;
};

/** Words of a name without titles, punctuation and the "family" word */
export function nameWords(s: string): string[] {
  return s.toLowerCase().replace(/["'׳״.,\-()]/g, " ").split(/\s+/)
    .filter((w) => w && !GENERIC.has(w));
}
/** Spelling-tolerant form: כוהן = כהן, יוסי = יוסי/יוסיי, final letters */
export function loose(w: string): string {
  return w.replace(/[ויא]/g, "").replace(/ך/g, "כ").replace(/ם/g, "מ").replace(/ן/g, "נ").replace(/ף/g, "פ").replace(/ץ/g, "צ");
}
const looseName = (s: string) => nameWords(s).map(loose).filter(Boolean);

/** Same person for sure: same phone, or the same full name (any word order, spelling-tolerant) */
export function sureMatch(c: Cust, writtenName: string | null, writtenPhone: string | null): boolean {
  const p = phoneKey(writtenPhone);
  if (p.length >= 9 && (phoneKey(c.phone) === p || phoneKey(c.phone2) === p)) return true;
  if (!writtenName) return false;
  const a = looseName(writtenName), b = looseName(c.name);
  if (a.length === 0 || b.length === 0) return false;
  // all words of both names agree (word order free); a single word must equal a single-word name
  return a.length === b.length && [...a].sort().join(" ") === [...b].sort().join(" ");
}

/** Possible matches: share at least one meaningful word (spelling-tolerant) */
export function candidates(list: Cust[], writtenName: string | null, max = 3): Cust[] {
  if (!writtenName) return [];
  // Words of 2+ letters as written, compared in the spelling-tolerant form (יוסי → "ס" still counts)
  const words = new Set(nameWords(writtenName).filter((w) => w.length >= 2).map(loose).filter(Boolean));
  if (words.size === 0) return [];
  return list
    .map((c) => ({ c, hits: looseName(c.name).filter((w) => words.has(w)).length }))
    .filter((x) => x.hits > 0)
    .sort((x, y) => y.hits - x.hits)
    .slice(0, max)
    .map((x) => x.c);
}

/**
 * Final decision: a customer is picked automatically ONLY by phone.
 * A name (even the full, exact name) is never enough: same-name customers are offered as suggestions,
 * best first, and the user confirms with one tap.
 */
export function decideCustomer(list: Cust[], aiPick: string | null, writtenName: string | null, writtenPhone: string | null) {
  const p = phoneKey(writtenPhone);
  const byPhone = p.length >= 9 ? list.find((c) => phoneKey(c.phone) === p || phoneKey(c.phone2) === p) : undefined;
  if (byPhone) return { customer_id: byPhone.id, customer_candidates: [] as Cust[] };
  const sameName = writtenName ? list.filter((c) => sureMatch(c, writtenName, null)) : [];
  const cands = [...sameName, ...candidates(list, writtenName).filter((c) => !sameName.includes(c))];
  const picked = aiPick ? list.find((c) => c.id === aiPick) : undefined;
  if (picked && !cands.includes(picked)) cands.push(picked);
  return { customer_id: null, customer_candidates: cands.slice(0, 3) };
}
