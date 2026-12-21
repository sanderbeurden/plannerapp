import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Env } from "../../frontend/cloudflare.config";
import { auth, deleteAccount, requireAuth } from "./auth";
import { cleanup } from "./security";
import { jsonCreated, jsonError, jsonOk } from "./http";
import {
  mapAppointment,
  type DbAppointmentRow,
  mapClient,
  type DbClientRow,
  mapService,
  type DbServiceRow,
  type AppBindings,
  type AppointmentStatus,
} from "./models";
import {
  getOptionalInt,
  getOptionalString,
  getRequiredInt,
  getRequiredString,
  isValidIsoDate,
} from "./validation";

const CONNECTION_PLATFORMS = ["instagram", "facebook", "whatsapp"] as const;

type ConnectionPlatform = (typeof CONNECTION_PLATFORMS)[number];
type ConnectionStatus = "connected" | "disconnected";

type ConnectionRow = {
  platform: ConnectionPlatform;
  status: ConnectionStatus;
  account_name: string | null;
  external_account_id: string | null;
  connected_at: string | null;
  last_error: string | null;
  updated_at: string;
};

function isConnectionPlatform(value: string): value is ConnectionPlatform {
  return (CONNECTION_PLATFORMS as readonly string[]).includes(value);
}

function normalizeConnectionStatus(value: string): ConnectionStatus {
  return value === "connected" ? "connected" : "disconnected";
}

function csvEscape(value: unknown) {
  if (value === null || value === undefined) return "";
  const raw = String(value);
  const str = typeof value === "string" && /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(rows: Record<string, unknown>[], headers: string[]) {
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((key) => csvEscape(row[key])).join(","));
  }
  return lines.join("\n");
}

export const app = new Hono<AppBindings>();

app.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  c.header("Referrer-Policy", "no-referrer");
  if (!["GET", "HEAD"].includes(c.req.method)) {
    const origin = c.req.header("Origin");
    if (origin !== new URL(c.req.url).origin || c.req.header("Sec-Fetch-Site") === "cross-site") {
      return jsonError(c, "Invalid origin.", 403, "INVALID_ORIGIN");
    }
  }
  await next();
});
app.use("*", bodyLimit({ maxSize: 64 * 1024 }));

app.onError((error, c) => {
  if (error.message.includes("APPOINTMENT_OVERLAP")) {
    return jsonError(c, "Appointment overlaps an existing booking.", 409, "APPOINTMENT_OVERLAP");
  }
  if (error.message.includes("UNIQUE constraint failed: clients.user_id")) {
    return jsonError(c, "Client with this name already exists.", 409, "CLIENT_DUPLICATE");
  }
  if (error.message.includes("FOREIGN KEY constraint failed")) {
    return jsonError(c, "A related record is missing or still in use.", 409, "RELATED_RECORD");
  }
  console.error({ event: "request_failed", method: c.req.method, type: error.name });
  return jsonError(c, "Request failed.", 500);
});

app.get("/api/health", async c => {
  await c.env.DB.prepare("SELECT 1 FROM users LIMIT 1").first();
  return c.json({ ok: true });
});

app.route("/api/auth", auth);
app.use("/api/*", requireAuth);
app.post("/api/account/delete", deleteAccount);

app.get("/api/connections", async c => {
  const user = c.get("user");
  const rows = (await c.env.DB.prepare(
      `SELECT platform, status, account_name, external_account_id, connected_at, last_error, updated_at
       FROM channel_connections
       WHERE user_id = ?`
    ).bind(user.id).all<ConnectionRow>()).results;

  const byPlatform = new Map<ConnectionPlatform, ConnectionRow>(
    rows.map(row => [row.platform, row])
  );

  const data = CONNECTION_PLATFORMS.map(platform => {
    const row = byPlatform.get(platform);
    return {
      platform,
      status: row ? normalizeConnectionStatus(row.status) : "disconnected",
      accountName: row?.account_name ?? null,
      externalAccountId: row?.external_account_id ?? null,
      connectedAt: row?.connected_at ?? null,
      lastError: row?.last_error ?? null,
      updatedAt: row?.updated_at ?? null,
    };
  });

  return jsonOk(c, data);
});

