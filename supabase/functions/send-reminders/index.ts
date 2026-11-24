// Sends ride reminders and the evening summary as web-push notifications.
//
// Called two ways:
//   1. By pg_cron every 5 minutes, with header  x-cron-secret: <CRON_SECRET>
//   2. By a logged-in user with body {"test": true} → test notification to that user's own devices
//
// Deploy with:  npx supabase functions deploy send-reminders --no-verify-jwt
// (the function checks the cron secret / user token itself)
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { refreshRideFlight, type RideFlight } from "../_shared/flights.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com";

type Target = { id: string; endpoint: string; p256dh: string; auth: string };
type Payload = { title: string; body: string; url: string; tag?: string };

const admin = createClient(SUPABASE_URL, SERVICE_KEY);

async function push(targets: Target[], payload: Payload): Promise<number> {
  let sent = 0;
  for (const t of targets) {
    try {
      await webpush.sendNotification(
        { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 },
      );
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        // Phone unsubscribed or app removed: forget this subscription
        await admin.from("push_subscriptions").delete().eq("id", t.id);
      } else {
        console.error("push failed", status, (err as Error).message);
      }
    }
  }
  return sent;
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

async function runReminders() {
  const { data: rides, error } = await admin.rpc("due_reminders");
  if (error) throw error;

  let sent = 0;
  const targetsByOrg = new Map<string, Target[]>();

  for (const r of rides ?? []) {
    if (!targetsByOrg.has(r.org_id)) {
      const { data } = await admin.rpc("org_push_targets", { p_org: r.org_id });
      targetsByOrg.set(r.org_id, (data ?? []) as Target[]);
    }
    const targets = targetsByOrg.get(r.org_id)!;

    const who = !r.driver_name
      ? "⚠️ לא שובץ נהג!"
      : r.driver_is_self ? "נהג: אני" : `נהג: ${r.driver_name}`;
    const parts = [
      `${r.pickup ?? "?"} ← ${r.dropoff ?? "?"}`,
      r.customer_name,
      r.flight_number ? `טיסה ${r.flight_number}` : null,
      r.passengers ? `${r.passengers} נוסעים` : null,
      who,
    ].filter(Boolean);

    if (targets.length) {
      sent += await push(targets, {
        title: `נסיעה בעוד ${r.minutes_left} דק׳ · ${hhmm(r.ride_time)}`,
        body: parts.join(" · "),
        url: `/rides/${r.ride_id}`,
        tag: `ride-${r.ride_id}`,
      });
    }
    // The driver himself, if he has the app (opens his rides screen)
    if (r.driver_id && !r.driver_is_self) {
      const { data: drv } = await admin.rpc("driver_push_targets", { p_driver: r.driver_id });
      if (drv?.length) {
        sent += await push(drv as Target[], {
          title: `נסיעה שלך בעוד ${r.minutes_left} דק׳ · ${hhmm(r.ride_time)}`,
          body: [`${r.pickup ?? "?"} ← ${r.dropoff ?? "?"}`, r.customer_name,
                 r.flight_number ? `טיסה ${r.flight_number}` : null,
                 r.passengers ? `${r.passengers} נוסעים` : null].filter(Boolean).join(" · "),
          url: "/",
          tag: `my-ride-${r.ride_id}`,
        });
      }
    }
    // Mark as handled even with no devices, so it is not retried every 5 minutes
    await admin.from("rides").update({ reminder_sent_at: new Date().toISOString() }).eq("id", r.ride_id);
  }
  return { rides: rides?.length ?? 0, sent };
}

