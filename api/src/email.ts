import type { Env } from "../../frontend/cloudflare.config";
import { hashToken } from "./security";

export async function sendLink(env: Env, user: { id: string; email: string }, purpose: "verify" | "reset") {
  const verify = purpose === "verify";
  const token = crypto.randomUUID();
  const hash = await hashToken(token);
  const path = verify ? "/verify" : "/reset/confirm";
  // A fragment stays in the browser, out of server access logs and referrers.
  const link = `${env.APP_ORIGIN}${path}#token=${token}`;
  const subject = verify ? "Verify your Sjedule account" : "Reset your Sjedule password";
  await env.DB.prepare(`
    INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
    VALUES (?, ?, ?, unixepoch() + ?)
    ON CONFLICT(user_id, purpose) DO UPDATE SET
      token_hash = excluded.token_hash, expires_at = excluded.expires_at
  `).bind(hash, user.id, purpose, verify ? 86400 : 3600).run();
  try {
    await env.EMAIL.send({
      from: "hello@sjedule.com",
      to: user.email,
      subject,
      html: `<p><a href="${link}">${subject}</a></p><p>If you did not request this, ignore this email.</p>`,
      text: `${subject}: ${link}\n\nIf you didn't request this, ignore this email.`,
    });
    return true;
  } catch {
    console.error({ event: "email_delivery_failed", purpose });
    await env.DB.prepare("DELETE FROM auth_tokens WHERE token_hash = ?").bind(hash).run();
    return false;
  }
}
