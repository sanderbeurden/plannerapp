import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Run the actual Worker, D1 and simulated email binding. Keep the test database
// separate from both the developer's local state and the remote database.
const workspace = join(import.meta.dir, "../../frontend");
const state = mkdtempSync(join(tmpdir(), "sjedule-test-"));
const password = "salon test password";
const email = "owner@example.invalid";
let baseUrl = "";
let server: ReturnType<typeof Bun.spawn>;
let logs = "";
let cookie = "";
let clientId = "";
let serviceId = "";

function request(path: string, init?: RequestInit) {
  return fetch(baseUrl + path, init);
}
const headers = () => ({ "Content-Type": "application/json", Origin: baseUrl, Cookie: cookie });

function post(path: string, body: unknown, method = "POST") {
  return request("/api/" + path, { method, headers: headers(), body: JSON.stringify(body) });
}

async function simulatedToken() {
  for (let i = 0; i < 100; i++) {
    const file = logs.match(/Text: (.+\.txt)/)?.[1];
    if (file) {
      logs = "";
      const message = await Bun.file(file).text();
      return message.match(/#token=([a-f0-9-]+)/)?.[1];
    }
    await Bun.sleep(50);
  }
  throw new Error("Missing simulated email");
}

async function signup(address: string) {
  logs = "";
  const result = await post("auth/signup", { email: address, name: "Test", password });
  expect(result.status).toBe(200);
  const token = await simulatedToken();
  expect(token).toBeTruthy();
  expect((await post("auth/verify", { token })).status).toBe(200);
  expect((await post("auth/verify", { token })).status).toBe(400);
  const login = await post("auth/login", { email: address, password });
  expect(login.status).toBe(200);
  const session = login.headers.get("set-cookie")!;
  expect(session).toContain("HttpOnly");
  expect(session).toContain("Secure");
  expect(session).toContain("SameSite=Lax");
  return session.split(";")[0];
}

beforeAll(async () => {
  const migrate = Bun.spawnSync(["bun", "run", "migrate", "--persist-to", state], {
    cwd: join(workspace, ".."),
  });
  if (migrate.exitCode) throw new Error(migrate.stderr.toString());
  server = Bun.spawn(["node", "../node_modules/vite/bin/vite.js", "--port", "5189"], {
    cwd: workspace,
    env: { ...process.env, SJEDULE_TEST_STATE: state, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  void (async () => {
    for await (const chunk of server.stdout as ReadableStream<Uint8Array>) {
      logs += new TextDecoder().decode(chunk);
    }
  })();
  for (let i = 0; i < 200 && !baseUrl; i++) {
    await Bun.sleep(50);
    baseUrl = logs.match(/http:\/\/localhost:\d+/)?.[0] ?? "";
  }
  if (!baseUrl) throw new Error("Could not start local Worker");
  expect((await request("/api/health")).status).toBe(200);
  cookie = await signup(email);
  const client = await post("clients", { firstName: "Jane", lastName: "Doe", notes: "=1+1" });
  clientId = (await client.json()).data.id;
  const service = await post("services", { name: "Haircut", durationMinutes: 60, priceCents: 5000 });
  serviceId = (await service.json()).data.id;
}, 30000);

afterAll(async () => {
  if (server) {
    server.kill();
    await server.exited;
  }
  rmSync(state, { recursive: true, force: true });
});

describe("appointments", () => {
  test("rejects overlapping appointments", async () => {
    const base = {
      clientId,
      serviceId,
      startUtc: "2026-01-29T10:00:00.000Z",
      endUtc: "2026-01-29T11:00:00.000Z",
    };

    const first = await request("/api/appointments", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(base),
    });
    expect(first.status).toBe(201);

    const overlap = await request("/api/appointments", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        ...base,
        startUtc: "2026-01-29T10:30:00.000Z",
        endUtc: "2026-01-29T11:30:00.000Z",
      }),
    });
    expect(overlap.status).toBe(409);
    const data = await overlap.json();
    expect(data).toMatchObject({
      error: "Appointment overlaps an existing booking.",
      code: "APPOINTMENT_OVERLAP",
    });
  });

  test("requires clientId, serviceId, startUtc, and endUtc", async () => {
    const res = await request("/api/appointments", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        clientId,
        serviceId,
        endUtc: "2026-01-29T11:00:00.000Z",
      }),
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data).toMatchObject({
      error: "clientId, serviceId, startUtc, and endUtc are required.",
      code: "APPOINTMENT_REQUIRED_FIELDS",
    });
  });

  test("rejects invalid ISO timestamps", async () => {
    const res = await request("/api/appointments", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        clientId,
        serviceId,
        startUtc: "not-a-date",
        endUtc: "2026-01-29T11:00:00.000Z",
      }),
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data).toMatchObject({
      error: "startUtc and endUtc must be valid ISO timestamps.",
      code: "APPOINTMENT_INVALID_TIME",
    });
  });

  test("rejects end time before start time", async () => {
    const res = await request("/api/appointments", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        clientId,
        serviceId,
        startUtc: "2026-01-29T12:00:00.000Z",
        endUtc: "2026-01-29T11:00:00.000Z",
      }),
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data).toMatchObject({
      error: "End time must be after start time.",
      code: "APPOINTMENT_END_BEFORE_START",
    });
  });

  test("requires authentication", async () => {
    const res = await request("/api/appointments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({
        clientId,
        serviceId,
        startUtc: "2026-02-02T09:00:00.000Z",
        endUtc: "2026-02-02T10:00:00.000Z",
      }),
    });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data).toMatchObject({ error: "Unauthorized." });
  });

  test("creates and fetches appointments in UTC", async () => {
    const startUtc = "2026-02-02T09:00:00.000Z";
    const endUtc = "2026-02-02T10:00:00.000Z";

    const created = await request("/api/appointments", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        clientId,
        serviceId,
        startUtc,
        endUtc,
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.data).toMatchObject({
      clientId,
      serviceId,
      startUtc,
      endUtc,
    });

    const fetched = await request(
      `/api/appointments?from=2026-02-02T00:00:00.000Z&to=2026-02-03T00:00:00.000Z`,
      {
        headers: {
          Cookie: cookie,
        },
      }
    );
    expect(fetched.status).toBe(200);
    const fetchedBody = await fetched.json();
    expect(Array.isArray(fetchedBody.data)).toBe(true);
    const match = fetchedBody.data.find((item: { id: string }) =>
      item.id === createdBody.data.id
    );
    expect(match).toMatchObject({
      clientId,
      serviceId,
      startUtc,
      endUtc,
    });
  });
});

