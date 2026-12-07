import { firstNameOf } from "../lib/names";
import { useSenderName } from "../lib/senderName";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../supabase";
import { useCanEdit, useOrgId, useSession } from "../lib/session";
import { dayLabel, isAirport, money, shortTime, today } from "../lib/format";
import { flightLabel } from "../lib/flight";
import { customerDriverMessage, rideMessage, waLink } from "../lib/whatsapp";
import { driverAvailability, hhmm, interval, type Availability, type TimedRide } from "../lib/availability";
import VoiceButton from "../components/VoiceButton";
import ExchangePanel from "../components/ExchangePanel";
import BroadcastPanel from "../components/BroadcastPanel";
import CustomerPicker from "../components/CustomerPicker";
import { PAYMENT_METHODS } from "./Customers";
import { absenceOf, allOff, loadAbsences, rangeLabel, type Absence } from "../lib/absences";
import type { Customer, Driver, ParsedRide, Ride } from "../types";

type Form = {
  customer_id: string;
  new_customer_name: string;
  new_customer_phone: string;
  driver_id: string;
  ride_date: string;
  ride_time: string;
  pickup: string;
  dropoff: string;
  flight_number: string;
  passengers: string;
  distance_km: string;
  duration_min: string;
  price: string;
  driver_cost: string;
  notes: string;
  passenger_name: string;
  status: "active" | "cancelled" | "moved" | "deleted";
  driver_collects: boolean;
};

const PRICE_SOURCE: Record<string, string> = {
  last_ride: "מחיר אחרון ללקוח במסלול",
  price_list_customer: "ממחירון הלקוח",
  customer_default: "המחיר הקבוע של הלקוח",
  price_list_general: "מהמחירון",
};

const emptyForm = (): Form => ({
  customer_id: "",
  new_customer_name: "",
  new_customer_phone: "",
  driver_id: "",
  ride_date: today(),
  ride_time: "",
  pickup: "",
  dropoff: "",
  flight_number: "",
  passengers: "",
  distance_km: "",
  duration_min: "",
  price: "",
  driver_cost: "",
  notes: "",
  passenger_name: "",
  status: "active",
  driver_collects: false,
});

const joinText = (base: string, add: string) => (base ? `${base}\n${add}` : add);
const routeKey = (p: string, d: string) => `${p.trim().toLowerCase()}|${d.trim().toLowerCase()}`;
const numOrNull = (s: string) => (s.trim() === "" ? null : Number(s));
const strOrNull = (s: string) => (s.trim() === "" ? null : s.trim());

