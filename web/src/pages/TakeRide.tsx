// Public page from the WhatsApp group message: /take/<token>. No login needed.
// The driver picks his name (remembered on this phone) and taps "אני לוקח"; the first one gets the ride.
// A driver who is signed in to the app is recognized automatically.
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../supabase";
import { dayLabel, money } from "../lib/format";
import { takeOffer } from "../lib/broadcast";

type View = {
  state: "open" | "taken" | "gone"; business?: string; ride_date?: string; ride_time?: string | null;
  pickup?: string | null; dropoff?: string | null; flight_number?: string | null; passengers?: number | null;
  driver_cost?: number | null; distance_km?: number | null; notes?: string | null; taken_by?: string | null;
  me?: string | null; drivers?: { id: string; name: string }[];
};
const KEY = "take_driver_id";

export default function TakeRide() {
  const { token = "" } = useParams();
  const [v, setV] = useState<View | null>(null);
  const [who, setWho] = useState<string>(() => { try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; } });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ mine: boolean; text: string; link?: string } | null>(null);

  const load = () => supabase.rpc("offer_view", { p_token: token }).then(({ data }) => setV((data as View) ?? { state: "gone" }));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [token]);

  const take = async () => {
    setBusy(true);
    try { localStorage.setItem(KEY, who); } catch { /* private mode */ }
    try {
      const r = await takeOffer(token, v?.me ? null : who);
      if (r.state === "mine") setResult({ mine: true, text: `✓ הנסיעה שלך, ${r.driver}!`, link: r.driver_token ? `/d/${r.driver_token}` : undefined });
      else if (r.state === "taken") setResult({ mine: false, text: `מישהו היה מהיר יותר: הנסיעה נלקחה${r.taken_by ? ` ע״י ${r.taken_by}` : ""}.` });
      else if (r.state === "bad_driver") setResult({ mine: false, text: "בחרו את השם שלכם מהרשימה." });
      else setResult({ mine: false, text: "הנסיעה כבר לא זמינה." });
      load();
    } catch (e) {
      setResult({ mine: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (!v) return <div className="center muted">טוען…</div>;
  return (
    <div className="driver-page stack">
      <h2>📣 נסיעה פנויה{v.business ? ` · ${v.business}` : ""}</h2>
      {v.state === "gone" && <div className="alert">הנסיעה כבר לא זמינה (בוטלה או עבר זמנה).</div>}
      {v.ride_date && (
        <div className="ride">
          <div className="ride-top">
            <span className="ride-time">{v.ride_time?.slice(0, 5) ?? "--:--"}</span>
            <span className="ride-chip c-unassigned">{dayLabel(v.ride_date)}</span>
          </div>
          <div className="big-line">{v.pickup ?? "?"} ← {v.dropoff ?? "?"}</div>
          <div className="ride-meta">
            {v.passengers ? <span>{v.passengers} נוסעים</span> : null}
            {v.flight_number ? <span>טיסה {v.flight_number}</span> : null}
            {v.distance_km ? <span>{v.distance_km} ק״מ</span> : null}
            {v.driver_cost != null ? <span className="ride-price">לנהג: {money(v.driver_cost)}</span> : null}
          </div>
          {v.notes && <div className="small">📝 {v.notes}</div>}
        </div>
      )}

      {result && (
        <div className={result.mine ? "ok-box" : "alert"}>
          {result.text}
          {result.link && <div><a href={result.link}>לכל פרטי הנסיעה ולטלפון של הלקוח ←</a></div>}
        </div>
      )}

      {v.state === "taken" && !result && <div className="alert">הנסיעה כבר נלקחה{v.taken_by ? ` ע״י ${v.taken_by}` : ""}.</div>}

      {v.state === "open" && !result?.mine && (
        <div className="stack">
          {!v.me && (
            <label>
              מי אתה?
              <select value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">— בחרו את השם שלכם —</option>
                {(v.drivers ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          )}
          <button className="btn ok-solid big" disabled={busy || (!v.me && !who)} onClick={take}>✋ אני לוקח</button>
          <span className="small muted">הראשון שלוחץ מקבל את הנסיעה. הסדרן יקבל הודעה.</span>
        </div>
      )}
    </div>
  );
}
