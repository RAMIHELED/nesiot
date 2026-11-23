// Admin: reported posts / comments in "נהגים משתפים" – hide, show again, or delete.
import { useEffect, useState } from "react";
import { supabase } from "../supabase";

type Row = { kind: "story" | "comment"; id: string; story_id: string; author_name: string; org_name: string | null;
  body: string; hidden: boolean; reports: number; reasons: string | null; created_at: string };

export default function AdminStoryReports() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = () => supabase.rpc("admin_story_reports").then(({ data, error }) => {
    if (error) return setError(error.message.includes("admin_story_reports") ? "צריך להריץ את מיגרציה 0024" : error.message);
    setRows((data ?? []) as Row[]);
  });
  useEffect(() => { load(); }, []);

  const hide = async (r: Row, hidden: boolean) => {
    await supabase.rpc("admin_story_hide", { p_story: r.story_id, p_comment: r.kind === "comment" ? r.id : null, p_hidden: hidden });
    load();
  };
  const remove = async (r: Row) => {
    if (!confirm(r.kind === "story" ? "למחוק את הפוסט וכל התגובות שלו?" : "למחוק את התגובה?")) return;
    await supabase.rpc("story_delete", { p_story: r.story_id, p_comment: r.kind === "comment" ? r.id : null });
    load();
  };
  const waiting = rows.filter((r) => r.hidden).length;

  return (
    <div className="panel stack">
      <button className="btn link row between" style={{ padding: 0 }} onClick={() => setOpen(!open)}>
        <strong>🛡️ דיווחים ב"נהגים משתפים"{rows.length ? ` (${rows.length}${waiting ? `, ${waiting} מוסתרים` : ""})` : ""}</strong>
        <span>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <>
          {error && <p className="error small">{error}</p>}
          {rows.length === 0 ? <span className="small muted">אין דיווחים.</span> : rows.map((r) => (
            <div key={r.kind + r.id} className="stack small attention-row">
              <div className="row between">
                <strong>{r.kind === "story" ? "פוסט" : "תגובה"} של {r.author_name}{r.org_name ? ` · ${r.org_name}` : ""}</strong>
                <span className="badge">{r.hidden ? "מוסתר" : "מוצג"} · {r.reports} דיווחים</span>
              </div>
              <span dir="auto" style={{ whiteSpace: "pre-wrap" }}>{r.body}</span>
              {r.reasons && <span className="muted">סיבות: {r.reasons}</span>}
              <div className="row">
                {r.hidden
                  ? <button className="btn small" onClick={() => hide(r, false)}>להציג שוב</button>
                  : <button className="btn small" onClick={() => hide(r, true)}>הסתרה</button>}
                <button className="btn link small danger-link" onClick={() => remove(r)}>מחיקה</button>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