app.post("/api/connections/:platform/connect", async c => {
  const user = c.get("user");
  const platform = c.req.param("platform");
  if (!isConnectionPlatform(platform)) {
    return jsonError(c, "Unsupported platform.", 400, "CONNECTION_PLATFORM_INVALID");
  }

  const body = await c.req.json().catch(() => null);
  const accountName = getOptionalString(body?.accountName);
  const externalAccountId = getOptionalString(body?.externalAccountId);

  const row = await c.env.DB.prepare(
    `INSERT INTO channel_connections (
      id, user_id, platform, status, account_name, external_account_id, connected_at, last_error, updated_at
    )
    VALUES (?, ?, ?, 'connected', ?, ?, datetime('now'), NULL, datetime('now'))
    ON CONFLICT(user_id, platform) DO UPDATE SET
      status = 'connected',
      account_name = excluded.account_name,
      external_account_id = excluded.external_account_id,
      connected_at = datetime('now'),
      last_error = NULL,
      updated_at = datetime('now')
    RETURNING *`
  ).bind(
    crypto.randomUUID(),
    user.id,
    platform,
    accountName ?? null,
    externalAccountId ?? null
  ).first<ConnectionRow>();

  if (!row) {
    return jsonError(c, "Failed to connect account.", 500, "CONNECTION_CONNECT_FAILED");
  }

  return jsonOk(c, {
    platform: row.platform,
    status: normalizeConnectionStatus(row.status),
    accountName: row.account_name,
    externalAccountId: row.external_account_id,
    connectedAt: row.connected_at,
    lastError: row.last_error,
    updatedAt: row.updated_at,
  });
});

app.post("/api/connections/:platform/disconnect", async c => {
  const user = c.get("user");
  const platform = c.req.param("platform");
  if (!isConnectionPlatform(platform)) {
    return jsonError(c, "Unsupported platform.", 400, "CONNECTION_PLATFORM_INVALID");
  }

  const row = await c.env.DB.prepare(
    `INSERT INTO channel_connections (
      id, user_id, platform, status, account_name, external_account_id, connected_at, last_error, updated_at
    )
    VALUES (?, ?, ?, 'disconnected', NULL, NULL, NULL, NULL, datetime('now'))
    ON CONFLICT(user_id, platform) DO UPDATE SET
      status = 'disconnected',
      account_name = NULL,
      external_account_id = NULL,
      connected_at = NULL,
      last_error = NULL,
      updated_at = datetime('now')
    RETURNING *`
  ).bind(crypto.randomUUID(), user.id, platform).first<ConnectionRow>();

  if (!row) {
    return jsonError(c, "Failed to disconnect account.", 500, "CONNECTION_DISCONNECT_FAILED");
  }

  return jsonOk(c, {
    platform: row.platform,
    status: normalizeConnectionStatus(row.status),
    accountName: row.account_name,
    externalAccountId: row.external_account_id,
    connectedAt: row.connected_at,
    lastError: row.last_error,
    updatedAt: row.updated_at,
  });
});

