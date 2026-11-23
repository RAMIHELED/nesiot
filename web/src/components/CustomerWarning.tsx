// לקוח בעייתי: a warning on the customer card, inside this business only.
import { useState } from "react";
import { supabase } from "../supabase";
import type { Customer } from "../types";

const stamp = () => new Date().toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit" });

export default function CustomerWarning({ customer, canEdit, userName, onChange }: {
  customer: Customer; canEdit: boolean; userName: string | null; onChange: (c: Customer) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const write = async (warning: string | null) => {
    setBusy(true); setError(null);
    const patch = { warning, warning_at: warning ? new Date().toISOString() : null, warning_by: warning ? userName : null };
    const { error } = await supabase.from("customers").update(patch).eq("id", customer.id);
    setBusy(false);
    if (error) return setError(error.message.includes("warning") ? "צריך להריץ את מיגרציה 0022" : error.message);
    onChange({ ...customer, ...patch });
    setAdding(false); setText("");
  };
  const add = () => {
    const line = `${stamp()}${userName ? ` ${userName}` : ""}: ${text.trim()}`;
    write(customer.warning ? `${customer.warning}\n${line}` : line);
  };

  return (
    <div className="stack small">
      {customer.warning && (
        <div className="warn-box">
          <strong>⚠️ לקוח בעייתי</strong>
          <span dir="auto" style={{ whiteSpace: "pre-wrap" }}>{customer.warning}</span>
          {canEdit && (
            <div className="row">
              <button type="button" className="btn link small" onClick={() => setAdding(true)}>הוספת הערה</button>
              <button type="button" className="btn link small" disabled={busy}
                onClick={() => window.confirm("להסיר את הסימון של הלקוח כבעייתי?") && write(null)}>הסרת הסימון</button>
            </div>
          )}
        </div>
      )}
      {canEdit && !customer.warning && !adding && (
        <button type="button" className="btn link small danger-link" onClick={() => setAdding(true)}>⚠️ סימון כלקוח בעייתי</button>
      )}
      {adding && (
        <div className="stack">
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} autoFocus
            placeholder="מה קרה? למשל: לא שילם על נסיעה ב-12/11, ביטל ברגע האחרון" />
          <span className="muted">נשמר רק בעסק שלכם. מופיע כשהלקוח נבחר בנסיעה, ביומן ואצל הנהג. כדאי לכתוב עובדות.</span>
          <div className="row">
            <button type="button" className="btn primary small" disabled={busy || !text.trim()} onClick={add}>שמירה</button>
            <button type="button" className="btn small" onClick={() => { setAdding(false); setText(""); }}>ביטול</button>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
