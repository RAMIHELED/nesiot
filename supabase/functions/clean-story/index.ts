// "נהגים משתפים": tidy a voice transcript into a short post.
// Adds punctuation, fixes obvious speech-recognition errors, and removes identifying details
// (phone numbers, license plates, full names of private people, exact street addresses).
// It keeps the speaker's own words and does not shorten: the app enforces the word limit.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const MODEL = Deno.env.get("PARSE_MODEL") ?? "claude-haiku-5-5";

const tool = {
  name: "save_post",
  description: "The cleaned post.",
  input_schema: {
    type: "object",
    properties: {
      text: { type: "string", description: "the post in Hebrew, punctuated, identifying details removed" },
      removed: {
        type: "array", items: { type: "string" },
        description: "Hebrew list of what was removed, e.g. 'שם של נוסע', 'מספר טלפון', 'כתובת'. Empty if nothing.",
      },
      warning: {
        type: ["string", "null"],
        description: "One short Hebrew sentence if the post accuses or insults a specific identifiable person or company, else null.",
      },
    },
    required: ["text", "removed"],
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
  if (!text) return json({ error: "text is required" }, 400);
  if (text.length > 3000) return json({ error: "text too long" }, 400);

  // Only signed-in users of the app
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: user } = await supabase.auth.getUser();
  if (!user?.user) return json({ error: "unauthorized" }, 401);

  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1200,
      system: [
        "You prepare a post for a community feed of Israeli taxi drivers and dispatchers ('נהגים משתפים').",
        "Input: a Hebrew speech-recognition transcript (no punctuation, sometimes misheard words).",
        "Return the same post in natural written Hebrew: add punctuation and paragraph breaks, fix words that were clearly misheard.",
        "Keep the speaker's own words, slang and tone. Do not add content, do not summarize, do not shorten, do not make it formal.",
        "Remove identifying details: phone numbers, license plates, full names or surnames of private people (replace with נוסע / נוסעת / נהג), exact street addresses (keep only the city or area).",
        "Names of public places, cities, airports and well-known companies may stay.",
      ].join("\n"),
      tools: [tool],
      tool_choice: { type: "tool", name: "save_post" },
      messages: [{ role: "user", content: text }],
    }),
  });
  if (!resp.ok) {
    console.error("anthropic error", resp.status, await resp.text());
    return json({ error: "clean failed" }, 502);
  }
  const out = await resp.json();
  const toolUse = (out.content ?? []).find((b: { type: string }) => b.type === "tool_use");
  if (!toolUse) return json({ error: "no result" }, 502);
  return json(toolUse.input);
});
