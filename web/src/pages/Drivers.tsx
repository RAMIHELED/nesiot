import { archiveWithConfirm, restoreFromArchive } from "../lib/archive";
import { joinName, splitName } from "../lib/names";
import { ReportVia } from "./Customers";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import VoiceButton from "../components/VoiceButton";
import { loadAbsences, rangeLabel, type Absence } from "../lib/absences";
import { addDays, today } from "../lib/format";
import { supabase } from "../supabase";
import { useCanEdit, useOrgId, useSession } from "../lib/session";
import { normalizeIlMobile } from "../lib/phone";
import type { Driver } from "../types";

type Draft = {
  first_name: string; last_name: string; phone: string; phone2: string; is_self: boolean; notes: string; seats: number; car_model: string; car_plate: string;
  email: string; report_via: "whatsapp" | "email";
  cost_type: "fixed" | "percent"; cost_value: string;
};

const SEAT_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 20];

const toDraft = (d?: Driver): Draft => ({
  first_name: d?.first_name ?? splitName(d?.name).first,
  last_name: d?.last_name ?? splitName(d?.name).last,
  phone: d?.phone ?? "",
  phone2: d?.phone2 ?? "",
  is_self: d?.is_self ?? false,
  notes: d?.notes ?? "",
  seats: d?.seats ?? 5,
  car_model: d?.car_model ?? "",
  car_plate: d?.car_plate ?? "",
  email: d?.email ?? "",
  report_via: d?.report_via ?? "whatsapp",
  cost_type: d?.cost_percent != null ? "percent" : "fixed",
  cost_value: d?.cost_percent != null ? String(d.cost_percent) : d?.default_cost != null ? String(d.default_cost) : "",
});

// Returns the row to save, or an error message
const toRow = (d: Draft) => {
  const phone = normalizeIlMobile(d.phone);
  if (!phone) return { row: null, error: "מספר הטלפון לא תקין. צריך מספר נייד ישראלי, לדוגמה 050-1234567." };
  const cost = d.cost_value.trim() ? Number(d.cost_value) : null;
  if (cost != null && (!(cost >= 0) || (d.cost_type === "percent" && (cost <= 0 || cost > 100))))
    return { row: null, error: d.cost_type === "percent" ? "האחוז לנהג צריך להיות בין 1 ל-100" : "המחיר לנהג לא תקין" };
  return {
    error: null,
    row: {
      name: joinName(d.first_name, d.last_name),
      first_name: d.first_name.trim(),
      last_name: d.last_name.trim() || null,
      phone,
      phone2: d.phone2.trim() || null,
      is_self: d.is_self,
      notes: d.notes.trim() || null,
      seats: d.seats,
      car_model: d.car_model.trim() || null,
      car_plate: d.car_plate.trim() || null,
      email: d.email.trim() || null,
      report_via: d.report_via === "email" && d.email.trim() ? "email" : "whatsapp",
      default_cost: d.is_self || d.cost_type !== "fixed" ? null : cost,
      cost_percent: d.is_self || d.cost_type !== "percent" ? null : cost,
    },
  };
};