function slot(day: string, hour = 10) {
  return {
    clientId, serviceId,
    startUtc: `${day}T${hour}:00:00.000Z`,
    endUtc: `${day}T${hour + 1}:00:00.000Z`,
  };
}

test("only one simultaneous booking succeeds, with adjacent slots still available", async () => {
  const input = slot("2026-03-01");
  const results = await Promise.all([post("appointments", input), post("appointments", input)]);
  expect(results.map(r => r.status).sort()).toEqual([201, 409]);
  expect((await post("appointments", slot("2026-03-01", 11))).status).toBe(201);
  expect((await post("appointments", { ...input, status: "cancelled" })).status).toBe(201);
});

test("rolls back a conflicting series, supports exclusions and rolls back a conflicting future edit", async () => {
  const input = { ...slot("2026-04-01"), recurrence: { count: 3, pattern: "weekly" } };
  expect((await post("appointments", slot("2026-04-08"))).status).toBe(201);
  expect((await post("appointments", input)).status).toBe(409);
  const preview = await post("appointments", { ...input, dryRun: true });
  const { occurrences } = (await preview.json()).data;
  expect(occurrences.map((o: { hasConflict: boolean }) => o.hasConflict)).toEqual([false, true, false]);

  const created = await post("appointments", { ...input, excludeDates: [occurrences[1].startUtc] });
  expect(created.status).toBe(201);
  const series = (await created.json()).data;
  expect(series.length).toBe(2);
  expect((await post("appointments", slot("2026-04-01", 12))).status).toBe(201);
  const edit = await post("appointments/" + series[0].id, { ...slot("2026-04-01", 12), scope: "future" }, "PUT");
  expect(edit.status).toBe(409);
  expect((await post("appointments", slot("2026-04-15"))).status).toBe(409);
});

