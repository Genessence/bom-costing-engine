# BOM Costing (React port of the POC)

Frontend-only React 18 + Vite + TypeScript port of `bom-costing-handoff/reference-poc/ChassisIQ_POC.html`.
See `bom-costing-handoff/HANDOFF.md` for the spec.

```bash
pnpm install
pnpm dev          # http://localhost:5173 (mock API, default)
pnpm test         # Vitest: engine check values, Amber .xlsx import/export, mock API (403s, redaction, workflow), simulation preset
pnpm build        # typecheck + production build to dist/
VITE_API_MODE=http VITE_API_BASE_URL=http://localhost:4000 pnpm dev   # use the REST client instead
```

- `src/domain/` — types, seed data, pure costing engine, permissions
- `src/api/` — `ApiClient` contract, mock backend (localStorage key `bom-costing-poc-v3`), HTTP stub, request inspector
- `src/components/`, `src/features/` — shell and screens; charts are hand-rolled SVG
- `src/lib/` — SheetJS file helpers (lazy-loaded) and picture resizing
- `docs/amber/` — Amber's sample spec sheet the template, seed and import test are built from

## Deploying to Vercel
Import the repo in Vercel; `vercel.json` sets the Vite framework, `pnpm install --frozen-lockfile`,
`pnpm run build` and the `dist` output. No environment variables are needed: the app defaults to
the in-browser mock API (`VITE_API_MODE=mock`). Set `VITE_API_MODE=http` and `VITE_API_BASE_URL`
in the Vercel project settings once a real backend exists. Routing uses hash URLs, so no rewrites are required.
