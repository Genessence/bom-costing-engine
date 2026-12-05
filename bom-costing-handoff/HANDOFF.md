# BOM Costing: handoff spec for porting the POC into the codebase

BOM Costing is a cost and specification studio for Amber Enterprises' room-AC business. A brand (Daikin, Voltas, LG…) sends a spec request. Team leads allocate it to R&D, R&D fills the spec sheet, a lead approves it, and Costing prices it. The price is chassis base cost (common parts, ~80% of parts) plus brand-exclusive parts, re-priced from commodity rates (copper, aluminium, steel, resin, compressor, refrigerant, USD/INR). Every quote is saved as a version and can be traced years later. A trimmed customer sheet is emailed from the system.

The working POC is `reference-poc/ChassisIQ_POC.html` (open it in Chrome). Its source is in `reference-poc/src/`. Screens are in `screenshots/`. **The port must match the POC's behaviour and look; it is a re-platform, not a redesign.**

## Scope of this phase

- Frontend only, with a **mock API layer**. Do not build the Express/Postgres backend yet.
- Structure the code so a real HTTP API can replace the mock later by switching one environment variable.
- All seed data stays as-is (it is labelled demo data in the UI).

## Recommended stack (PERN-ready)

- React 18 + Vite + TypeScript, React Router (hash or browser routes).
- Plain CSS: port `styles.css` as the global stylesheet (design tokens are CSS variables at the top). No UI kit and no Tailwind, so the look stays identical.
- Charts: keep the hand-rolled SVG chart functions from `charts.js` as React components (waterfall, donut, line, diverging bars, sparkline). No chart library.
- State: React context or Zustand for session (user, rate-source mode). Data comes only through the API layer.
- Fonts: Bricolage Grotesque (display) and Instrument Sans (body), from Google Fonts.

## Target folder structure

```
src/
  main.tsx, App.tsx, routes.tsx
  styles/global.css                 ← from styles.css
  domain/
    types.ts                        ← Commodity, Chassis, BomLine, ExclusivePart, Model, Request, Version, Scenario, AuditEvent, Person, Role
    seed.ts                         ← everything from data.js (COMMODITIES, chassis, lines, EXCLUSIVES, MODELS, PEOPLE, ROLES, SPEC_TEMPLATE, SEED_*)
    engine.ts                       ← landed(), rates(), compute(), engineWeights(), snapshotFrom(), specFor()  (pure functions, unit-tested)
    permissions.ts                  ← role → modules and actions
  api/
    client.ts                       ← interface ApiClient { login, requests, createRequest, allocate, saveSpec, submitSpec, decide, startCosting, chassis, commodities, syncAICM, saveManual, uploadManual, saveVersion, sapBom, sapLpp, saveScenario, sendMail, audit }
    mock/mockClient.ts              ← from api.js: in-memory DB, localStorage persistence, latency 180–600 ms, 403 on wrong role
    mock/db.ts                      ← freshDB(), resetDB()
    http/httpClient.ts              ← stub that calls the REST endpoints below (not used yet)
    index.ts                        ← picks mock or http from VITE_API_MODE
    inspector.ts                    ← request log + busy state for the API pill
  components/  Shell, Ticker, SourceSwitch, RoleSwitch, CommandPalette, Drawer, Toasts, ApiInspector, StatusPill, Avatar, charts/*
  features/
    login/ home/ requests/ spec/ models/ costing/ commodities/ simulation/ bom/ history/ customer/ library/ admin/
```

## Modules and routes

