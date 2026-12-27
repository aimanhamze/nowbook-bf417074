// Runs the real handler with Deno.serve captured and every network call faked.
// No database, no SendPulse: an unexpected request fails the test.
//   deno test --allow-env --allow-import --no-lock --node-modules-dir=none <this file>

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const BOOKING = "11111111-1111-4111-8111-111111111111";
const CANCELLATION = "22222222-2222-4222-8222-222222222222";
const PROVIDER = "33333333-3333-4333-8333-333333333333";
const OWNER = "44444444-4444-4444-8444-444444444444";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";
const SERVICE = "66666666-6666-4666-8666-666666666666";

const ENV: Record<string, string> = {
  SUPABASE_URL: "http://supabase.test",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  SENDPULSE_CLIENT_ID: "id",
  SENDPULSE_CLIENT_SECRET: "secret",
  SENDPULSE_BOT_ID: "bot",
  WHATSAPP_CONFIRM_PHONES: "*",
};
for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v);

interface World {
  status: string;
  enabled: boolean;
  lang: string;
  walkIn: boolean;
  consent: boolean;
  sendPulseOk: boolean;
}
let world: World;
let log: Array<Record<string, unknown>>;
let sends: Array<Record<string, unknown>>;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const table = url.pathname.replace("/rest/v1/", "");
  if (url.hostname === "api.sendpulse.com") {
    if (url.pathname.endsWith("access_token")) return reply({ access_token: "t", expires_in: 3600 });
    sends.push(await req.json());
    return world.sendPulseOk ? reply({ success: true, data: { message_id: "m1" } }) : reply({ success: false }, 400);
  }
  if (url.pathname === "/auth/v1/user") {
    return reply({ id: req.headers.get("Authorization") === "Bearer customer" ? CUSTOMER : OWNER });
  }
  if (url.pathname.startsWith("/auth/v1/admin/users/")) return reply({ id: CUSTOMER, phone: "972501234567" });
  if (table === "bookings") {
    return reply([{
      id: BOOKING, status: world.status, provider_id: PROVIDER, linked_user_id: null,
      user_id: world.walkIn ? null : CUSTOMER, service_ids: [SERVICE], class_schedule_id: null,
      booking_date: "2026-12-30", booking_time: "10:30", customer_name: "Walk In",
      customer_phone: "0507654321", whatsapp_consent: world.consent,
    }]);
  }
  if (table === "provider_profiles") {
    const owner = url.searchParams.get("user_id");
    if (owner && owner !== `eq.${OWNER}`) return reply([]);
    return reply([{
      id: PROVIDER, business_name: "Studio", whatsapp_confirm_enabled: world.enabled,
      whatsapp_message_language: world.lang,
    }]);
  }
  if (table === "user_roles") return reply([]);
  if (table === "profiles") return reply([{ display_name: "Dana" }]);
  if (table === "provider_services") return reply([{ name: "Haircut" }]);
  if (table === "recurring_series_cancellations") {
    return reply([{
      id: CANCELLATION, provider_id: PROVIDER, first_booking_id: BOOKING, first_date: "2026-12-30", cancelled_count: 3,
    }]);
  }
  if (table === "whatsapp_send_log") {
    const row = await req.json();
    if (req.method === "PATCH") {
      Object.assign(log[log.length - 1], row);
      return new Response(null, { status: 204 });
    }
    if (log.some((r) => r.booking_id === row.booking_id && r.message_kind === row.message_kind)) {
      return reply({ code: "23505", message: "duplicate" }, 409);
    }
    log.push(row);
    return reply({ id: "log1" }, 201);
  }
  throw new Error(`unexpected request: ${req.method} ${req.url}`);
};

let handler: (req: Request) => Promise<Response>;
(Deno as unknown as { serve: (h: typeof handler) => void }).serve = (h) => { handler = h; };
await import("./index.ts");

