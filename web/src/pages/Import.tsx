// Import drivers, customers and the price list from Excel.
// Step 1: download the template. Step 2: pick the file, see what will happen. Step 3: import.
import { useState, type ChangeEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { supabase } from "../supabase";
import { useCanEdit, useOrgId } from "../lib/session";
import {
  filled, norm, planCustomers, planDrivers, planPrices, sheetKind,
  type Existing, type Plan, type Planned,
} from "../lib/importExcel";

const ACTION: Record<string, string> = { add: "חדש", update: "עדכון", skip: "דילוג", error: "שגיאה" };
const SECTIONS = [
  { key: "drivers", title: "נהגים", icon: "🚗" },
  { key: "customers", title: "לקוחות", icon: "👤" },
  { key: "prices", title: "מחירון", icon: "💰" },
] as const;

function count(list: { action: string }[], a: string) { return list.filter((p) => p.action === a).length; }

export default function Import() {
  const orgId = useOrgId();
  const canEdit = useCanEdit();
  const [fileName, setFileName] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  if (!canEdit) return <Navigate to="/" replace />;

  const existing = async (): Promise<Existing> => {
    const [d, c, p] = await Promise.all([
      supabase.from("drivers").select("id, name, phone").eq("org_id", orgId),
      supabase.from("customers").select("id, name, phone").eq("org_id", orgId),
      supabase.from("price_list").select("id, customer_id, pickup, dropoff").eq("org_id", orgId),
    ]);
    const err = d.error ?? c.error ?? p.error;
    if (err) throw new Error(err.message);
    return { drivers: d.data ?? [], customers: c.data ?? [], prices: p.data ?? [] };
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setFileName(file.name); setPlan(null); setDone(null); setError(null); setBusy("קורא את הקובץ…");
    try {
      if (!/\.xlsx$/i.test(file.name)) throw new Error("צריך קובץ אקסל מסוג ‎.xlsx‎ (באקסל: שמירה בשם ← חוברת עבודה של Excel)");
      const { default: readXlsxFile, readSheetNames } = await import("read-excel-file");
      const names = await readSheetNames(file);
      const sheets: Record<string, unknown[][]> = {};
      const found: string[] = [];
      for (const name of names) {
        let rows: unknown[][];
        try {
          rows = (await readXlsxFile(file, { sheet: name })) as unknown[][];
        } catch {
          continue; // a sheet we cannot read (for example the instructions): skip it
        }
        if (rows.length === 0) continue;
        const kind = sheetKind(name, rows[0] as never);
        if (kind && !sheets[kind]) { sheets[kind] = rows; found.push(name); }
      }
      if (found.length === 0) throw new Error("לא מצאתי בקובץ לשונית של נהגים, לקוחות או מחירון. כדאי להשתמש בקובץ הדוגמה.");
      const ex = await existing();
      const customers = planCustomers((sheets.customers ?? []) as never, ex.customers);
      // Price rows may name customers that exist already or that this file adds
      const names2 = new Map<string, string | "new">(ex.customers.map((c) => [norm(c.name), c.id]));
      customers.filter((c) => c.action === "add").forEach((c) => names2.set(norm(c.row.name), "new"));
      setPlan({
        drivers: planDrivers((sheets.drivers ?? []) as never, ex.drivers),
        customers,
        prices: planPrices((sheets.prices ?? []) as never, ex.prices, names2),
        sheets: found,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const run = async () => {
    if (!plan) return;
    const report: string[] = [];
    const fail = (what: string, msg: string) => report.push(`⚠️ ${what}: ${msg}`);
    try {
      // 1. Customers first: the price list may point to new customers
      setBusy("טוען לקוחות…");
      const newCustomers = new Map<string, string>();
      const cAdd = plan.customers.filter((p) => p.action === "add");
      if (cAdd.length) {
        const { data, error } = await supabase.from("customers")
          .insert(cAdd.map((p) => ({ org_id: orgId, kind: "private", ...filled(p.row) })))
          .select("id, name");
        if (error) fail("לקוחות", error.message);
        (data ?? []).forEach((c) => newCustomers.set(norm(c.name), c.id));
      }
      let cUpd = 0;
      for (const p of plan.customers.filter((p) => p.action === "update")) {
        const { error } = await supabase.from("customers").update(filled(p.row)).eq("id", p.id!);
        if (error) fail(p.label, error.message); else cUpd++;
      }
      if (plan.customers.length) report.push(`👤 לקוחות: ${newCustomers.size} נוספו, ${cUpd} עודכנו`);

      // 2. Drivers
      setBusy("טוען נהגים…");
      const dAdd = plan.drivers.filter((p) => p.action === "add");
      let dAdded = 0;
      if (dAdd.length) {
        const { data, error } = await supabase.from("drivers")
          .insert(dAdd.map((p) => ({ org_id: orgId, ...filled(p.row) }))).select("id");
        if (error) fail("נהגים", error.message);
        dAdded = data?.length ?? 0;
      }
      let dUpd = 0;
      for (const p of plan.drivers.filter((p) => p.action === "update")) {
        const { error } = await supabase.from("drivers").update(filled(p.row)).eq("id", p.id!);
        if (error) fail(p.label, error.message); else dUpd++;
      }
      if (plan.drivers.length) report.push(`🚗 נהגים: ${dAdded} נוספו, ${dUpd} עודכנו`);

      // 3. Price list
      setBusy("טוען מחירון…");
      const priceRow = (p: Planned<(typeof plan.prices)[number]["row"]>) => {
        const { customer, customer_id, ...rest } = p.row;
        const cid = customer ? (customer_id ?? newCustomers.get(norm(customer)) ?? null) : null;
        return { customer_id: cid, ...rest };
      };
      const pAdd = plan.prices.filter((p) => p.action === "add");
      const missing = pAdd.filter((p) => p.row.customer && priceRow(p).customer_id === null);
      missing.forEach((p) => fail(p.label, "הלקוח לא נוצר"));
      let pAdded = 0;
      const toInsert = pAdd.filter((p) => !missing.includes(p));
      if (toInsert.length) {
        const { data, error } = await supabase.from("price_list")
          .insert(toInsert.map((p) => ({ org_id: orgId, ...priceRow(p) }))).select("id");
        if (error) fail("מחירון", error.message.includes("price_list_route_uq") ? "מסלול כפול" : error.message);
        pAdded = data?.length ?? 0;
      }
      let pUpd = 0;
      for (const p of plan.prices.filter((p) => p.action === "update")) {
        const { price, driver_cost } = p.row;
        const { error } = await supabase.from("price_list")
          .update(filled({ price: price ?? undefined, driver_cost: driver_cost ?? undefined })).eq("id", p.id!);
        if (error) fail(p.label, error.message); else pUpd++;
      }
      if (plan.prices.length) report.push(`💰 מחירון: ${pAdded} מסלולים נוספו, ${pUpd} עודכנו`);

      setDone(report);
      setPlan(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const total = plan ? SECTIONS.reduce((s, x) => s + count(plan[x.key], "add") + count(plan[x.key], "update"), 0) : 0;

  return (
    <div className="stack">
      <Link to="/settings" className="small">→ הגדרות</Link>
      <h2>ייבוא מאקסל</h2>

      <div className="panel stack">
        <strong>1. קובץ הדוגמה</strong>
        <span className="small">לשוניות לנהגים, ללקוחות ולמחירון, עם הסבר בלשונית "הוראות". ממלאים רק מה שצריך.</span>
        <a className="btn" href="/templates/import.xlsx" download="קובץ ייבוא - נסיעות.xlsx">⬇️ הורדת קובץ הדוגמה</a>
      </div>

      <div className="panel stack">
        <strong>2. בחירת הקובץ המלא</strong>
        <label className="btn primary" style={{ textAlign: "center", color: "#fff" }}>
          📂 בחירת קובץ אקסל
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={onFile} disabled={!!busy} />
        </label>
        {fileName && <span className="small muted" dir="auto">{fileName}</span>}
        <span className="small muted">שום דבר לא נשמר בשלב הזה. קודם מוצגת בדיקה.</span>
      </div>

      {busy && <p className="muted">{busy}</p>}
      {error && <p className="error">{error}</p>}

      {plan && (
        <div className="panel stack">
          <strong>3. בדיקה לפני טעינה</strong>
          {SECTIONS.map(({ key, title, icon }) => {
            const list = plan[key] as Planned<unknown>[];
            if (list.length === 0) return null;
            const problems = list.filter((p) => p.action === "error" || p.action === "skip");
            return (
              <div key={key} className="stack small attention-row">
                <div className="row between">
                  <strong>{icon} {title}</strong>
                  <button className="btn link small" onClick={() => setOpen(open === key ? null : key)}>
                    {open === key ? "הסתרת הפירוט" : "פירוט"}
                  </button>
                </div>
                <span>
                  {count(list, "add")} חדשים · {count(list, "update")} עדכונים
                  {count(list, "error") > 0 && <strong className="debt-text"> · {count(list, "error")} שגיאות</strong>}
                  {count(list, "skip") > 0 && ` · ${count(list, "skip")} כפולים`}
                </span>
                {(open === key ? list : problems).map((p) => (
                  <div key={p.line} className={p.action === "error" ? "debt-text" : ""}>
                    שורה {p.line} · <span dir="auto">{p.label}</span> · {ACTION[p.action]}{p.reason ? `: ${p.reason}` : ""}
                  </div>
                ))}
              </div>
            );
          })}
          {total === 0 ? <span className="small">אין מה לטעון. תקנו את השגיאות בקובץ ובחרו אותו שוב.</span> : (
            <>
              <button className="btn primary big" disabled={!!busy} onClick={run}>טעינת {total} שורות</button>
              <span className="small muted">שורות עם שגיאה לא נטענות. אפשר לתקן אותן בקובץ ולטעון שוב, בלי כפילויות.</span>
            </>
          )}
        </div>
      )}

      {done && (
        <div className="panel stack">
          <strong>✓ הטעינה הסתיימה</strong>
          {done.map((l, i) => <span key={i} className="small">{l}</span>)}
          <div className="row">
            <Link className="btn small" to="/drivers">לנהגים</Link>
            <Link className="btn small" to="/customers">ללקוחות</Link>
            <Link className="btn small" to="/prices">למחירון</Link>
          </div>
        </div>
      )}
    </div>
  );
}
