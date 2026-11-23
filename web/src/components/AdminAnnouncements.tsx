// Admin: write a message that pops up for the businesses' users, see who saw it.
import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { AnnouncementBox, KIND_ICON, type Announcement } from "./AnnouncementPopup";

type Row = {
  id: string; title: string; body: string; kind: Announcement["kind"]; audience: "managers" | "all";
  org_id: string | null; org_name: string | null; ends_at: string | null; active: boolean;
  created_at: string; seen_count: number; dismissed_count: number;
};
const KINDS: Record<Announcement["kind"], string> = { info: "מידע / עדכון", warning: "שימו לב (שינוי מחיר וכו׳)", error: "תקלה" };
const AUDIENCE = { managers: "בעלי עסקים ומנהלים", all: "כולם, כולל נהגים" };
const empty = { id: null as string | null, title: "", body: "", kind: "info" as Announcement["kind"], audience: "managers" as Row["audience"], org_id: "", ends_at: "", active: true };
const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

export default function AdminAnnouncements({ businesses }: { businesses: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    supabase.rpc("admin_announcements").then(({ data, error }) => {
      if (error) return setError(error.message.includes("admin_announcements") ? "צריך להריץ את מיגרציה 0020" : error.message);
      setRows((data ?? []) as Row[]);
    });
  useEffect(() => { if (open) load(); }, [open]);

  const save = async () => {
    if (!form.title.trim()) return setError("חסרה כותרת");
    setBusy(true); setError(null);
    const { error } = await supabase.rpc("admin_save_announcement", {
      p_id: form.id, p_title: form.title, p_body: form.body, p_kind: form.kind, p_audience: form.audience,
      p_org: form.org_id || null, p_ends_at: form.ends_at || null, p_active: form.active,
    });
    setBusy(false);
    if (error) return setError(error.message);
    setForm(empty); setEditing(false); load();
  };

  const toggle = async (r: Row) => {
    await supabase.rpc("admin_save_announcement", {
      p_id: r.id, p_title: r.title, p_body: r.body, p_kind: r.kind, p_audience: r.audience,
      p_org: r.org_id, p_ends_at: r.ends_at, p_active: !r.active,
    });
    load();
  };
  const reset = async (r: Row) => {
    if (!confirm("להציג את ההודעה שוב לכולם, גם למי שכבר ראה או הסתיר?")) return;
    await supabase.rpc("admin_reset_announcement", { p_id: r.id }); load();
  };
  const remove = async (r: Row) => {
    if (!confirm(`למחוק את ההודעה "${r.title}"?`)) return;
    await supabase.rpc("admin_delete_announcement", { p_id: r.id }); load();
  };
  const edit = (r: Row) => {
    setForm({ id: r.id, title: r.title, body: r.body, kind: r.kind, audience: r.audience, org_id: r.org_id ?? "", ends_at: r.ends_at ?? "", active: r.active });
    setEditing(true);
  };

  return (
    <div className="panel stack">
      <button className="btn link row between" style={{ padding: 0 }} onClick={() => setOpen(!open)}>
        <strong>📢 הודעות למשתמשים{rows.filter((r) => r.active).length ? ` (${rows.filter((r) => r.active).length} פעילות)` : ""}</strong>
        <span>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <>
          {error && <p className="error small">{error}</p>}
          {!editing ? (
            <button className="btn primary" onClick={() => { setForm(empty); setEditing(true); }}>+ הודעה חדשה</button>
          ) : (
            <div className="stack">
              <input placeholder="כותרת (למשל: עדכון מחיר מ-1 בינואר)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              <textarea rows={4} placeholder="תוכן ההודעה" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
              <div className="row">
                <label className="small">סוג
                  <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Row["kind"] })}>
                    {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{KIND_ICON[k as Row["kind"]]} {v}</option>)}
                  </select>
                </label>
                <label className="small">למי
                  <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value as Row["audience"] })}>
                    {Object.entries(AUDIENCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
              </div>
              <div className="row">
                <label className="small">עסק
                  <select value={form.org_id} onChange={(e) => setForm({ ...form, org_id: e.target.value })}>
                    <option value="">כל העסקים</option>
                    {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label className="small">להציג עד (ריק = עד שמכבים)
                  <input type="date" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} />
                </label>
              </div>
              <span className="small muted">תצוגה מקדימה:</span>
              <div className="announce-preview"><AnnouncementBox a={form} /></div>
              <div className="row">
                <button className="btn primary" disabled={busy} onClick={save}>{form.id ? "שמירה" : "פרסום ההודעה"}</button>
                <button className="btn" onClick={() => { setEditing(false); setForm(empty); }}>ביטול</button>
              </div>
              <span className="small muted">ההודעה קופצת בפעם הבאה שהמשתמש פותח את האפליקציה. "ראיתי" מסתיר אותה עד מחר, "אל תציג שוב" לתמיד.</span>
            </div>
          )}

          {rows.length === 0 ? <span className="small muted">עוד אין הודעות.</span> : rows.map((r) => (
            <div key={r.id} className="stack small attention-row">
              <div className="row between">
                <strong>{KIND_ICON[r.kind]} {r.title}</strong>
                <span className={`badge ${r.active ? "badge-self" : ""}`}>{r.active ? "פעילה" : "כבויה"}</span>
              </div>
              <span className="muted">
                {r.org_name ?? "כל העסקים"} · {AUDIENCE[r.audience]} · נוצרה {dmy(r.created_at)}{r.ends_at ? ` · עד ${dmy(r.ends_at)}` : ""}
              </span>
              <span>👁️ ראו {r.seen_count} · הסתירו לתמיד {r.dismissed_count}</span>
              <div className="row">
                <button className="btn small" onClick={() => edit(r)}>עריכה</button>
                <button className="btn small" onClick={() => toggle(r)}>{r.active ? "כיבוי" : "הפעלה"}</button>
                <button className="btn small" onClick={() => reset(r)}>להציג שוב לכולם</button>
                <button className="btn link small" onClick={() => remove(r)}>מחיקה</button>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
