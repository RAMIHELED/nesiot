// 🎙️ נהגים משתפים – a short-post feed for everyone using the app (owners, managers, drivers).
// Record up to ~75 seconds → the browser transcribes → AI adds punctuation and removes identifying
// details → the user checks, edits and posts (up to 120 words).
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import { useOrgId } from "../lib/session";
import VoiceButton from "../components/VoiceButton";

type Topic = "story" | "tip" | "question" | "humor";
type Post = {
  id: string; author_name: string; org_name: string | null; topic: Topic; body: string; created_at: string;
  likes: number; liked: boolean; comments: number; mine: boolean;
};
type Comment = { id: string; author_name: string; body: string; created_at: string; mine: boolean };

export const MAX_WORDS = 120;
const TOPICS: Record<Topic, string> = { story: "🚖 סיפור מהכביש", tip: "💡 טיפ", question: "❓ שאלה", humor: "😂 הומור" };
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

function ago(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "עכשיו";
  if (m < 60) return `לפני ${m} דק׳`;
  const h = Math.round(m / 60);
  if (h < 24) return `לפני ${h} שע׳`;
  const d = Math.round(h / 24);
  return d === 1 ? "אתמול" : d < 7 ? `לפני ${d} ימים` : new Date(iso).toLocaleDateString("he-IL");
}

function Composer({ onPosted }: { onPosted: () => void }) {
  const orgId = useOrgId();
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState<Topic>("story");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const n = words(text);

  const tidy = async (raw: string) => {
    setBusy("מסדר את הטקסט…"); setNote(null); setError(null);
    const { data, error } = await supabase.functions.invoke("clean-story", { body: { text: raw } });
    setBusy(null);
    if (error || !data?.text) { setText(raw); return; } // keep the raw transcript
    setText(data.text);
    const parts: string[] = [];
    if (data.removed?.length) parts.push(`הסרתי: ${data.removed.join(", ")}`);
    if (data.warning) parts.push(`⚠️ ${data.warning}`);
    setNote(parts.join(" · ") || null);
  };

  const post = async () => {
    setBusy("מפרסם…"); setError(null);
    const { error } = await supabase.rpc("story_post", { p_org: orgId, p_topic: topic, p_body: text });
    setBusy(null);
    if (error) return setError(error.message.includes("story_post") ? "צריך להריץ את מיגרציה 0024" : error.message);
    setText(""); setNote(null); setOpen(false); onPosted();
  };

  if (!open) return <button className="btn primary big" onClick={() => setOpen(true)}>🎙️ לשתף משהו</button>;
  return (
    <div className="panel stack">
      <div className="row wrap">
        {(Object.keys(TOPICS) as Topic[]).map((t) => (
          <button key={t} type="button" className={`chip ${topic === t ? "on" : ""}`} onClick={() => setTopic(t)}>{TOPICS[t]}</button>
        ))}
      </div>
      <VoiceButton label="🎙️ הקלטה (עד דקה)" maxSeconds={75} onStart={() => { setText(""); setNote(null); }}
        onText={setText} onEnd={tidy} />
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="אפשר להקליט, או לכתוב כאן" />
      {busy && <span className="small muted">{busy}</span>}
      {note && <span className="small">{note}</span>}
      <div className="row between small">
        <span className={n > MAX_WORDS ? "debt-text" : "muted"}>{n} / {MAX_WORDS} מילים{n > MAX_WORDS ? " – צריך לקצר" : ""}</span>
        <span className="muted">בלי שמות של נוסעים, טלפונים ומספרי רכב</span>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={!!busy || n === 0 || n > MAX_WORDS} onClick={post}>פרסום</button>
        <button className="btn" onClick={() => { setOpen(false); setText(""); setNote(null); }}>ביטול</button>
      </div>
    </div>
  );
}

