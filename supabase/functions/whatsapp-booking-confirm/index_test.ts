// Runs the real handler with Deno.serve captured and every network call faked.
// No database, no SendPulse: an unexpected request fails the test.
//   deno test --allow-env --allow-import --no-lock --node-modules-dir=none <this file>

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const BOOKING = "11111111-1111-4111-8111-111111111111";
const CANCELLATION = "22222222-2222-4222-8222-222222222222";
const PROVIDER = "33333333-3333-4333-8333-333333333333";
const OWNER = "44444444-4444-4444-8444-444444444444";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";
const STRANGER = "77777777-7777-4777-8777-777777777777";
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
  date: string;
  time: string;
  moves: Move[];
  movesFail: boolean;
  /** Runs once, when the SendPulse token is requested: after the claim, before the send. */
  beforeSend?: () => void;
}
interface Move {
  id: string;
  old_date: string;
  old_time: string;
  new_date: string;
  new_time: string;
  old_status: string;
  new_status: string;
  moved_by: string | null;
  created_at: string;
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
    // expires_in 1 = never cached, so every send asks for a token.
    if (url.pathname.endsWith("access_token")) {
      world.beforeSend?.();
      return reply({ access_token: "t", expires_in: 1 });
    }
    sends.push(await req.json());
    return world.sendPulseOk ? reply({ success: true, data: { message_id: "m1" } }) : reply({ success: false }, 400);
  }
  if (url.pathname === "/auth/v1/user") {
    return reply({ id: req.headers.get("Authorization") === "Bearer customer" ? CUSTOMER
      : req.headers.get("Authorization") === "Bearer stranger" ? STRANGER : OWNER });
  }
  if (url.pathname.startsWith("/auth/v1/admin/users/")) return reply({ id: CUSTOMER, phone: "972501234567" });
  if (table === "bookings") {
    return reply([{
      id: BOOKING, status: world.status, provider_id: PROVIDER, linked_user_id: null,
      user_id: world.walkIn ? null : CUSTOMER, service_ids: [SERVICE], class_schedule_id: null,
      booking_date: world.date, booking_time: world.time, customer_name: "Walk In",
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
  if (table === "booking_moves") {
    if (world.movesFail) return reply({ code: "42P01", message: "relation does not exist" }, 404);
    // Newest first, with the filters the function really sent.
    let rows = [...world.moves].sort((x, y) => y.created_at.localeCompare(x.created_at));
    for (const col of ["old_status", "new_status", "moved_by"] as const) {
      const want = url.searchParams.get(col);
      if (want) rows = rows.filter((m) => `eq.${m[col]}` === want);
    }
    const limit = url.searchParams.get("limit");
    if (limit) {
      assertEquals(url.searchParams.get("order"), "created_at.desc");
      rows = rows.slice(0, Number(limit));
    }
    return reply(rows);
  }
  if (table === "whatsapp_send_log" && req.method === "GET") {
    const since = url.searchParams.get("created_at")!.replace("gte.", "");
    return reply(log.filter((r) => r.status !== "skipped" && (r.created_at as string) >= since));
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
    log.push({ created_at: new Date().toISOString(), ...row });
    return reply({ id: "log1" }, 201);
  }
  throw new Error(`unexpected request: ${req.method} ${req.url}`);
};

let handler: (req: Request) => Promise<Response>;
(Deno as unknown as { serve: (h: typeof handler) => void }).serve = (h) => { handler = h; };
await import("./index.ts");

function reset(over: Partial<World> = {}) {
  world = { status: "cancelled", enabled: true, lang: "he", walkIn: false, consent: false, sendPulseOk: true,
    date: "2099-12-30", time: "10:30", moves: [], movesFail: false, ...over };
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

const FIVE = ["Dana", "Studio", "30/12/2099", "10:30", "Haircut"];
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

// ── Moved appointments ───────────────────────────────────────────────────────

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const D = "2099-12-30";
/** A move of the booking, by default to its current time and still confirmed. */
const mv = (id: string, from: string, to: string, over: Partial<Move> = {}): Move => ({
  id, old_date: "2099-12-29", old_time: from, new_date: D, new_time: to,
  old_status: "confirmed", new_status: "confirmed", moved_by: OWNER, created_at: minutesAgo(0), ...over,
});
const toPending = (id: string, from: string, to: string, over: Partial<Move> = {}) =>
  mv(id, from, to, { new_status: "pending", moved_by: CUSTOMER, ...over });
const event = (kind: string, token?: string) => call({ booking_id: BOOKING, kind }, token);
const seven = (a: string[], b: string[]) => ["Dana", "Studio", "Haircut", ...a, ...b];
const nothing = () => assertEquals([sends.length, log.length], [0, 0]);

test("a: the provider's move sends old then new, in both languages", async () => {
  for (const [lang, name] of [["he", "booking_rescheduled_hebrew"], ["ar", "booking_rescheduled_arabic"]]) {
    reset({ status: "confirmed", lang, moves: [mv("m1", "09:00", "10:30")] });
    assertEquals((await event("booking_rescheduled")).body.result, "sent");
    assertEquals(sends, [payload(name, lang, seven(["29/12/2099", "09:00"], ["30/12/2099", "10:30"]))]);
    assertEquals([log[0].message_kind, log[0].template_name, log[0].status], ["booking_rescheduled:m1", name, "sent"]);
  }
});

test("c: the customer who moved it triggers the same message", async () => {
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30", { moved_by: CUSTOMER })] });
  assertEquals((await event("booking_rescheduled", "customer")).body.result, "sent");
  assertEquals(sends[0], payload("booking_rescheduled_hebrew", "he", seven(["29/12/2099", "09:00"], ["30/12/2099", "10:30"])));
});

test("d: approving a customer's move sends 'moved' instead of the confirmation", async () => {
  for (const [lang, name] of [["he", "booking_rescheduled_hebrew"], ["ar", "booking_rescheduled_arabic"]]) {
    reset({ status: "confirmed", lang, moves: [toPending("m1", "09:00", "10:30", { created_at: minutesAgo(600) })] });
    log.push({ booking_id: BOOKING, message_kind: "booking_confirm", status: "sent", created_at: minutesAgo(900) });
    assertEquals((await event("booking_confirm")).body.result, "sent");
    assertEquals(sends, [payload(name, lang, seven(["29/12/2099", "09:00"], ["30/12/2099", "10:30"]))]);
    assertEquals(log[1].message_kind, "booking_rescheduled:m1");
  }
});

test("e: rejecting a customer's move sends 'move declined', requested then original", async () => {
  for (const [lang, name] of [["he", "booking_move_declined_hebrew"], ["ar", "booking_move_declined_arabic"]]) {
    reset({ status: "cancelled", lang, moves: [toPending("m1", "09:00", "10:30", { created_at: minutesAgo(600) })] });
    assertEquals((await event("booking_declined")).body.result, "sent");
    assertEquals(sends, [payload(name, lang, seven(["30/12/2099", "10:30"], ["29/12/2099", "09:00"]))]);
    assertEquals(log[0].message_kind, "booking_move_declined:m1");
  }
});

test("d and e: moved twice while pending, the original is the confirmed one", async () => {
  const moves = [
    toPending("m1", "09:00", "09:30", { created_at: minutesAgo(60) }),
    toPending("m2", "09:30", "10:30", { old_date: D, old_status: "pending", created_at: minutesAgo(30) }),
  ];
  reset({ status: "confirmed", moves });
  await event("booking_confirm");
  assertEquals(sends[0], payload("booking_rescheduled_hebrew", "he", seven(["29/12/2099", "09:00"], ["30/12/2099", "10:30"])));
  reset({ status: "cancelled", moves });
  await event("booking_declined");
  assertEquals(sends[0], payload("booking_move_declined_hebrew", "he", seven(["30/12/2099", "10:30"], ["29/12/2099", "09:00"])));
});

test("d: a second move that also needed approval gets its own message", async () => {
  const m1 = toPending("m1", "09:00", "10:30", { created_at: minutesAgo(60) });
  reset({ status: "confirmed", moves: [m1] });
  await event("booking_confirm");
  world.time = "12:00";
  world.moves = [m1, toPending("m2", "10:30", "12:00", { old_date: D })];
  assertEquals((await event("booking_confirm")).body.result, "sent");
  assertEquals(log.map((r) => r.message_kind), ["booking_rescheduled:m1", "booking_rescheduled:m2"]);
});

test("a move waiting for approval sends nothing", async () => {
  reset({ status: "pending", moves: [toPending("m1", "09:00", "10:30")] });
  assertEquals((await event("booking_rescheduled")).status, 403); // not the provider's move
  assertEquals((await event("booking_rescheduled", "customer")).body.reason, "NOT_CONFIRMED");
  assertEquals((await event("booking_confirm")).body.reason, "NOT_CONFIRMED");
  nothing();
});

test("double tap: one message per move, also when both calls run together", async () => {
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30")] });
  const both = await Promise.all([event("booking_rescheduled"), event("booking_rescheduled")]);
  assertEquals(both.map((r) => r.body.result).sort(), ["already_sent", "sent"]);
  assertEquals((await event("booking_rescheduled")).body.result, "already_sent");
  assertEquals(sends.length, 1);
});

test("two quick moves: never a message with a time that is no longer the booking's", async () => {
  // Both calls arrive after the second move: only the latest move is told.
  const moves = [mv("m1", "09:00", "10:00", { created_at: minutesAgo(1) }), mv("m2", "10:00", "10:30", { old_date: D })];
  reset({ status: "confirmed", moves });
  assertEquals((await event("booking_rescheduled")).body.result, "sent");
  assertEquals((await event("booking_rescheduled")).body.result, "already_sent");
  assertEquals(sends, [payload("booking_rescheduled_hebrew", "he", seven(["30/12/2099", "10:00"], ["30/12/2099", "10:30"]))]);

  // The second move lands between the function's two reads.
  reset({ status: "confirmed", time: "10:00", moves });
  assertEquals((await event("booking_rescheduled")).body.reason, "MOVE_SUPERSEDED");
  nothing();

  // It lands after the claim, just before the send.
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30")] });
  world.beforeSend = () => { world.time = "12:00"; };
  assertEquals((await event("booking_rescheduled")).body.reason, "MOVE_SUPERSEDED");
  assertEquals([sends.length, log[0].status, log[0].error_code], [0, "skipped", "MOVE_SUPERSEDED"]);
});

test("cancelled just before the send: no 'moved' message", async () => {
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30")] });
  world.beforeSend = () => { world.status = "cancelled"; };
  assertEquals((await event("booking_rescheduled")).body.reason, "MOVE_SUPERSEDED");
  assertEquals(sends.length, 0);
});

test("same time: no move, an old move, or a move back to the original sends nothing", async () => {
  reset({ status: "confirmed" });
  assertEquals((await event("booking_rescheduled")).body.reason, "NO_RECENT_MOVE");
  nothing();
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30", { created_at: minutesAgo(11) })] });
  assertEquals((await event("booking_rescheduled")).body.reason, "NO_RECENT_MOVE");
  nothing();
  for (const [status, kind] of [["confirmed", "booking_confirm"], ["cancelled", "booking_declined"]]) {
    reset({ status, moves: [
      toPending("m1", "10:30", "12:00", { old_date: D, created_at: minutesAgo(9) }),
      toPending("m2", "12:00", "10:30", { old_date: D, old_status: "pending" }),
    ] });
    assertEquals((await event(kind)).body.reason, "SAME_TIME");
    nothing();
  }
});

test("a new time that has passed sends nothing", async () => {
  const past = { date: "2020-01-01", time: "10:30" };
  reset({ ...past, status: "confirmed", moves: [mv("m1", "09:00", "10:30", { new_date: past.date })] });
  assertEquals((await event("booking_rescheduled")).body.reason, "TIME_PASSED");
  nothing();
  reset({ ...past, status: "confirmed", moves: [toPending("m1", "09:00", "10:30", { new_date: past.date })] });
  assertEquals((await event("booking_confirm")).body.reason, "TIME_PASSED");
  nothing();
});

test("e: sent while either time is ahead, not when both have passed", async () => {
  const past = "2020-01-01";
  const cases: Array<[string, string, boolean]> = [
    // requested, original, sent
    [past, "2099-12-29", true],
    [past, "2019-12-31", false],
    [D, "2099-12-29", true],
    [D, past, true],
  ];
  for (const [date, old_date, sent] of cases) {
    reset({ status: "cancelled", date, moves: [toPending("m1", "09:00", "10:30", { old_date, new_date: date })] });
    const { body } = await event("booking_declined");
    assertEquals([date, old_date, body.result, body.reason], [date, old_date, sent ? "sent" : "skipped", sent ? undefined : "TIME_PASSED"]);
    if (!sent) { nothing(); continue; }
    const show = (d: string) => d.split("-").reverse().join("/");
    assertEquals(sends, [payload("booking_move_declined_hebrew", "he", seven([show(date), "10:30"], [show(old_date), "09:00"]))]);
  }
});

test("passed is measured in Israel time, to the minute", async () => {
  const at = (ms: number) => new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short",
  }).format(new Date(Date.now() + ms)).split(" ");
  for (const [ms, want] of [[-120_000, "TIME_PASSED"], [180_000, undefined]] as const) {
    const [date, time] = at(ms);
    reset({ status: "confirmed", date, time, moves: [mv("m1", "09:00", time, { old_date: "2020-01-01", new_date: date })] });
    assertEquals((await event("booking_rescheduled")).body.reason, want);
  }
});

test("moves: switch off, no consent or not on the list sends nothing and claims nothing", async () => {
  const cases: Array<[string, string, Move]> = [
    ["booking_rescheduled", "confirmed", mv("m1", "09:00", "10:30")],
    ["booking_confirm", "confirmed", toPending("m1", "09:00", "10:30")],
    ["booking_declined", "cancelled", toPending("m1", "09:00", "10:30")],
  ];
  for (const [kind, status, move] of cases) {
    reset({ status, moves: [move], enabled: false });
    assertEquals((await event(kind)).body.reason, "PROVIDER_OPTED_OUT");
    nothing();
    reset({ status, moves: [move], walkIn: true });
    assertEquals((await event(kind)).body.reason, "WALKIN_EXCLUDED");
    nothing();
    Deno.env.set("WHATSAPP_CONFIRM_PHONES", "0520000000");
    try {
      reset({ status, moves: [move] });
      assertEquals((await event(kind)).body.reason, "NOT_ALLOWLISTED");
      nothing();
    } finally {
      Deno.env.set("WHATSAPP_CONFIRM_PHONES", "*");
    }
  }
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30")], walkIn: true, consent: true });
  assertEquals((await event("booking_rescheduled")).body.result, "sent");
  assertEquals(sends[0].phone, "972507654321");
});

test("wrong user: only the one who made the move, or the provider for theirs", async () => {
  const cases: Array<[string, string | null]> = [
    ["stranger", OWNER], ["stranger", CUSTOMER], ["stranger", STRANGER],
    ["customer", OWNER], ["customer", null], ["owner", CUSTOMER],
  ];
  for (const [token, movedBy] of cases) {
    reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30", { moved_by: movedBy })] });
    assertEquals([token, movedBy, (await event("booking_rescheduled", token)).status], [token, movedBy, 403]);
    nothing();
  }
  reset({ status: "cancelled", moves: [toPending("m1", "09:00", "10:30")] });
  assertEquals((await event("booking_declined", "customer")).status, 403);
  // 'move declined' cannot be asked for, and extra fields change nothing.
  assertEquals((await event("booking_move_declined")).status, 400);
  nothing();
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30")] });
  await call({ booking_id: BOOKING, kind: "booking_rescheduled", move_id: "x", phone: "972500000000", booking_time: "23:00" });
  assertEquals(sends, [payload("booking_rescheduled_hebrew", "he", seven(["29/12/2099", "09:00"], ["30/12/2099", "10:30"]))]);
});

test("a customer's own moves: five messages a day, the provider's do not count", async () => {
  const own = (n: number) => mv(`c${n}`, "09:00", "10:30", { moved_by: CUSTOMER, created_at: minutesAgo(9 - n) });
  const run = async (sentRows: Array<[string, number]>, moves: Move[]) => {
    reset({ status: "confirmed", moves });
    for (const [kind, ago] of sentRows) {
      log.push({ booking_id: BOOKING, message_kind: kind, status: "sent", created_at: minutesAgo(ago) });
    }
    return (await event("booking_rescheduled", "customer")).body;
  };
  const moves = [1, 2, 3, 4, 5, 6].map(own);
  const rows = (n: number, ago = 8): Array<[string, number]> =>
    Array.from({ length: n }, (_, i) => [`booking_rescheduled:c${i + 1}`, ago]);
  assertEquals((await run(rows(4), moves)).result, "sent"); // the 5th
  assertEquals((await run(rows(5), moves)).reason, "MOVE_LIMIT"); // the 6th
  assertEquals(sends.length, 0);
  assertEquals((await run(rows(5, 25 * 60), moves)).result, "sent"); // yesterday's
  const p1 = mv("p1", "08:00", "09:00", { created_at: minutesAgo(9) });
  assertEquals((await run([...rows(4), ["booking_rescheduled:p1", 9]], [p1, ...moves])).result, "sent");
});

test("the provider has no limit", async () => {
  reset({ status: "confirmed", moves: [1, 2, 3, 4, 5, 6].map((n) => mv(`p${n}`, "09:00", "10:30", { created_at: minutesAgo(9 - n) })) });
  for (let i = 1; i <= 5; i++) {
    log.push({ booking_id: BOOKING, message_kind: `booking_rescheduled:p${i}`, status: "sent", created_at: minutesAgo(5) });
  }
  assertEquals((await event("booking_rescheduled")).body.result, "sent");
});

test("confirm and declined without such a move are the normal messages", async () => {
  // Moved by the provider only, never sent back to pending.
  const moves = [mv("m1", "09:00", "10:30")];
  reset({ status: "confirmed", moves });
  await event("booking_confirm");
  assertEquals([sends[0], log[0].message_kind], [payload("booking_confirm_hebrow", "he", FIVE), "booking_confirm"]);
  reset({ status: "cancelled", moves });
  await event("booking_declined");
  assertEquals([sends[0], log[0].message_kind], [payload("booking_declined_hebrew", "he", FIVE), "booking_declined"]);
  // A past normal request still confirms, exactly as before.
  reset({ status: "confirmed", date: "2020-01-01" });
  assertEquals((await event("booking_confirm")).body.result, "sent");
  // Cancelling a booking whose move was approved is a normal cancellation.
  reset({ status: "cancelled", moves: [toPending("m1", "09:00", "10:30")] });
  await event("booking_cancelled");
  assertEquals([sends[0], log[0].message_kind], [payload("booking_cancelled_hebrew", "he", FIVE), "booking_cancelled"]);
});

test("booking_moves unreadable: normal messages still go, a 'moved' one does not", async () => {
  reset({ status: "confirmed", movesFail: true });
  assertEquals((await event("booking_confirm")).body.result, "sent");
  assertEquals((await event("booking_rescheduled")).status, 500);
  assertEquals(sends.length, 1);
  reset({ status: "cancelled", movesFail: true });
  assertEquals((await event("booking_declined")).body.result, "sent");
});

test("a refused 'moved' send is recorded as failed", async () => {
  reset({ status: "confirmed", moves: [mv("m1", "09:00", "10:30")], sendPulseOk: false });
  assertEquals((await event("booking_rescheduled")).body.result, "failed");
  assertEquals([log[0].message_kind, log[0].status], ["booking_rescheduled:m1", "failed"]);
});
