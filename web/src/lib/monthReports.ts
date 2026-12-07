// Monthly reports as Excel files (right-to-left): one per customer, one per driver.
// On a phone the file opens the share sheet (WhatsApp, mail…); on a computer it is downloaded.
import type { Cell, Row } from "write-excel-file";
import { supabase } from "../supabase";
import { toWaPhone, waSafe } from "./whatsapp";

export type VatMode = "excluded" | "included" | "exempt";
type R = {
  ride_date: string; ride_time: string | null; pickup: string | null; dropoff: string | null;
  flight_number: string | null; notes: string | null; price: number | null; driver_cost: number | null;
  passenger_name?: string | null;
  customer?: { name: string; kind?: string | null } | null;
};

const MONEY = "#,##0.00";
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const hm = (t: string | null) => (t ? t.slice(0, 5) : "");
const r2 = (n: number) => Math.round(n * 100) / 100;
export const monthTitle = (month: string) =>
  new Date(`${month}-01T12:00:00`).toLocaleDateString("he-IL", { month: "long", year: "numeric" });
const sortRides = <T extends R>(list: T[]) =>
  [...list].sort((a, b) => (a.ride_date + (a.ride_time ?? "")).localeCompare(b.ride_date + (b.ride_time ?? "")));

/** Before VAT / VAT / total for one price, by how the business enters prices */
export function vatSplit(price: number | null, mode: VatMode, rate: number) {
  if (price == null) return { before: null, vat: null, total: null };
  if (mode === "exempt") return { before: price, vat: 0, total: price };
  if (mode === "included") {
    const before = r2(price / (1 + rate / 100));
    return { before, vat: r2(price - before), total: price };
  }
  const vat = r2(price * (rate / 100));
  return { before: price, vat, total: r2(price + vat) };
}

const txt = (value: string | null | undefined, extra: Partial<Exclude<Cell, null | undefined>> = {}): Cell =>
  ({ value: value ?? "", wrap: true, alignVertical: "top", ...extra }) as Cell;
const num = (value: number | null | undefined, extra: Partial<Exclude<Cell, null | undefined>> = {}): Cell =>
  (value == null ? txt("") : ({ value, type: Number, format: MONEY, alignVertical: "top", ...extra })) as Cell;
const head = (labels: string[]): Row =>
  labels.map((l) => ({ value: l, fontWeight: "bold", backgroundColor: "#E7EEFC", borderColor: "#B8C4D6", wrap: true, alignVertical: "center" }) as Cell);
const titleRows = (business: string, line: string, cols: number): Row[] => [
  [{ value: business, fontWeight: "bold", fontSize: 14, span: cols } as Cell, ...Array(cols - 1).fill(null)],
  [{ value: line, fontWeight: "bold", span: cols } as Cell, ...Array(cols - 1).fill(null)],
  [],
];

async function toBlob(rows: Row[], widths: number[], sheet: string): Promise<Blob> {
  const { default: writeXlsxFile } = await import("write-excel-file");
  return writeXlsxFile(rows as never, {
    columns: widths.map((width) => ({ width })),
    rightToLeft: true, orientation: "landscape", fontFamily: "Arial", fontSize: 11, sheet: sheet.slice(0, 31),
  } as never) as unknown as Promise<Blob>;
}

/** הטבלה של הלקוח: תאריך, שעה, מוצא, יעד, שם הנוסע, מספר טיסה, הערות, מחיר לפני מע״מ, מע״מ, מחיר כולל מע״מ */
export async function customerReport(o: {
  business: string; customer: string; month: string; rides: R[]; vatMode: VatMode; vatRate: number;
}): Promise<{ blob: Blob; fileName: string }> {
  const cols = ["תאריך", "שעה", "מוצא", "יעד", "שם הנוסע", "מספר טיסה", "הערות", "מחיר לפני מע״מ", "מע״מ", "מחיר כולל מע״מ"];
  const rows: Row[] = [...titleRows(o.business, `דוח נסיעות חודשי – ${o.customer} – ${monthTitle(o.month)}`, cols.length), head(cols)];
  let sb = 0, sv = 0, st = 0;
  for (const r of sortRides(o.rides)) {
    const v = vatSplit(r.price, o.vatMode, o.vatRate);
    sb += v.before ?? 0; sv += v.vat ?? 0; st += v.total ?? 0;
    const passenger = r.passenger_name || (r.customer?.kind !== "company" ? r.customer?.name : "") || "";
    rows.push([txt(dmy(r.ride_date)), txt(hm(r.ride_time)), txt(r.pickup), txt(r.dropoff), txt(passenger),
      txt(r.flight_number), txt(r.notes), num(v.before), num(v.vat), num(v.total)]);
  }
  const b = { fontWeight: "bold", backgroundColor: "#F4F6FA" } as const;
  rows.push([txt(`סה״כ ${o.rides.length} נסיעות`, { ...b, wrap: false }), txt("", b), txt("", b), txt("", b), txt("", b), txt("", b), txt("", b),
    num(r2(sb), b), num(r2(sv), b), num(r2(st), b)]);
  if (o.vatMode === "exempt") rows.push([], [txt("עוסק פטור – ללא מע״מ")]);
  else rows.push([], [txt(`מע״מ ${o.vatRate}%`)]);
  const blob = await toBlob(rows, [12, 8, 26, 26, 18, 12, 26, 15, 11, 15], o.customer);
  return { blob, fileName: `דוח נסיעות ${o.customer} ${o.month}.xlsx` };
}

