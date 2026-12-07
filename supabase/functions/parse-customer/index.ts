// Parses free text (voice transcript or pasted contact) into customer fields.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const MODEL = Deno.env.get("PARSE_MODEL") ?? "claude-haiku-5-5";

const customerTool = {
  name: "save_customer",
  description: "Customer details extracted from the text.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: ["string", "null"], description: "customer / company name as said" },
      phone: {
        type: ["string", "null"],
        description: "phone as digits, e.g. 0501234567 or 031234567. Convert spoken Hebrew numbers (אפס חמש אפס...) to digits.",
      },
      phone2: { type: ["string", "null"], description: "a second phone number, if two are given (digits)" },
      email: {
        type: ["string", "null"],
        description: "email address. Spoken form like 'משה נקודה כהן שטרודל ג'ימייל נקודה קום' → moshe.cohen@gmail.com",
      },
      kind: { type: ["string", "null"], description: "company if a business/company/office (חברה, בע\"מ, משרד), private if a person; null if unclear" },
      default_price: { type: ["number", "null"], description: "a fixed price per ride for this customer in ₪, if said (מחיר קבוע)" },
      default_driver_cost: { type: ["number", "null"], description: "a fixed subcontractor/driver cost per ride in ₪, if said" },
      report_via: { type: ["string", "null"], description: "how the monthly report is sent, if said (בוואטסאפ / במייל)" },
      notes: { type: ["string", "null"], description: "anything else relevant (billing, contact person, preferences)" },
      missing: {
        type: "array",
        items: { type: "string" },
        description: "Hebrew names of required fields that are missing: שם",
      },
    },
    required: ["name", "missing"],
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!ANTHROPIC_API_KEY) return json({ error: "ANTHROPIC_API_KEY is not set" }, 500);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim();
  if (!text || !body.org_id) return json({ error: "text and org_id are required" }, 400);
  if (text.length > 2000) return json({ error: "text too long" }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: org } = await supabase.from("organizations").select("id").eq("id", body.org_id).maybeSingle();
  if (!org) return json({ error: "forbidden" }, 403);

  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 400,
      system: [
        "You extract details of a customer (a person or a company that orders taxi rides) from Hebrew (sometimes English) text for an Israeli taxi dispatcher.",
        "When the text edits an existing customer, return only what it states; null for everything else.",
        "The text may be several voice recordings joined together; later parts add or correct earlier ones.",
        "Never invent data. Use null for anything not stated.",
      ].join("\n"),
      tools: [customerTool],
      tool_choice: { type: "tool", name: "save_customer" },
      messages: [{ role: "user", content: text }],
    }),
  });

  if (!resp.ok) {
    console.error("anthropic error", resp.status, await resp.text());
    return json({ error: "parse failed" }, 502);
  }
  const out = await resp.json();
  const toolUse = (out.content ?? []).find((b: { type: string }) => b.type === "tool_use");
  if (!toolUse) return json({ error: "no result" }, 502);
  return json({ customer: toolUse.input });
});
