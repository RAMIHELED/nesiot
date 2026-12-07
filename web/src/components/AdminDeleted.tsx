// Platform admin: rides / customers / drivers a business deleted (hidden from its users), with restore.
import { useEffect, useState } from "react";
import { supabase } from "../supabase";

type Item = { kind: "customer" | "driver" | "ride"; id: string; label: string; deleted_at: string };
const KIND: Record<Item["kind"], string> = { customer: "לקוח", driver: "נהג", ride: "נסיעה" };

export default function AdminDeleted({ orgId }: { orgId: string }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    supabase.rpc("admin_deleted_items", { p_org: orgId }).then(({ data, error }) => {
      if (error) setError(error.message.includes("admin_deleted_items") ? "צריך להריץ את עדכון 0032" : error.message);
      else setItems((data ?? []) as Item[]);
    });
  useEffect(() => { load(); }, [orgId]);

  const restore = async (it: Item) => {
    if (!window.confirm(`לשחזר את ה${KIND[it.kind]}: ${it.label}?`)) return;
    const { error } = await supabase.rpc("archive_set", { p_kind: it.kind, p_id: it.id, p_archive: false });
    if (error) setError(error.message); else load();
  };

  return (
    <div className="stack">
      <strong>🗑 נמחקו (מוסתר מהמשתמשים)</strong>
      {error && <span className="small error">{error}</span>}
      {items && items.length === 0 && <span className="small muted">לא נמחק כלום.</span>}
      {items?.map((it) => (
        <div key={`${it.kind}-${it.id}`} className="row between small">
          <span>
            <b>{KIND[it.kind]}</b> · {it.label}
            <span className="muted"> · נמחק {new Date(it.deleted_at).toLocaleDateString("he-IL")}</span>
          </span>
          <button className="btn small" onClick={() => restore(it)}>↩ שחזור</button>
        </div>
      ))}
    </div>
  );
}