app.get("/api/clients", async c => {
  const user = c.get("user");
  const q = c.req.query("q")?.trim();
  let rows: DbClientRow[];

  if (q) {
    // Escape SQL LIKE wildcards
    const escaped = q
      .replace(/\\/g, "\\\\")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
    const like = `%${escaped}%`;
    rows = (await c.env.DB.prepare(
        `SELECT * FROM clients
         WHERE user_id = ?
           AND (first_name LIKE ? ESCAPE '\\'
             OR last_name LIKE ? ESCAPE '\\'
             OR (first_name || ' ' || last_name) LIKE ? ESCAPE '\\'
             OR email LIKE ? ESCAPE '\\')
         ORDER BY first_name ASC, last_name ASC`
      ).bind(user.id, like, like, like, like).all<DbClientRow>()).results;
  } else {
    rows = (await c.env.DB.prepare(
        "SELECT * FROM clients WHERE user_id = ? ORDER BY first_name ASC, last_name ASC"
      ).bind(user.id).all<DbClientRow>()).results;
  }

  const clients = rows.map(mapClient);
  return jsonOk(c, clients);
});

app.post("/api/clients", async c => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  const firstName = getRequiredString(body?.firstName);
  const lastName = getRequiredString(body?.lastName);
  if (!firstName || !lastName) {
    return jsonError(c, "Client firstName and lastName are required.", 400, "CLIENT_NAME_REQUIRED");
  }

  const email = getOptionalString(body?.email);
  const phone = getOptionalString(body?.phone);
  const notes = getOptionalString(body?.notes);

  const id = crypto.randomUUID();
  const row = await c.env.DB.prepare(
    "INSERT INTO clients (id, user_id, name, first_name, last_name, email, phone, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *"
  ).bind(
    id,
    user.id,
    `${firstName} ${lastName}`.trim(),
    firstName,
    lastName,
    email ?? null,
    phone ?? null,
    notes ?? null
  ).first<DbClientRow>();
  if (!row) return jsonError(c, "Client not found.", 404, "CLIENT_NOT_FOUND");
  return jsonCreated(c, mapClient(row));
});

app.put("/api/clients/:id", async c => {
  const user = c.get("user");
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT * FROM clients WHERE id = ? AND user_id = ?").bind(id, user.id).first<DbClientRow>();
  if (!existing) {
    return jsonError(c, "Client not found.", 404, "CLIENT_NOT_FOUND");
  }

  const body = await c.req.json().catch(() => null);
  const firstNameInput = getOptionalString(body?.firstName);
  const lastNameInput = getOptionalString(body?.lastName);
  const emailInput = getOptionalString(body?.email);
  const phoneInput = getOptionalString(body?.phone);
  const notesInput = getOptionalString(body?.notes);

  const firstName =
    firstNameInput === undefined ? existing.first_name : firstNameInput;
  const lastName =
    lastNameInput === undefined ? existing.last_name : lastNameInput;

  if (!firstName || !lastName) {
    return jsonError(c, "Client firstName and lastName are required.", 400, "CLIENT_NAME_REQUIRED");
  }

  const email = emailInput === undefined ? existing.email : emailInput;
  const phone = phoneInput === undefined ? existing.phone : phoneInput;
  const notes = notesInput === undefined ? existing.notes : notesInput;

  const row = await c.env.DB.prepare(
    "UPDATE clients SET name = ?, first_name = ?, last_name = ?, email = ?, phone = ?, notes = ? WHERE id = ? AND user_id = ? RETURNING *"
  ).bind(
    `${firstName} ${lastName}`.trim(),
    firstName,
    lastName,
    email,
    phone,
    notes,
    id,
    user.id
  ).first<DbClientRow>();
  if (!row) return jsonError(c, "Client not found.", 404, "CLIENT_NOT_FOUND");
  return jsonOk(c, mapClient(row));
});

app.delete("/api/clients/:id", async c => {
  const user = c.get("user");
  const id = c.req.param("id");

  // Check if client has appointments
  const hasAppointments = await c.env.DB.prepare("SELECT id FROM appointments WHERE client_id = ? AND user_id = ? LIMIT 1").bind(id, user.id).first();
  if (hasAppointments) {
    return jsonError(
      c,
      "Cannot delete client with existing appointments.",
      409,
      "CLIENT_HAS_APPOINTMENTS"
    );
  }

  const result = await c.env.DB.prepare("DELETE FROM clients WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  if (result.meta.changes === 0) {
    return jsonError(c, "Client not found.", 404, "CLIENT_NOT_FOUND");
  }
  return jsonOk(c, { ok: true });
});

