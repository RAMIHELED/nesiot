// Excel import: read the template (drivers / customers / price list), check every row,
// and decide per row: add, update an existing one, or reject (with the reason).
// Columns are found by their header text, so the column order does not matter.
import { normalizeIlMobile } from "./phone";

type Cell = string | number | boolean | Date | null;
export type Action = "add" | "update" | "skip" | "error";
export type Planned<T> = { line: number; label: string; action: Action; reason?: string; row: T; id?: string };

export type DriverRow = { name: string; phone: string; active?: boolean; car_model?: string; car_plate?: string; seats?: number; notes?: string };
export type CustomerRow = { name: string; phone?: string; email?: string; kind?: "private" | "company"; notes?: string };
export type PriceRow = { customer?: string; customer_id?: string | null; pickup: string; dropoff: string; price?: number | null; driver_cost?: number | null };

export type Existing = {
  drivers: { id: string; name: string; phone: string | null }[];
  customers: { id: string; name: string; phone: string | null }[];
  prices: { id: string; customer_id: string | null; pickup: string; dropoff: string }[];
};

export type Plan = { drivers: Planned<DriverRow>[]; customers: Planned<CustomerRow>[]; prices: Planned<PriceRow>[]; sheets: string[] };

export const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const digits = (s: string) => s.replace(/\D/g, "");

/** Cell to text. Excel turns 0501234567 into the number 501234567: put the 0 back */
function text(v: Cell, phone = false): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && phone) {
    const s = String(Math.round(v));
    return s.length === 9 || s.length === 8 ? "0" + s : s;
  }
  return String(v).trim();
}
function number(v: Cell): number | null | "bad" {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v;
  const n = Number(String(v).replace(/[₪,\s]/g, ""));
  return Number.isFinite(n) ? n : "bad";
}
const yes = (s: string) => !/^(לא|no|n|0|false|לא פעיל)$/i.test(s.trim());

/** Header text -> field. The first matching field wins, so specific words come first. */
function columns(header: Cell[], fields: [string, string[]][]): Record<string, number> {
  const map: Record<string, number> = {};
  header.forEach((h, i) => {
    const t = norm(text(h)).replace(/\*/g, "").trim();
    if (!t) return;
    const f = fields.find(([key, words]) => map[key] === undefined && words.some((w) => t.includes(w)));
    if (f) map[f[0]] = i;
  });
  return map;
}

const DRIVER_FIELDS: [string, string[]][] = [
  ["car_plate", ["מספר רכב", "מספר רישוי", "לוחית", "plate"]],
  ["car_model", ["דגם", "סוג רכב", "model"]],
  ["seats", ["מקומות", "מושבים", "seats"]],
  ["active", ["פעיל", "active"]],
  ["notes", ["הערות", "notes"]],
  ["phone", ["טלפון", "נייד", "phone"]],
  ["name", ["שם", "name"]],
];
const CUSTOMER_FIELDS: [string, string[]][] = [
  ["email", ["מייל", "אימייל", "דוא", "email"]],
  ["kind", ["סוג", "kind", "type"]],
  ["notes", ["הערות", "notes"]],
  ["phone", ["טלפון", "נייד", "phone"]],
  ["name", ["שם", "name"]],
];
const PRICE_FIELDS: [string, string[]][] = [
  ["driver_cost", ["עלות", "קבלן", "cost"]],
  ["price", ["מחיר", "price"]],
  ["customer", ["לקוח", "customer"]],
  ["pickup", ["מאיפה", "מוצא", "איסוף", "from"]],
  ["dropoff", ["לאן", "יעד", "פיזור", "to"]],
];

const empty = (r: Cell[]) => r.every((c) => c == null || String(c).trim() === "");

export function planDrivers(rows: Cell[][], ex: Existing["drivers"]): Planned<DriverRow>[] {
  if (rows.length === 0) return [];
  const col = columns(rows[0], DRIVER_FIELDS);
  const byPhone = new Map(ex.filter((d) => d.phone).map((d) => [digits(d.phone!), d.id]));
  const byName = new Map(ex.map((d) => [norm(d.name), d.id]));
  const seen = new Set<string>();
  const get = (r: Cell[], k: string, phone = false) => (col[k] === undefined ? "" : text(r[col[k]], phone));
  const out: Planned<DriverRow>[] = [];
  rows.slice(1).forEach((r, i) => {
    if (empty(r)) return;
    const line = i + 2;
    const name = get(r, "name");
    const rawPhone = get(r, "phone", true);
    const phone = normalizeIlMobile(rawPhone);
    const seatsN = number(col.seats === undefined ? null : r[col.seats]);
    const row: DriverRow = {
      name, phone: phone ?? rawPhone,
      car_model: get(r, "car_model") || undefined,
      car_plate: get(r, "car_plate") || undefined,
      notes: get(r, "notes") || undefined,
      seats: typeof seatsN === "number" ? Math.round(seatsN) : undefined,
      active: get(r, "active") ? yes(get(r, "active")) : undefined,
    };
    const label = name || rawPhone || `שורה ${line}`;
    let reason: string | undefined;
    if (!name) reason = "חסר שם";
    else if (!rawPhone) reason = "חסר טלפון";
    else if (!phone) reason = `טלפון לא תקין (${rawPhone})`;
    else if (seatsN === "bad" || (typeof seatsN === "number" && (seatsN < 1 || seatsN > 60))) reason = "מספר מקומות לא תקין (1–60)";
    if (reason) return out.push({ line, label, action: "error", reason, row });
    const key = digits(phone!);
    if (seen.has(key)) return out.push({ line, label, action: "skip", reason: "מופיע פעמיים בקובץ", row });
    seen.add(key);
    const id = byPhone.get(key) ?? byName.get(norm(name));
    out.push({ line, label, action: id ? "update" : "add", id, row });
  });
  return out;
}

