// Messages from the platform admin (price change, outage, news), one at a time as a popup.
// "ראיתי" hides it until tomorrow, "אל תציג שוב" hides it for good.
import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { useSession } from "../lib/session";

export type Announcement = { id: string; title: string; body: string; kind: "info" | "warning" | "error"; created_at: string };

export const KIND_ICON: Record<Announcement["kind"], string> = { info: "📢", warning: "⚠️", error: "🔴" };

/** The popup box itself (also used as the preview in the admin screen) */
export function AnnouncementBox({ a, onSeen, onDismiss, busy }: {
  a: Pick<Announcement, "title" | "body" | "kind">;
  onSeen?: () => void; onDismiss?: () => void; busy?: boolean;
}) {
  return (
    <div className={`announce-box announce-${a.kind}`} role="alertdialog" aria-labelledby="announce-title">
      <div className="announce-head">
        <span className="announce-icon">{KIND_ICON[a.kind]}</span>
        <strong id="announce-title">{a.title || "כותרת ההודעה"}</strong>
      </div>
      {a.body && <div className="announce-body" dir="auto">{a.body}</div>}
      <div className="row">
        <button className="btn primary big" disabled={busy} onClick={onSeen}>ראיתי</button>
        <button className="btn" disabled={busy} onClick={onDismiss}>אל תציג שוב</button>
      </div>
    </div>
  );
}

export default function AnnouncementPopup() {
  const { session } = useSession();
  const [queue, setQueue] = useState<Announcement[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!session) return;
    const load = () =>
      supabase.rpc("my_announcements").then(({ data, error }) => {
        if (!error) setQueue((data ?? []) as Announcement[]); // before migration 0020: nothing to show
      });
    load();
    // The phone brings the app back from the background: new messages may have arrived
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - last > 60_000) {
        last = Date.now();
        load();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [session]);

  const current = queue[0];
  if (!current) return null;

  const mark = async (dismiss: boolean) => {
    setBusy(true);
    await supabase.rpc("mark_announcement", { p_id: current.id, p_dismiss: dismiss });
    setBusy(false);
    setQueue((q) => q.slice(1));
  };

  return (
    <div className="announce-overlay">
      <AnnouncementBox a={current} busy={busy} onSeen={() => mark(false)} onDismiss={() => mark(true)} />
      {queue.length > 1 && <span className="small announce-more">עוד {queue.length - 1} הודעות</span>}
    </div>
  );
}
