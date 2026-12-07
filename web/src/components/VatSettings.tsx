// Business setting: how prices in the system relate to VAT (for the monthly customer report).
import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { clearSenderName } from "../lib/senderName";

export type VatMode = "excluded" | "included" | "exempt";
export const VAT_LABEL: Record<VatMode, string> = {
  excluded: "המחירים במערכת לפני מע״מ",
  included: "המחירים במערכת כוללים מע״מ",
  exempt: "עוסק פטור (בלי מע״מ)",
};

export default function VatSettings({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const [mode, setMode] = useState<VatMode>("excluded");
  const [rate, setRate] = useState("18");
  const [msg, setMsg] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [sender, setSender] = useState("");
  const [orgName, setOrgName] = useState("");
  const [hasSender, setHasSender] = useState(false);

  useEffect(() => {
    supabase.from("organizations").select("vat_mode, vat_rate").eq("id", orgId).single().then(({ data, error }) => {
      if (error) return; // before migration 0026
      const d = data as { vat_mode: VatMode; vat_rate: number };
      setMode(d.vat_mode); setRate(String(d.vat_rate)); setReady(true);
    });
    supabase.from("organizations").select("name, sender_name").eq("id", orgId).single().then(({ data, error }) => {
      if (error) return; // before migration 0030
      const d = data as { name: string; sender_name: string | null };
      setOrgName(d.name); setSender(d.sender_name ?? ""); setHasSender(true);
    });
  }, [orgId]);
  if (!ready) return null;

  const save = async () => {
    const r = Number(rate);
    if (!(r >= 0 && r <= 50)) return setMsg("שיעור מע״מ לא תקין");
    const patch: Record<string, unknown> = { vat_mode: mode, vat_rate: r };
    if (hasSender) patch.sender_name = sender.trim() || null;
    const { error } = await supabase.from("organizations").update(patch).eq("id", orgId);
    if (!error) clearSenderName(orgId);
    setMsg(error ? `שגיאה: ${error.message}` : "נשמר ✓");
  };

  return (
    <div className="panel stack">
      {hasSender && (
        <>
          <strong>הודעות ללקוחות</strong>
          <label>
            השם שמופיע בהודעות (למשל "תזכורת מגדי")
            <input value={sender} maxLength={40} disabled={!canEdit} placeholder={orgName}
              onChange={(e) => { setSender(e.target.value); setMsg(null); }} />
          </label>
          <span className="small muted">ריק = שם העסק: "תזכורת מ{sender.trim() || orgName}"</span>
        </>
      )}
      <strong>מע״מ בדוחות ללקוחות</strong>
      <label>
        המחירים שאתם מכניסים לנסיעות
        <select value={mode} disabled={!canEdit} onChange={(e) => { setMode(e.target.value as VatMode); setMsg(null); }}>
          {(Object.keys(VAT_LABEL) as VatMode[]).map((m) => <option key={m} value={m}>{VAT_LABEL[m]}</option>)}
        </select>
      </label>
      {mode !== "exempt" && (
        <label>
          שיעור מע״מ (%)
          <input inputMode="decimal" value={rate} disabled={!canEdit} onChange={(e) => { setRate(e.target.value); setMsg(null); }} style={{ maxWidth: 120 }} />
        </label>
      )}
      {canEdit && <button className="btn primary" onClick={save}>שמירה</button>}
      {msg && <span className="small">{msg}</span>}
    </div>
  );
}
