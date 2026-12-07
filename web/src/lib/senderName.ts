// The name customers see in messages ("תזכורת מגדי"); falls back to the business name.
import { useEffect, useState } from "react";
import { supabase } from "../supabase";

const cache = new Map<string, string | null>();

export function useSenderName(orgId: string | undefined, orgName: string | undefined): string {
  const [name, setName] = useState<string | null>(orgId ? cache.get(orgId) ?? null : null);
  useEffect(() => {
    if (!orgId) return;
    supabase.from("organizations").select("sender_name").eq("id", orgId).single().then(({ data, error }) => {
      if (error) return; // before migration 0030
      const v = (data as { sender_name: string | null }).sender_name?.trim() || null;
      cache.set(orgId, v);
      setName(v);
    });
  }, [orgId]);
  return name || orgName || "";
}

export function clearSenderName(orgId: string) { cache.delete(orgId); }