export function planCustomers(rows: Cell[][], ex: Existing["customers"]): Planned<CustomerRow>[] {
  if (rows.length === 0) return [];
  const col = columns(rows[0], CUSTOMER_FIELDS);
  const byPhone = new Map(ex.filter((c) => c.phone && digits(c.phone).length >= 9).map((c) => [digits(c.phone!), c.id]));
  const byName = new Map(ex.map((c) => [norm(c.name), c.id]));
  const seen = new Set<string>();
  const get = (r: Cell[], k: string, phone = false) => (col[k] === undefined ? "" : text(r[col[k]], phone));
  const out: Planned<CustomerRow>[] = [];
  rows.slice(1).forEach((r, i) => {
    if (empty(r)) return;
    const line = i + 2;
    const name = get(r, "name");
    const rawPhone = get(r, "phone", true);
    const email = get(r, "email");
    const kindText = get(r, "kind");
    const row: CustomerRow = {
      name,
      phone: rawPhone ? normalizeIlMobile(rawPhone) ?? rawPhone : undefined,
      email: email || undefined,
      kind: kindText ? (/חבר|עסק|company|business/i.test(kindText) ? "company" : "private") : undefined,
      notes: get(r, "notes") || undefined,
    };
    const label = name || `שורה ${line}`;
    let reason: string | undefined;
    if (!name) reason = "חסר שם";
    else if (rawPhone && digits(rawPhone).length < 9) reason = `טלפון לא תקין (${rawPhone})`;
    else if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) reason = `מייל לא תקין (${email})`;
    if (reason) return out.push({ line, label, action: "error", reason, row });
    const key = rawPhone ? "p" + digits(rawPhone) : "n" + norm(name);
    if (seen.has(key)) return out.push({ line, label, action: "skip", reason: "מופיע פעמיים בקובץ", row });
    seen.add(key);
    const id = (rawPhone ? byPhone.get(digits(rawPhone)) : undefined) ?? byName.get(norm(name));
    out.push({ line, label, action: id ? "update" : "add", id, row });
  });
  return out;
}

/** Customer names: existing ones plus the ones being added from the same file */
export function planPrices(rows: Cell[][], ex: Existing["prices"], customerNames: Map<string, string | "new">): Planned<PriceRow>[] {
  if (rows.length === 0) return [];
  const col = columns(rows[0], PRICE_FIELDS);
  const get = (r: Cell[], k: string) => (col[k] === undefined ? "" : text(r[col[k]]));
  const existing = new Map(ex.map((p) => [`${p.customer_id ?? ""}|${norm(p.pickup)}|${norm(p.dropoff)}`, p.id]));
  const seen = new Set<string>();
  const out: Planned<PriceRow>[] = [];
  rows.slice(1).forEach((r, i) => {
    if (empty(r)) return;
    const line = i + 2;
    const customer = get(r, "customer");
    const pickup = get(r, "pickup");
    const dropoff = get(r, "dropoff");
    const price = number(col.price === undefined ? null : r[col.price]);
    const cost = number(col.driver_cost === undefined ? null : r[col.driver_cost]);
    const cid = customer ? customerNames.get(norm(customer)) : null;
    const row: PriceRow = {
      customer: customer || undefined, customer_id: cid === "new" ? undefined : cid ?? null,
      pickup, dropoff, price: price === "bad" ? null : price, driver_cost: cost === "bad" ? null : cost,
    };
    const label = `${customer ? customer + ": " : ""}${pickup || "?"} ← ${dropoff || "?"}`;
    let reason: string | undefined;
    if (!pickup || !dropoff) reason = "חסר מאיפה או לאן";
    else if (customer && cid === undefined) reason = `הלקוח "${customer}" לא נמצא`;
    else if (price === "bad" || cost === "bad") reason = "מחיר לא תקין";
    if (reason) return out.push({ line, label, action: "error", reason, row });
    const key = `${customer ? norm(customer) : ""}|${norm(pickup)}|${norm(dropoff)}`;
    if (seen.has(key)) return out.push({ line, label, action: "skip", reason: "מופיע פעמיים בקובץ", row });
    seen.add(key);
    const id = cid === "new" ? undefined : existing.get(`${cid ?? ""}|${norm(pickup)}|${norm(dropoff)}`);
    out.push({ line, label, action: id ? "update" : "add", id, row });
  });
  return out;
}

/** Which sheet is which: by its name, or (one-sheet files) by its headers */
export function sheetKind(name: string, header: Cell[]): "drivers" | "customers" | "prices" | null {
  const n = norm(name);
  if (/נהג|driver/.test(n)) return "drivers";
  if (/לקוח|customer/.test(n)) return "customers";
  if (/מחיר|price/.test(n)) return "prices";
  const h = header.map((c) => norm(text(c))).join(" ");
  if (/מאיפה|מוצא|יעד|לאן/.test(h)) return "prices";
  if (/מספר רכב|דגם|מקומות/.test(h)) return "drivers";
  if (/שם/.test(h)) return "customers";
  return null;
}

/** Only the fields the file filled in, so an update never wipes existing data */
export function filled<T extends object>(row: T): Partial<T> {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined && v !== "")) as Partial<T>;
}
