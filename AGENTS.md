# AGENTS.md

Project guidance and key learnings for working on **Baby Daybook Enhanced**.

## Architecture & Tech Stack
- **Browser-side SQLite (`sql.js` WASM) + TypeScript + Vite**:
  - Typical Baby Daybook backups grow slowly (~1.5 MB after a few months, ~6–7 MB at 1 year, ~15–20 MB at 3 years), so `sql.js` loads and queries the full DB in milliseconds in the browser without native C++ (`better-sqlite3` / `node-gyp`) build issues.
  - **Local dev auto-load**: [vite.config.ts](vite.config.ts) serves the newest `*.db` in `data/` via `/dev-db/latest` (and `/dev-db/list`, `/dev-db/file/<name>`).
  - **Static / portable mode**: Production builds (`dist/` with `base: "./"`) run 100% client-side via `Open .db` or drag-and-drop, keeping all family data local.

## Privacy & Git Hygiene
- **Never commit database backups or personal data**: `*.db`, `data/`, `node_modules/`, and `dist/` are ignored in [.gitignore](.gitignore). Always run `git check-ignore` / `git status -s` before staging.
- Keep repo-tracked files (`README.md`, `AGENTS.md`, tests, source) free of personal names, notes, or raw DB dumps unless intentionally anonymized or guarded.

## Baby Daybook SQLite Schema Quirks
- **`daily_actions` durations**:
  - `breastfeeding` rows often store `duration = 0`; compute actual duration from `left_duration + right_duration` (ms), falling back to `duration` or `end_millis - start_millis` (`computeActionDurationMs` in [src/analytics.ts](src/analytics.ts)).
  - `sleeping`, `walking_outside`, and `tummy_time` intervals can cross local midnight and must be split per local calendar day for daily totals and the 24h actogram.
- **Custom types & groups**:
  - Custom `daily_actions.type` UIDs resolve their display label/color in `da_types`, and sub-categories (`Breast milk`, `Formula`, `Sling`, `Bassinet`, `Vitamin D`, etc.) resolve via `group_uid` -> `groups.title`.
- **`growth` table**:
  - Unmeasured fields are stored as `0.0` (filter `> 0` before plotting).
  - `babies.photo_base64` holds a base64 JPEG (typically tens of KB); avoid selecting it when only metadata is needed.

## Timezone & DST Handling
- Always compute elapsed durations and day overlaps from **UTC epoch milliseconds** (`start_ms`, `end_ms`), not wall-clock calendar subtraction, so DST transitions (such as a 25-hour fallback day) never lose or gain an hour.
- Use `Intl.DateTimeFormat` (`src/time.ts`) with `localTimeMs` double-pass offset refinement near DST boundaries.

## Growth Analytics & Standards
- **Weigh-in uncertainty (`src/analytics.ts`)**:
  - Consecutive home weigh-ins distort short-term gain rates (`g/day`) because home scales carry much larger noise than clinical scales.
  - Classify sources with explicit error margins: Health Visitor / Clinical (`±20 g`), Home (`±150 g`), Semi-accurate (`±250 g`). Propagate interval uncertainty (`hypot(e1, e2) * 1000 / days`) and use inverse-variance weighting ($w_i = 1 / \sigma_i^2$) for trend slopes.
- **Growth Reference Curves (`src/growthStandards.ts`, `src/who.ts`)**:
  - **UK-WHO (RCPCH)**: UK90 40w birth reference at W0, deliberate `0–2w` postnatal loss/regain gap, then WHO 2006 centiles (`0.4th, 2nd, 9th, 25th, 50th, 75th, 91st, 98th, 99.6th`).
  - **WHO 2006**: Continuous from birth (`3rd, 15th, 50th, 85th, 97th`).
  - **CDC 2000**: Uses exact `wtageinf` / `lenageinf` / `hcageinf` LMS parameters (`L = 1.815151` at birth for boys, not WHO's `0.3487`) with `3rd, 5th, 10th, 25th, 50th, 75th, 90th, 95th, 97th`.
  - **Chart readability**: Keep data markers small (`2.2–3.8 px`) so error whiskers stay visible, and prioritize `50th` then standard centiles before deciles during right-margin label collision checks.

## WSL & Dev Workflow Notes
- **Use WSL `git`**, not Windows `git.exe`.
- **Vite on `/mnt/c/` (9P DrvFS)**: Linux inotify events often do not fire across `/mnt/c/`, so after editing TypeScript/HTML/CSS files, restart Vite with `npm run dev -- --force` (and load with a cache-busting query if verifying in a browser).
- **Verification commands**:
  - `npm run typecheck` (`tsc --noEmit`)
  - `npm test` (`vitest run`)
  - `npm run build` (`tsc --noEmit && vite build`)