export default function RideForm() {
  const { id } = useParams();
  const isNew = !id;
  const canEdit = useCanEdit();
  const orgId = useOrgId();
  const { org } = useSession();
  const senderName = useSenderName(org?.id, org?.name);
  const navigate = useNavigate();
  // /rides/new?customer=<id> (from the customer card) pre-selects the customer
  const [params, setParams] = useSearchParams();
  const presetCustomer = params.get("customer") ?? "";
  // /rides/new?text=... : a message shared from WhatsApp / mail (see ShareTarget)
  const [sharedText] = useState(() => (isNew ? params.get("text") ?? "" : ""));
  const sharedDone = useRef(false);

  const [form, setForm] = useState<Form>(emptyForm);
  const [source, setSource] = useState("");
  // Existing ride without an original message: the box shows its details as one line of text
  const [needSummary, setNeedSummary] = useState(false);
  const summaryRef = useRef<string | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  // customer → last ride date, so the picker shows recent customers first
  const [recentCustomers, setRecentCustomers] = useState<Map<string, string>>(new Map());
  const [drivers, setDrivers] = useState<Driver[]>([]);
  // Other rides on the same date, to know which driver is free
  const [dayRides, setDayRides] = useState<TimedRide[]>([]);
  // Vacations on the ride date
  const [dayAbsences, setDayAbsences] = useState<Absence[]>([]);
  const [parsing, setParsing] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  // Similar customers the parser was not sure about: the user picks one or keeps the new name
  const [maybe, setMaybe] = useState<{ id: string; name: string; phone: string | null }[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const [priceListMsg, setPriceListMsg] = useState<string | null>(null);
  // Text that was in the box when the current recording started; new speech is appended to it
  const baseTextRef = useRef("");
  const [distanceMsg, setDistanceMsg] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  // The pickup/dropoff pair the current distance belongs to
  const [measuredRoute, setMeasuredRoute] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(!isNew);
  const [recurringId, setRecurringId] = useState<string | null>(null);
  // "Paid on the spot" payment for this ride, if any
  // Flight status from the airport (saved on the ride by the server)
  const [flight, setFlight] = useState<Parameters<typeof flightLabel>[0] | null>(null);
  const [flightBusy, setFlightBusy] = useState(false);
  const [flightMsg, setFlightMsg] = useState<string | null>(null);
  const [ridePayment, setRidePayment] = useState<{
    id: string; method: string | null; amount: number; collected_by?: string | null; settled_at?: string | null;
  } | null>(null);
  const [payMethod, setPayMethod] = useState("cash");
  // Driver confirmation (as saved in the database)
  type Confirm = Pick<Ride, "driver_id" | "driver_status" | "driver_token" | "driver_sent_at" | "driver_responded_at" | "declined_driver_ids">;
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  };

  // Load lists + existing ride
  useEffect(() => {
    supabase.from("customers").select("*").eq("org_id", orgId).order("name")
      .then(({ data }) => setCustomers((data ?? []) as Customer[]));
    supabase.from("customer_stats").select("customer_id, last_ride_date, next_ride_date").eq("org_id", orgId)
      .then(({ data }) => setRecentCustomers(new Map((data ?? [])
        .map((x) => [x.customer_id as string, (x.last_ride_date ?? x.next_ride_date ?? "") as string]))));
    supabase.from("drivers").select("*").eq("org_id", orgId).eq("active", true).order("is_self", { ascending: false }).order("name")
      .then(({ data }) => setDrivers((data ?? []) as Driver[]));
  }, [orgId]);

  useEffect(() => {
    if (isNew) {
      setForm({ ...emptyForm(), customer_id: presetCustomer });
      setSource("");
      setSaved(false);
      return;
    }
    supabase.from("rides").select("*").eq("id", id).single().then(({ data, error }) => {
      if (error || !data) {
        setError("הנסיעה לא נמצאה");
        return;
      }
      const r = data as Ride;
      const rx = r as Ride & { moved_to?: string | null; moved_from?: string | null };
      orig.current = { date: r.ride_date, time: r.ride_time ? r.ride_time.slice(0, 5) : "", status: r.status };
      setMoved({ to: rx.moved_to ?? null, from: rx.moved_from ?? null });
      setForm({
        customer_id: r.customer_id ?? "",
        new_customer_name: "",
        new_customer_phone: "",
        driver_id: r.driver_id ?? "",
        ride_date: r.ride_date,
        ride_time: r.ride_time?.slice(0, 5) ?? "",
        pickup: r.pickup ?? "",
        dropoff: r.dropoff ?? "",
        flight_number: r.flight_number ?? "",
        passengers: r.passengers?.toString() ?? "",
        distance_km: r.distance_km?.toString() ?? "",
        duration_min: r.duration_min?.toString() ?? "",
        price: r.price?.toString() ?? "",
        driver_cost: r.driver_cost?.toString() ?? "",
        notes: r.notes ?? "",
        passenger_name: (r as { passenger_name?: string | null }).passenger_name ?? "",
        status: r.status,
        driver_collects: !!(r as Ride & { driver_collects?: boolean }).driver_collects,
      });
      setFlight(r);
      setSource(r.source_text ?? "");
      setNeedSummary(!r.source_text);
      setRecurringId(r.recurring_id ?? null);
      supabase.from("customer_payments").select("id, method, amount, collected_by, settled_at").eq("ride_id", r.id).maybeSingle()
        .then(({ data }) => setRidePayment(data ? { ...data, amount: Number(data.amount) } : null));
      setConfirm({
        driver_id: r.driver_id, driver_status: r.driver_status ?? "none", driver_token: r.driver_token,
        driver_sent_at: r.driver_sent_at, driver_responded_at: r.driver_responded_at,
        declined_driver_ids: r.declined_driver_ids ?? [],
      });
      setMeasuredRoute(r.distance_km != null ? routeKey(r.pickup ?? "", r.dropoff ?? "") : null);
      setSaved(true);
    });
  }, [id, isNew]);

  useEffect(() => {
    if (!form.ride_date) return;
    supabase.from("rides")
      .select("id, driver_id, ride_date, ride_time, duration_min, pickup, dropoff, status")
      .eq("org_id", orgId).eq("ride_date", form.ride_date).eq("status", "active").not("driver_id", "is", null)
      .then(({ data }) => setDayRides((data ?? []) as TimedRide[]));
    loadAbsences(orgId, form.ride_date, form.ride_date).then(setDayAbsences);
  }, [orgId, form.ride_date]);

  // Price memory: suggest price + subcontractor cost for customer & route.
  // A value we filled in ourselves is replaced when the customer or route changes; a typed one is kept.
  const autoPrice = useRef<{ price: string; driver_cost: string } | null>(null);

  // The chosen driver's usual pay (fixed or % of the price). When set, it wins over the route's driver cost.
  const chosenDriver = drivers.find((d) => d.id === form.driver_id);
  const driverRule = chosenDriver && !chosenDriver.is_self && (chosenDriver.default_cost != null || chosenDriver.cost_percent != null)
    ? chosenDriver : null;
  const driverRuleRef = useRef(driverRule);
  driverRuleRef.current = driverRule;
  const autoDriverCost = useRef<string | null>(null);
  useEffect(() => {
    if (!driverRule) {
      // Switched to a driver without a usual price: undo the amount we put in for the previous one
      const was = autoDriverCost.current;
      if (was) setForm((f) => (f.driver_cost === was ? { ...f, driver_cost: autoPrice.current?.driver_cost ?? "" } : f));
      autoDriverCost.current = null;
      return;
    }
    const price = Number(form.price);
    const val = driverRule.default_cost != null ? String(driverRule.default_cost)
      : form.price.trim() && price > 0 ? String(Math.round(price * driverRule.cost_percent! / 100)) : "";
    if (!val) return;
    setForm((f) => {
      const cur = f.driver_cost;
      const mayReplace = !cur || cur === autoDriverCost.current || cur === autoPrice.current?.driver_cost;
      return mayReplace && cur !== val ? { ...f, driver_cost: val } : f;
    });
    autoDriverCost.current = val;
  }, [form.driver_id, form.price, driverRule?.default_cost, driverRule?.cost_percent]);
  useEffect(() => {
    const hasRoute = form.pickup.trim() && form.dropoff.trim();
    if (!hasRoute && !form.customer_id) {
      setHint(null);
      return;
    }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc("suggest_price", {
        p_org: orgId,
        p_customer: form.customer_id || null,
        p_pickup: form.pickup,
        p_dropoff: form.dropoff,
      });
      const s = (data as { price: number | null; driver_cost: number | null; source: string }[] | null)?.[0];
      const prev = autoPrice.current;
      const next = { price: s?.price?.toString() ?? "", driver_cost: s?.driver_cost?.toString() ?? "" };
      setHint(s ? `${PRICE_SOURCE[s.source] ?? "מהמחירון"}: ${money(s.price)} · עלות קבלן ${money(s.driver_cost)}` : null);
      setForm((f) => {
        const take = (cur: string, was: string | undefined, val: string) =>
          !cur || (was !== undefined && cur === was) ? val : cur;
        return {
          ...f, price: take(f.price, prev?.price, next.price),
          driver_cost: driverRuleRef.current ? f.driver_cost : take(f.driver_cost, prev?.driver_cost, next.driver_cost),
        };
      });
      autoPrice.current = s ? next : prev && { price: "", driver_cost: "" };
    }, 500);
    return () => clearTimeout(t);
  }, [orgId, form.customer_id, form.pickup, form.dropoff]);

  // Estimated distance: calculated once per pickup/dropoff pair, can be edited by hand
  const measure = async (force = false) => {
    const key = routeKey(form.pickup, form.dropoff);
    if (!form.pickup.trim() || !form.dropoff.trim()) return;
    if (!force && key === measuredRoute) return;
    setMeasuring(true);
    setDistanceMsg(null);
    const { data, error } = await supabase.functions.invoke("estimate-distance", {
      body: { pickup: form.pickup, dropoff: form.dropoff, org_id: orgId },
    });
    setMeasuring(false);
    setMeasuredRoute(key);
    if (error || data?.distance_km == null) {
      setDistanceMsg("לא הצלחנו לחשב מרחק לכתובות האלה. אפשר להזין ידנית.");
      return;
    }
    setForm((f) => ({ ...f, distance_km: String(data.distance_km), duration_min: String(data.duration_min ?? "") }));
    if (!isNew && id && !force && saved) {
      // Existing ride opened without a distance: store it quietly, the ride stays "saved"
      await supabase.from("rides")
        .update({ distance_km: data.distance_km, duration_min: data.duration_min ?? null }).eq("id", id);
    } else {
      setSaved(false);
    }
    setDistanceMsg(data.source === "previous_ride" ? "לפי נסיעה קודמת במסלול הזה" : "חושב לפי Google Maps");
  };

  useEffect(() => {
    if (!form.pickup.trim() || !form.dropoff.trim()) return;
    const t = setTimeout(() => measure(false), 1200);
    return () => clearTimeout(t);
  }, [form.pickup, form.dropoff]);

  // Save this ride's price and contractor cost as the price for this route (customer-specific, or general)
  const saveToPriceList = async () => {
    setPriceListMsg(null);
    const customerId = form.customer_id || null;
    const key = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();
    let query = supabase.from("price_list").select("id, pickup, dropoff").eq("org_id", orgId);
    query = customerId ? query.eq("customer_id", customerId) : query.is("customer_id", null);
    const { data: existing } = await query;
    const same = (existing ?? []).find((r) => key(r.pickup) === key(form.pickup) && key(r.dropoff) === key(form.dropoff));
    const row = {
      customer_id: customerId,
      pickup: form.pickup.trim(),
      dropoff: form.dropoff.trim(),
      price: numOrNull(form.price),
      driver_cost: numOrNull(form.driver_cost),
    };
    const { error } = same
      ? await supabase.from("price_list").update(row).eq("id", same.id)
      : await supabase.from("price_list").insert({ org_id: orgId, ...row });
    setPriceListMsg(error ? `שגיאה: ${error.message}` : same ? "עודכן במחירון ✓" : "נשמר במחירון ✓");
  };

  const checkFlight = async () => {
    if (!id) return;
    setFlightBusy(true);
    setFlightMsg(null);
    const { data, error } = await supabase.functions.invoke("flight-check", { body: { ride_id: id } });
    setFlightBusy(false);
    if (error) {
      const ctx = (error as { context?: Response }).context;
      const detail = ctx ? await ctx.json().then((b) => b?.error).catch(() => null) : null;
      return setFlightMsg(detail || "הבדיקה נכשלה");
    }
    if (!data.found) return setFlightMsg("הטיסה לא נמצאה בנתוני נתב״ג להיום ולמחר");
    setFlight({
      flight_status: data.status, flight_status_he: data.status_he,
      flight_scheduled: data.scheduled, flight_estimated: data.estimated,
      flight_direction: data.direction ?? null,
    });
  };

  const markPaid = async () => {
    if (!id || !form.customer_id || !form.price) return;
    const { data, error } = await supabase.from("customer_payments").insert({
      org_id: orgId, customer_id: form.customer_id, ride_id: id, amount: Number(form.price), method: payMethod,
      paid_on: form.ride_date <= today() ? form.ride_date : today(),
      // Ride marked "driver collects" with a contractor: the money is with the driver until settled
      collected_by: form.driver_collects && driver && !driver.is_self ? driver.id : null,
      note: form.driver_collects && driver && !driver.is_self ? "נגבה ע״י הנהג" : null,
    }).select("id, method, amount, collected_by, settled_at").single();
    if (error) return setError(error.message);
    setRidePayment({ ...data, amount: Number(data.amount) });
  };

  const unmarkPaid = async () => {
    if (!ridePayment) return;
    await supabase.from("customer_payments").delete().eq("id", ridePayment.id);
    setRidePayment(null);
  };

  const parse = async (textOverride?: string) => {
    const text = (textOverride ?? source).trim();
    if (!text) return;
    setParsing(true);
    setError(null);
    const { data, error } = await supabase.functions.invoke("parse-ride", {
      body: { text, org_id: orgId, today: today() },
    });
    setParsing(false);
    if (error || !data?.ride) {
      setError("הפענוח נכשל. אפשר למלא ידנית.");
      return;
    }
    const p = data.ride as ParsedRide;
    setForm((f) => ({
      ...f,
      customer_id: p.customer_id ?? f.customer_id,
      new_customer_name: !p.customer_id && p.customer_name ? p.customer_name : f.new_customer_name,
      new_customer_phone: !p.customer_id && p.customer_phone ? p.customer_phone : f.new_customer_phone,
      ride_date: p.ride_date ?? f.ride_date,
      ride_time: p.ride_time ?? f.ride_time,
      pickup: p.pickup ?? f.pickup,
      dropoff: p.dropoff ?? f.dropoff,
      flight_number: p.flight_number ?? f.flight_number,
      passengers: p.passengers?.toString() ?? f.passengers,
      price: p.price?.toString() ?? f.price,
      driver_cost: p.driver_cost?.toString() ?? f.driver_cost,
      driver_id: p.driver_id ?? f.driver_id,
      notes: p.notes ?? f.notes,
      passenger_name: p.passenger_name ?? f.passenger_name,
    }));
    setMissing(p.missing ?? []);
    setMaybe(p.customer_id ? [] : (p.customer_candidates ?? []));
    setSaved(false);
  };

  // Shared message: put it in the box and fill the form once; the user checks and saves
  useEffect(() => {
    if (!sharedText || sharedDone.current) return;
    sharedDone.current = true;
    setSource(sharedText);
    parse(sharedText);
    const next = new URLSearchParams(params);
    next.delete("text");
    setParams(next, { replace: true }); // a refresh will not parse again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedText]);

  // The ride as loaded (to notice a date/time change) and its "moved" links
  const orig = useRef<{ date: string; time: string; status: string } | null>(null);
  const [moved, setMoved] = useState<{ to: string | null; from: string | null }>({ to: null, from: null });
  const [movedInfo, setMovedInfo] = useState<string | null>(null);
  useEffect(() => {
    const other = moved.to ?? moved.from;
    if (!other) { setMovedInfo(null); return; }
    supabase.from("rides").select("ride_date, ride_time").eq("id", other).maybeSingle().then(({ data }) => {
      const o = data as { ride_date: string; ride_time: string | null } | null;
      setMovedInfo(o ? `${dayLabel(o.ride_date)}${o.ride_time ? ` ${shortTime(o.ride_time)}` : ""}` : null);
    });
  }, [moved.to, moved.from]);

  // Delete = hidden archive (only the platform admin can see and restore). Two confirmations.
  const [deleting, setDeleting] = useState(false);
  const confirm_ = (m: string) => window.confirm(m);
  const canDelete = !isNew && canEdit && form.status !== "deleted";
  const deleteRide = async () => {
    if (ridePayment) {
      alert("רשום תשלום על הנסיעה הזו. קודם בטלו את התשלום, ואז אפשר למחוק.");
      return;
    }
    const told = driver && !driver.is_self && confirm && confirm.driver_id === driver.id &&
      (confirm.driver_status === "sent" || confirm.driver_status === "confirmed");
    const past = form.ride_date < today();
    const msg = "למחוק את הנסיעה?" +
      (past ? "\nהנסיעה כבר עברה: היא תצא מהדוחות ומהחשבון של הלקוח." : "") +
      (told ? `\n\n${driver!.name} כבר קיבל את הנסיעה. זכרו לעדכן אותו.` : "");
    if (!confirm_(msg)) return;
    if (!confirm_("אישור שני: הנסיעה תימחק ולא תופיע יותר במערכת. למחוק?")) return;
    setDeleting(true);
    const { error } = await supabase.rpc("delete_ride", { p_id: id! });
    setDeleting(false);
    if (error) { setError(error.message.includes("delete_ride") ? "צריך להריץ את עדכון 0032 ב-Supabase" : error.message); return; }
    if (window.history.length > 1) navigate(-1); else navigate("/", { replace: true });
  };

  useEffect(() => {
    if (!needSummary || isNew || !form.ride_date) return;
    if (form.customer_id && customers.length === 0) return; // wait for the customer's name
    const cust = customers.find((c) => c.id === form.customer_id)?.name;
    const parts = [
      cust && `לקוח: ${cust}`,
      `${dayLabel(form.ride_date)}${form.ride_time ? ` ${form.ride_time.slice(0, 5)}` : ""}`,
      form.pickup && `מ${form.pickup}`,
      form.dropoff && `ל${form.dropoff}`,
      form.flight_number && `טיסה ${form.flight_number}`,
      form.passengers && `${form.passengers} נוסעים`,
      form.notes && `הערות: ${form.notes}`,
    ].filter(Boolean) as string[];
    const text = parts.join(" · ");
    summaryRef.current = text;
    setSource(text);
    setNeedSummary(false);
  }, [needSummary, isNew, form, customers]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    // Required: date, time, pickup, destination; a flight number when the ride is to/from Ben Gurion
    if (form.status === "active") {
      const miss = [
        !form.ride_date && "תאריך", !form.ride_time && "שעה",
        !form.pickup.trim() && "מוצא", !form.dropoff.trim() && "יעד",
        (isAirport(form.pickup) || isAirport(form.dropoff)) && !form.flight_number.trim() && "מספר טיסה (נסיעה לנתב״ג או ממנו)",
      ].filter(Boolean) as string[];
      if (miss.length) { setError(`חסר: ${miss.join(", ")}`); return; }
    }

    // Date/time changed on an existing ride: offer to keep the old one in the diary as "נסיעה הוזזה"
    const o = orig.current;
    let moveTo: { date: string; time: string } | null = null;
    if (!isNew && o && o.status === "active" && form.status === "active" && (form.ride_date !== o.date || form.ride_time !== o.time)) {
      if (window.confirm(`התאריך או השעה השתנו.\n\nאישור = "נסיעה הוזזה": נוצרת נסיעה חדשה ב-${dayLabel(form.ride_date)} ${form.ride_time}, והנסיעה הקודמת נשארת ביומן מסומנת באדום "נסיעה הוזזה".\nביטול = רק לעדכן את התאריך והשעה של הנסיעה הזו.`)) {
        moveTo = { date: form.ride_date, time: form.ride_time };
      }
    }
    setSaving(true);

    let customerId = form.customer_id || null;
    if (!customerId && form.new_customer_name.trim()) {
      const { data, error } = await supabase.from("customers")
        .insert({ org_id: orgId, name: form.new_customer_name.trim(), phone: strOrNull(form.new_customer_phone) })
        .select().single();
      if (error) {
        setSaving(false);
        setError(error.message);
        return;
      }
      customerId = (data as Customer).id;
      setCustomers((c) => [...c, data as Customer]);
    }

    const row = {
      org_id: orgId,
      customer_id: customerId,
      driver_id: form.driver_id || null,
      ride_date: moveTo ? o!.date : form.ride_date,
      ride_time: moveTo ? strOrNull(o!.time) : strOrNull(form.ride_time),
      pickup: strOrNull(form.pickup),
      dropoff: strOrNull(form.dropoff),
      flight_number: strOrNull(form.flight_number)?.toUpperCase().replace(/\s/g, "") ?? null,
      passengers: numOrNull(form.passengers),
      price: numOrNull(form.price),
      driver_cost: numOrNull(form.driver_cost),
      distance_km: numOrNull(form.distance_km),
      duration_min: numOrNull(form.duration_min),
      notes: strOrNull(form.notes),
      passenger_name: strOrNull(form.passenger_name),
      status: form.status,
      // The generated summary is not a real message: do not store it
      source_text: source === summaryRef.current ? null : strOrNull(source),
      driver_collects: form.driver_collects,
    };

    // Only when the screen still thinks the ride is unassigned (not when you removed the driver yourself)
    if (!isNew && !row.driver_id && !confirm?.driver_id) {
      const { data: cur } = await supabase.from("rides").select("driver_id, offer_taken_at").eq("id", id).single();
      const c = cur as { driver_id: string | null; offer_taken_at?: string | null } | null;
      if (c?.driver_id && c.offer_taken_at) row.driver_id = c.driver_id; // taken from "שליחה לכל הנהגים" meanwhile
    }
    const CONFIRM_COLS = "id, driver_id, driver_status, driver_token, driver_sent_at, driver_responded_at, declined_driver_ids";
    const res = isNew
      ? await supabase.from("rides").insert(row).select(CONFIRM_COLS).single()
      : await supabase.from("rides").update(row).eq("id", id).select(CONFIRM_COLS).single();

    if (!res.error && moveTo) {
      const mv = await supabase.rpc("move_ride", { p_id: id!, p_date: moveTo.date, p_time: moveTo.time });
      setSaving(false);
      if (mv.error) { setError(mv.error.message.includes("move_ride") ? "צריך להריץ את עדכון 0032 ב-Supabase" : mv.error.message); return; }
      navigate(`/rides/${mv.data as string}`, { replace: true });
      return;
    }
    setSaving(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    if (orig.current) orig.current = { ...orig.current, date: form.ride_date, time: form.ride_time, status: form.status };
    setForm((f) => ({ ...f, customer_id: customerId ?? "", new_customer_name: "", new_customer_phone: "" }));
    setConfirm(res.data as unknown as Confirm);
    setSaved(true);
    if (isNew) navigate(`/rides/${(res.data as { id: string }).id}`, { replace: true });
  };

  const driver = drivers.find((d) => d.id === form.driver_id);

  const target = { id, ride_time: strOrNull(form.ride_time), duration_min: numOrNull(form.duration_min) };
  const availability = new Map<string, Availability>(
    drivers.map((d) => [d.id, driverAvailability(d.id, target, dayRides)]),
  );
  const availLabel = (a: Availability | undefined) => {
    if (!a || !form.ride_time) return "";
    if (a.kind === "free") return "✓ פנוי · ";
    const iv = interval(a.with);
    if (a.kind === "busy" && iv) return `✗ תפוס ${hhmm(iv.start)}–${hhmm(iv.end)} · `;
    return "? יש נסיעה בלי שעה · ";
  };
  // Free drivers first (keeps the owner on top within each group)
  const rank = (d: Driver) => {
    const k = availability.get(d.id)?.kind;
    const declinedRank = confirm?.declined_driver_ids?.includes(d.id) ? 10
      : absenceOf(d.id, form.ride_date, dayAbsences) ? 20 : 0;
    return declinedRank + (k === "free" ? 0 : k === "unknown" ? 1 : 2) * 2 + (d.is_self ? 0 : 1);
  };
  const sortedDrivers = [...drivers].sort((a, b) => rank(a) - rank(b));
  const declinedNames = (confirm?.declined_driver_ids ?? [])
    .map((x) => drivers.find((d) => d.id === x)?.name).filter(Boolean) as string[];
  // The confirmation state applies only to the driver that is saved on the ride
  const confirmForDriver = confirm && driver && confirm.driver_id === driver.id ? confirm : null;
  const responseUrl = confirmForDriver?.driver_token ? `${window.location.origin}/d/${confirmForDriver.driver_token}` : null;

  const markSent = async () => {
    if (!id || !confirmForDriver || confirmForDriver.driver_status === "confirmed") return;
    const now = new Date().toISOString();
    await supabase.from("rides")
      .update({ driver_status: "sent", driver_sent_at: now, unconfirmed_alert_at: null }).eq("id", id);
    setConfirm({ ...confirmForDriver, driver_status: "sent", driver_sent_at: now });
  };

  const markConfirmed = async () => {
    if (!id) return;
    const now = new Date().toISOString();
    await supabase.from("rides").update({ driver_status: "confirmed", driver_responded_at: now }).eq("id", id);
    if (confirm) setConfirm({ ...confirm, driver_status: "confirmed", driver_responded_at: now });
  };
  const timeOf = (iso: string | null) =>
    iso ? new Date(iso).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) : "";
  const chosenAvail = driver ? availability.get(driver.id) : undefined;
  const onVacation = (d: Driver) => absenceOf(d.id, form.ride_date, dayAbsences);
  const chosenVacation = driver ? onVacation(driver) : null;
  const everyoneOff = allOff(form.ride_date, dayAbsences);
  const freeCount = drivers.filter((d) => availability.get(d.id)?.kind === "free" && !onVacation(d)).length;
  const customer = customers.find((c) => c.id === form.customer_id);
  const profit = form.price && driver && !driver.is_self
    ? Number(form.price) - Number(form.driver_cost || 0) : null;

  const message = rideMessage({
    ride_date: form.ride_date,
    ride_time: strOrNull(form.ride_time),
    pickup: strOrNull(form.pickup),
    dropoff: strOrNull(form.dropoff),
    flight_number: strOrNull(form.flight_number),
    passengers: numOrNull(form.passengers),
    notes: strOrNull(form.notes),
    customer_name: customer?.name,
    customer_phone: customer?.phone,
    driver_cost: numOrNull(form.driver_cost),
    distance_km: numOrNull(form.distance_km),
    duration_min: numOrNull(form.duration_min),
    response_url: responseUrl,
    collect_amount: form.driver_collects ? numOrNull(form.price) : null,
  });

  if (isNew && !canEdit) return <Navigate to="/" replace />;

  return (
    <form onSubmit={save} className="stack">
      <h2>{isNew ? "נסיעה חדשה" : "פרטי נסיעה"}</h2>
      {form.status === "moved" && (
        <div className="alert moved-banner">
          🔀 נסיעה הוזזה{movedInfo ? ` ל${movedInfo}` : ""}.{" "}
          {moved.to && <Link to={`/rides/${moved.to}`}>לנסיעה החדשה ←</Link>}
        </div>
      )}
      {form.status === "active" && moved.from && (
        <span className="small muted">🔀 הוזזה{movedInfo ? ` מ${movedInfo}` : ""} · <Link to={`/rides/${moved.from}`}>לנסיעה המקורית</Link></span>
      )}
      {!isNew && recurringId && (
        <p className="small">🔁 נסיעה קבועה. שינוי כאן משנה רק את התאריך הזה. <Link to={`/recurring?edit=${recurringId}`}>עריכת הנסיעה הקבועה</Link></p>
      )}
      {!isNew && !recurringId && saved && canEdit && (
        <p className="small"><Link to={`/recurring?from=${id}`}>🔁 הפיכה לנסיעה קבועה</Link></p>
      )}

      <fieldset disabled={!canEdit} className="plain stack">
      {sharedText && (
        <div className="alert">📩 הודעה ששותפה לאפליקציה. בדקו שהפרטים נכונים, תקנו מה שצריך ושמרו.</div>
      )}
      {canEdit && (<div className="panel stack">
        <label>
          {isNew ? "הודעה על הנסיעה" : "פרטי הנסיעה"}
          <textarea rows={isNew ? 4 : 3} value={source} onChange={(e) => setSource(e.target.value)}
            placeholder="הדביקו כאן הודעה, או לחצו הקלטה" />
          <span className="small muted">
            {isNew
              ? "אפשר להדביק הודעה מוואטסאפ או ממייל, או להקליט, ואז \"מלא אוטומטית\". למשל: מחר ב-5 בבוקר מהרצל 12 רמת גן לנתב״ג, טיסה LY315, 3 נוסעים"
              : "כדי לשנות: הוסיפו בהקלטה או בכתיבה מה השתנה (למשל \"השעה 18:00\"), ואז \"מלא אוטומטית\". אפשר גם לתקן ישר בשדות למטה."}
          </span>
        </label>
        <div className="row">
          <VoiceButton
            label={source.trim() ? "🎤 הוספה בהקלטה" : "🎤 הקלטה"}
            onStart={() => { baseTextRef.current = source.trim(); }}
            onText={(t) => setSource(joinText(baseTextRef.current, t))}
            onEnd={(t) => parse(joinText(baseTextRef.current, t))}
          />
          <button type="button" className="btn primary" onClick={() => parse()} disabled={parsing || !source.trim()}>
            {parsing ? "מפענח…" : "✨ מלא אוטומטית"}
          </button>
          {source.trim() && (
            <button type="button" className="btn link small" onClick={() => { setSource(""); setMissing([]); }}>ניקוי</button>
          )}
        </div>
        {missing.length > 0 && (
          <div className="alert">
            חסר: {missing.join(", ")}
            <div className="small">אין צורך להקליט מההתחלה: לחצו "הוספה בהקלטה" ואמרו רק את מה שחסר.</div>
          </div>
        )}
      </div>)}

      <div className="field">
        <span className="field-label">לקוח</span>
        <CustomerPicker
          customers={customers.filter((c) => !c.archived_at || c.id === form.customer_id)}
          recent={recentCustomers}
          value={form.customer_id}
          newName={form.new_customer_name}
          onSelect={(cid) => set("customer_id", cid)}
          onNewName={(n) => set("new_customer_name", n)}
        />
      </div>
      {(() => {
        const w = customers.find((c) => c.id === form.customer_id)?.warning;
        return w ? (
          <div className="warn-box">
            <strong>⚠️ לקוח בעייתי</strong>
            <span dir="auto">{w}</span>
            <Link to={`/customers/${form.customer_id}`} className="small">לכרטיס הלקוח</Link>
          </div>
        ) : null;
      })()}
      {!form.customer_id && maybe.length > 0 && (
        <div className="alert stack small">
          <span>❓ "{form.new_customer_name || "הלקוח"}" דומה ללקוח קיים. זה אחד מהם?</span>
          <div className="row">
            {maybe.map((c) => (
              <button key={c.id} type="button" className="btn small" onClick={() => { set("customer_id", c.id); setMaybe([]); }}>
                {c.name}{c.phone && <> · <bdi dir="ltr" style={{ whiteSpace: "nowrap" }}>{c.phone}</bdi></>}
              </button>
            ))}
            <button type="button" className="btn link small" onClick={() => setMaybe([])}>לא, לקוח חדש</button>
          </div>
        </div>
      )}
      {!form.customer_id && form.new_customer_name.trim() && (
        <input placeholder="טלפון של הלקוח החדש" dir="ltr" inputMode="tel" value={form.new_customer_phone}
          onChange={(e) => set("new_customer_phone", e.target.value)} />
      )}

      <div className="row">
        <label>תאריך<input type="date" required value={form.ride_date} onChange={(e) => set("ride_date", e.target.value)} /></label>
        <label>שעה<input type="time" value={form.ride_time} onChange={(e) => set("ride_time", e.target.value)} /></label>
      </div>
      <label>שם הנוסע (אם לא הלקוח עצמו)<input value={form.passenger_name} onChange={(e) => set("passenger_name", e.target.value)} placeholder="למשל: מר לוי" /></label>
      <label>איסוף<input value={form.pickup} onChange={(e) => set("pickup", e.target.value)} /></label>
      <label>יעד<input value={form.dropoff} onChange={(e) => set("dropoff", e.target.value)} /></label>
      <div className="row">
        <label>מספר טיסה<input dir="ltr" value={form.flight_number} onChange={(e) => set("flight_number", e.target.value)} /></label>
        <label>נוסעים<input type="number" min={1} inputMode="numeric" value={form.passengers} onChange={(e) => set("passengers", e.target.value)} /></label>
      </div>

      {!isNew && form.flight_number.trim() && (
        <div className="row small flight-row">
          {flight && flightLabel(flight)
            ? <span className={`flight-${flightLabel(flight)!.tone}`}>{flightLabel(flight)!.text}</span>
            : <span className="muted">✈️ סטטוס הטיסה עוד לא נבדק</span>}
          <button type="button" className="btn link small" disabled={flightBusy} onClick={checkFlight}>
            {flightBusy ? "בודק…" : "בדיקה עכשיו"}
          </button>
          {flightMsg && <span className="muted">{flightMsg}</span>}
        </div>
      )}

      <label>
        נהג
        <select value={form.driver_id} onChange={(e) => set("driver_id", e.target.value)}>
          <option value="">— לא שובץ —</option>
          {sortedDrivers.map((d) => (
            <option key={d.id} value={d.id}>
              {confirm?.declined_driver_ids?.includes(d.id) ? "✗ סירב · " : onVacation(d) ? "🏖 בחופשה · " : availLabel(availability.get(d.id))}{d.is_self ? `${d.name} (אני)` : d.name} · {d.seats} מקומות{d.car_model ? ` · ${d.car_model}` : ""}
            </option>
          ))}
        </select>
        {driverRule && (
          <span className="small muted">
            תעריף בסיסי לנהג: {driverRule.default_cost != null ? money(driverRule.default_cost) : `${driverRule.cost_percent}% ממחיר הנסיעה`} (נכנס לעלות הקבלן, אפשר לשנות)
          </span>
        )}
      </label>
      {form.ride_time && drivers.length > 0 && (
        <p className="small muted">
          {freeCount} מתוך {drivers.length} נהגים פנויים בשעה {form.ride_time.slice(0, 5)}
          {form.duration_min ? "" : " (בלי מרחק משוער מניחים נסיעה של שעה)"}
        </p>
      )}
      {!isNew && saved && id && !form.driver_id && form.status === "active" && canEdit && form.ride_date >= today() && (
        <BroadcastPanel rideId={id} ride={{
          ride_date: form.ride_date, ride_time: strOrNull(form.ride_time), pickup: strOrNull(form.pickup), dropoff: strOrNull(form.dropoff),
          passengers: numOrNull(form.passengers), flight_number: strOrNull(form.flight_number), driver_cost: numOrNull(form.driver_cost),
        }}
          onTaken={async (driverId) => {
            // A driver took it: show him (and keep a later save from removing him)
            setForm((f) => ({ ...f, driver_id: driverId }));
            const { data } = await supabase.from("rides")
              .select("driver_id, driver_status, driver_token, driver_sent_at, driver_responded_at, declined_driver_ids").eq("id", id).single();
            if (data) setConfirm(data as unknown as Confirm);
          }} />
      )}
      {!form.driver_id && confirm?.driver_status === "declined" && declinedNames.length > 0 && (
        <div className="alert">✗ {declinedNames.join(", ")} לא יכול/ים לקחת את הנסיעה. בחרו נהג אחר.</div>
      )}
      {confirmForDriver && !driver!.is_self && form.status === "active" && (
        <div className="row small confirm-line">
          {confirmForDriver.driver_status === "confirmed" && <span className="ok-text">✓ {driver!.name} אישר{confirmForDriver.driver_responded_at ? ` (${timeOf(confirmForDriver.driver_responded_at)})` : ""}</span>}
          {confirmForDriver.driver_status === "sent" && (
            <>
              <span>❓ נשלח ל{driver!.name} ב-{timeOf(confirmForDriver.driver_sent_at)}, ממתין לאישור</span>
              <button type="button" className="btn link small" onClick={markConfirmed}>אישר בטלפון</button>
            </>
          )}
          {confirmForDriver.driver_status === "none" && (
            <>
              <span className="muted">עוד לא נשלח לנהג</span>
              <button type="button" className="btn link small" onClick={markConfirmed}>סימון כאושר</button>
            </>
          )}
        </div>
      )}
      {form.driver_id && confirm && confirm.driver_id !== form.driver_id && !isNew && (
        <p className="small muted">שמרו כדי לשבץ את הנהג. אחרי השמירה יופיע כפתור שליחה עם קישור לאישור.</p>
      )}
      {everyoneOff && (
        <div className="alert">🏖 כל הנהגים בחופשה בתאריך הזה{everyoneOff.note ? ` (${everyoneOff.note})` : ""}.</div>
      )}
      {chosenVacation && !everyoneOff && (
        <div className="alert">🏖 {driver!.name} בחופשה ב-{rangeLabel(chosenVacation)}{chosenVacation.note ? ` (${chosenVacation.note})` : ""}.</div>
      )}
      {chosenAvail?.kind === "busy" && (
        <div className="alert">
          ⚠️ ל{driver!.name} כבר יש נסיעה באותו זמן: {chosenAvail.with.ride_time?.slice(0, 5)} {chosenAvail.with.pickup ?? "?"} ← {chosenAvail.with.dropoff ?? "?"}
        </div>
      )}
      {driver && form.passengers && Number(form.passengers) > driver.seats && (
        <div className="alert">⚠️ {form.passengers} נוסעים, וברכב של {driver.name} יש רק {driver.seats} מקומות</div>
      )}

      <div className="row">
        <label>מחיר ללקוח ₪<input type="number" step="0.01" inputMode="decimal" value={form.price} onChange={(e) => set("price", e.target.value)} /></label>
        {!driver?.is_self && (
          <label>עלות קבלן ₪<input type="number" step="0.01" inputMode="decimal" value={form.driver_cost} onChange={(e) => set("driver_cost", e.target.value)} /></label>
        )}
      </div>
      {driver && form.status === "active" && (
        <label className="row check small">
          <input type="checkbox" checked={form.driver_collects} onChange={(e) => set("driver_collects", e.target.checked)} />
          💵 הנהג גובה מהלקוח{form.price ? ` (${money(Number(form.price))})` : ""}
        </label>
      )}
      {hint && <p className="small muted">💡 {hint}</p>}
      {!isNew && saved && form.customer_id && form.price && form.status === "active" && (
        <div className="row small paid-line">
          {ridePayment ? (
            <>
              <span className="ok-text">
                ✓ {ridePayment.collected_by ? `נגבה ע״י ${drivers.find((d) => d.id === ridePayment.collected_by)?.name ?? "הנהג"}` : "שולם במקום"}
                {" "}({PAYMENT_METHODS[ridePayment.method ?? "other"]}, {money(ridePayment.amount)})
                {ridePayment.collected_by ? (ridePayment.settled_at ? " · הוסדר" : " · אצל הנהג") : ""}
              </span>
              <button type="button" className="btn link small" onClick={unmarkPaid}>ביטול</button>
            </>
          ) : (
            <>
              <span className="muted">תשלום:</span>
              <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="inline-select">
                {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button type="button" className="btn small" onClick={markPaid}>
                {form.driver_collects && driver && !driver.is_self ? `✓ ${driver.name} גבה` : "✓ שולם במקום"}
              </button>
            </>
          )}
        </div>
      )}
      {form.pickup.trim() && form.dropoff.trim() && (form.price || form.driver_cost) && (
        <div className="row small">
          <button type="button" className="btn link small" onClick={saveToPriceList}>
            שמירת המחיר במחירון{customer ? ` ל${customer.name}` : " (כללי)"}
          </button>
          {priceListMsg && <span className="muted">{priceListMsg}</span>}
        </div>
      )}
      {profit != null && <p className="small">רווח מהנסיעה: <strong>{money(profit)}</strong></p>}

      <div className="row">
        <label>מרחק משוער (ק״מ)
          <input type="number" step="0.1" min={0} inputMode="decimal" value={form.distance_km}
            onChange={(e) => set("distance_km", e.target.value)} />
        </label>
        <label>זמן נסיעה (דק׳)
          <input type="number" min={0} inputMode="numeric" value={form.duration_min}
            onChange={(e) => set("duration_min", e.target.value)} />
        </label>
      </div>
      <div className="row small muted">
        <span>{measuring ? "מחשב מרחק…" : distanceMsg ?? ""}</span>
        {form.pickup.trim() && form.dropoff.trim() && !measuring && (
          <button type="button" className="btn link small" onClick={() => measure(true)}>חישוב מחדש</button>
        )}
      </div>

      <label>הערות<textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} /></label>

      {!isNew && (
        <label className="row check">
          <input type="checkbox" checked={form.status === "cancelled"} disabled={form.status === "moved"}
            onChange={(e) => set("status", e.target.checked ? "cancelled" : "active")} />
          הנסיעה בוטלה
        </label>
      )}

      </fieldset>

      {canEdit && saved && !isNew && driver && customer && form.status === "active" && (
        <div className="panel stack small">
          <strong>פרטי הנהג ללקוח</strong>
          {!driver.is_self && confirmForDriver?.driver_status !== "confirmed" && (
            <span className="muted">❓ {driver.name} עוד לא אישר. מומלץ לשלוח ללקוח אחרי האישור.</span>
          )}
          <div className="row">
            <a className="btn" target="_blank" rel="noreferrer" href={waLink(customer.phone, customerDriverMessage({
              customer_name: customer.name, org_name: senderName, ride_date: form.ride_date,
              ride_time: strOrNull(form.ride_time), pickup: strOrNull(form.pickup), flight_number: strOrNull(form.flight_number),
              driver_name: firstNameOf(driver), driver_phone: driver.phone, car_model: null, car_plate: driver.car_plate,
            }))}>💬 שליחה ל{customer.name}</a>
            {!customer.phone && <span className="muted">אין ללקוח טלפון: וואטסאפ ייפתח לבחירת איש קשר</span>}
          </div>
        </div>
      )}

      {!isNew && canEdit && saved && id && (
        <ExchangePanel rideId={id} rideDate={form.ride_date} active={form.status === "active"}
          recurring={!!recurringId} pickup={form.pickup} dropoff={form.dropoff} />
      )}

      {canDelete && (
        <button type="button" className="btn link small danger-link" disabled={deleting} onClick={deleteRide}>
          {deleting ? "מוחק…" : "🗑 מחיקת הנסיעה"}
        </button>
      )}

      {error && <p className="error">{error}</p>}

      {canEdit && <div className="row sticky">
        <button className="btn primary big" disabled={saving}>{saving ? "שומר…" : saved && !isNew ? "נשמר ✓" : "שמירה"}</button>
        {saved && !isNew && driver && !driver.is_self && form.status === "active" && (
          <a className="btn whatsapp big" href={waLink(driver.phone, message)} target="_blank" rel="noreferrer" onClick={markSent}>
            {confirmForDriver?.driver_status === "sent" ? `שליחה שוב ל${driver.name}` : `שליחה ל${driver.name} בוואטסאפ`}
          </a>
        )}
      </div>}
    </form>
  );
}