| Route | Screen | Roles |
|---|---|---|
| `/login` | Role picker (Amber's 8 logins) | all |
| `/home` | Command centre: pipeline, "needs your action", copper exposure (costing only), copper quarterly chart, activity | all |
| `/requests`, `/requests/:id` | List with filters; detail with 7-step flow, role-specific action panel, timeline, spec change log; "Log a customer request" drawer | all |
| `/spec`, `/spec/:id` | Amber "SAC INV Specs" layout (see *Amber template*): pictures with lightbox, ~100 rows, computed half load, reverse valve only for Heat & Cool, part-code dropdowns from the approved-parts master, TBD owner + due date, base model / change point list / new part list, completeness panel with jump-to-field warnings, .xlsx import with preview diff, customer/internal .xlsx export. Editable only by the assigned R&D engineer while RND/ALLOCATED/RETURNED; the internal costing summary is visible and editable by Costing only | all |
| `/models`, `/models/:id` | Model master (Amber's Schedule tab); per model an Overview tab and a Development timeline tab (SVG Gantt, today line, late flags, editable dates that move every later milestone) | all; dates editable by lead and R&D |
| `/costing`, `/costing/:id` | Queue; workbench: hero total + delta vs last version, clickable unit drawing (filters parts), waterfall base → change points → new parts → features → overheads → quote, change-point cost inputs, new-part price inputs, feature Yes/No toggles and shared adder prices, "Cost estimated, part code missing" flags, coil copper working, chassis parts table, overheads with capped contingency, rates used, weight donut, LPP vs SAP average toggle, previous versions, save-version drawer | costing |
| `/commodities` | Commodity master. AICM mode: spot, Q1, Q2, Q3 avg (used), sync button. Manual mode: editable rates, upload rates sheet, "last quote used" column. Side panel: trend chart + landed-cost working per commodity | costing |
| `/simulation` | 7 sliders (±30%), presets (copper to ₹1,700/kg landed, rupee −3%, metals −8%, compressor +10%), model selection, baseline vs scenario table, annual impact, per-commodity diverging bars, saved scenarios | costing |
| `/bomMaster` | BOM Master: SAP's BOM items in an Excel-like sheet (search, AutoFilter, formula bar); Costing corrects cells, each keeping SAP's value, who and when; Fetch from SAP never overwrites a correction | Costing team and manager edit; heads, R&D, Admin read |
| `/bom` | Model code → animated 5-step SAP fetch → KPIs, BOM breakup with SAP moving average vs LPP and gap, material roll-up donut | costing |
| `/history`, `/history/:verId` | Searchable versions; pick one to see details, pick two to compare (rate effect vs scope effect, rate table, features / new parts / change points added or removed) | costing |
| `/customer/:verId` | Customer view vs internal view of the spec frozen in the version (customer drops the internal section, base model, change points and new parts; rows that don't apply, e.g. reverse valve on Cool only, are dropped too); customer .xlsx export; email compose; send from system | costing |
| `/library`, `/library/:modelId` | Customer → series → model tree with search; model card with quote trend (costing only) and requests | all |
| `/brands`, `/brands/:brand`, `/brands/:brand/:modelId` | Brand cards → models → approved specs (newest first) → revisions with compare and remarks; specs open read-only in the spec sheet (`/spec/:rm?from=brands`). Quote totals are sent to Costing only | KAM, heads, Costing |
| `/outbox` | Every email the system logged (spec submitted to the KAM, quotations to customers): to, cc, subject, body, attachment. Quotation bodies are hidden from non-Costing roles | all |
| `/admin` | Users, permissions matrix, audit trail, reset demo data | admin |

Global: top deck with brand, Ctrl/Cmd+K command palette, **AICM linked / Manual** rate-source switch, notification bell (unread count; a click opens the exact model and cell), one-click role switcher (Amber's users, see *5 Dec change points*; no sign-out), scrolling commodity ticker, module tabs (locked tabs show a padlock and a "restricted" page), toasts, API pill + request log, demo banner.

## Workflow (status machine)

`NEW → (lead allocates) RND → (R&D submits) SUBMITTED → (lead approves) APPROVED | (lead returns, note required) RETURNED → RND …`
`APPROVED → (costing opens workbench) COSTING → (save version) COSTED → (send email) SENT`

Every transition appends to the request `hist` and to the global audit log, with who and when.

A customer request holds several models; each model is its own request record (`REQ-2611-025-M1`, `-M2`, …) with its own status, engineer, spec and costing, grouped by `group`. The KAM picks the R&D head (two teams: split inverter → Navdeep Kumar, high-capacity → Mahender Kumar; Satbir Singh is the engineer in both); only that head may allocate (to their own team's engineers) and approve/return (403 otherwise).

Each submit freezes a **revision** (customer rows, base model, change points and new parts; never internal rows or prices), emails the KAM (cc the head; logged in the Outbox) and notifies the head and Costing with the change points only. Watchers see saved edits highlighted live (from → to, who, when) until the next revision. Remarks may be pinned to a cell and notify everyone else on the request; Costing remarks that mention money stay Costing-only. Approved specs appear under Brands.

## Costing engine (must produce the same numbers as the POC)

Rates snapshot: AICM mode uses each commodity's `q3` (last-quarter average, used to quote next quarter). Manual mode uses `DB.manual`.

Landed cost per commodity:
- LME (copper, aluminium): `idx × FX / 1000 × (1 + premium) + conversion` → ₹/kg
- Domestic steel: `(HRC + CRC spread) / 1000 + freight` → ₹/kg
- Polymer: `styrene monomer × FX / 1000 + compounding` → ₹/kg
- Import (compressor, HSN 8414 30 00): `CIF×FX + BCD 15% + AIDC 2.25% + SWS 10% on (BCD+AIDC) + clearing 1.5%`. IGST 18% is shown but **not** costed (input credit).
- Flat (refrigerant): supplier rate.

Line cost (`chassisCost(spec, …)`, priced on the spec's own chassis):
- Copper lines come from the coil spec: `hairpins × 2 × tube length × kg/m(OD, wall)` for evaporator and condenser, plus liquid/gas pipe runs; `(1 + scrap) × landed rate + process`. Simplified (no return bends or headers).
- Other material lines: `kg × chassis scale × (1 + scrap) × landed rate + process cost`
- Compressor: priced by part code from the **Purchase Requisition (PR) rate** of the chosen quarter (qty-weighted average of that quarter's PR lines, latest quarter by default, a code with no PR that quarter uses its latest earlier quarter). Without a PR rate it falls back to `landed × cpFactor` of the GMCC model on the spec. PR pricing is opt-in through `QuoteCtx.pr`; the Simulation compressor slider scales the PR rates
- Bought-outs with a part slot (IDU/ODU controller, fan motors, EEV, reverse valve, service valves): LPP of the spec's part code; a blank part code falls back to the chassis default and is flagged "Cost estimated, part code missing"
- Spec values that are blank, TBD or TBC are borrowed from the base model and listed as estimated

Totals (`quote(input, ctx, opts)`):
- `baseCost` = chassis cost of the base model (Amber CBU row picked on the spec)
- Change points: auto rows apply each differing geometry / chassis / part-code key to the base one at a time; each step's material delta is that row's effect, so they sum exactly to `self − base`. Manual rows are priced by Costing.
- New parts: LPP × qty (or Costing's price); features: Yes on the spec × shared adder price
- `material = baseCost + change points + new parts + features`
- `cost = material + assembly (₹420 + ₹610) + freight 1.2% + warranty 2% + contingency`, where `contingency = min(₹1,00,000 ÷ lot 2,500, 0.6% × material)`
- `quote = cost × 1.08`

Seed check values (AICM mode, Q3 snapshot; re-baselined for the Amber template):
- Copper landed ₹1,490.52/kg
- Voltas VL-183V-3S = ₹28,613/set
- Daikin DK-FTKM18-5S = ₹31,949/set
- Amber CBU 22K 3S = ₹32,441/set; 22K 5S INV sample with base CBU 22K 3S = ₹36,983/set
- Coil copper on the 22K 5S INV sample: evaporator 1.30 kg (0.21 wall), 1.48 kg at 0.24 wall, condenser 4.43 kg
- Daikin v1 → v3: rate effect +₹2,168, scope effect −₹128

Write unit tests for these. The check values are computed without PR rates (`QuoteCtx.pr` unset). **Re-baseline note (Section 7):** with the seeded PR rates (latest quarter = today's landed level, rounded to the rupee) the live totals move by under ₹1 per set (VL-183V-3S +₹0.43, DK-FTKM18-5S −₹0.09, CBU 22K 3S +₹0.32, 22K 5S INV +₹0.74), so the rounded check values above still hold and were not changed.

Other pure logic, each with tests in `src/domain/*.test.ts`:
- `revisions.ts`: snapshot (no internal rows or prices), diff of any two revisions, live changes since the last revision, Changed badge
- `cpLibrary.ts`: change point price library keyed by field + from + to (case/space-insensitive); pre-fill = newest approved price, else newest; stale when more than one quarter old. Entries are approved when the quote is sent
- `pr.ts`: quarter rates; spikes = latest PR line vs average of the earlier PR lines for the part code, ≥ +10% up (red), ≤ −10% down (green); where-used impact per set = move × qty, total = impact × forecast volume (`FORECAST_VOLUME` in seed, demo numbers)
- `costingSpecs.ts`: rows 106–119 shorthand: coils `"{rows}R, {OD}mm, {HP}HP, {FPI}FPI, {wall}IGT, {length}mm"`, compressor = E32 (model), motors make + model, controller make + description (ODU, else IDU), service valve `gas, liquid`, refrigerant `R32 – {charge}`, fan `blades, part code`; a stored value whose words differ from the shorthand is **Overridden**; coil wall in the row vs the spec → mismatch; TBD/placeholder text → flagged. For the 22K sample the shorthand matches Amber's rows except the 0.21/0.24 wall
- `whatChanged.ts`: per-model timeline of status moves, revisions, edits (grouped per person per minute) and remarks

## REST contract for the future Express backend (the mock implements the same shapes)

| Method | Path | Purpose |
|---|---|---|
| POST | /api/auth/login | sign in |
| GET | /api/requests | list |
| POST | /api/requests | log a request |
| PATCH | /api/requests/:id/allocate | lead only |
| PATCH | /api/requests/:id/costing-owner | Costing Manager only; `{coster}` from the costing team (may be himself); APPROVED/COSTING/COSTED; allocates, reallocates or keeps |
| GET | /api/bom-master | BOM Master: columns, rows (SAP value + correction per cell), last fetch, edit history. Costing, heads, R&D, Admin; 403 for the KAM |
| POST | /api/bom-master/sap-sync | Costing; fetch from SAP; corrections kept, changed-under-correction flagged, missing items kept and flagged |
| PATCH | /api/bom-master/:item | Costing; `{col, value}`; the item number column is the SAP key (400); value back to SAP's = revert; same value on a conflicted cell = keep |
| PUT | /api/requests/:id/spec | R&D only; `{fields, changes, parts, tbd}`; validates keys and lengths; writes the spec log |
| PUT | /api/requests/:id/spec/internal (403 for every role since 27 Nov) | Costing only; internal costing summary |
| PUT | /api/requests/:id/pictures/:slot | R&D only; PNG/JPEG/WebP data URL ≤ 700k chars |
| POST | /api/requests/:id/submit | R&D submits the spec |
| POST | /api/requests/:id/approve, /return | lead only; return requires a note; approve returns 400 while required fields are blank or a TBD has no owner/due date |
| POST | /api/costing/:id/start | moves APPROVED → COSTING |
| GET | /api/chassis/:code | chassis master |
| GET | /api/commodities?source=aicm\|manual | commodity master |
| POST | /api/integrations/aicm/sync | refresh from AICM |
| PUT | /api/commodities/manual | save manual rates |
| POST | /api/commodities/manual/upload | rates sheet upload |
| POST | /api/costing/:reqId/versions | the server rebuilds the input from the stored request (only feature Yes/No may be toggled), re-prices it with its own LPP and feature prices, rejects with 409 if the client total differs by more than ₹1, and freezes input, rates, LPP, feature prices and price mode so the version reproduces its total |
| GET | /api/costing/versions | Costing only |
| PUT | /api/costing/:id/entries | Costing only, costable statuses: `{cpCost, partPrice}` by row id, `null` clears. Stored on the request so every screen prices with them |
| GET | /api/models | model master + timelines |
| PUT | /api/models/:id/timeline | lead and R&D; 8 ISO dates in order |
| GET | /api/parts | approved-parts master (no prices) |
| GET, PUT | /api/feature-prices | read: all; write: Costing, 0–1,00,000 |
| GET | /api/sap/bom/:modelCode | BOM from SAP |
| GET | /api/sap/lpp?material=a,b,… | latest purchase prices, up to 200 codes |
| POST | /api/simulations | save a scenario |
| GET | /api/audit | audit trail; Costing-only entries (e.g. Costing Specification overrides with from → to) are filtered out for other roles |
| GET | /api/items/search?q=, /api/items/:code | SAP item master (no prices) |
| POST | /api/requests/:id/parts/recheck | re-match the New Part List against the item master |
| POST | /api/requests/:id/remarks | `{text, key?, priv?}`; pinning to an internal row needs Costing (403); money remarks from Costing are stored Costing-only |
| GET | /api/notifications; POST /api/notifications/read | the signed-in user's bell; `{ids}` or `'all'` |
| POST | /api/requests/:id/seen | marks the latest revision seen (clears Changed) |
| GET | /api/outbox | logged emails; quotation bodies only for Costing |
| GET | /api/costing/change-point-prices | change point price library, Costing only |
| GET, POST | /api/costing/pr-lines | Purchase Requisition lines `{pc, vendor, date, qty, rate}`, Costing only; POST validates every field (used by "Simulate spike") |
| GET | /api/brands; /api/brands/models/:id/specs | KAM, heads, Costing; approved specs newest first; `quote` only for Costing |
| POST | /api/mail/send (`omit`: customer fields left out, 5 Dec) | `{versionId, to[], cc[]}`: at least one To, every address valid, max 10 each; subject/body from the template; customer xlsx attached; logged to the timeline and Outbox; approves the request's change point prices |
| GET, POST | /api/customer-requests; /api/requests (create) | `CustomerRequest` (brand, summary, attachment, reply-by, priority, head); no models in the input |
| PATCH | /api/customer-requests/:id/allocate | head of the request only; NEW → Awaiting models (or its existing models to RND) |
| POST | /api/customer-requests/:id/models | assigned engineer only; 1–12 models `{name?, code?, criteria, ref?}`; each becomes a request-model at RND |
| GET | /api/files/:id | attachments; people on the request and Costing (a reopen mail sent with a target cost: Costing only) |
| GET, PUT, DELETE | /api/mdm; /api/mdm/:key/values[/:id]; /api/mdm/critical[/:id] | criteria lists and critical components; read: Costing, Admin, heads, engineers; write: Costing, Admin; delete only unused values; audit-logged |
| PUT | /api/models/:id/criteria | criteria tags (active list values only) |
| POST | /api/models/similar | `{criteria, exclude?, costedOnly?, limit?}` → top matches with ticks, score, BOM, last costed; `lastQuote` Costing only |
| GET | /api/models/:id/spec | a reference model's customer spec rows (no internal rows), for "Fill spec from this model" |
| POST | /api/requests/:id/change-requests | Costing only: `{key, text}` pinned remark to R&D; no prices in the text |
| GET | /api/activity | filters `brand, model, from, to, kinds`; amounts, recipients, target cost and costing entries only for Costing |
| GET, POST | /api/costing/adjustments; /:id/cancel | Costing only; critical-component adjustments with impact (models, per set, total at forecast volume) |
| POST | /api/costing/versions/:id/final | Costing only; one customer-approved version per model; 409 asks to replace |
| POST | /api/requests/:id/reopen | engineer, head, Costing (KAM 403); `{reason, notes, targetCost? (Costing only), attachment?}` → REOPENED |

## Acceptance checklist (run every scenario before calling it done)

1. Vivek (KAM) logs a request (brand, summary, spec sheet attachment, reply-by, priority, R&D head; no model selection); it appears as NEW with the head's badge count.
2. Navdeep allocates it to Satbir (default selection); status becomes "Awaiting models". Satbir adds the models; each one is at RND.
3. Satbir edits ISEER; the field highlights; submitting saves the change, logs it and sets SUBMITTED.
4. Navdeep returning without a note is blocked; approving sets APPROVED.
5. Vivek (Costing Manager) opens the workbench: total, unit drawing zone filter, change-point cost and new-part price edits, feature toggles, adder price edits and the LPP/average toggle all update live; the waterfall shows base → change points → new parts → features → overheads → quote.
6. Saving a version freezes the rates; the app routes to the customer sheet; sending validates the email and sets SENT.
7. The AICM/Manual switch changes the totals everywhere; manual edits and upload work; manual mode hides the AICM columns.
8. The simulation copper preset lands at ~₹1,700/kg; the table and bars update; scenarios save and load.
9. SAP BOM fetch animates the 5 steps; an unknown code shows an error toast.
10. History: comparing Daikin v1 with v3 shows rate effect +₹2,168 and scope effect −₹128, with the scope chips listing what changed.
11. Vivek (KAM) and Satbir cannot open Costing (padlocked tab and restricted page); the mock API returns 403 on forbidden actions.
12. Admin reset restores the seed; Ctrl+K palette navigation works; the API pill logs calls.
13. Responsive down to 390px, visible keyboard focus, reduced motion respected.
14. The seeded 22K 5S INV (REQ-2611-024) matches Amber's sample sheet; its completeness panel shows the wall-thickness (0.21 vs 0.24) and pipe-size warnings, and the lead cannot approve it (condenser wall and base model blank, R32 charge TBD with no owner). Return → Satbir fills them → submit → approve works.
15. Pictures: upload resizes to ≤ 800 px, thumbnail opens a lightbox, Esc closes it; non-images are rejected.
16. Import `docs/amber/Sample_spec_sheet.xlsx`: the preview lists only the fields that would change and any unmapped cells; nothing changes until "Load into the draft", and nothing saves until Save.
17. Export: the customer .xlsx has no internal section, base model, change points or new parts; the internal .xlsx (Costing) has them.
18. Model master: 6 Amber CBU Schedule rows plus brand models; moving a milestone date moves every later one by the same days; overdue open milestones show as late, with the today line on the Gantt.
19. R&D, leads and KAM never receive internal rows (including in the spec change log), change-point costs, part prices, compressor cost factors, or quoted prices / customer emails in the request timeline from any API response (only the wall reference used by the warning).
20. Change points always add up exactly to the chassis difference, for blank, TBD, TBC or invalid values on any key. A change point's cost resets when R&D changes what the row says; a new part's price resets when its part code changes.
21. Saving a version with unpriced rows, estimated part codes or zero-priced values needs an explicit acknowledgement in the save drawer.
22. Multi-model: Vivek (KAM) logs a 3-model Voltas request and picks a head; each model gets its own id, tabs on the request page and a roll-up ("1 of 3 models approved"). Another team's head gets 403 on allocate/approve.
23. The spec sheet is one form laid out like Amber's sheet: each category from column B (Performance, Compressor, Evaporator…) with its picture from column C beside it and its fields under the sheet's own labels (column D), in Amber's row order; Model, Additional Features, Costing Specifications (Costing only) and Base model / Change Points / New Parts as their own blocks. Live changes show in yellow with from → to, who and when; remark pins and `?cell=` links land on the field. The styled .xlsx export still reproduces Amber's sheet and round-trips through the importer. (Replaces the earlier pixel Excel view, per the client: one portal form in the sheet's layout, not a copy of Excel.)
24. New parts: description required; a matched description fills the SAP code; an unmatched part never blocks and Costing sees it priced from weight × material rate with an Estimated chip; Re-check SAP works.
25. Vivek (KAM) watches a model live: saved edits highlight with from → to, who, when; the submit email is in the Outbox; a cell remark notifies the engineer, whose bell opens the exact cell. Revisions compare shows changed fields only; Changed badges clear when opened.
26. Costing: a manual change point pre-fills the last library price with its quarter, History lists past prices, a price older than a quarter warns; the price is approved once the quote is sent.
27. The compressor line reads "PR rate {quarter}"; switching the quarter re-prices; trends show on the workbench and Commodities; Simulation lists compressors.
28. SAP BOM: PR spikes list (red ≥ +10%, green ≤ −10%), where-used with impact per set and total at forecast volume, copper (LME) row; Simulate spike adds a PR line and the part turns red.
29. Quote email: To/CC chips validate each address; subject/body come from the template; the customer xlsx is attached; the send is logged on the timeline and in the Outbox.
30. Role switcher changes persona in one click without signing out; each spec shows a What changed timeline.
31. Brands → Voltas → 5 models → approved specs newest first → revisions compare and remarks, as Costing (quote chips) and as Vivek (KAM) (no ₹ anywhere).
32. Costing Specifications card on the workbench: generated from the spec only (no override since the 27 Nov review), TBD and wall-mismatch flags, read-only jump to the source cell, cost per line, and "Request change" per line (a remark pinned to the cell; the engineer and head are notified). Never on the customer sheet, email or export.
33. Redaction: every endpoint above returns no prices, costs, PR rates, library prices, quote totals or internal rows to KAM, heads, R&D or Admin (tests in `src/api/mock/mockClient.test.ts`).

## 27 Nov review (Amber, Saurabh Gupta): changes in this phase

Same architecture: pure logic in `src/domain`, all data through `ApiClient`, role checks and redaction in the mock. KAM and R&D never receive prices, costs or the Costing Specifications section.

### 1. Model selection moved from the KAM to R&D
- "Log a customer request" (KAM, also Costing and heads) takes only: customer/brand, summary, the customer's spec sheet (PDF/Excel ≤ 1.5 MB, magic-byte checked, stored in the mock DB), reply-by date, priority and the R&D head (head cards kept). No model field exists in `NewRequestInput`.
- The request is a `CustomerRequest` (`GET /api/customer-requests`): `NEW` → the head allocates it to an engineer in the team (`PATCH /api/customer-requests/:id/allocate`) → `AWAITING` ("Awaiting models") → the engineer adds one or more models (`POST /api/customer-requests/:id/models`) → each model is a request-model (`REQ-…-M1`) at `RND` with its own spec sheet, revisions, notifications and costing, as before.
- An added model is a new model record (`custom: true`, listed by `GET /api/models`, looked up on the client through `domain/modelRegistry.ts`). Its code is generated when left blank; codes are unique.
- Seed migration: every seeded request has a `CustomerRequest`; the two seeded NEW requests keep their models, and allocating them moves all their models to the engineer. New seed `REQ-2611-026` (Daikin, Satbir) is at "Awaiting models" with a demo PDF attached.
- Attachments: `GET /api/files/:id` for the KAM, the head, the head's team, the engineer and Costing (Admin 403).

### 2. Criteria master data (MDM), dropdowns only
- `/mdm` "Master data": Costing and Admin edit, R&D heads and engineers view, the KAM has no access (403 on `GET /api/mdm`). Lists: Capacity (9K–24K with tonnage), Star rating, Type, Compressor technology, Chassis IDU, Chassis ODU, Compressor code (from the approved-parts compressors, plus KSN98D21UEZ3), Indoor motor, Outdoor motor. Also the Critical components list (section 9).
- Values are added, edited and deactivated (`PUT /api/mdm/:key/values`); delete only when no model uses the value (409 otherwise). Value ids are stable (`capacity:18K`), so a rename or deactivation never breaks an old record. Every change is in the audit log under "Master data · <list>" and on the screen's change log.
- Criteria are entered only as dropdowns of active values (`components/CriteriaFields.tsx`): adding a model, the similar-model finder and the Model master (`PUT /api/models/:id/criteria`). Each dropdown ends with "Not in the list? Ask Costing/Admin to add it in Master data". The API rejects any value that is not an active list value (an inactive value already on the record is kept).
- Every seeded model is tagged with all nine criteria (`criteriaOfModel`). Criteria on an added model fill its spec: tonnage, star, category, chassis, compressor and motor part codes.

### 3. Find similar existing model
- In "Add models", the engineer picks any of the nine criteria (all optional) and `POST /api/models/similar` scores every seeded model with a BOM (`domain/similar.ts`): matches per picked criterion, best first, ties by last costed date then code; top 6.
- Each row shows code, brand and name, a ✓/✕ per picked criterion, the score (e.g. 6/7), "BOM exists" and the last costed date. The last quote (version and total) is sent to Costing only; the KAM and R&D never receive it.
- The engineer ticks several matches: each becomes a new model with that match as its reference (and the picked criteria). "Add a new model with these criteria" adds one with no reference.

### 4. Reference model optional, prefill from it
- The spec's "Reference model (optional)" row lists every existing model with a BOM (`REF_MODELS`). With no reference, change points are not derived and costing starts from the chassis BOM; such a spec can be submitted, approved and costed.
- "Fill spec from this model" copies the reference's customer rows (`PREFILL_KEYS`, `GET /api/models/:id/spec`, internal rows never sent) into blank cells, each marked "From reference: <code>". If cells are already filled the engineer is asked first ("Overwrite N filled fields?"); the server rejects copied values that differ from the reference, and returns 409 when a filled cell would be overwritten without `overwrite: true`. Editing a copied cell clears its mark.

### 5. Costing cannot edit specs
- `PUT /api/requests/:id/spec` is R&D only; `PUT /api/requests/:id/spec/internal` is 403 for every role; the Costing Specifications card has no override (values come from the sheet; read-only).
- Each card line has "Request change": `POST /api/requests/:id/change-requests {key, text}` (Costing only; key must be an editable customer row or the reference; no amounts in the text). It pins a remark to the cell, notifies the engineer and the head, and shows in What changed as "Change requested by Costing on <field>".

### 6. Spec-change email to Costing
- Every R&D submit (first or later revision, including after a reopen) emails the Costing team (`COSTING_TEAM`) with the revision number and the field changes since the last approved revision ("Spec change for Costing", logged in the Outbox; kind `spec-change`).

### 7. Activity
- `GET /api/activity?brand&model&from&to&kinds`: requests logged, allocations, models added, revisions, approvals and returns, change requests, costing versions, shares, final marks, reopens. Shown per model (request detail → Activity tab, Brands model page → Activity) and globally at `/activity` (filters in the URL).
- Amounts, recipients, target costs and costing entries go to Costing only; the KAM and R&D see that things happened. The Brands tab has "Recently costed similar models" (top matches on the model's criteria that have a costed version; last quote for Costing only).
- The request list and detail show the latest version's total price per set to Costing only.

### 8. New-part pricing
- New parts are priced in this order: the part code's last buying price (LBP / item master) when it exists (read-only, a price entry is refused with 409), else a tentative price Costing enters (shown in amber with who and when, a save gap until confirmed), else an estimate, else missing.

### 9. Critical components and price adjustments
- Master data → Critical components (Costing only to edit): a label plus part categories and/or a part code. A component with live adjustments can't be removed or have its scope changed, and an inactive one stops applying.
- Master data → Price adjustments (Costing only, `GET/POST /api/costing/adjustments`, cancel only, history kept, audit Costing-only): component, optional part code, increase/decrease, ₹ per unit or %, from–to month, reason. The LBP (or PR rate for compressors) stays the base; the adjustment is added on the line and shown ("… + 4% (Compressor …) = …").
- An adjustment applies to quotes priced for a quarter its window fully covers; for the same component and part code, the most recently entered wins. The workbench has a "Price for" quarter picker (default next quarter, Q1 2027); the version freezes `period` and the adjustments used.
- Impact view per adjustment: models using it, change per set (material), total at forecast volume.

### 10. Versions shared with the customer, customer-approved final
- Sending a version (`POST /api/mail/send`) records a share on it; every role sees "Shared with customer" (date, no recipients for non-Costing). Only the latest version can be sent, and only while the model is costed or sent.
- `POST /api/costing/versions/:id/final` (Costing only): one "Customer approved (final)" version per model, only a shared one; marking another returns 409 asking to replace; with `replace` the mark moves. It shows on the request detail, the Brands model page and in the activity log.

### 11. Reopen for customer changes
- "Customer changes → Reopen" on the request detail, for the engineer on the model, its R&D head, and Costing (`POST /api/requests/:id/reopen`), when the model has a shared version and is approved/costing/costed/sent. The KAM gets 403 but sees that it happened (status, timeline, activity, notification).
- Form: reason (cost improvement / spec change / other; "other" needs notes), the customer's target cost (Costing only; 403 from anyone else), notes, an optional customer mail (PDF, image, .eml, .msg; magic-byte checked).
- Redaction: the target cost never reaches the KAM or R&D; notes are price-masked for them and Costing's notes stay out of the shared timeline; a mail attached by Costing or with a target cost is Costing only.
- Status becomes "Reopened" (`fromStatus` kept). R&D revises (new revision) → the head approves → Costing re-costs → a new version, which can be shared and marked final. Previous versions stay frozen. The KAM, head, engineer and Costing are notified; the Costing email says "after the reopen".

### Acceptance checklist: 27 Nov review (click-through)
R1. Vivek (KAM) (KAM) logs a request with a PDF attachment and Navdeep as head; no model field. It shows NEW.
R2. Navdeep allocates it to Satbir; it shows "Awaiting models".
R3. Satbir opens it → Add models: picks criteria (e.g. 18K, 5-star), sees the top 6 similar models (ticks/crosses, n/m, BOM exists, last costed, no prices), selects 2 (each becomes a model with that reference), adds one brand-new model with no reference; on one spec uses "Fill spec from this model" (cells marked "From reference", confirmation before overwriting); submits each. Costing gets a "Spec change for Costing" email per submit.
R4. Navdeep approves (the no-reference model too).
R5. Vivek (Costing Manager): spec fields are read-only (no override on the Costing Specifications card); uses "Request change" on a line (Satbir and Navdeep notified; shows in What changed); enters a tentative price for a new part (amber, who/when, a save gap); in Master data → Price adjustments adds Compressor +4% Jan–Mar 2027 and opens its impact; on the workbench (Price for Q1 2027) the compressor line shows "LBP + 4% = …"; saves a version and sends it (Shared with customer badge + Outbox link).
R6. Vivek reopens it: Cost improvement, target cost, notes, customer mail.
R7. Satbir revises (new revision), Navdeep approves, Vivek saves the new version, shares it and marks it Customer approved (final).
R8. Activity (global screen and the model's tab) and the Brands model page as Vivek (amounts, target) and as Vivek (KAM) (no prices, no target, shares and final visible).

## 5 Dec change points (Amber): users, Costing Manager, IDU/ODU split, BOM Master

### Users (demo logins)
Amber's role holders replace the demo people: Vivek Sharma (Key Account Manager), Navdeep Kumar and Mahender Kumar (R&D Heads), Satbir Singh (R&D Engineer, in both teams), Vivek Sharma (Costing Manager), Saurabh Gupta and Harpreet Singh (Costing Team), IT Admin. Vivek holds two roles: two logins (`vivek_kam`, `vivek`) with separate permissions and one mailbox.

### Costing Manager (`costmgr`)
Works like the R&D head, for Costing. Inherits every Costing action, plus `costing:allocate`. Each request-model has `coster` (who costs it).
- Approval notifies the manager ("the Costing Manager allocates it"); the model waits in his "Needs your action" and the Requests filter "To allocate".
- On the request page he allocates it to Saurabh, Harpreet or himself (open-model counts shown), and can reallocate later (both people are told). Opening the workbench on an unallocated model makes it his.
- He sees every request, including those allocated to others: the workbench and customer sheet are then read-only (banner; no price inputs, no save/send/final, no Request change). Home shows the team's workload; `/requests?coster=<id>` lists one person's models.
- A Costing Team member sees only the models allocated to them: the API answers 404 for others and filters lists, customer requests, versions, outbox, audit, activity and brands. Spec-change emails, remarks and reopen notifications go to the model's coster and the manager.

### Costing Specifications: IDU | ODU
Model on top; IDU side: Chassis IDU, Evaporator, IDU Motor, IDU Controller; ODU side: Chassis ODU, Condenser, Compressor, ODU Motor, Fan, ODU Controller, Capillary/EEV, Service Valve, Refrigerant. Each side shows its unit's material cost and issue count. Amber's single Controller row (rows 106–119, unchanged for import/export) is shown as an IDU controller (from the IDU controller fields) and an ODU controller (Amber's row and its override flag).

### BOM Master
The BOM items as fetched from SAP (which is not sanitised), kept in the portal and corrected by Costing over time. Layout: SAP's export columns in order (Item number, Product name, Specification; SAP's other fields are added as entries in `BOM_COLUMNS`). The sheet behaves like Excel: column letters, row numbers, headers as row 1 with AutoFilter (sort, search, value ticks, (Blanks)), search across columns (also SAP's original values), quick filters (Corrected, Blanks, SAP changed, Not in SAP), name box + formula bar, arrows/Home/End/PageUp/PageDown, Enter/F2/typing to edit, Enter/Tab to commit, Esc, Ctrl+C, resizable columns, windowed rows, sheet tab and status bar.
- A correction keeps SAP's value, who and when (tinted cell with a corner mark; details pane with history and Revert to SAP's value). Item number is SAP's key and cannot be corrected.
- Fetch from SAP never overwrites a correction. If SAP's own value changed under a correction, the cell is flagged (amber) with Keep the correction / Use SAP's new value. Items SAP no longer returns stay, struck through, flagged "Not in SAP".
- Amber's SAP rows are client data: `src/domain/bomMaster/sap.local.json` is gitignored; without it the demo uses a made-up sample in the same format.

### Customer sheet: choose the fields to send
The customer view of a quotation (`/customer/:verId`) has a tick per field, grouped by section (section ticks, Tick all / Untick all). Everything is ticked by default; a version already sent opens with what was left out last time. Unticked fields are left out of the emailed attachment and the .xlsx export (a sheet row is dropped when all its fields are unticked). `POST /api/mail/send` takes `omit` (customer-sheet field keys; unknown keys or leaving everything out → 400) and records it on the share. Only the person costing the model can change the ticks; others see them read-only. The internal view marks each row Sent, Left out by Costing, or Removed for customer.

### Acceptance checklist: 5 Dec change points
D1. The role picker lists exactly Amber's users; Vivek Sharma appears as Key Account Manager and as Costing Manager.
D2. Mahender approves REQ-2611-021-M1 → Vivek (Costing Manager) is notified and sees it under To allocate; allocates it to Harpreet → Harpreet is notified and costs it; Vivek opens it read-only (banner, no inputs, no send).
D3. Saurabh sees only REQ-2611-025-M1 (and history allocated to him); Vivek's REQ-2611-017 is "not found" for him.
D4. Vivek reallocates REQ-2611-025-M1 to Harpreet: Saurabh is told and loses it; Home workload updates.
D5. Workbench → Costing Specifications shows Model on top, IDU left, ODU right, with unit totals.
D6. BOM Master as Saurabh: type in a cell → tinted, history shows SAP's value; revert works; AutoFilter on Product name shows "OUTDOOR UNIT" and "Outdoor Unit" separately; Fetch from SAP keeps the correction.
D7. As Satbir or Navdeep the BOM Master is read-only; as the KAM it is a restricted tab.
D8. Customer sheet: untick Tonnage and Star Rating → the attachment line says 91 of 93 fields; send; the Outbox attachment shows the sent count; reopening the sheet keeps them unticked.
D9. Tests: `src/api/mock/costingAllocation.test.ts`, `src/api/mock/customerFields.test.ts`, `src/domain/bomMaster/bomMaster.test.ts`, `src/domain/costingSpecs.test.ts`.

## Amber template

Source: `docs/amber/Sample_spec_sheet.xlsx` (not in git: it is Amber's customer file and the repo is public; get it from the team and drop it at that path, and the import tests run automatically, otherwise they are skipped). Amber's "SAC INV Specs" and "Schedule" tabs). Labels are in column B (group) and D (sub-label), values in E. `src/domain/amberXlsx.ts` maps rows ⇄ spec keys; `src/lib/xlsxIo.ts` reads and writes files with SheetJS (loaded on demand).

- Chassis codes: IDU i2 (970 mm), i3 (860 mm), i4 (1100 mm); ODU A20, A20-A, A22+Ext, A24, A28. Ratings use K naming (12K, 18K, 22K, 24K).
- Approved parts: Megmeet controllers, GMCC compressors, Welling fan motors (plus demo EEV, reverse and service valves), each linked to an LPP.
- Validation rules (warnings, never block): coil vs internal wall thickness; liquid line not smaller than gas line; pipe sizes vs service valves; EEV selected with no EEV part code; reverse valve on a Cool-only model; half load not equal to full load ÷ 2. Blockers: blank required fields, TBD without owner and due date.
- Timeline defaults between milestones: +10, +7, +20, +10 (from the Schedule), then +7, +15, +30 (assumed).

### Styled .xlsx export: what differs from Amber's file
- Layout, column widths, row heights, merges, fonts, fills, borders, alignment and the conditional format come from Amber's workbook via `scripts/extract-amber-layout.ts` (outputs gitignored). Without them the app uses a plain layout built from the template, without pictures.
- Pictures: Amber uses Excel 365 "picture in cell" (rich values). The export writes them as drawing anchors over column C instead (older Excel and LibreOffice can't read rich values); in the app they show beside each category in the spec sheet.
- Theme fonts and theme colours are written as their resolved names / RGB values, so a theme change in Excel won't restyle them.
- The Change Point and New Part lists (B123:D128, B129:D134) have no columns for the new fields in Amber's sheet; the export writes one entry per row and grows the block past six rows (formulas are kept only where rows did not shift).
- Not reproduced: data-validation dropdowns, print setup, comments, and per-character rich text inside a cell.

### Rules the real backend must keep (from the security review)
- 27 Nov endpoints: price adjustments, critical-component edits, versions, final marks and target costs are Costing only; versions freeze `period` and `adj` and are never edited; one final version per model; only the latest version can be sent; the target cost and a reopen mail attached by Costing or with a target cost never reach the KAM or R&D; files only to people on the request and Costing; free text (summary, notes, via, hist) is money-masked for non-Costing roles (best effort, regex) and change-request text with amounts is refused; R&D retags only models on its own requests; `addModels` is all-or-nothing.
- Redact per role on every response: internal `i*` keys (also in `specLog`), change-point `cost`, new-part `price`, `cpFactor`, prices and emails in `hist`.
- Validate each spec value against its row: listed option, number/TBD/TBC, approved part code for the slot, Amber CBU base model. Wall thickness must be under half the tube OD.
- Never trust client totals (see versions). Generate row ids server-side and reject duplicates.
- Lock the internal summary once a quote is SENT. Timeline dates must be real calendar dates in order.
- Spreadsheet parsing: zip magic-byte check, bounded rows/columns, no formulas/HTML/VBA; on a server, add memory and time limits.
- `resetDemo` is open to any signed-in user as a demo convenience; a real API must restrict it to admins or drop it.
- Pictures: re-encode server-side, check magic bytes and decoded size, store in object storage and return URLs.
- Use `Object.hasOwn`/Maps for user-supplied keys and Zod `.strict()` schemas for every body.
- Notifications, emails and remarks are built server-side from change points only; never put prices in them for non-Costing recipients. Request notes have ₹ amounts masked for non-Costing roles (a customer target price is a price).
- The audit log is visible to every role: keep rates and internal values out of it, or mark the entry Costing-only (scenario saves and Costing Specification overrides are Costing-only).
- Non-Costing roles get only `ref: {evMismatch, cdMismatch}` (is the coil wall different from Costing's summary), never the internal wall values.
- Remarks: only Costing, the request's head, its engineer or the KAM who logged it (403 otherwise). Costing remarks default to Costing-only in the UI. Re-check SAP: the engineer while editing, or Costing before SENT; changed codes clear Costing's price and are audited.
- Versions freeze the compressor PR rates and quarter used (`pr`, `prQuarter`); the server prices with its own PR lines for the requested quarter (400 for an unknown quarter) and the history rate/scope split uses each version's PR rates.
- PR lines: real calendar dates, not in the future; "Simulate spike" lines are marked `test` and removable (DELETE /api/costing/pr-lines?test=1).
- Known gap (not fixed in this phase): the client bundle imports seed data (`MODELS` with change point costs and new part prices, `SAP_LPP`, `SEED_VERSIONS`) directly for the mock. With a real backend those must live only on the server; add an ESLint `no-restricted-imports` rule for price-bearing seed exports in `src/features`, `src/components` and `src/state`. Free-text money redaction (notes, remarks) is regex best-effort; make target price a structured Costing-only field.
