// Strip at the top only when one of my exchange rides waits for my answer.
// New rides on the exchange show as a count on the menu tab instead.
import { Link, useLocation } from "react-router-dom";
import type { MyOffer } from "../lib/exchange";

export default function ExchangeBanner({ waiting }: { waiting: MyOffer[] }) {
  const { pathname } = useLocation();
  if (waiting.length === 0 || pathname.startsWith("/exchange")) return null;
  const w = waiting[0];
  const text = w.status === "requested"
    ? `${w.taker_name ?? "עסק"} רוצה לקחת נסיעה שלך – לאישור`
    : `${w.taker_name ?? "עסק"} סימן ששילם – לאשר קבלה`;
  return (
    <Link to="/exchange?tab=mine" className="exchange-banner urgent">
      {text}{waiting.length > 1 ? ` (+${waiting.length - 1})` : ""} ←
    </Link>
  );
}
