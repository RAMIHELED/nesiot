// בורסת נסיעות: rides other businesses pass on, my published rides, and the ones I took.
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { supabase } from "../supabase";
import { useCanEdit, useOrgId, useSession } from "../lib/session";
import { dayLabel, money, shortTime } from "../lib/format";
import { waLink } from "../lib/whatsapp";
import { kmBetween, markSeen, myLocation, STATUS_HE, type MyOffer, type OpenOffer, type TakenOffer } from "../lib/exchange";

type Tab = "open" | "mine" | "taken";

const when = (d: string, t: string | null) => `${dayLabel(d)}${t ? ` · ${shortTime(t)}` : ""}`;
const keep = (o: { price: number | null; fee: number }) => (o.price ?? 0) - o.fee;

export default function Exchange() {
  const orgId = useOrgId();
  const canEdit = useCanEdit();
  const { org } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "open";
  const [open, setOpen] = useState<OpenOffer[]>([]);
  const [mine, setMine] = useState<MyOffer[]>([]);
  const [taken, setTaken] = useState<TakenOffer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hiddenCount, setHiddenCount] = useState(0);
  // "Near me": the phone's location and a radius (remembered on this device)
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [radius, setRadius] = useState<number>(() => Number(localStorage.getItem("exchange_radius") ?? 0));
  const [locating, setLocating] = useState(false);

  const load = useCallback(async () => {
    const [o, m, t, h] = await Promise.all([
      supabase.rpc("exchange_open", { p_org: orgId }),
      supabase.rpc("exchange_mine", { p_org: orgId }),
      supabase.rpc("exchange_taken", { p_org: orgId }),
      supabase.rpc("exchange_hidden_count"),
    ]);
    setHiddenCount((h.data as number) ?? 0);
    const err = o.error ?? m.error ?? t.error;
    if (err) setError(err.message.includes("exchange_") ? "צריך להריץ את מיגרציה 0021" : err.message);
    setOpen((o.data ?? []) as OpenOffer[]);
    setMine((m.data ?? []) as MyOffer[]);
    setTaken((t.data ?? []) as TakenOffer[]);
    setLoading(false);
  }, [orgId]);

  useEffect(() => { load(); markSeen(orgId); }, [load, orgId]);

  // Near me: ask for the location once when a radius is on
  useEffect(() => {
    if (radius > 0 && !here && !locating) {
      setLocating(true);
      myLocation().then(setHere).catch((e) => { setError(e.message); setRadius(0); }).finally(() => setLocating(false));
    }
  }, [radius, here, locating]);

  if (!canEdit) return <Navigate to="/" replace />;

  const chooseRadius = (km: number) => {
    setRadius(km);
    try { localStorage.setItem("exchange_radius", String(km)); } catch { /* ignore */ }
  };
  const distOf = (o: OpenOffer) =>
    here && o.pickup_lat != null && o.pickup_lng != null
      ? kmBetween(here, { lat: Number(o.pickup_lat), lng: Number(o.pickup_lng) }) : null;
  const shown = radius > 0 && here
    ? open.map((o) => ({ o, d: distOf(o) }))
        .filter((x) => x.d === null || x.d <= radius)          // no point → keep, at the end
        .sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9))
    : open.map((o) => ({ o, d: distOf(o) }));
  const hide = async (o: OpenOffer) => {
    setOpen((list) => list.filter((x) => x.id !== o.id));
    setHiddenCount((n) => n + 1);
    await supabase.rpc("exchange_hide", { p_offer: o.id });
    window.dispatchEvent(new Event("exchange-changed"));
  };

  const act = async (id: string, fn: string, args: Record<string, unknown>, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(id); setError(null);
    const { error } = await supabase.rpc(fn, args);
    setBusy(null);
    if (error) setError(error.message);
    await load();
    window.dispatchEvent(new Event("exchange-changed"));
  };

  const waitingMine = mine.filter((o) => o.status === "requested" || o.status === "paid").length;
  const activeTaken = taken.filter((o) => o.status !== "done" || (o.fee > 0 && !o.paid_at)).length;

  return (
    <div className="stack">
      <h2>📈 בורסת נסיעות</h2>
      <div className="seg">
        {([["open", `פתוחות (${open.length})`], ["mine", `שפרסמתי${waitingMine ? ` 🔴${waitingMine}` : ""}`],
           ["taken", `שלקחתי${activeTaken ? ` (${activeTaken})` : ""}`]] as [Tab, string][]).map(([k, label]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setParams(k === "open" ? {} : { tab: k }, { replace: true })}>{label}</button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {loading && <p className="muted">טוען…</p>}

      {/* ---- Open rides of other businesses ---- */}
      {tab === "open" && (
        <div className="row small exchange-tools">
          <span>📍 קרוב אליי:</span>
          <select value={radius} onChange={(e) => chooseRadius(Number(e.target.value))}>
            <option value={0}>כל הארץ</option>
            <option value={10}>עד 10 ק״מ</option>
            <option value={25}>עד 25 ק״מ</option>
            <option value={50}>עד 50 ק״מ</option>
          </select>
          {locating && <span className="muted">מאתר מיקום…</span>}
          {hiddenCount > 0 && (
            <button className="btn link small" onClick={async () => { await supabase.rpc("exchange_unhide_all"); load(); }}>
              {hiddenCount} הוסתרו · להציג שוב
            </button>
          )}
        </div>
      )}

      {tab === "open" && !loading && (shown.length === 0 ? (
        <div className="panel small">
          {open.length > 0 ? `אין נסיעות ברדיוס ${radius} ק״מ. אפשר להגדיל את הטווח.` : "אין כרגע נסיעות פתוחות בבורסה."}<br />
          <span className="muted">כדי להעביר נסיעה משלכם: פותחים את הנסיעה ← "פרסום לבורסה".</span>
        </div>
      ) : shown.map(({ o, d }) => (
        <div key={o.id} className="panel stack small exchange-card">
          <div className="row between">
            <strong>{when(o.ride_date, o.ride_time)}</strong>
            <span className="row">
              <span className="muted">{o.org_name}</span>
              <button className="btn link small" title="לא מעניין" aria-label="הסתרה" onClick={() => hide(o)}>✕</button>
            </span>
          </div>
          {d !== null && <span className="muted">📍 כ-{d < 1 ? 1 : Math.round(d)} ק״מ ממך לאיסוף</span>}
          <span className="exchange-route" dir="auto">{o.public_pickup} ← {o.public_dropoff}</span>
          <span className="muted">
            {o.passengers ? `${o.passengers} נוסעים · ` : ""}{o.flight_number ? `טיסה ${o.flight_number} · ` : ""}
            הלקוח משלם {money(o.price)}
          </span>
          {o.public_note && <span dir="auto">{o.public_note}</span>}
          <span>
            {o.fee > 0
              ? <>דמי תיווך <strong>{money(o.fee)}</strong> · נשאר לכם <strong>{money(keep(o))}</strong>{o.instant ? " · תשלום אחרי" : " · תשלום מראש"}</>
              : <strong>בלי דמי תיווך</strong>}
          </span>
          <button className="btn primary" disabled={busy === o.id}
            onClick={() => act(o.id, "exchange_take", { p_offer: o.id, p_org: orgId },
              `לבקש את הנסיעה מ${o.org_name}?` + (o.fee > 0 && !o.instant ? `\nאחרי שיאשר, תעבירו ${money(o.fee)} ותקבלו את הפרטים המלאים.` : ""))}>
            ✋ אני לוקח
          </button>
        </div>
      )))}

      {/* ---- My published rides ---- */}
      {tab === "mine" && !loading && (mine.length === 0 ? (
        <div className="panel small">עוד לא פרסמתם נסיעות. פותחים נסיעה עתידית ← "פרסום לבורסה".</div>
      ) : mine.map((o) => (
        <div key={o.id} className={`panel stack small exchange-card ${o.status === "requested" || o.status === "paid" ? "attention-row" : ""}`}>
          <div className="row between">
            <Link to={`/rides/${o.ride_id}`}><strong>{when(o.ride_date, o.ride_time)}</strong></Link>
            <span className="badge">{STATUS_HE[o.status]}</span>
          </div>
          <span className="exchange-route" dir="auto">{o.public_pickup} ← {o.public_dropoff}</span>
          <span className="muted">{o.fee > 0 ? `דמי תיווך ${money(o.fee)}${o.instant ? " · תשלום אחרי" : ""}` : "בלי דמי תיווך"}</span>
          {o.taker_name && (
            <span>
              {o.status === "done" ? "הועברה ל" : "מבקש: "}<strong>{o.taker_name}</strong>
              {o.taker_phone && <> · <a href={`tel:${o.taker_phone}`}>{o.taker_phone}</a> · <a href={waLink(o.taker_phone, "")} target="_blank" rel="noreferrer">וואטסאפ</a></>}
            </span>
          )}
          {o.status === "done" && o.fee > 0 && !o.paid_at && <span className="debt-text">עוד לא סימן ששילם {money(o.fee)}</span>}
          <div className="row">
            {o.status === "requested" && <>
              <button className="btn primary" disabled={busy === o.id} onClick={() => act(o.id, "exchange_decide", { p_offer: o.id, p_approve: true },
                o.fee > 0 && !o.instant ? `לאשר את ${o.taker_name}? הוא יקבל את מספר התשלום, והפרטים ייחשפו אחרי שתאשרו שקיבלתם.`
                  : `לאשר את ${o.taker_name}? הנסיעה עם כל הפרטים תעבור אליו מיד.`)}>✓ אישור</button>
              <button className="btn" disabled={busy === o.id} onClick={() => act(o.id, "exchange_decide", { p_offer: o.id, p_approve: false })}>דחייה</button>
            </>}
            {(o.status === "approved" || o.status === "paid") && (
              <button className={`btn ${o.status === "paid" ? "primary" : ""}`} disabled={busy === o.id}
                onClick={() => act(o.id, "exchange_confirm_paid", { p_offer: o.id },
                  `לאשר שקיבלתם ${money(o.fee)} מ${o.taker_name}? הנסיעה עם כל הפרטים תעבור אליו.`)}>
                💰 קיבלתי את התשלום
              </button>
            )}
            {["open", "requested", "approved"].includes(o.status) && (
              <button className="btn link small" disabled={busy === o.id}
                onClick={() => act(o.id, "exchange_withdraw", { p_offer: o.id }, "להוריד את הנסיעה מהבורסה?")}>הורדה מהבורסה</button>
            )}
          </div>
        </div>
      )))}

      {/* ---- Rides I asked for / took ---- */}
      {tab === "taken" && !loading && (taken.length === 0 ? (
        <div className="panel small">עוד לא לקחתם נסיעות מהבורסה.</div>
      ) : taken.map((o) => {
        const payNow = o.fee > 0 && (o.status === "approved" || (o.status === "done" && !o.paid_at));
        return (
          <div key={o.id} className={`panel stack small exchange-card ${payNow ? "attention-row" : ""}`}>
            <div className="row between">
              <strong>{when(o.ride_date, o.ride_time)}</strong>
              <span className="badge">{STATUS_HE[o.status]}</span>
            </div>
            <span className="exchange-route" dir="auto">{o.public_pickup} ← {o.public_dropoff}</span>
            <span className="muted">
              מ{o.org_name}{o.org_phone && <> · <a href={`tel:${o.org_phone}`}>{o.org_phone}</a></>}
              {o.fee > 0 ? ` · דמי תיווך ${money(o.fee)}` : ""}
            </span>
            {o.status === "requested" && <span>⏳ מחכה שהמפרסם יאשר.</span>}
            {payNow && (
              <div className="stack pay-box">
                <strong>להעביר {money(o.fee)} ל{o.org_name}</strong>
                {o.pay_phone ? (
                  <span>בביט / פייבוקס למספר <bdi dir="ltr">{o.pay_phone}</bdi>{" "}
                    <button className="btn link small" onClick={() => navigator.clipboard?.writeText(o.pay_phone!.replace(/\D/g, ""))}>העתקה</button>
                  </span>
                ) : <span>בקשו מהמפרסם את פרטי התשלום.</span>}
                <button className="btn primary" disabled={busy === o.id}
                  onClick={() => act(o.id, "exchange_mark_paid", { p_offer: o.id }, `לסמן שהעברתם ${money(o.fee)}?`)}>שילמתי ✓</button>
              </div>
            )}
            {o.status === "paid" && <span>⏳ סימנתם ששילמתם. הפרטים ייחשפו כשהמפרסם יאשר שקיבל.</span>}
            {o.status === "done" && o.taker_ride_id && (
              <Link className="btn" to={`/rides/${o.taker_ride_id}`}>📋 לפרטים המלאים ביומן שלי</Link>
            )}
            {(o.status === "requested" || o.status === "approved") && (
              <button className="btn link small" disabled={busy === o.id}
                onClick={() => act(o.id, "exchange_release", { p_offer: o.id }, "לוותר על הנסיעה? היא תחזור לבורסה.")}>ויתור</button>
            )}
          </div>
        );
      }))}

      <p className="small muted">
        התשלומים בין העסקים נעשים ישירות (ביט / פייבוקס), לא דרך האפליקציה. {org?.name} מופיע בבורסה בשם הזה.
      </p>
    </div>
  );
}