test("protects writes, exports and authentication", async () => {
  for (const origin of ["", "https://foreign.example"]) {
    const res = await request("/api/clients/" + clientId, {
      method: "DELETE", headers: { Cookie: cookie, Origin: origin },
    });
    expect(res.status).toBe(403);
  }
  expect((await post("auth/signup", { email, name: "name", password: "short" })).status).toBe(400);
  const csv = await request("/api/exports/clients", { headers: headers() });
  expect(csv.headers.get("cache-control")).toBe("no-store");
  expect(await csv.text()).toContain("'=1+1");
  expect((await post("connections/instagram/connect", {})).status).toBe(200);
  expect((await post("connections/instagram/disconnect", {})).status).toBe(200);
});

test("updates customer and service data and keeps referenced services", async () => {
  const update = await post("clients/" + clientId, { lastName: "Example" }, "PUT");
  expect((await update.json()).data.lastName).toBe("Example");
  const services = await post("services/" + serviceId, { durationMinutes: 45 }, "PUT");
  expect((await services.json()).data.durationMinutes).toBe(45);
  const deletion = await request("/api/services/" + serviceId, { method: "DELETE", headers: headers() });
  expect(deletion.status).toBe(409);
  const csv = await request("/api/exports/appointments", { headers: headers() });
  expect(await csv.text()).toContain("Jane,Example,Haircut,45");
});

test("another salon cannot read, change or book with our records", async () => {
  const otherCookie = await signup("second@example.invalid");
  const otherHeaders = { ...headers(), Cookie: otherCookie };
  for (const resource of ["clients", "services", "appointments?from=2026-01-01&to=2027-01-01"]) {
    const res = await request("/api/" + resource, { headers: otherHeaders });
    expect((await res.json()).data).toEqual([]);
  }
  const attempt = await request("/api/appointments", {
    method: "POST", headers: otherHeaders, body: JSON.stringify(slot("2026-05-01")),
  });
  expect(attempt.status).toBe(404);
  expect((await request("/api/clients/" + clientId, {
    method: "DELETE", headers: otherHeaders,
  })).status).toBe(404);
  const logout = await request("/api/auth/logout", { method: "POST", headers: otherHeaders });
  expect(logout.status).toBe(200);
  expect((await request("/api/auth/me", { headers: otherHeaders })).status).toBe(401);
});

test("one password reset wins, revokes sessions and permits deletion with the new password", async () => {
  logs = "";
  expect((await post("auth/password-reset/request", { email })).status).toBe(200);
  const token = await simulatedToken();
  expect(token).toBeTruthy();
  const updated = { password: "the new salon passphrase", token };
  const path = "auth/password-reset/confirm";
  const results = await Promise.all([post(path, updated), post(path, updated)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 400]);
  expect((await request("/api/auth/me", { headers: headers() })).status).toBe(401);
  expect((await post("auth/login", { email, password })).status).toBe(401);
  const login = await post("auth/login", { email, password: updated.password });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  expect((await post("account/delete", { password })).status).toBe(401);
  expect((await post("account/delete", { password: updated.password })).status).toBe(200);
  expect((await request("/api/auth/me", { headers: headers() })).status).toBe(401);
});

test("limits reset attempts on the same account", async () => {
  for (let i = 0; i < 6; i++) {
    const res = await post("auth/password-reset/request", { email: "never@example.invalid" });
    expect(res.status).toBe(i < 5 ? 200 : 429);
  }
});
