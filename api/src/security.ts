import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import type { Context } from "hono";
import type { AppBindings } from "./models";

export async function hashToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Buffer.from(digest).toString("hex");
}

// OWASP scrypt profile for a 16 MiB working set. Version the format so
// future profiles can be introduced without invalidating existing logins.
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 16384, r: 8, p: 5 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt-v1$${salt}$${(await derive(password, salt)).toString("hex")}`;
}

export async function checkPassword(password: string, stored?: string) {
  const [version, salt, hex] = (stored ?? "").split("$");
  // Do the expensive work even for unknown accounts.
  const key = await derive(password, salt || "0".repeat(32));
  return version === "scrypt-v1" && /^[0-9a-f]{64}$/.test(hex) &&
    timingSafeEqual(key, Buffer.from(hex, "hex"));
}

export async function limited(c: Context<AppBindings>, action: string, identity: string, max = 5) {
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  if (!(await c.env.AUTH_LIMIT.limit({ key: ip })).success) return true;

  // Per-account budgets survive changes of IP and Worker location. No raw
  // email addresses or IPs are persisted in the rate-limit table.
  const key = await hashToken(action + ":" + identity.toLowerCase());
  const row = await c.env.DB.prepare(`
    INSERT INTO auth_limits (key, attempts, expires_at) VALUES (?, 1, unixepoch() + 600)
    ON CONFLICT(key) DO UPDATE SET
      attempts = CASE WHEN expires_at <= unixepoch() THEN 1 ELSE attempts + 1 END,
      expires_at = CASE WHEN expires_at <= unixepoch() THEN unixepoch() + 600 ELSE expires_at END
    RETURNING attempts
  `).bind(key).first<{ attempts: number }>();
  return !row || row.attempts > max;
}

export async function cleanup(db: D1Database) {
  await db.batch([
    db.prepare("DELETE FROM auth_limits WHERE expires_at <= unixepoch()"),
    db.prepare("DELETE FROM auth_tokens WHERE expires_at <= unixepoch()"),
    db.prepare("DELETE FROM sessions WHERE expires_at <= unixepoch()"),
    db.prepare("DELETE FROM auth_audit WHERE created_at < unixepoch() - 2592000"),
  ]);
}
