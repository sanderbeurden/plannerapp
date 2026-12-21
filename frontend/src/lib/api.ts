export function apiUrl(path: string) {
  if (!path.startsWith("/api/")) throw new Error("Expected a same-origin API path");
  return path;
}