export default function Drivers() {
  const orgId = useOrgId();
  const canEdit = useCanEdit();
  const { org, isAdmin } = useSession();
  const isOwner = org?.role === "owner";
  // Drivers who can log in to the app (owner only)
  const [appUsers, setAppUsers] = useState<Map<string, { user_id: string; email: string | null }>>(new Map());
  const [inviteFor, setInviteFor] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);

  const loadAppUsers = () => {
    if (!isOwner) return;
    supabase.from("memberships").select("user_id, email, driver_id").eq("org_id", orgId).eq("role", "driver")
      .then(({ data }) => setAppUsers(new Map((data ?? []).map((m) => [m.driver_id as string, { user_id: m.user_id, email: m.email }]))));
  };

  const inviteDriver = async (d: Driver) => {
    setInviteMsg(null);
    const { data, error } = await supabase.functions.invoke("invite-user", {
      body: { email: inviteEmail, org_id: orgId, role: "driver", driver_id: d.id },
    });
    if (error || !data?.ok) return setInviteMsg("ההזמנה נכשלה. בדקו את המייל.");
    setInviteMsg(`${d.name} יכול להיכנס עכשיו עם ${inviteEmail}. שלחו לו את כתובת האתר.`);
    setInviteFor(null);
    setInviteEmail("");
    loadAppUsers();
  };

  const revokeDriver = async (d: Driver) => {
    const u = appUsers.get(d.id);
    if (!u || !window.confirm(`לבטל את הגישה של ${d.name} לאפליקציה?`)) return;
    await supabase.from("memberships").delete().eq("org_id", orgId).eq("user_id", u.user_id);
    loadAppUsers();
  };
  const [allList, setList] = useState<Driver[]>([]);
  const list = useMemo(() => allList.filter((d) => !d.archived_at), [allList]);
  const archived = useMemo(() => allList.filter((d) => d.archived_at), [allList]);
  const [showArchived, setShowArchived] = useState(false);
  const [newDraft, setNewDraft] = useState<Draft>(toDraft());
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(toDraft());
  const [error, setError] = useState<string | null>(null);
  const [absences, setAbsences] = useState<Absence[]>([]);

  const load = () =>
    supabase.from("drivers").select("*").eq("org_id", orgId)
      .order("is_self", { ascending: false }).order("name")
      .then(({ data }) => setList((data ?? []) as Driver[]));

  // Current and future vacations (up to a year ahead)
  const loadAbs = () => loadAbsences(orgId, today(), addDays(today(), 365)).then(setAbsences);

  useEffect(() => {
    load();
    loadAbs();
    loadAppUsers();
  }, [orgId]);

  const vacationsOf = (driverId: string) => absences.filter((a) => a.driver_id === driverId);
  const allDrivers = absences.filter((a) => a.driver_id === null);
  const isNow = (a: Absence) => a.start_date <= today() && today() <= a.end_date;

  const selfTaken = (exceptId?: string) => allList.some((d) => d.is_self && d.id !== exceptId);

  // Voice / pasted text → fields of the new driver
  const [voiceText, setVoiceText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  const baseTextRef = useRef("");
  const joinText = (base: string, add: string) => (base ? `${base}\n${add}` : add);

  const parseDriver = async (textOverride?: string) => {
    const text = (textOverride ?? voiceText).trim();
    if (!text) return;
    setParsing(true);
    setError(null);
    const { data, error } = await supabase.functions.invoke("parse-driver", { body: { text, org_id: orgId } });
    setParsing(false);
    if (error || !data?.driver) {
      setError("הפענוח נכשל. אפשר למלא ידנית.");
      return;
    }
    const p = data.driver as { name: string | null; phone: string | null; phone2?: string | null; seats: number | null; car_model: string | null; notes: string | null; missing?: string[] };
    setNewDraft((d) => ({
      ...d,
      ...(p.name?.trim() ? { first_name: splitName(p.name).first, last_name: splitName(p.name).last } : {}),
      phone: p.phone ? normalizeIlMobile(p.phone) ?? p.phone : d.phone,
      phone2: p.phone2?.trim() || d.phone2,
      seats: p.seats && p.seats > 0 && p.seats <= 60 ? p.seats : d.seats,
      car_model: p.car_model ?? d.car_model,
      notes: p.notes ?? d.notes,
    }));
    setMissing(p.missing ?? []);
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const r = toRow(newDraft);
    if (!r.row) return setError(r.error ?? "שגיאה");
    const { error } = await supabase.from("drivers").insert({ org_id: orgId, ...r.row });
    if (error) return setError(error.message);
    setNewDraft(toDraft());
    setVoiceText("");
    setMissing([]);
    setError(null);
    load();
  };

  const startEdit = (d: Driver) => {
    setEditId(d.id);
    setEdit(toDraft(d));
    setError(null);
  };

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault();
    const r = toRow(edit);
    if (!r.row) return setError(r.error ?? "שגיאה");
    const { error } = await supabase.from("drivers").update(r.row).eq("id", editId);
    if (error) return setError(error.message);
    setEditId(null);
    load();
  };

  const toggleActive = async (d: Driver) => {
    await supabase.from("drivers").update({ active: !d.active }).eq("id", d.id);
    load();
  };

  const remove = async (d: Driver) => {
    // Always the hidden archive: history, payments and reports stay correct
    const r = await archiveWithConfirm("driver", d.id, d.name);
    if (r.error) return setError(r.error);
    if (r.ok) { setEditId(null); load(); }
  };

  return (
    <div className="stack">
      <div className="row between">
        <h2>נהגים וקבלני משנה</h2>
        <div className="row">
          {canEdit && <Link to="/import" className="btn small">📥 מאקסל</Link>}
          <Link to="/vacations" className="btn">🏖 חופשות</Link>
        </div>
      </div>
      {allDrivers.length > 0 && (
        <div className="alert small">
          🏖 חופשה לכל הנהגים: {allDrivers.map((a) => `${rangeLabel(a)}${a.note ? ` (${a.note})` : ""}`).join(" · ")}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {inviteMsg && <p className="small">{inviteMsg}</p>}

      <ul className="cards">
        {list.map((d) =>
          editId === d.id ? (
            <li key={d.id}>
              <form onSubmit={saveEdit} className="panel stack">
                <fieldset disabled={!canEdit} className="plain stack"><DriverFields d={edit} set={setEdit} canBeSelf={!selfTaken(d.id)} /></fieldset>
                <div className="row">
                  {canEdit && <button className="btn primary">שמירה</button>}
                  <button type="button" className="btn" onClick={() => setEditId(null)}>{canEdit ? "ביטול" : "סגירה"}</button>
                  {canEdit && <button type="button" className="btn danger" onClick={() => remove(d)}>מחיקה</button>}
                </div>
              </form>
            </li>
          ) : (
            <li key={d.id} className={`card clickable ${d.active ? "" : "dim"}`} onClick={() => startEdit(d)}>
              <div className="row between">
                <strong>{d.name}{d.is_self ? " (אני)" : ""}{d.active ? "" : " · מושבת"}</strong>
                {canEdit && <button className="btn link small" onClick={(e) => { e.stopPropagation(); toggleActive(d); }}>
                  {d.active ? "השבתה" : "הפעלה"}
                </button>}
              </div>
              <span className="small muted">
                {d.phone && <span dir="ltr">{d.phone}</span>}{d.phone2 && <>, <span dir="ltr">{d.phone2}</span></>}
                {` · ${d.seats} מקומות`}
                {d.car_model ? ` · ${d.car_model}` : ""}
                {d.car_plate ? <> · <bdi dir="ltr">{d.car_plate}</bdi></> : ""}
              </span>
              {d.notes && <span className="small muted">{d.notes}</span>}
              <div className="vac-row" onClick={(e) => e.stopPropagation()}>
                {vacationsOf(d.id).map((a) => (
                  <span key={a.id} className={`vac-chip ${isNow(a) ? "now" : ""}`}>
                    🏖 {isNow(a) ? "עכשיו · " : ""}{rangeLabel(a)}{a.note ? ` · ${a.note}` : ""}
                  </span>
                ))}
                {canEdit && <Link to={`/vacations?driver=${d.id}`} className="vac-add">+ חופשה</Link>}
              </div>
              {isOwner && !d.is_self && (
                <div className="vac-row small" onClick={(e) => e.stopPropagation()}>
                  {appUsers.has(d.id) ? (
                    <>
                      <span className="app-on">📱 באפליקציה · <span dir="ltr">{appUsers.get(d.id)!.email}</span></span>
                      <button type="button" className="btn link small" onClick={() => revokeDriver(d)}>ביטול גישה</button>
                    </>
                  ) : inviteFor === d.id ? (
                    <>
                      <input type="email" dir="ltr" className="inline-input" placeholder="email@example.com"
                        value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                      <button type="button" className="btn small primary" disabled={!inviteEmail.includes("@")} onClick={() => inviteDriver(d)}>הזמנה</button>
                      <button type="button" className="btn link small" onClick={() => setInviteFor(null)}>ביטול</button>
                    </>
                  ) : (
                    <button type="button" className="btn link small" onClick={() => { setInviteFor(d.id); setInviteEmail(""); }}>📱 הזמנה לאפליקציה</button>
                  )}
                </div>
              )}
            </li>
          ),
        )}
      </ul>
      <p className="small muted">לחיצה על נהג פותחת עריכה. נהג מושבת לא מופיע בבחירת נהג לנסיעה.</p>
      {isAdmin && archived.length > 0 && ( /* deleted drivers: platform admin only */
        <div className="stack">
          <button type="button" className="btn link small" onClick={() => setShowArchived(!showArchived)}>
            🗄 נמחקו ({archived.length}) · רק לאדמין {showArchived ? "▲" : "▼"}
          </button>
          {showArchived && (
            <ul className="cards">
              {archived.map((d) => (
                <li key={d.id} className="card dim row between">
                  <span>{d.name} <bdi dir="ltr" className="small muted">{d.phone}</bdi></span>
                  {canEdit && <button className="btn small" onClick={async () => {
                    const e = await restoreFromArchive("driver", d.id);
                    if (e) setError(e); else load();
                  }}>↩ שחזור</button>}
                </li>
              ))}
            </ul>
          )}
          {showArchived && <span className="small muted">נהג משוחזר חוזר כפעיל. גישה לאפליקציה צריך לשלוח לו מחדש.</span>}
        </div>
      )}

      {canEdit && <form onSubmit={add} className="panel stack">
        <strong>נהג חדש</strong>
        <label>
          אפשר להקליט או להדביק, לדוגמה: "משה כהן, 050-1234567, טויוטה סיינה, 7 מקומות"
          <textarea rows={2} value={voiceText} onChange={(e) => setVoiceText(e.target.value)} />
        </label>
        <div className="row">
          <VoiceButton
            label={voiceText.trim() ? "🎤 הוספה בהקלטה" : "🎤 הקלטה"}
            onStart={() => { baseTextRef.current = voiceText.trim(); }}
            onText={(t) => setVoiceText(joinText(baseTextRef.current, t))}
            onEnd={(t) => parseDriver(joinText(baseTextRef.current, t))}
          />
          <button type="button" className="btn primary" onClick={() => parseDriver()} disabled={parsing || !voiceText.trim()}>
            {parsing ? "מפענח…" : "✨ מלא אוטומטית"}
          </button>
          {voiceText.trim() && (
            <button type="button" className="btn link small" onClick={() => { setVoiceText(""); setMissing([]); }}>ניקוי</button>
          )}
        </div>
        {missing.length > 0 && (
          <div className="alert">
            חסר: {missing.join(", ")}
            <div className="small">לחצו "הוספה בהקלטה" ואמרו רק את מה שחסר.</div>
          </div>
        )}
        <DriverFields d={newDraft} set={setNewDraft} canBeSelf={!selfTaken()} />
        <button className="btn primary">הוספה</button>
      </form>}
    </div>
  );
}

function DriverFields({ d, set, canBeSelf }: { d: Draft; set: (d: Draft) => void; canBeSelf: boolean }) {
  return (
    <>
      <div className="row">
        <input required placeholder="שם פרטי" value={d.first_name} onChange={(e) => set({ ...d, first_name: e.target.value })} />
        <input placeholder="שם משפחה" value={d.last_name} onChange={(e) => set({ ...d, last_name: e.target.value })} />
      </div>
      <div className="row">
        <input required placeholder="טלפון" title="נייד, חובה (לשליחה בוואטסאפ)" dir="ltr" inputMode="tel" type="tel"
          value={d.phone} onChange={(e) => set({ ...d, phone: e.target.value })} />
        <input placeholder="טלפון נוסף" dir="ltr" inputMode="tel" type="tel"
          value={d.phone2} onChange={(e) => set({ ...d, phone2: e.target.value })} />
      </div>
      {d.phone.trim() !== "" && !normalizeIlMobile(d.phone) && (
        <span className="small error">מספר נייד לא תקין (לדוגמה 050-1234567)</span>
      )}
      <div className="row">
        <label>
          מקומות ברכב
          <select value={d.seats} onChange={(e) => set({ ...d, seats: Number(e.target.value) })}>
            {[...new Set([...SEAT_OPTIONS, d.seats])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label>
          דגם רכב (לא חובה)
          <input placeholder="לדוגמה: טויוטה קורולה" value={d.car_model} onChange={(e) => set({ ...d, car_model: e.target.value })} />
        </label>
      </div>
      <label>
        מספר רכב (לא חובה, נשלח ללקוח)
        <input placeholder="לדוגמה: 12-345-67" dir="ltr" value={d.car_plate} onChange={(e) => set({ ...d, car_plate: e.target.value })} />
      </label>
      <input placeholder="הערות" value={d.notes} onChange={(e) => set({ ...d, notes: e.target.value })} />
      {!d.is_self && (
        <>
          <div className="row">
            <label>
              תעריף בסיסי לנהג (לא חובה)
              <select value={d.cost_type} onChange={(e) => set({ ...d, cost_type: e.target.value as Draft["cost_type"] })}>
                <option value="fixed">סכום קבוע לכל נסיעה ₪</option>
                <option value="percent">אחוז ממחיר הנסיעה %</option>
              </select>
            </label>
            <label>
              {d.cost_type === "percent" ? "אחוז" : "סכום"}
              <input inputMode="decimal" placeholder={d.cost_type === "percent" ? "לדוגמה 80" : "₪"} value={d.cost_value}
                onChange={(e) => set({ ...d, cost_value: e.target.value })} />
            </label>
          </div>
          <span className="small muted">נכנס אוטומטית לעלות הקבלן כשבוחרים את הנהג בנסיעה. אפשר לשנות בכל נסיעה.</span>
          <input placeholder="מייל (לדוח החודשי, לא חובה)" dir="ltr" type="email" value={d.email} onChange={(e) => set({ ...d, email: e.target.value })} />
          <ReportVia value={d.report_via} email={d.email} onChange={(v) => set({ ...d, report_via: v })} />
        </>
      )}
      {(canBeSelf || d.is_self) && (
        <label className="row check">
          <input type="checkbox" checked={d.is_self} onChange={(e) => set({ ...d, is_self: e.target.checked })} />
          זה אני (בעל העסק)
        </label>
      )}
    </>
  );
}
