# Sjedule

One Cloudflare Worker serves a Vite React app and a Hono API. Cloudflare D1 stores salon data in the EU. Cloudflare Email Service sends verification and reset links. Bun manages the workspace, scripts and API tests.

## Local development

Use Bun 1.3.5 or compatible and a current Node 24 installation for the Cloudflare CLI and Vite. Run from the repository root.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run migrate
bun run dev
```

Open [localhost:5173](http://localhost:5173). The Vite plugin runs the Worker and SPA together. Use localhost for secure cookies. The API health check at `/api/health` checks D1 connectivity and schema availability.

Sign up with a test address. The simulator prints the path to the email text file in the terminal. Open its link locally to verify the account. Development uses local D1 and simulated email with remote bindings disabled. If you use another port, set `APP_ORIGIN` in the ignored `frontend/.dev.vars` file to the exact local origin.

## Checks

```sh
bun run test
bun run check
```

The API suite creates a temporary migrated database and boots a local Worker. It checks account and session flows, cross-salon access, overlapping bookings, recurrence rollback, data exports and deletion. The frontend suite uses Vitest and Testing Library. The full check also runs TypeScript, the production build and Bun's audit.

The read-only GitHub Actions workflow runs on pushes, pull requests and Mondays. Dependabot proposes weekly Bun and Actions updates. Review lockfile changes and keep secrets out of the repository.

## Deployment

The Worker configuration is in `frontend/cloudflare.config.ts`. It points at the existing `sjedule` D1 database. The database ID in the root migration scripts must match the binding. Use a separate database and Worker name for separate environments. The D1 baseline is for a clean database. Legacy development SQLite files are unused.

```sh
cf auth whoami
bun run migrate:remote
bun run deploy
```

Review pending SQL before applying remote migrations. The deploy script checks the workspace and deploys that same prebuilt output. Run project-specific `cf` commands from `frontend/`. Check `/api/health`, a deep link such as `/app/services`, and an unauthenticated `/api/clients` request, which should return 401.

## Operations

- The Worker serves API paths first. Other requests use static assets and SPA fallback. Security headers for the SPA live in `frontend/public/_headers`.
- Keep the production origin and the sending domain aligned. The restricted `EMAIL` binding sends from `hello@sjedule.com`. Cloudflare Email Sending requires an active domain and authenticated DNS. Check `cf email-sending subdomains list --zone sjedule.com` before testing delivery. No provider API key is needed.
- Passwords use native scrypt. Session and one-time tokens are hashed in D1. Password changes revoke sessions inside the same database write. A daily 02:17 UTC trigger expires old tokens and rate limits and removes audit events older than 30 days.
- Keep each new schema change in its own ordered SQL file under `api/migrations/`. D1 triggers enforce nonoverlapping bookings per salon. Use `DB.batch()` for series writes so conflicts roll back the entire change.
- Use D1 Time Travel for recovery. Keep any full database exports securely outside the checkout. The client and appointment CSVs in Settings cover only the signed-in salon.