app.get("/api/services", async c => {
  const user = c.get("user");
  const rows = (await c.env.DB.prepare("SELECT * FROM services WHERE user_id = ? ORDER BY name ASC").bind(user.id).all<DbServiceRow>()).results;
  const services = rows.map(mapService);
  return jsonOk(c, services);
});

app.post("/api/services", async c => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  const name = getRequiredString(body?.name);
  const durationMinutes = getRequiredInt(body?.durationMinutes);
  const priceCents = getOptionalInt(body?.priceCents);

  if (!name) {
    return jsonError(c, "Service name is required.", 400, "SERVICE_NAME_REQUIRED");
  }
  if (!durationMinutes || durationMinutes <= 0) {
    return jsonError(
      c,
      "Service duration must be a positive integer.",
      400,
      "SERVICE_DURATION_INVALID"
    );
  }
  if (priceCents !== undefined && priceCents !== null && priceCents < 0) {
    return jsonError(c, "Price cannot be negative.", 400, "SERVICE_PRICE_INVALID");
  }

  const id = crypto.randomUUID();
  const row = await c.env.DB.prepare(
    "INSERT INTO services (id, user_id, name, duration_minutes, price_cents) VALUES (?, ?, ?, ?, ?) RETURNING *"
  ).bind(id, user.id, name, durationMinutes, priceCents ?? null).first<DbServiceRow>();
  if (!row) return jsonError(c, "Service not found.", 404, "SERVICE_NOT_FOUND");
  return jsonCreated(c, mapService(row));
});

app.put("/api/services/:id", async c => {
  const user = c.get("user");
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT * FROM services WHERE id = ? AND user_id = ?").bind(id, user.id).first<DbServiceRow>();
  if (!existing) {
    return jsonError(c, "Service not found.", 404, "SERVICE_NOT_FOUND");
  }

  const body = await c.req.json().catch(() => null);
  const nameInput = getOptionalString(body?.name);
  const durationInput = getOptionalInt(body?.durationMinutes);
  const priceInput = getOptionalInt(body?.priceCents);

  const name = nameInput === undefined ? existing.name : nameInput;
  if (!name) {
    return jsonError(c, "Service name is required.", 400, "SERVICE_NAME_REQUIRED");
  }

  const durationMinutes =
    durationInput === undefined ? existing.duration_minutes : durationInput;
  if (!durationMinutes || durationMinutes <= 0) {
    return jsonError(
      c,
      "Service duration must be a positive integer.",
      400,
      "SERVICE_DURATION_INVALID"
    );
  }

  const priceCents =
    priceInput === undefined ? existing.price_cents : priceInput;
  if (priceCents !== null && priceCents !== undefined && priceCents < 0) {
    return jsonError(c, "Price cannot be negative.", 400, "SERVICE_PRICE_INVALID");
  }

  const row = await c.env.DB.prepare(
    "UPDATE services SET name = ?, duration_minutes = ?, price_cents = ? WHERE id = ? AND user_id = ? RETURNING *"
  ).bind(name, durationMinutes, priceCents, id, user.id).first<DbServiceRow>();
  if (!row) return jsonError(c, "Service not found.", 404, "SERVICE_NOT_FOUND");
  return jsonOk(c, mapService(row));
});

app.delete("/api/services/:id", async c => {
  const user = c.get("user");
  const id = c.req.param("id");
  const result = await c.env.DB.prepare("DELETE FROM services WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  if (result.meta.changes === 0) {
    return jsonError(c, "Service not found.", 404, "SERVICE_NOT_FOUND");
  }
  return jsonOk(c, { ok: true });
});

