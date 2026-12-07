export type Customer = {
  id: string;
  org_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  kind: "private" | "company";
  notes: string | null;
  /** לקוח בעייתי: warning inside this business only */
  warning?: string | null;
  warning_at?: string | null;
  warning_by?: string | null;
  report_via?: "whatsapp" | "email";
  default_price?: number | null;
  default_driver_cost?: number | null;
  archived_at?: string | null;
  phone2?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

export type Driver = {
  id: string;
  org_id: string;
  name: string;
  phone: string | null;
  is_self: boolean;
  active: boolean;
  notes: string | null;
  seats: number;
  car_model: string | null;
  car_plate?: string | null;
  email?: string | null;
  report_via?: "whatsapp" | "email";
  /** usual pay per ride (₪), or a percentage of the ride price */
  default_cost?: number | null;
  cost_percent?: number | null;
  archived_at?: string | null;
  phone2?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

export type Ride = {
  id: string;
  org_id: string;
  customer_id: string | null;
  driver_id: string | null;
  ride_date: string;
  ride_time: string | null;
  pickup: string | null;
  dropoff: string | null;
  flight_number: string | null;
  passengers: number | null;
  price: number | null;
  driver_cost: number | null;
  status: "active" | "cancelled" | "moved" | "deleted";
  billed_at: string | null;
  driver_paid_at: string | null;
  notes: string | null;
  /** The traveller, when not the ordering customer (company customers) */
  passenger_name?: string | null;
  source_text: string | null;
  distance_km: number | null;
  duration_min: number | null;
  recurring_id: string | null;
  driver_status: "none" | "sent" | "confirmed" | "declined";
  driver_token: string | null;
  driver_sent_at: string | null;
  driver_responded_at: string | null;
  declined_driver_ids: string[];
  flight_status?: string | null;
  flight_status_he?: string | null;
  flight_direction?: string | null;
  flight_scheduled?: string | null;
  flight_estimated?: string | null;
  flight_checked_at?: string | null;
};

export type RideWithNames = Ride & {
  customer: { name: string; phone?: string | null; warning?: string | null; kind?: string | null } | null;
  driver: { name: string; is_self: boolean; phone?: string | null; car_model?: string | null; car_plate?: string | null } | null;
  customer_reminded_at?: string | null;
};

export type ParsedRide = {
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  /** Similar existing customers when the match was not certain */
  customer_candidates?: { id: string; name: string; phone: string | null }[];
  ride_date: string | null;
  ride_time: string | null;
  pickup: string | null;
  dropoff: string | null;
  flight_number: string | null;
  passengers: number | null;
  price: number | null;
  driver_cost: number | null;
  driver_id: string | null;
  notes: string | null;
  passenger_name?: string | null;
  missing: string[];
};
