// Android share target: WhatsApp / Gmail → "Share" → נסיעות opens /share?text=...
// Builds one text from what the app shared and opens a new ride that fills itself from it.
import { Navigate, useSearchParams } from "react-router-dom";

export default function ShareTarget() {
  const [params] = useSearchParams();
  const parts: string[] = [];
  for (const key of ["title", "text", "url"]) {
    const v = (params.get(key) ?? "").trim();
    // Some apps send the same text as title and text: keep it once
    if (v && !parts.some((p) => p.includes(v))) parts.push(v);
  }
  const text = parts.join("\n");
  if (!text) return <Navigate to="/rides/new" replace />;
  return <Navigate to={`/rides/new?text=${encodeURIComponent(text)}`} replace />;
}
