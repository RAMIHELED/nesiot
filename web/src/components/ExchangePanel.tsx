// In the ride screen: publish this ride to בורסת נסיעות, or see where it stands.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../supabase";
import { useOrgId } from "../lib/session";
import { today } from "../lib/format";
import { STATUS_HE, type MyOffer } from "../lib/exchange";

export default function ExchangePanel({ rideId, rideDate, active, recurring, pickup, dropoff }: {
  rideId: string; rideDate: string; active: boolean; recurring: boolean; pickup: string; dropoff: string;
}) {
  const orgId = useOrgId();
  const [offer, setOffer] = useState<MyOffer | null>(null);
  const [handedTo, setHandedTo] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ pickup: "", dropoff: "", note: "", fee: "", instant: false, pay_phone: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const [m, r] = await Promise.all([
      supabase.rpc("exchange_mine", { p_org: orgId }),
      supabase.from("rides").select("handed_to").eq("id", rideId).single(),
    ]);
    setOffer(((m.data ?? []) as MyOffer[]).find((o) => o.ride_id === rideId) ?? null);
    setHandedTo((r.data as { handed_to?: string | null } | null)?.handed_to ?? null);
    setLoaded(!m.error); // before migration 0021: hide the panel
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [rideId, orgId]);

  if (!loaded) return null;
  if (handedTo) return <div className="panel small">📈 הנסיעה הועברה בבורסה ל<strong>{handedTo}</strong>.</div>;
  if (offer) {
    return (
      <div className="panel row between small">
        <span>📈 בבורסה: <strong>{STATUS_HE[offer.status]}</strong>{offer.taker_name ? ` · ${offer.taker_name}` : ""}</span>
        <Link to="/exchange?tab=mine" className="btn small">לבורסה</Link>
      </div>
    );
  }
  if (!active || rideDate < today() || recurring) return null;

  const start = () => {
    setF((x) => ({ ...x, pickup: x.pickup || pickup, dropoff: x.dropoff || dropoff }));
    setOpen(true);
  };
  const publish = async () => {
    setBusy(true); setError(null);
    // Pickup point for "near me" (rounded to ~1 km by the server). Without it the ride is still published.
    let point: { pickup_lat?: number; pickup_lng?: number } = {};
    if (pickup.trim() && dropoff.trim()) {
      const { data } = await supabase.functions.invoke("estimate-distance", {
        body: { pickup, dropoff, org_id: orgId, with_points: true },
      });
      if (data?.pickup_lat != null) point = data;
    }
    const { error } = await supabase.rpc("exchange_publish", {
      p_ride: rideId, p_pickup: f.pickup, p_dropoff: f.dropoff, p_note: f.note,
      p_fee: Number(f.fee) || 0, p_instant: f.instant, p_pay_phone: f.pay_phone,
      p_lat: point.pickup_lat ?? null, p_lng: point.pickup_lng ?? null,
    });
    setBusy(false);
    if (error) return setError(error.message);
    setOpen(false);
    window.dispatchEvent(new Event("exchange-changed"));
    load();
  };

  if (!open) {
    return <button type="button" className="btn" onClick={start}>📈 פרסום לבורסת נסיעות</button>;
  }
  return (
    <div className="panel stack small">
      <strong>📈 פרסום לבורסה</strong>
      <span className="muted">עסקים אחרים יראו רק את מה שכאן. שם הלקוח, הטלפון והכתובת המלאה נחשפים רק למי שתאשרו.</span>
      <div className="row">
        <label>מאיפה (כמו שיופיע)<input value={f.pickup} onChange={(e) => setF({ ...f, pickup: e.target.value })} placeholder="למשל: רמת גן" /></label>
        <label>לאן<input value={f.dropoff} onChange={(e) => setF({ ...f, dropoff: e.target.value })} placeholder="למשל: נתב״ג" /></label>
      </div>
      <span className="muted">💡 כדאי לקצר לעיר בלבד, בלי רחוב ומספר.</span>
      <label>דמי תיווך (₪, ריק = בלי)<input inputMode="numeric" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      {Number(f.fee) > 0 && <>
        <label className="row check">
          <input type="checkbox" checked={f.instant} onChange={(e) => setF({ ...f, instant: e.target.checked })} />
          חשיפה מיידית, תשלום אחרי (למי שאתם סומכים עליו / נסיעה דחופה)
        </label>
        <label>מספר לביט / פייבוקס (ריק = הטלפון שלכם במערכת)<input inputMode="tel" value={f.pay_phone} onChange={(e) => setF({ ...f, pay_phone: e.target.value })} /></label>
      </>}
      <label>הערה לבורסה (לא חובה)<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="למשל: צריך רכב 7 מקומות" /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button type="button" className="btn primary" disabled={busy || !f.pickup.trim() || !f.dropoff.trim()} onClick={publish}>{busy ? "מפרסם…" : "פרסום"}</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>ביטול</button>
      </div>
    </div>
  );
}
