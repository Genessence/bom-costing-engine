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
- `src/api/` — `ApiClient` contract, mock backend (localStorage key `bom-costing-poc-v8`; bumping it resets local demo data), HTTP stub, request inspector
- `src/components/`, `src/features/` — shell and screens; charts are hand-rolled SVG
- `src/lib/` — SheetJS file helpers (lazy-loaded) and picture resizing
- `docs/amber/`, `src/domain/amber/layout.json`, `public/amber-spec/*.png` — Amber's sample sheet, its extracted layout and pictures. **Not in git** (Amber's file, public repo): get them from the team. The app runs without them (the spec sheet falls back to a layout built from the template, without pictures) and the tests that need them are skipped.

Feature map of this phase (see the HANDOFF acceptance checklist, items 22–33): multi-model requests and three R&D teams, a spec sheet laid out like Amber's (category, picture, fields), SAP item-master matching for new parts, revisions / live view / remarks / bell / Outbox, change point price library, compressor PR pricing by quarter, PR price spikes with where-used, To/CC quote email, role switcher and What changed, Brands, Costing Specifications. PR = Purchase Requisition everywhere.

27 Nov review (Amber) — see HANDOFF "27 Nov review" sections 1–11 and checklist R1–R8: the KAM logs a request without models (summary + spec-sheet attachment), the head allocates, the engineer adds the models ("Awaiting models"); Master data (criteria lists, critical components, price adjustments); "Find similar existing model"; optional reference model with "Fill spec from this model"; Costing can't edit specs ("Request change from R&D"); spec-change email to Costing; Activity log; new-part pricing (LBP first, then tentative); critical-component adjustments with a "Price for" quarter and impact view; customer shares and a customer-approved final version; reopen for customer changes. Tests for all of it: `src/api/mock/review27.test.ts`.

5 Dec change points — see HANDOFF "5 Dec change points" and checklist D1–D9: Amber's real users (Vivek Sharma holds the KAM and Costing Manager logins); the Costing Manager role allocates approved models to the costing team, sees every request and works only on his own (team members see only theirs); Costing Specifications split into IDU and ODU sides; a tick per customer-sheet field to choose what is sent; the BOM Master (`#/bomMaster`), an Excel-like sheet of SAP's BOM items that Costing corrects, each correction keeping SAP's value. Amber's SAP rows live in `src/domain/bomMaster/sap.local.json` (**not in git**); without it a made-up sample is shown. Tests: `src/api/mock/costingAllocation.test.ts`, `src/domain/bomMaster/bomMaster.test.ts`.

## Deploying to Vercel
Import the repo in Vercel; `vercel.json` sets the Vite framework, `pnpm install --frozen-lockfile`,
`pnpm run build` and the `dist` output. No environment variables are needed: the app defaults to
the in-browser mock API (`VITE_API_MODE=mock`). Set `VITE_API_MODE=http` and `VITE_API_BASE_URL`
in the Vercel project settings once a real backend exists. Routing uses hash URLs, so no rewrites are required.
