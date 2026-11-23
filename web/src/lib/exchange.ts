// בורסת נסיעות: shared helpers for the exchange screen, the top banner and the ride form.
import { supabase } from "../supabase";

export type OpenOffer = {
  id: string; org_name: string; ride_date: string; ride_time: string | null;
  public_pickup: string; public_dropoff: string; public_note: string | null;
  passengers: number | null; flight_number: string | null; price: number | null; fee: number;
  instant: boolean; status: string; mine_request: boolean; created_at: string;
  /** Pickup point rounded to ~1 km (null for offers published before 0023) */
  pickup_lat: number | null; pickup_lng: number | null;
};
export type MyOffer = {
  id: string; ride_id: string; ride_date: string; ride_time: string | null;
  public_pickup: string; public_dropoff: string; price: number | null; fee: number; instant: boolean;
  status: OfferStatus; taker_name: string | null; taker_phone: string | null;
  requested_at: string | null; paid_at: string | null; created_at: string;
};
export type TakenOffer = {
  id: string; org_name: string; org_phone: string | null; ride_date: string; ride_time: string | null;
  public_pickup: string; public_dropoff: string; price: number | null; fee: number; instant: boolean;
  pay_phone: string | null; status: OfferStatus; taker_ride_id: string | null;
  requested_at: string | null; paid_at: string | null;
};
export type OfferStatus = "open" | "requested" | "approved" | "paid" | "done" | "withdrawn";

export const STATUS_HE: Record<OfferStatus, string> = {
  open: "פתוחה בבורסה",
  requested: "מחכה לאישור",
  approved: "מחכה לתשלום",
  paid: "שולם, מחכה לאישור קבלה",
  done: "הועברה",
  withdrawn: "הורדה",
};

/** Things the publisher must answer: someone asked for his ride, or says he paid */
export const needsMe = (o: MyOffer) => o.status === "requested" || o.status === "paid";

/** Straight-line distance in km (good enough for "near me") */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371, rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** The phone's location (asks for permission the first time) */
export function myLocation(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("הדפדפן לא תומך במיקום"));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => reject(new Error(e.code === 1 ? "לא אישרתם גישה למיקום. אפשר לאשר בהגדרות הדפדפן." : "לא הצלחתי לקבל מיקום")),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60_000 },
    );
  });
}

const seenKey = (org: string) => `exchange_seen_${org}`;
export const lastSeen = (org: string) => {
  try { return localStorage.getItem(seenKey(org)); } catch { return null; }
};
export const markSeen = (org: string) => {
  try { localStorage.setItem(seenKey(org), new Date().toISOString()); } catch { /* private mode */ }
  window.dispatchEvent(new Event("exchange-changed"));
};

/** For the banner: new rides of others since the last visit + my offers waiting for me */
export async function exchangeAlerts(org: string): Promise<{ fresh: number; waiting: MyOffer[] }> {
  const [n, mine] = await Promise.all([
    supabase.rpc("exchange_new_count", { p_org: org, p_since: lastSeen(org) ?? new Date(Date.now() - 2 * 864e5).toISOString() }),
    supabase.rpc("exchange_mine", { p_org: org }),
  ]);
  if (n.error && mine.error) return { fresh: 0, waiting: [] }; // before migration 0021
  return { fresh: (n.data as number) ?? 0, waiting: ((mine.data ?? []) as MyOffer[]).filter(needsMe) };
}