app.get("/api/appointments", async c => {
  const user = c.get("user");
  const fromParam = c.req.query("from");
  const toParam = c.req.query("to");

  if (!fromParam || !toParam) {
    return jsonError(c, "from and to query parameters are required.", 400, "APPOINTMENT_RANGE_REQUIRED");
  }
  if (!isValidIsoDate(fromParam) || !isValidIsoDate(toParam)) {
    return jsonError(c, "from and to must be valid ISO timestamps.", 400, "APPOINTMENT_RANGE_INVALID");
  }

  const from = new Date(fromParam).toISOString();
  const to = new Date(toParam).toISOString();

  const rows = (await c.env.DB.prepare(
      `SELECT
        a.id,
        a.client_id,
        a.service_id,
        a.start_time,
        a.end_time,
        a.status,
        a.notes,
        a.recurrence_group_id,
        a.recurrence_rule,
        a.created_at,
        c.first_name as client_first_name,
        c.last_name as client_last_name,
        c.email as client_email,
        c.phone as client_phone,
        c.notes as client_notes,
        c.created_at as client_created_at,
       s.name as service_name,
       s.duration_minutes as service_duration_minutes,
       s.price_cents as service_price_cents,
       s.created_at as service_created_at
       FROM appointments a
       JOIN clients c ON a.client_id = c.id AND c.user_id = a.user_id
       JOIN services s ON a.service_id = s.id AND s.user_id = a.user_id
       WHERE a.user_id = ?
         AND a.start_time < ? AND a.end_time > ?
       ORDER BY a.start_time ASC`
    ).bind(user.id, to, from).all<DbAppointmentRow & {
      client_first_name: string;
      client_last_name: string;
      client_email: string | null;
      client_phone: string | null;
      client_notes: string | null;
      client_created_at: string;
      service_name: string;
      service_duration_minutes: number;
      service_price_cents: number | null;
      service_created_at: string;
    }>()).results;

  const appointments = rows.map(row => ({
    ...mapAppointment(row),
    client: {
      id: row.client_id,
      firstName: row.client_first_name,
      lastName: row.client_last_name,
      fullName: `${row.client_first_name} ${row.client_last_name}`,
      email: row.client_email,
      phone: row.client_phone,
      notes: row.client_notes,
      createdAt: row.client_created_at,
    },
    service: {
      id: row.service_id,
      name: row.service_name,
      durationMinutes: row.service_duration_minutes,
      priceCents: row.service_price_cents,
      createdAt: row.service_created_at,
    },
  }));

  return jsonOk(c, appointments);
});

function generateRecurrenceDates(
  startDate: Date,
  endDate: Date,
  pattern: "weekly" | "biweekly" | "monthly",
  count: number
): Array<{ start: Date; end: Date }> {
  const dates: Array<{ start: Date; end: Date }> = [];
  const durationMs = endDate.getTime() - startDate.getTime();

  for (let i = 0; i < count; i++) {
    const start = new Date(startDate);
    if (pattern === "weekly") {
      start.setUTCDate(start.getUTCDate() + i * 7);
    } else if (pattern === "biweekly") {
      start.setUTCDate(start.getUTCDate() + i * 14);
    } else {
      start.setUTCMonth(start.getUTCMonth() + i);
    }
    dates.push({ start, end: new Date(start.getTime() + durationMs) });
  }

  return dates;
}

