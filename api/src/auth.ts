import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppBindings, AuthUser } from "./models";
import { checkPassword, hashPassword, hashToken, limited } from "./security";
import { sendLink } from "./email";
import { jsonError, jsonOk } from "./http";
import { getRequiredString } from "./validation";

const sessionCookie = "__Host-sjedule";
const lifetime = 30 * 86400;
const cookieOptions = { httpOnly: true, secure: true, sameSite: "Lax", path: "/" } as const;

export const requireAuth: MiddlewareHandler<AppBindings> = async (c, next) => {
  const token = getCookie(c, sessionCookie);
  const user = token && await c.env.DB.prepare(`
    SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > unixepoch() AND u.email_verified_at IS NOT NULL
  `).bind(await hashToken(token)).first<AuthUser>();
  if (!user) return c.json({ error: "Unauthorized." }, 401);
  c.set("user", user);
  await next();
};

function throttled(c: Context) {
  return jsonError(c, "Too many requests. Please try again later.", 429, "RATE_LIMIT");
}

function validatePassword(c: Context, password: unknown) {
  if (typeof password !== "string" || [...password].length < 15) {
    return jsonError(c, "Use at least 15 characters.", 400, "AUTH_PASSWORD_TOO_SHORT");
  }
  if ([...password].length > 256) {
    return jsonError(c, "Password too long.", 400, "AUTH_PASSWORD_TOO_LONG");
  }
}

function emailAddress(value: unknown) {
  const email = getRequiredString(value)?.toLowerCase();
  return email && email.length <= 254 && /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/u.test(email)
    ? email : null;
}

function invalidToken(c: Context) {
  return jsonError(c, "Invalid or expired token.", 400, "AUTH_TOKEN_INVALID");
}

export const auth = new Hono<AppBindings>();

