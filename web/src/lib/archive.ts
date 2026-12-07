// Deleting a customer / driver = hidden archive (migrations 0029, 0032), after two confirmations.
// Rides, payments, debts and reports stay; only the platform admin can see and restore.
import { supabase } from "../supabase";
import { money } from "./format";

export type ArchiveKind = "customer" | "driver";

/** Asks for confirmation (with what is left behind) and archives. Returns true when done. */
export async function archiveWithConfirm(kind: ArchiveKind, id: string, name: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("archive_preview", { p_kind: kind, p_id: id });
  if (error) return { ok: false, error: error.message.includes("archive_preview") ? "צריך להריץ את עדכון 0029 ב-Supabase" : error.message };
  const p = data as { future_rides: number; recurring: number; balance?: number; held?: number; app_users?: number };

  const lines = [`למחוק את ${name}?`,
    "הוא ייעלם מהרשימות ומבחירה בנסיעות. הנסיעות, התשלומים והדוחות הקודמים שלו נשמרים."];
  const warn: string[] = [];
  if (p.future_rides) warn.push(`יש לו ${p.future_rides} נסיעות עתידיות. הן נשארות ביומן${kind === "driver" ? ", כדאי להעביר אותן לנהג אחר" : ""}.`);
  if (p.recurring) warn.push(kind === "customer"
    ? `${p.recurring} נסיעות קבועות שלו יופסקו.`
    : `${p.recurring} נסיעות קבועות יישארו בלי נהג.`);
  if (kind === "customer" && p.balance && Number(p.balance) > 0) warn.push(`יש לו חוב פתוח של ${money(Number(p.balance))}.`);
  if (kind === "driver" && p.held && Number(p.held) > 0) warn.push(`אצלו ${money(Number(p.held))} שגבה מלקוחות ועוד לא הועברו.`);
  if (kind === "driver" && p.app_users) warn.push("הגישה שלו לאפליקציה תבוטל.");
  const msg = [...lines, ...(warn.length ? ["", "שימו לב:", ...warn.map((w) => `• ${w}`)] : [])].join("\n");
  if (!window.confirm(msg)) return { ok: false };
  if (!window.confirm(`אישור שני: ${name} יימחק ולא יופיע יותר במערכת. למחוק?`)) return { ok: false };

  const { error: e2 } = await supabase.rpc("archive_set", { p_kind: kind, p_id: id, p_archive: true });
  return e2 ? { ok: false, error: e2.message } : { ok: true };
}

export async function restoreFromArchive(kind: ArchiveKind, id: string) {
  const { error } = await supabase.rpc("archive_set", { p_kind: kind, p_id: id, p_archive: false });
  return error?.message ?? null;
}
