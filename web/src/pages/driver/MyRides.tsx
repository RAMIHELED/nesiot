import { useEffect, useMemo, useState } from "react";
import Icon from "../../components/Icon";
import { toWaPhone, waLink } from "../../lib/whatsapp";
import { takeOffer, type OpenOffer } from "../../lib/broadcast";
import { supabase } from "../../supabase";
import { useDriverOrgs } from "../../lib/session";
import { hhmm, interval } from "../../lib/availability";
import { addDays, dayLabel, money, today } from "../../lib/format";
import { collect, flagCustomer, loadMyRidesAll, respond, uncollect, type MyRide } from "../../lib/myRides";
import { PAYMENT_METHODS } from "../Customers";

export default function MyRides() {
  const driverOrgs = useDriverOrgs();
  const multi = driverOrgs.length > 1;
  const [rides, setRides] = useState<MyRide[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [collectId, setCollectId] = useState<string | null>(null);
  const [collectAmount, setCollectAmount] = useState("");
  const [collectMethod, setCollectMethod] = useState("cash");

  // "שליחה לכל הנהגים": free rides of my businesses, first to take gets it
  const [offers, setOffers] = useState<OpenOffer[]>([]);
  const [offerMsg, setOfferMsg] = useState<string | null>(null);
  const loadOffers = () =>
    supabase.rpc("my_open_offers").then(({ data, error }) => { if (!error) setOffers((data ?? []) as OpenOffer[]); });
  const take = async (o: OpenOffer) => {
    setBusyId(o.offer_token); setOfferMsg(null);
    try {
      const res = await takeOffer(o.offer_token, null);
      setOfferMsg(res.state === "mine" ? "✓ הנסיעה שלך! היא מופיעה עכשיו ברשימה למטה."
        : res.state === "taken" ? `מישהו היה מהיר יותר: הנסיעה נלקחה${res.taken_by ? ` ע״י ${res.taken_by}` : ""}.`
          : "הנסיעה כבר לא זמינה.");
      load(); loadOffers();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const load = () => {
    setLoading(true);
    loadOffers();
    // Past 14 days too: rides where money still has to be recorded
    loadMyRidesAll(addDays(today(), -14), addDays(today(), 30))
      .then((r) => { setRides(r); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [driverOrgs.length]);
  // New free rides may come in while the screen is open
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") loadOffers(); }, 30_000);
    const onVis = () => { if (document.visibilityState === "visible") loadOffers(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  const answer = async (r: MyRide, action: "confirm" | "decline") => {
    if (!r.driver_token) return;
    if (action === "decline" && !window.confirm("לא יכול לקחת את הנסיעה? הסדרן יקבל הודעה וישבץ נהג אחר.")) return;
    setBusyId(r.id);
    try {
      await respond(r.driver_token, action);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const t = today();
  // Past rides stay in the list only while a requested collection was not recorded yet
  const shown = rides.filter((r) => r.ride_date >= t || (r.status === "active" && r.collect_amount && r.collected_amount == null));
  const toCollect = shown.filter((r) => r.status === "active" && r.collect_amount && r.collected_amount == null && r.ride_date <= t).length;

  const openCollect = (r: MyRide) => {
    setCollectId(r.id);
    setCollectAmount(String(r.collected_amount ?? r.collect_amount ?? ""));
    setCollectMethod(r.collected_method ?? "cash");
  };
  const saveCollect = async (r: MyRide) => {
    const n = Number(collectAmount);
    if (!(n > 0)) return setError("סכום לא תקין");
    setBusyId(r.id);
    try {
      await collect(r.id, n, collectMethod);
      setCollectId(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };
  const reportCustomer = async (r: MyRide) => {
    const note = window.prompt(`מה הבעיה עם ${r.customer_name}? (יישמר רק אצל ${r.org_name ?? "המשרד"})`);
    if (!note?.trim()) return;
    setBusyId(r.id);
    try {
      await flagCustomer(r.id, note.trim());
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };
  const undoCollect = async (r: MyRide) => {
    if (!window.confirm("לבטל את רישום הגבייה?")) return;
    setBusyId(r.id);
    try {
      await uncollect(r.id);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const byDay = useMemo(() => {
    const map = new Map<string, MyRide[]>();
    for (const r of shown) map.set(r.ride_date, [...(map.get(r.ride_date) ?? []), r]);
    return [...map.entries()];
  }, [rides]);

  const waiting = rides.filter((r) => r.ride_date >= t && r.status === "active" && r.driver_status !== "confirmed").length;

  // Rides of the same day whose times overlap (also between different businesses)
  const overlapOf = (r: MyRide): MyRide | null => {
    const a = interval(r);
    if (!a || r.status !== "active") return null;
    return rides.find((o) => {
      if (o.id === r.id || o.status !== "active" || o.ride_date !== r.ride_date) return false;
      const b = interval(o);
      return !!b && a.start < b.end && b.start < a.end;
    }) ?? null;
  };
  const overlaps = rides.filter((r) => overlapOf(r)).length;

  return (
    <div className="stack">
      <h2>הנסיעות שלי</h2>
      {offerMsg && <div className="alert">{offerMsg}</div>}
      {offers.length > 0 && (
        <section className="stack">
          <strong className="offer-title">📣 נסיעות פנויות – הראשון שלוחץ לוקח</strong>
          {offers.map((o) => (
            <div key={o.offer_token} className="ride offer-card">
              <div className="ride-top">
                <span className="ride-time">{o.ride_time?.slice(0, 5) ?? "--:--"}</span>
                <span className="ride-chip c-unassigned">{dayLabel(o.ride_date)}</span>
              </div>
              {multi && <div className="small"><span className="role-badge">{o.org_name}</span></div>}
              <div className="route">
                <div className="route-rail" aria-hidden="true">
                  <span className="route-dot" /><span className="route-bar" />
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /></svg>
                </div>
                <div className="route-lines">
                  <span className="route-line"><strong>{o.pickup ?? "?"}</strong></span>
                  <span className="route-line"><strong>{o.dropoff ?? "?"}</strong></span>
                </div>
              </div>
              <div className="ride-meta">
                {o.passengers ? <span><Icon name="users" size={14} />{o.passengers}</span> : null}
                {o.flight_number ? <span><Icon name="plane" size={14} />{o.flight_number}</span> : null}
                {o.distance_km ? <span><Icon name="route" size={14} />{o.distance_km} ק״מ</span> : null}
                {o.driver_cost != null ? <span className="ride-price">{money(o.driver_cost)}</span> : null}
              </div>
              {o.notes && <div className="small">📝 {o.notes}</div>}
              <button className="btn ok-solid big" disabled={busyId === o.offer_token} onClick={() => take(o)}>
                ✋ אני לוקח
              </button>
            </div>
          ))}
        </section>
      )}
      {waiting > 0 && <div className="alert">❓ {waiting} נסיעות מחכות לאישור שלך</div>}
      {toCollect > 0 && <div className="alert">💵 {toCollect} נסיעות שבהן צריך לרשום כמה גבית מהלקוח</div>}
      {overlaps > 0 && <div className="alert">⚠️ יש לך נסיעות חופפות בזמן. בדוק את הנסיעות המסומנות ואם צריך לחץ "לא יכול".</div>}
      {error && <p className="error">{error}</p>}
      {loading && <p className="muted">טוען…</p>}
      {!loading && shown.length === 0 && <p className="muted center">אין לך נסיעות בחודש הקרוב.</p>}

      {byDay.map(([date, list]) => (
        <section key={date}>
          <h3 className="day">{dayLabel(date)}</h3>
          <ul className="cards">
            {list.map((r) => {
              const cancelled = r.status === "cancelled" || r.status === "moved";
              return (
                <li key={r.id} className={`ride ${cancelled ? "is-cancelled" : ""}`}>
                  <div className="ride-top">
                    <span className="ride-time">{r.ride_time?.slice(0, 5) ?? "--:--"}</span>
                    <span className={`ride-chip ${cancelled ? "c-cancelled" : r.driver_status === "confirmed" ? "c-self" : "c-unassigned"}`}>
                      {r.status === "moved" ? "🔀 הוזזה" : cancelled ? "בוטלה" : r.driver_status === "confirmed" ? "✓ אישרת" : "ממתין לאישורך"}
                    </span>
                  </div>
                  {multi && r.org_name && <div className="small"><span className="role-badge">{r.org_name}</span></div>}
                  <div className="route">
                    <div className="route-rail" aria-hidden="true">
                      <span className="route-dot" />
                      <span className="route-bar" />
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /></svg>
                    </div>
                    <div className="route-lines">
                      <span className="route-line"><strong>{r.pickup ?? "?"}</strong></span>
                      <span className="route-line"><strong>{r.dropoff ?? "?"}</strong></span>
                    </div>
                  </div>
                  {overlapOf(r) && (() => {
                    const o = overlapOf(r)!;
                    const iv = interval(o)!;
                    return <div className="small declined">⚠️ חופף לנסיעה ב-{hhmm(iv.start)}{multi && o.org_name ? ` (${o.org_name})` : ""}: {o.pickup ?? "?"} ← {o.dropoff ?? "?"}</div>;
                  })()}
                  <div className="ride-meta">
                    {r.customer_name ? <span><Icon name="user" size={14} />{r.customer_name}</span> : null}
                    {r.passengers ? <span><Icon name="users" size={14} />{r.passengers}</span> : null}
                    {r.flight_number ? <span><Icon name="plane" size={14} />{r.flight_number}</span> : null}
                    {r.distance_km ? <span><Icon name="route" size={14} />{r.distance_km} ק״מ</span> : null}
                    {r.driver_cost != null ? <span className="ride-price">{money(r.driver_cost)}</span> : null}
                  </div>
                  {!cancelled && r.ride_date >= t && (
                    <div className="drive-actions">
                      <a className="btn waze" href={`https://waze.com/ul?q=${encodeURIComponent(r.pickup ?? "")}&navigate=yes`}
                        target="_blank" rel="noreferrer"><Icon name="navigation" size={18} />Waze</a>
                      {r.customer_phone
                        ? <a className="btn" href={`tel:${r.customer_phone}`}><Icon name="phone" size={18} />חיוג</a>
                        : <span className="btn" aria-disabled="true" style={{ opacity: 0.4 }}><Icon name="phone" size={18} />חיוג</span>}
                      {r.customer_phone && toWaPhone(r.customer_phone)
                        ? <a className="btn" href={waLink(r.customer_phone, "")} target="_blank" rel="noreferrer"><Icon name="message" size={18} />וואטסאפ</a>
                        : <span className="btn" aria-disabled="true" style={{ opacity: 0.4 }}><Icon name="message" size={18} />וואטסאפ</span>}
                    </div>
                  )}
                  {r.customer_warning && (
                    <div className="warn-box small"><strong>⚠️ לקוח בעייתי</strong><span dir="auto" style={{ whiteSpace: "pre-wrap" }}>{r.customer_warning}</span></div>
                  )}
                  {r.notes && <div className="small">📝 {r.notes}</div>}
                  {r.customer_name && (
                    <button className="btn link small danger-link" onClick={() => reportCustomer(r)}>⚠️ דיווח על בעיה עם הלקוח</button>
                  )}
                  {!cancelled && r.collect_amount != null && r.collected_amount == null && (
                    <div className="small"><strong>💵 לגבות מהלקוח: {money(r.collect_amount)}</strong></div>
                  )}
                  {!cancelled && r.collected_amount != null && collectId !== r.id && (
                    <div className="row small">
                      <span className="ok-text">✓ גבית {money(r.collected_amount)} ({PAYMENT_METHODS[r.collected_method ?? "other"]}){r.collected_settled ? " · הוסדר" : ""}</span>
                      {!r.collected_settled && <>
                        <button className="btn link small" onClick={() => openCollect(r)}>תיקון</button>
                        <button className="btn link small" onClick={() => undoCollect(r)}>ביטול</button>
                      </>}
                    </div>
                  )}
                  {!cancelled && r.ride_date <= t && r.collected_amount == null && collectId !== r.id && (
                    <button className={`btn small ${r.collect_amount ? "primary" : ""}`} onClick={() => openCollect(r)}>💵 גביתי מהלקוח</button>
                  )}
                  {collectId === r.id && (
                    <div className="row">
                      <input type="number" inputMode="decimal" step="0.01" min={0} style={{ maxWidth: 110 }} placeholder="סכום"
                        value={collectAmount} onChange={(e) => setCollectAmount(e.target.value)} />
                      <select className="inline-select" value={collectMethod} onChange={(e) => setCollectMethod(e.target.value)}>
                        {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      <button className="btn primary small" disabled={busyId === r.id} onClick={() => saveCollect(r)}>שמירה</button>
                      <button className="btn small" onClick={() => setCollectId(null)}>ביטול</button>
                    </div>
                  )}
                  {!cancelled && r.driver_token && r.ride_date >= t && (
                    <div className="answer-row">
                      {r.driver_status !== "confirmed" && (
                        <button className="btn ok-solid" disabled={busyId === r.id} onClick={() => answer(r, "confirm")}><Icon name="check" size={20} strokeWidth={2.5} />מאשר</button>
                      )}
                      <button className="btn danger-solid" disabled={busyId === r.id} onClick={() => answer(r, "decline")}><Icon name="x" size={20} />לא יכול</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
