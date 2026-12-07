// In the ride screen, when no driver is assigned: offer the ride to all the drivers.
// While the offer is open the screen checks every 15 seconds and shows who took it.
import { waSafe } from "../lib/whatsapp";
import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { broadcastRide, cancelBroadcast, offerMessage } from "../lib/broadcast";
import Icon from "./Icon";

type Ride = { ride_date: string; ride_time: string | null; pickup: string | null; dropoff: string | null;
  passengers: number | null; flight_number: string | null; driver_cost: number | null };

export default function BroadcastPanel({ rideId, ride, onTaken }: {
  rideId: string; ride: Ride; onTaken: (driverId: string) => void;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const check = async () => {
    const { data, error } = await supabase.from("rides").select("offer_token, offer_sent_at, driver_id").eq("id", rideId).single();
    if (error) { setLoaded(true); return; } // before migration 0025
    const d = data as { offer_token: string | null; offer_sent_at: string | null; driver_id: string | null };
    if (d.driver_id) { onTaken(d.driver_id); return; }
    setToken(d.offer_sent_at ? d.offer_token : null);
    setSentAt(d.offer_sent_at);
    setLoaded(true);
  };
  useEffect(() => { check(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [rideId]);
  useEffect(() => {
    if (!token) return;
    const t = window.setInterval(check, 15_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (!loaded) return null;

  const send = async () => {
    setBusy(true); setError(null);
    try { setToken(await broadcastRide(rideId)); setSentAt(new Date().toISOString()); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const cancel = async () => {
    if (!confirm("לבטל את השליחה לכל הנהגים? הקישור יפסיק לעבוד.")) return;
    setBusy(true);
    await cancelBroadcast(rideId).catch((e) => setError(e.message));
    setToken(null); setSentAt(null); setBusy(false);
  };

  if (!token) {
    return (
      <div className="stack">
        <button type="button" className="btn" disabled={busy} onClick={send}>
          <Icon name="users" size={18} />{busy ? "שולח…" : "📣 שליחה לכל הנהגים – הראשון לוקח"}
        </button>
        {error && <p className="error small">{error}</p>}
      </div>
    );
  }
  return (
    <div className="panel stack small broadcast-box">
      <strong>📣 נשלח לכל הנהגים{sentAt ? ` ב-${new Date(sentAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}` : ""} · מחכה שמישהו ייקח</strong>
      <span className="muted">נהגים עם האפליקציה קיבלו התראה. לנהגים בלי האפליקציה: שלחו את ההודעה לקבוצת הנהגים בוואטסאפ.</span>
      <div className="row">
        <a className="btn whatsapp" href={`https://wa.me/?text=${encodeURIComponent(waSafe(offerMessage(ride, token)))}`} target="_blank" rel="noreferrer">
          <Icon name="message" size={18} />וואטסאפ לקבוצת הנהגים
        </a>
        <button type="button" className="btn link small" disabled={busy} onClick={cancel}>ביטול השליחה</button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
