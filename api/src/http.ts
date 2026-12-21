import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export function jsonOk<T>(c: Context, data: T) {
  return c.json({ data });
}

export function jsonCreated<T>(c: Context, data: T) {
  return c.json({ data }, 201);
}

export function jsonError(
  c: Context,
  message: string,
  status: ContentfulStatusCode = 400,
  code?: string
) {
  return c.json({ error: message, code }, status);
}
