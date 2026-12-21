# Repository Guidelines

## Project Structure & Module Organization
- `frontend/` is the Vite + React SPA. UI lives in `frontend/src`, with `frontend/index.html` as the entry and `frontend/vite.config.ts` for the Cloudflare Vite plugin.
- Tailwind + shadcn/ui live in `frontend/tailwind.config.js`, `frontend/postcss.config.cjs`, `frontend/src/components/ui`, and `frontend/src/lib/utils.ts`.
- `api/` is the Hono API on Cloudflare Workers. Server entry is `api/src/index.ts`. Add routes under `api/src/routes/` and D1 migrations under `api/migrations/` as the app grows.
- Root docs: `PLAN.md`, `to-do.md`, and `AGENTS.md`.

## Build, Test, and Development Commands
- Install from the workspace root with `bun install --frozen-lockfile`.
- Run `bun run migrate` for local D1, then `bun run dev` for both frontend and API on localhost:5173.
- Use `bun run check` for the Worker build, type checks, tests and dependency audit.
- Use the `cf` CLI from `frontend/` for Cloudflare. See README.md for remote operations.

## Coding Style & Naming Conventions
- TypeScript + React (`.tsx`) in `frontend/src`, 2-space indentation, semicolons.
- Components in PascalCase (e.g., `AppointmentForm.tsx`), hooks as `useX.ts`.
- Use Tailwind utility classes for layout/spacing; prefer shadcn/ui primitives for reusable UI elements.
- Use `lucide-react` for icons.
- API routes use Hono and are mounted under `/api/*`.
- Store timestamps in UTC in the API and convert to local time in the browser.

## Testing Guidelines
- Prefer `bun:test` for both frontend and API tests.
- Suggested locations: `frontend/src/**/*.test.tsx` and `api/src/**/*.test.ts`.

## Commit & Pull Request Guidelines
- No established convention; use concise, imperative commits (e.g., “Add appointment overlap validation”).
- PRs should summarize behavior changes and include screenshots for UI changes.

## Tooling & Runtime Notes
- Use Bun for installs and scripts; avoid npm/yarn.
- The SPA and API share an origin. Keep Worker bindings in `frontend/cloudflare.config.ts`.
