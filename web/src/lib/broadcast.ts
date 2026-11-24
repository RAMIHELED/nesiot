// "שליחה לכל הנהגים": offer an unassigned ride to all the drivers; the first to take it gets it.
import { supabase } from "../supabase";
import { dayLabel, money } from "./format";

export type OpenOffer = {
  offer_token: string; org_name: string; ride_date: string; ride_time: string | null;
  pickup: string | null; dropoff: string | null; flight_number: string | null;
  passengers: number | null; driver_cost: number | null; distance_km: number | null; notes: string | null;
};

/** Send the due push notifications now (drivers' devices / the dispatcher) instead of within 5 minutes */
export const pushOffersNow = () => supabase.functions.invoke("send-reminders", { body: { offers: true } }).catch(() => null);

export async function broadcastRide(rideId: string): Promise<string> {
  const { data, error } = await supabase.rpc("ride_broadcast", { p_ride: rideId });
  if (error) throw new Error(error.message.includes("ride_broadcast") ? "צריך להריץ את מיגרציה 0025" : error.message);
  pushOffersNow();
  return data as string;
}

export async function cancelBroadcast(rideId: string) {
  const { error } = await supabase.rpc("ride_broadcast_cancel", { p_ride: rideId });
  if (error) throw error;
}

export async function takeOffer(token: string, driverId: string | null) {
  const { data, error } = await supabase.rpc("offer_take", { p_token: token, p_driver: driverId });
  if (error) throw error;
  pushOffersNow();
  return data as { ok: boolean; state: "mine" | "taken" | "gone" | "bad_driver"; driver?: string; taken_by?: string; driver_token?: string };
}

export const offerLink = (token: string) => `${window.location.origin}/take/${token}`;

/** One WhatsApp message for the drivers' group */
export function offerMessage(r: { ride_date: string; ride_time: string | null; pickup: string | null; dropoff: string | null;
  passengers: number | null; flight_number: string | null; driver_cost: number | null }, token: string): string {
  return [
    "📣 נסיעה פנויה – מי לוקח?",
    `🗓 ${dayLabel(r.ride_date)}${r.ride_time ? ` בשעה ${r.ride_time.slice(0, 5)}` : ""}`,
    `📍 ${r.pickup ?? "?"} ← ${r.dropoff ?? "?"}`,
    [r.passengers ? `${r.passengers} נוסעים` : "", r.flight_number ? `טיסה ${r.flight_number}` : ""].filter(Boolean).join(" · "),
    r.driver_cost != null ? `💰 לנהג: ${money(r.driver_cost)}` : "",
    "",
    `הראשון שלוחץ לוקח 👇`,
    offerLink(token),
  ].filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== "")).join("\n");
}