app.post("/api/appointments", async c => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  const clientId = getRequiredString(body?.clientId);
  const serviceId = getRequiredString(body?.serviceId);
  const startUtc = getRequiredString(body?.startUtc);
  const endUtc = getRequiredString(body?.endUtc);
  const notes = getOptionalString(body?.notes);
  const statusInput = getOptionalString(body?.status);
  const status = (statusInput ?? "confirmed") as AppointmentStatus;

  // Recurrence fields
  const recurrence = body?.recurrence as { pattern?: string; count?: number } | undefined;
  const excludeDates = (body?.excludeDates ?? []) as string[];
  const dryRun = body?.dryRun === true;

  if (!clientId || !serviceId || !startUtc || !endUtc) {
    return jsonError(
      c,
      "clientId, serviceId, startUtc, and endUtc are required.",
      400,
      "APPOINTMENT_REQUIRED_FIELDS"
    );
  }
  if (!isValidIsoDate(startUtc) || !isValidIsoDate(endUtc)) {
    return jsonError(
      c,
      "startUtc and endUtc must be valid ISO timestamps.",
      400,
      "APPOINTMENT_INVALID_TIME"
    );
  }

  const startIso = new Date(startUtc).toISOString();
  const endIso = new Date(endUtc).toISOString();
  if (startIso >= endIso) {
    return jsonError(
      c,
      "End time must be after start time.",
      400,
      "APPOINTMENT_END_BEFORE_START"
    );
  }

  if (!["confirmed", "hold", "cancelled"].includes(status)) {
    return jsonError(c, "Invalid status.", 400, "APPOINTMENT_INVALID_STATUS");
  }

  const clientExists = await c.env.DB.prepare("SELECT id FROM clients WHERE id = ? AND user_id = ?").bind(clientId, user.id).first();
  if (!clientExists) {
    return jsonError(c, "Client not found.", 404, "CLIENT_NOT_FOUND");
  }

  const serviceExists = await c.env.DB.prepare("SELECT id FROM services WHERE id = ? AND user_id = ?").bind(serviceId, user.id).first();
  if (!serviceExists) {
    return jsonError(c, "Service not found.", 404, "SERVICE_NOT_FOUND");
  }

  const recurring = recurrence != null;
  if (recurring && (!["weekly", "biweekly", "monthly"].includes(recurrence.pattern ?? "")
      || !Number.isInteger(recurrence.count) || !recurrence.count || recurrence.count < 1 || recurrence.count > 52)) {
    return jsonError(c, "Invalid recurrence.", 400, "RECURRENCE_INVALID_PATTERN");
  }
  if (!Array.isArray(excludeDates) || excludeDates.some(date => typeof date !== "string")) {
    return jsonError(c, "Invalid exclusions.", 400, "RECURRENCE_INVALID_EXCLUSIONS");
  }
  const dates = generateRecurrenceDates(
    new Date(startIso), new Date(endIso),
    (recurrence?.pattern ?? "weekly") as "weekly" | "biweekly" | "monthly",
    recurrence?.count ?? 1
  );
  const excluded = new Set(excludeDates);
  const occurrences = dates.map(({ start, end }) => ({
    startUtc: start.toISOString(),
    endUtc: end.toISOString(),
    excluded: recurring && excluded.has(start.toISOString()),
  }));

  if (dryRun) {
    const checks = await c.env.DB.batch(occurrences.map(occ => c.env.DB.prepare(
      "SELECT 1 FROM appointments WHERE user_id = ? AND start_time < ? AND end_time > ? AND status != 'cancelled' LIMIT 1"
    ).bind(user.id, occ.endUtc, occ.startUtc)));
    return jsonOk(c, {
      occurrences: occurrences.map((occ, i) => ({
        ...occ, hasConflict: status !== "cancelled" && checks[i].results.length > 0,
      })),
    });
  }

  const groupId = recurring ? crypto.randomUUID() : null;
  const included = occurrences.filter(occ => !occ.excluded);
  if (!included.length) return jsonError(c, "Select a date.", 400, "RECURRENCE_EMPTY");
  // D1 rolls back the full batch if any conflict trigger aborts.
  const inserts = included.map((occ, i) => c.env.DB.prepare(`
    INSERT INTO appointments
      (id,user_id,client_id,service_id,start_time,end_time,status,notes,recurrence_group_id,recurrence_rule)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *
  `).bind(
    crypto.randomUUID(), user.id, clientId, serviceId, occ.startUtc, occ.endUtc,
    status, notes ?? null, groupId, recurring && i === 0
      ? JSON.stringify({ pattern: recurrence.pattern, count: recurrence.count }) : null
  ));
  const results = await c.env.DB.batch<DbAppointmentRow>(inserts);
  const created = results.map(result => mapAppointment(result.results[0]));
  return jsonCreated(c, recurring ? created : created[0]);
});