function Comments({ post, onCount }: { post: Post; onCount: (n: number) => void }) {
  const orgId = useOrgId();
  const [list, setList] = useState<Comment[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() =>
    supabase.rpc("story_comments_list", { p_story: post.id }).then(({ data }) => {
      const l = (data ?? []) as Comment[]; setList(l); onCount(l.length);
    }), [post.id, onCount]);
  useEffect(() => { load(); }, [load]);

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const { error } = await supabase.rpc("story_comment", { p_story: post.id, p_org: orgId, p_body: text });
    setBusy(false);
    if (error) return alert(error.message);
    setText(""); load();
  };
  const remove = async (c: Comment) => {
    if (!confirm("למחוק את התגובה?")) return;
    await supabase.rpc("story_delete", { p_story: post.id, p_comment: c.id }); load();
  };
  const report = async (c: Comment) => {
    const reason = prompt("מה הבעיה בתגובה?");
    if (reason === null) return;
    await supabase.rpc("story_report", { p_story: null, p_comment: c.id, p_reason: reason });
    alert("תודה, הדיווח התקבל.");
  };

  return (
    <div className="stack small story-comments">
      {list === null ? <span className="muted">טוען…</span> : list.map((c) => (
        <div key={c.id} className="story-comment">
          <strong>{c.author_name}</strong> <span className="muted">· {ago(c.created_at)}</span>
          <div dir="auto" style={{ whiteSpace: "pre-wrap" }}>{c.body}</div>
          <div className="row">
            {c.mine
              ? <button className="btn link small" onClick={() => remove(c)}>מחיקה</button>
              : <button className="btn link small" onClick={() => report(c)}>דיווח</button>}
          </div>
        </div>
      ))}
      <div className="row">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="תגובה…" maxLength={600}
          onKeyDown={(e) => { if (e.key === "Enter") send(); }} />
        <VoiceButton label="🎙️" maxSeconds={30} onText={setText} />
        <button className="btn primary small" disabled={busy || !text.trim()} onClick={send}>שליחה</button>
      </div>
    </div>
  );
}

function PostCard({ p, onChange, onRemoved }: { p: Post; onChange: (p: Post) => void; onRemoved: () => void }) {
  const [showComments, setShowComments] = useState(false);
  const like = async () => {
    onChange({ ...p, liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) });
    await supabase.rpc("story_like", { p_story: p.id });
  };
  const remove = async () => {
    if (!confirm("למחוק את הפוסט?")) return;
    await supabase.rpc("story_delete", { p_story: p.id, p_comment: null }); onRemoved();
  };
  const report = async () => {
    const reason = prompt("מה הבעיה בפוסט? (פוגע, חושף פרטים של מישהו, פרסומת…)");
    if (reason === null) return;
    await supabase.rpc("story_report", { p_story: p.id, p_comment: null, p_reason: reason });
    alert("תודה, הדיווח התקבל.");
  };
  return (
    <div className="panel stack story-card">
      <div className="row between small">
        <span><strong>{p.author_name}</strong>{p.org_name && p.org_name !== p.author_name ? <span className="muted"> · {p.org_name}</span> : null}</span>
        <span className="muted">{ago(p.created_at)}</span>
      </div>
      <span className="badge story-topic">{TOPICS[p.topic]}</span>
      <div className="story-body" dir="auto">{p.body}</div>
      <div className="row story-actions">
        <button className={`btn link ${p.liked ? "liked" : ""}`} onClick={like}>{p.liked ? "❤️" : "🤍"} {p.likes || ""}</button>
        <button className="btn link" onClick={() => setShowComments(!showComments)}>💬 {p.comments || ""} תגובות</button>
        <span style={{ flex: 1 }} />
        {p.mine
          ? <button className="btn link small" onClick={remove}>מחיקה</button>
          : <button className="btn link small" onClick={report}>דיווח</button>}
      </div>
      {showComments && <Comments post={p} onCount={(n) => n !== p.comments && onChange({ ...p, comments: n })} />}
    </div>
  );
}

export default function Stories() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    const { data, error } = await supabase.rpc("stories_feed", { p_before: before ?? null, p_limit: 20 });
    if (error) { setError(error.message.includes("stories_feed") ? "צריך להריץ את מיגרציה 0024" : error.message); setLoading(false); return; }
    const list = (data ?? []) as Post[];
    setPosts((old) => (before ? [...old, ...list] : list));
    setMore(list.length === 20);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="stack">
      <h2>🎙️ נהגים משתפים</h2>
      <span className="small muted">סיפורים, טיפים ושאלות של נהגים וסדרנים שעובדים עם האפליקציה. מקליטים עד דקה, ואנחנו הופכים לטקסט.</span>
      <Composer onPosted={() => load()} />
      {error && <p className="error">{error}</p>}
      {loading && <p className="muted">טוען…</p>}
      {!loading && posts.length === 0 && !error && <div className="panel small">עוד אין פוסטים. תהיו הראשונים לשתף 🙂</div>}
      {posts.map((p) => (
        <PostCard key={p.id} p={p}
          onChange={(np) => setPosts((list) => list.map((x) => (x.id === np.id ? np : x)))}
          onRemoved={() => setPosts((list) => list.filter((x) => x.id !== p.id))} />
      ))}
      {more && <button className="btn" onClick={() => load(posts[posts.length - 1]?.created_at)}>עוד פוסטים</button>}
      <p className="small muted">פוסט שמקבל 3 דיווחים מוסתר עד לבדיקה. אפשר למחוק פוסט או תגובה שלכם בכל זמן.</p>
    </div>
  );
}