// Driver got the ride link more than an hour ago and did not answer
async function runUnconfirmed() {
  const { data: rides, error } = await admin.rpc("due_unconfirmed");
  if (error) throw error;
  let sent = 0;
  for (const r of rides ?? []) {
    const { data } = await admin.rpc("org_push_targets", { p_org: r.org_id });
    const [, m, d] = String(r.ride_date).split("-");
    sent += await push((data ?? []) as Target[], {
      title: `⏳ ${r.driver_name} עדיין לא אישר`,
      body: `${Number(d)}/${Number(m)} ${hhmm(r.ride_time)} · ${r.pickup ?? "?"} ← ${r.dropoff ?? "?"}`,
      url: `/rides/${r.ride_id}`,
      tag: `unconfirmed-${r.ride_id}`,
    });
    await admin.from("rides").update({ unconfirmed_alert_at: new Date().toISOString() }).eq("id", r.ride_id);
  }
  return { rides: rides?.length ?? 0, sent };
}

async function runDigests() {
  const { data: orgs, error } = await admin.rpc("due_digests");
  if (error) throw error;

  let sent = 0;
  for (const o of orgs ?? []) {
    if (o.rides_tomorrow > 0) {
      const { data } = await admin.rpc("org_push_targets", { p_org: o.org_id });
      const body = o.unassigned_tomorrow > 0
        ? `${o.rides_tomorrow} נסיעות מחר · ⚠️ ${o.unassigned_tomorrow} עדיין לא שובצו`
        : `${o.rides_tomorrow} נסיעות מחר · כולן שובצו ✓`;
      sent += await push((data ?? []) as Target[], { title: "סיכום למחר", body, url: "/", tag: "digest" });
    }
    await admin.from("organizations").update({ last_digest_date: o.local_date }).eq("id", o.org_id);
  }
  return { orgs: orgs?.length ?? 0, sent };
}

// Flight status for airport rides of yesterday-tomorrow; notify the business on delay / cancel / landing
// "שליחה לכל הנהגים": push new offers to the drivers' devices, and tell the dispatcher who took one
async function runOffers() {
  const { data: rows, error } = await admin.rpc("due_offer_pushes");
  if (error) throw error;
  const byRide = new Map<string, { r: Record<string, unknown>; targets: Target[] }>();
  for (const x of rows ?? []) {
    const e = byRide.get(x.ride_id) ?? { r: x, targets: [] };
    e.targets.push({ id: x.sub_id, endpoint: x.endpoint, p256dh: x.p256dh, auth: x.auth });
    byRide.set(x.ride_id, e);
  }
  let sent = 0;
  for (const [rideId, { r, targets }] of byRide) {
    const when = `${String(r.ride_date).slice(8, 10)}/${String(r.ride_date).slice(5, 7)} ${hhmm(r.ride_time as string | null)}`;
    sent += await push(targets, {
      title: "📣 נסיעה פנויה – מי לוקח?",
      body: `${when} · ${r.pickup ?? "?"} ← ${r.dropoff ?? "?"}${r.driver_cost != null ? ` · ${r.driver_cost} ₪` : ""}`,
      url: "/",
      tag: `offer-${rideId}`,
    });
    await admin.from("rides").update({ offer_pushed_at: new Date().toISOString() }).eq("id", rideId);
  }
  // Offers with no driver devices at all: mark as pushed too
  await admin.from("rides").update({ offer_pushed_at: new Date().toISOString() })
    .not("offer_sent_at", "is", null).is("offer_pushed_at", null).is("driver_id", null);

  const { data: taken } = await admin.rpc("due_offer_taken");
  let told = 0;
  for (const r of taken ?? []) {
    const { data: t } = await admin.rpc("org_push_targets", { p_org: r.org_id });
    told += await push((t ?? []) as Target[], {
      title: `✋ ${r.driver_name} לקח את הנסיעה`,
      body: `${hhmm(r.ride_time)} · ${r.pickup ?? "?"} ← ${r.dropoff ?? "?"}`,
      url: `/rides/${r.ride_id}`,
      tag: `offer-taken-${r.ride_id}`,
    });
    await admin.from("rides").update({ offer_notified_at: new Date().toISOString() }).eq("id", r.ride_id);
  }
  return { offers: byRide.size, sent, taken: taken?.length ?? 0, told };
}

