// Email a monthly report (Excel attachment) to a customer or driver of the business.
// The address is looked up here from the business's own records, so this can't be used to mail anyone else.
// Needs secrets: RESEND_API_KEY and REPORT_FROM (e.g. "נסיעות <reports@your-domain.co.il>", a domain verified in Resend).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const REPORT_FROM = Deno.env.get("REPORT_FROM") ?? "";
const MAX_B64 = 4_000_000; // ~3MB file

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "unauthorized" }, 401);
  if (!RESEND_API_KEY || !REPORT_FROM) return json({ error: "email_not_configured" }, 501);

  const b = await req.json().catch(() => ({}));
  const orgId = String(b.org_id ?? "");
  const kind = b.kind === "driver" ? "driver" : b.kind === "customer" ? "customer" : null;
  const id = String(b.id ?? "");
  const fileB64 = String(b.file_base64 ?? "");
  const fileName = String(b.file_name ?? "report.xlsx").replace(/[\\/:*?"<>|]/g, " ").slice(0, 120);
  const subject = String(b.subject ?? "דוח נסיעות חודשי").slice(0, 150);
  if (!orgId || !kind || !id || !fileB64) return json({ error: "missing fields" }, 400);
  if (fileB64.length > MAX_B64) return json({ error: "file too large" }, 400);

  // Act as the signed-in user: RLS decides what they can see
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: u } = await supabase.auth.getUser();
  if (!u?.user) return json({ error: "unauthorized" }, 401);
  const { data: staff } = await supabase.rpc("is_org_staff", { p_org: orgId });
  if (!staff) return json({ error: "forbidden" }, 403);

  const { data: rec } = await supabase.from(kind === "driver" ? "drivers" : "customers")
    .select("name, email").eq("id", id).eq("org_id", orgId).maybeSingle();
  const to = (rec?.email as string | null)?.trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json({ error: "no_email" }, 400);
  const { data: org } = await supabase.from("organizations").select("name").eq("id", orgId).single();
  const business = (org?.name as string) ?? "";

  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px">
    <p>שלום ${esc(String(rec!.name ?? ""))},</p>
    <p>מצורף ${esc(subject)}.</p>
    <p>לשאלות אפשר להשיב למייל הזה.</p>
    <p>תודה,<br>${esc(business)}</p></div>`;

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: REPORT_FROM.replace(/^[^<]*</, `${business.replace(/[<>"]/g, "")} <`),
      to: [to],
      reply_to: u.user.email ?? undefined,
      subject: `${subject} – ${business}`,
      html,
      attachments: [{ filename: fileName, content: fileB64 }],
    }),
  });
  if (!resp.ok) {
    console.error("resend", resp.status, await resp.text());
    return json({ error: "send_failed" }, 502);
  }
  return json({ ok: true, to });
});
