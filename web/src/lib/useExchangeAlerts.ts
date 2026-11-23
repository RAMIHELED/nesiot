// Exchange counters for the menu badge and the "waiting for you" strip.
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useCanEdit, useOrgId } from "./session";
import { exchangeAlerts, type MyOffer } from "./exchange";

export function useExchangeAlerts() {
  const orgId = useOrgId();
  const canEdit = useCanEdit();
  const { pathname } = useLocation();
  const [fresh, setFresh] = useState(0);
  const [waiting, setWaiting] = useState<MyOffer[]>([]);

  useEffect(() => {
    if (!orgId || !canEdit) return;
    let alive = true;
    const load = () => exchangeAlerts(orgId).then((a) => {
      if (alive) { setFresh(a.fresh); setWaiting(a.waiting); }
    });
    load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, 120_000);
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("exchange-changed", load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("exchange-changed", load);
    };
  }, [orgId, canEdit, pathname]);

  return { fresh: canEdit ? fresh : 0, waiting: canEdit ? waiting : [] };
}