async function runFlights() {
  const { data: rides, error } = await admin.rpc("due_flight_checks");
  if (error) throw error;
  let checked = 0, alerts = 0;
  for (const r of (rides ?? []) as RideFlight[]) {
    try {
      const res = await refreshRideFlight(admin, r);
      checked++;
      if (res.alert) {
        const { data } = await admin.rpc("org_push_targets", { p_org: r.org_id });
        alerts += await push((data ?? []) as Target[], { ...res.alert, url: `/rides/${r.id}`, tag: `flight-${r.id}` });
      }
    } catch (err) {
      console.error("flight check failed", r.flight_number, (err as Error).message);
      break; // the airport feed is down: try again next run
    }
  }
  return { rides: rides?.length ?? 0, checked, alerts };
}

// Once a day (from 09:00): tell the platform admin which businesses need a payment reminder
async function runAdminAlerts() {
  const { data: rows, error } = await admin.rpc("due_admin_alerts");
  if (error) throw error;
  let sent = 0;
  for (const r of rows ?? []) {
    const parts = [
      r.trial_ending ? `${r.trial_ending} ניסיון מסתיים` : "",
      r.trial_ended ? `${r.trial_ended} ניסיון הסתיים` : "",
      r.overdue ? `${r.overdue} באיחור בתשלום` : "",
    ].filter(Boolean).join(" · ");
    const { data: subs } = await admin.from("push_subscriptions")
      .select("id, endpoint, p256dh, auth").eq("user_id", r.user_id);
    sent += await push((subs ?? []) as Target[], {
      title: "עסקים שדורשים טיפול",
      body: `${parts}: ${r.names}`,
      url: "/admin",
      tag: "admin-billing",
    });
  }
  return { admins: rows?.length ?? 0, sent };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ error: "VAPID keys are not set" }, 500);

  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  } catch (err) {
    // Usually a VAPID key pasted with quotes, spaces or swapped public/private
    console.error(err);
    return json({ error: `מפתחות VAPID לא תקינים: ${(err as Error).message}` }, 500);
  }

  // 1. Scheduled run
  const cronHeader = req.headers.get("x-cron-secret");
  if (cronHeader) {
    if (!CRON_SECRET || cronHeader !== CRON_SECRET) return json({ error: "forbidden" }, 403);
    try {
      const reminders = await runReminders();
      const digests = await runDigests();
      const unconfirmed = await runUnconfirmed().catch((err) => ({ error: (err as Error).message }));
      // Before migration 0018 the function is missing: skip quietly
      const flights = await runFlights().catch((err) => ({ error: (err as Error).message }));
      const adminAlerts = await runAdminAlerts().catch((err) => ({ error: (err as Error).message }));
      const offers = await runOffers().catch((err) => ({ error: (err as Error).message }));
      return json({ ok: true, reminders, digests, unconfirmed, flights, adminAlerts, offers });
    } catch (err) {
      console.error(err);
      return json({ error: (err as Error).message }, 500);
    }
  }

  // 2. Test notification for the logged-in user
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "unauthorized" }, 401);
  const asUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userErr } = await asUser.auth.getUser();
  if (userErr || !userData.user) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  // Right after "שליחה לכל הנהגים" / "אני לוקח": send the due offer notifications now instead of in ≤5 minutes
  if (body.offers) {
    try { return json(await runOffers()); } catch (err) { return json({ error: (err as Error).message }, 500); }
  }
  if (!body.test) return json({ error: "bad request" }, 400);

  const { data: subs } = await admin.from("push_subscriptions")
    .select("id, endpoint, p256dh, auth").eq("user_id", userData.user.id);
  const sent = await push((subs ?? []) as Target[], {
    title: "התראת בדיקה ✓",
    body: "ההתראות פועלות. תקבלו תזכורת לפני כל נסיעה.",
    url: "/settings",
    tag: "test",
  });
  return json({ ok: true, devices: subs?.length ?? 0, sent });
});