app.put("/api/appointments/:id", async c => {
  const user = c.get("user");
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT * FROM appointments WHERE id = ? AND user_id = ?").bind(id, user.id).first<DbAppointmentRow>();
  if (!existing) {
    return jsonError(c, "Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  const body = await c.req.json().catch(() => null);
  const clientId =
    getOptionalString(body?.clientId) ?? existing.client_id;
  const serviceId =
    getOptionalString(body?.serviceId) ?? existing.service_id;
  const startUtcInput = getOptionalString(body?.startUtc);
  const endUtcInput = getOptionalString(body?.endUtc);
  const notesInput = getOptionalString(body?.notes);
  const statusInput = getOptionalString(body?.status);

  if (startUtcInput && !isValidIsoDate(startUtcInput)) {
    return jsonError(c, "startUtc must be a valid ISO timestamp.", 400, "APPOINTMENT_INVALID_TIME");
  }
  if (endUtcInput && !isValidIsoDate(endUtcInput)) {
    return jsonError(c, "endUtc must be a valid ISO timestamp.", 400, "APPOINTMENT_INVALID_TIME");
  }

  const startIso = startUtcInput
    ? new Date(startUtcInput).toISOString()
    : existing.start_time;
  const endIso = endUtcInput
    ? new Date(endUtcInput).toISOString()
    : existing.end_time;

  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso)) {
    return jsonError(
      c,
      "startUtc and endUtc must be valid ISO timestamps.",
      400,
      "APPOINTMENT_INVALID_TIME"
    );
  }
  if (startIso >= endIso) {
    return jsonError(
      c,
      "End time must be after start time.",
      400,
      "APPOINTMENT_END_BEFORE_START"
    );
  }

  const status = (statusInput ?? existing.status) as AppointmentStatus;
  if (!["confirmed", "hold", "cancelled"].includes(status)) {
    return jsonError(c, "Invalid status.", 400, "APPOINTMENT_INVALID_STATUS");
  }

  const clientExists = await c.env.DB.prepare("SELECT id FROM clients WHERE id = ? AND user_id = ?").bind(clientId, user.id).first();
  if (!clientExists) {
    return jsonError(c, "Client not found.", 404, "CLIENT_NOT_FOUND");
  }

  const serviceExists = await c.env.DB.prepare("SELECT id FROM services WHERE id = ? AND user_id = ?").bind(serviceId, user.id).first();
  if (!serviceExists) {
    return jsonError(c, "Service not found.", 404, "SERVICE_NOT_FOUND");
  }

  const notes = notesInput === undefined ? existing.notes : notesInput;
  const scope = getOptionalString(body?.scope) ?? "single";
  if (scope !== "future" && scope !== "single") {
    return jsonError(c, "Invalid edit scope.", 400);
  }

  if (scope === "future" && existing.recurrence_group_id) {
    const delta = Date.parse(startIso) - Date.parse(existing.start_time);
    const duration = Date.parse(endIso) - Date.parse(startIso);
    // Move the leading edge first to free up slots for the rest of the series.
    const rows = await c.env.DB.prepare(`
      SELECT id, start_time FROM appointments
      WHERE user_id = ? AND recurrence_group_id = ? AND start_time >= ?
      ORDER BY start_time ASC
    `).bind(user.id, existing.recurrence_group_id, existing.start_time).all<{ id: string; start_time: string }>();
    if (delta > 0) rows.results.reverse();
    const changes = rows.results.map(item => {
      const start = Date.parse(item.start_time) + delta;
      return c.env.DB.prepare(`
        UPDATE appointments SET client_id = ?, service_id = ?, start_time = ?, end_time = ?, status = ?, notes = ?
        WHERE id = ? AND user_id = ? AND recurrence_group_id = ?
      `).bind(clientId, serviceId, new Date(start).toISOString(), new Date(start + duration).toISOString(),
        status, notes, item.id, user.id, existing.recurrence_group_id);
    });
    if (changes.length) await c.env.DB.batch(changes);
  } else {
    await c.env.DB.prepare(`
      UPDATE appointments SET client_id = ?, service_id = ?, start_time = ?, end_time = ?,
        status = ?, notes = ?, recurrence_group_id = NULL, recurrence_rule = NULL
      WHERE id = ? AND user_id = ?
    `).bind(clientId, serviceId, startIso, endIso, status, notes, id, user.id).run();
  }
  const row = await c.env.DB.prepare("SELECT * FROM appointments WHERE id = ? AND user_id = ?")
    .bind(id, user.id).first<DbAppointmentRow>();
  return row ? jsonOk(c, mapAppointment(row)) : jsonError(c, "Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
});

app.delete("/api/appointments/:id", async c => {
  const user = c.get("user");
  const id = c.req.param("id");
  const scope = c.req.query("scope") ?? "single";

  const existing = await c.env.DB.prepare("SELECT * FROM appointments WHERE id = ? AND user_id = ?").bind(id, user.id).first<DbAppointmentRow>();
  if (!existing) {
    return jsonError(c, "Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (scope === "future" && existing.recurrence_group_id) {
    await c.env.DB.prepare(
      "DELETE FROM appointments WHERE user_id = ? AND recurrence_group_id = ? AND start_time >= ?"
    ).bind(user.id, existing.recurrence_group_id, existing.start_time).run();
  } else {
    await c.env.DB.prepare("DELETE FROM appointments WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  }

  return jsonOk(c, { ok: true });
});

app.get("/api/exports/clients", async c => {
  const user = c.get("user");
  const rows = (await c.env.DB.prepare(
      `SELECT first_name, last_name, email, phone, notes, created_at
       FROM clients
       WHERE user_id = ?
       ORDER BY first_name ASC, last_name ASC`
    ).bind(user.id).all<Record<string, unknown>>()).results;

  const headers = [
    "first_name",
    "last_name",
    "email",
    "phone",
    "notes",
    "created_at",
  ];
  const csv = toCsv(rows, headers);
  const filename = `clients-${new Date().toISOString().slice(0, 10)}.csv`;
  return c.text(csv, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
  });
});

app.get("/api/exports/appointments", async c => {
  const user = c.get("user");
  const rows = (await c.env.DB.prepare(
      `SELECT
         a.start_time,
         a.end_time,
         a.status,
         a.notes,
         a.created_at,
         c.first_name as client_first_name,
         c.last_name as client_last_name,
         s.name as service_name,
         s.duration_minutes as service_duration_minutes,
         s.price_cents as service_price_cents
       FROM appointments a
       JOIN clients c ON a.client_id = c.id AND c.user_id = a.user_id
       JOIN services s ON a.service_id = s.id AND s.user_id = a.user_id
       WHERE a.user_id = ?
       ORDER BY a.start_time ASC`
    ).bind(user.id).all<Record<string, unknown>>()).results;

  const headers = [
    "start_time",
    "end_time",
    "status",
    "notes",
    "created_at",
    "client_first_name",
    "client_last_name",
    "service_name",
    "service_duration_minutes",
    "service_price_cents",
  ];
  const csv = toCsv(rows, headers);
  const filename = `appointments-${new Date().toISOString().slice(0, 10)}.csv`;
  return c.text(csv, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
  });
});

export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    await cleanup(env.DB);
  },
} satisfies ExportedHandler<Env>;