/** טבלת הנהגים: שם הנהג, תאריך, שעה מתוכנת, מוצא, יעד, ספק, הערות, מחיר */
export async function driverReport(o: {
  business: string; driver: string; month: string; rides: R[]; held?: number;
}): Promise<{ blob: Blob; fileName: string }> {
  const cols = ["שם הנהג", "תאריך", "שעה מתוכנת", "מוצא", "יעד", "ספק", "הערות", "מחיר"];
  const rows: Row[] = [...titleRows(o.business, `ריכוז נסיעות חודשי – ${o.driver} – ${monthTitle(o.month)}`, cols.length), head(cols)];
  let total = 0;
  for (const r of sortRides(o.rides)) {
    total += r.driver_cost ?? 0;
    rows.push([txt(o.driver), txt(dmy(r.ride_date)), txt(hm(r.ride_time)), txt(r.pickup), txt(r.dropoff),
      txt(r.customer?.name ?? ""), txt(r.notes), num(r.driver_cost)]);
  }
  const b = { fontWeight: "bold", backgroundColor: "#F4F6FA" } as const;
  rows.push([txt(`סה״כ ${o.rides.length} נסיעות`, { ...b, wrap: false }), txt("", b), txt("", b), txt("", b), txt("", b), txt("", b), txt("", b), num(r2(total), b)]);
  if (o.held && o.held > 0) {
    rows.push([txt("גבית מלקוחות (אצלך)"), null, null, null, null, null, null, num(r2(o.held))]);
    const net = r2(total - o.held);
    rows.push([txt(net >= 0 ? "נטו לתשלום לך" : "נטו להעביר לעסק", { fontWeight: "bold" }), null, null, null, null, null, null,
      num(Math.abs(net), { fontWeight: "bold" })]);
  }
  const missing = o.rides.filter((r) => r.driver_cost == null).length;
  if (missing) rows.push([], [txt(`ב-${missing} נסיעות חסר מחיר לנהג`)]);
  const blob = await toBlob(rows, [14, 12, 10, 26, 26, 20, 26, 12], o.driver);
  return { blob, fileName: `ריכוז נסיעות ${o.driver} ${o.month}.xlsx` };
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const isPhone = () => !!window.matchMedia?.("(pointer: coarse)").matches;

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Phone: share sheet (WhatsApp etc.). Computer: download. */
export async function deliverFile(blob: Blob, fileName: string, title: string, text?: string) {
  const file = new File([blob], fileName, { type: XLSX });
  if (isPhone() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title, text }); return "shared" as const; }
    catch (e) { if ((e as Error).name === "AbortError") return "cancelled" as const; }
  }
  download(blob, fileName);
  return "downloaded" as const;
}

/**
 * WhatsApp: a link can't carry a file, so on a phone we open the share sheet with the file
 * (pick WhatsApp and the contact); on a computer the file is downloaded and the contact's
 * WhatsApp chat opens with a message, ready to drag the file in.
 */
export async function sendByWhatsApp(blob: Blob, fileName: string, title: string, phone: string | null, text: string) {
  const how = await deliverFile(blob, fileName, title, text);
  if (how === "downloaded") {
    const p = toWaPhone(phone);
    const msg = waSafe(`${text}\n(הקובץ ${fileName} מצורף)`);
    window.open(p ? `https://wa.me/${p}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank");
  }
  return how;
}

const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/**
 * Email: sent by the server with the file attached. If the server has no email set up yet,
 * the file is downloaded and the mail app opens addressed to the recipient.
 */
export async function sendByEmail(o: {
  orgId: string; kind: "customer" | "driver"; id: string; email: string; blob: Blob; fileName: string; subject: string;
}): Promise<{ ok: true; to: string } | { ok: false; fallback: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.functions.invoke("send-report", {
    body: { org_id: o.orgId, kind: o.kind, id: o.id, file_base64: await toBase64(o.blob), file_name: o.fileName, subject: o.subject },
  });
  if (!error) return { ok: true, to: (data as { to: string }).to };
  let code = error.message;
  try { code = ((await (error as { context?: Response }).context?.json()) as { error?: string })?.error ?? code; } catch { /* keep */ }
  if (code === "email_not_configured" || /not found|404|Failed to send/i.test(code)) {
    download(o.blob, o.fileName);
    window.location.href = `mailto:${encodeURIComponent(o.email)}?subject=${encodeURIComponent(o.subject)}&body=${encodeURIComponent(`שלום,\nמצורף ${o.subject}.\n(הקובץ ${o.fileName} ירד למחשב, יש לצרף אותו)`)}`;
    return { ok: false, fallback: true };
  }
  return { ok: false, error: code === "no_email" ? "אין כתובת מייל תקינה" : code === "send_failed" ? "שליחת המייל נכשלה" : code };
}
