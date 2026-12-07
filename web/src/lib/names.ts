// First / last name helpers. The database keeps `name` = "first last" in sync (migration 0032).

/** "יוסי בן דוד" → { first: "יוסי", last: "בן דוד" } */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const s = (full ?? "").replace(/\s+/g, " ").trim();
  const i = s.indexOf(" ");
  return i < 0 ? { first: s, last: "" } : { first: s.slice(0, i), last: s.slice(i + 1) };
}

export const joinName = (first: string, last: string) => `${first.trim()} ${last.trim()}`.trim();

/** First name only, e.g. for messages to customers */
export const firstNameOf = (p: { first_name?: string | null; name?: string | null } | null | undefined) =>
  p?.first_name?.trim() || splitName(p?.name).first;