function reset(over: Partial<World> = {}) {
  world = { status: "cancelled", enabled: true, lang: "he", walkIn: false, consent: false, sendPulseOk: true, ...over };
  log = [];
  sends = [];
}
async function call(body: Record<string, unknown>, token = "owner") {
  const res = await handler(new Request("http://fn.test", {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() };
}
const decline = (token?: string) => call({ booking_id: BOOKING, kind: "booking_declined" }, token);
const test = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });

const FIVE = ["Dana", "Studio", "30/12/2026", "10:30", "Haircut"];
const payload = (name: string, code: string, params: string[]) => ({
  bot_id: "bot",
  phone: "972501234567",
  template: {
    name,
    components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }],
    language: { policy: "deterministic", code },
  },
});

test("every kind: exact template, language, variables, no button", async () => {
  const cases: Array<[string, string, string, string, string[]]> = [
    ["booking_declined", "cancelled", "he", "booking_declined_hebrew", FIVE],
    ["booking_declined", "cancelled", "ar", "booking_declined_arabic", FIVE],
    ["booking_confirm", "confirmed", "he", "booking_confirm_hebrow", FIVE],
    ["booking_confirm", "confirmed", "ar", "booking_confirmation_arabic", FIVE],
    ["booking_cancelled", "cancelled", "he", "booking_cancelled_hebrew", FIVE],
    ["booking_cancelled", "cancelled", "ar", "booking_cancelled_arabic", FIVE],
    ["recurring_cancelled", "cancelled", "he", "recurring_cancelled_hebrew", ["Dana", "Studio", "30/12/2026", "3"]],
    ["recurring_cancelled", "cancelled", "ar", "recurring_cancelled_arabic", ["Dana", "Studio", "30/12/2026", "3"]],
  ];
  for (const [kind, status, lang, name, params] of cases) {
    reset({ status, lang });
    const res = await call({ booking_id: BOOKING, kind, cancellation_id: CANCELLATION });
    assertEquals(res.body.result, "sent", name);
    assertEquals(sends, [payload(name, lang, params)]);
    assertEquals([log[0].message_kind, log[0].template_name, log[0].status], [kind, name, "sent"]);
  }
});

test("declined: a second call sends nothing", async () => {
  reset();
  await decline();
  assertEquals((await decline()).body.result, "already_sent");
  assertEquals(sends.length, 1);
});

test("declined: switch off sends nothing and claims nothing", async () => {
  reset({ enabled: false });
  assertEquals((await decline()).body.reason, "PROVIDER_OPTED_OUT");
  assertEquals([sends.length, log.length], [0, 0]);
});

test("declined: a booking that is not cancelled sends nothing", async () => {
  for (const status of ["pending", "confirmed", "completed"]) {
    reset({ status });
    assertEquals((await decline()).body.reason, "NOT_CANCELLED");
    assertEquals([sends.length, log.length], [0, 0]);
  }
});

test("declined: the customer is refused", async () => {
  reset();
  assertEquals((await decline("customer")).status, 403);
  assertEquals([sends.length, log.length], [0, 0]);
});

test("declined: a walk-in needs recorded consent", async () => {
  reset({ walkIn: true });
  assertEquals((await decline()).body.reason, "WALKIN_EXCLUDED");
  assertEquals(sends.length, 0);
  reset({ walkIn: true, consent: true });
  assertEquals((await decline()).body.result, "sent");
  assertEquals(sends[0].phone, "972507654321");
});

test("declined: a number outside the allowed list gets nothing", async () => {
  Deno.env.set("WHATSAPP_CONFIRM_PHONES", "0520000000");
  try {
    reset();
    assertEquals((await decline()).body.reason, "NOT_ALLOWLISTED");
    assertEquals([sends.length, log.length], [0, 0]);
  } finally {
    Deno.env.set("WHATSAPP_CONFIRM_PHONES", "*");
  }
});

test("declined: a refused send is recorded as failed", async () => {
  reset({ sendPulseOk: false });
  assertEquals((await decline()).body.result, "failed");
  assertEquals(log[0].status, "failed");
});
