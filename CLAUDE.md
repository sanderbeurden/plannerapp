---
description: Use Bun for tooling, Vite for the frontend, and Hono for the API.
globs: "*.ts, *.tsx, *.html, *.css, *.js, *.jsx, package.json"
alwaysApply: false
---

Default to using Bun for scripts and dependencies.

- Use `bun <file>` instead of `node <file>` or `ts-node <file>`
- Use `bun test` instead of `jest` or `vitest`
- Use `bun install` instead of `npm install` or `yarn install` or `pnpm install`
- Use `bun run <script>` instead of `npm run <script>` or `yarn run <script>` or `pnpm run <script>`
- Use `bunx <package> <command>` instead of `npx <package> <command>`
- Bun automatically loads .env, so don't use dotenv.

## Structure

- `frontend/` is the Vite + React SPA.
- `api/` is the Hono API running on Cloudflare Workers.
- Root `src/` is legacy template code and should not be extended.

## APIs

- Export the Worker handler from `api/src/index.ts` and use Hono for routing.
- Bind SQL parameters with `c.env.DB.prepare(...).bind(...)`. Use D1 batches for atomic writes.
- Manage Cloudflare from `frontend/` with the `cf` CLI.

## Testing

Use `bun run test` to run Worker and UI tests.

```ts#index.test.ts
import { test, expect } from "bun:test";

test("hello world", () => {
  expect(1).toBe(1);
});
```

## Frontend

Use Vite for the React SPA in `frontend/`. Tailwind CSS powers styling, shadcn/ui provides UI primitives (see `frontend/src/components/ui`), and lucide-react is used for icons.

From the repository root run `bun install --frozen-lockfile`, `bun run migrate` and `bun run dev`. The app and API share the Vite origin.