auth.post("/login", async c => {
  const body = await c.req.json().catch(() => null);
  const email = emailAddress(body?.email);
  const password = body?.password;
  if (!email || typeof password !== "string" || !password || password.length > 512) {
    return jsonError(c, "Email and password required.", 400, "AUTH_REQUIRED_FIELDS");
  }
  if (await limited(c, "login", email, 10)) return throttled(c);
  const db = c.env.DB;
  const row = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email)
    .first<AuthUser & { password_hash: string; email_verified_at: string | null }>();
  const matches = await checkPassword(password, row?.password_hash);
  if (!row || !matches) {
    await db.prepare("INSERT INTO auth_audit (user_id, reason) VALUES (?, 'invalid_credentials')")
      .bind(row?.id ?? null).run();
    return jsonError(c, "Invalid credentials.", 401, "AUTH_INVALID_CREDENTIALS");
  }
  if (!row.email_verified_at) {
    return jsonError(c, "Email not verified.", 403, "AUTH_EMAIL_NOT_VERIFIED");
  }

  // Recheck the credential in the write to avoid issuing a session after a concurrent reset.
  const token = crypto.randomUUID();
  const result = await db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at)
    SELECT ?, id, unixepoch() + ? FROM users WHERE id = ? AND password_hash = ?
  `).bind(await hashToken(token), lifetime, row.id, row.password_hash).run();
  if (!result.meta.changes) return jsonError(c, "Invalid credentials.", 401);
  setCookie(c, sessionCookie, token, { ...cookieOptions, maxAge: lifetime });
  return c.json({ user: { id: row.id, name: row.name, email: row.email } });
});

auth.post("/signup", async c => {
  const body = await c.req.json().catch(() => null);
  const email = emailAddress(body?.email);
  const name = getRequiredString(body?.name);
  if (!name || !email || name.length > 160) {
    return jsonError(c, "Name and valid email required.", 400, "AUTH_REQUIRED_FIELDS");
  }
  const problem = validatePassword(c, body?.password);
  if (problem) return problem;
  if (await limited(c, "signup", email)) return throttled(c);
  const id = crypto.randomUUID();
  const inserted = await c.env.DB.prepare(`
    INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)
    ON CONFLICT(email) DO NOTHING
  `).bind(id, name, email, await hashPassword(body.password)).run();
  if (inserted.meta.changes && !await sendLink(c.env, { id, email }, "verify")) {
    await c.env.DB.prepare("DELETE FROM users WHERE id = ? AND email_verified_at IS NULL").bind(id).run();
    return jsonError(c, "Failed to send verification email.", 502, "AUTH_EMAIL_SEND_FAILED");
  }
  return c.json({ ok: true, verificationRequired: true });
});

auth.get("/me", requireAuth, c => c.json({ user: c.get("user") }));

auth.post("/verify", async c => {
  const body = await c.req.json().catch(() => null);
  const token = getRequiredString(body?.token);
  if (!token) return invalidToken(c);
  const updated = await c.env.DB.prepare(`
    UPDATE users SET email_verified_at = datetime('now') WHERE id = (
      SELECT user_id FROM auth_tokens
      WHERE token_hash = ? AND purpose = 'verify' AND expires_at > unixepoch()
    ) RETURNING id
  `).bind(await hashToken(token)).first();
  return updated ? jsonOk(c, { ok: true }) : invalidToken(c);
});

for (const purpose of ["verify", "reset"] as const) {
  const path = purpose === "verify" ? "/verify/resend" : "/password-reset/request";
  auth.post(path, async c => {
    const body = await c.req.json().catch(() => null);
    const email = emailAddress(body?.email);
    if (!email) return jsonError(c, "Email required.", 400, "AUTH_REQUIRED_FIELDS");
    if (await limited(c, purpose, email)) return throttled(c);
    const user = await c.env.DB.prepare("SELECT id, email, email_verified_at FROM users WHERE email = ?")
      .bind(email).first<{ id: string; email: string; email_verified_at: string | null }>();
    if (user && Boolean(user.email_verified_at) === (purpose === "reset")) {
      c.executionCtx.waitUntil(sendLink(c.env, user, purpose));
    }
    return jsonOk(c, { ok: true });
  });
}

auth.post("/password-reset/confirm", async c => {
  const body = await c.req.json().catch(() => null);
  const token = getRequiredString(body?.token);
  if (!token) return invalidToken(c);
  const problem = validatePassword(c, body?.password);
  if (problem) return problem;

  // Check cheaply before scrypt, then recheck in the atomic write. The
  // database trigger consumes the link and invalidates every session.
  const valid = "SELECT user_id FROM auth_tokens WHERE token_hash = ? AND purpose = 'reset' AND expires_at > unixepoch()";
  const hash = await hashToken(token);
  const db = c.env.DB;
  if (!await db.prepare(valid).bind(hash).first()) return invalidToken(c);
  if (await limited(c, "confirm", hash)) return throttled(c);
  const updated = await db.prepare(`UPDATE users SET password_hash = ? WHERE id = (${valid}) RETURNING id`)
    .bind(await hashPassword(body.password), hash).first();
  return updated ? jsonOk(c, { ok: true }) : invalidToken(c);
});

auth.post("/logout", async c => {
  const token = getCookie(c, sessionCookie);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(await hashToken(token)).run();
  deleteCookie(c, sessionCookie, cookieOptions);
  return c.json({ ok: true });
});

export async function deleteAccount(c: Context<AppBindings>) {
  const { id } = c.get("user");
  if (await limited(c, "delete", id)) return throttled(c);
  const body = await c.req.json().catch(() => null);
  const password = body?.password;
  if (typeof password !== "string" || !password || password.length > 512) {
    return jsonError(c, "Password required.", 400, "AUTH_REQUIRED_FIELDS");
  }
  const db = c.env.DB;
  const stored = await db.prepare("SELECT password_hash FROM users WHERE id = ?").bind(id).first<string>("password_hash");
  if (!stored || !await checkPassword(password, stored)) return jsonError(c, "Invalid credentials.", 401, "AUTH_INVALID_CREDENTIALS");
  const result = await db.prepare("DELETE FROM users WHERE id = ? AND password_hash = ?").bind(id, stored).run();
  if (!result.meta.changes) return jsonError(c, "Invalid credentials.", 401, "AUTH_INVALID_CREDENTIALS");
  deleteCookie(c, sessionCookie, cookieOptions);
  return jsonOk(c, { ok: true });
}
