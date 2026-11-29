# Baby Daybook Enhanced

Strictly typed **TypeScript + Vite + `sql.js` (WASM SQLite)** analytics dashboard for Baby Daybook backups.

## Node vs. `sql.js` Database-Size Assessment
Based on `BabyDaybook_20261126.db`:
- **Current size**: **1.48 MB** (`1,552,384` bytes; `379` × 4 KB pages), including `56.1 KB` for `babies.photo_base64` and `2,838` `daily_actions` rows over `77` days (`~36.9 rows/day`, `~527 B/row` including indexes).
- **Projected growth**: **~6–7 MB** after 1 year (~11k–13.5k rows), **~10–13 MB** after 2 years, and **~15–20 MB** after 3 years.
- **Why `sql.js` (WASM SQLite) was chosen over Node `better-sqlite3`**:
  1. Even a 3-year 15–20 MB backup loads and executes all queries in tens of milliseconds in the browser (~30–50 MB RAM).
  2. Avoids native C++ compilation (`node-gyp`) and Node ABI mismatches across Windows/WSL.
  3. **100% client-side privacy**: drag and drop any `.db` backup directly into the browser (or deploy `dist/` to GitHub Pages with zero backend).
  4. In local development (`npm run dev`), Vite's dev middleware automatically serves the newest `.db` from the gitignored `data/` folder so you get zero-click live loading as well.

## Privacy & Gitignore
Personal SQLite backups (`*.db`, `data/`) and build outputs (`node_modules/`, `dist/`) are ignored in `.gitignore`.

## Quick Start

1. Install dependencies:
```bash
npm install
```

2. Place your Baby Daybook `.db` backup in `data/` (e.g. `data/BabyDaybook_20261126.db`) and start the dev server:
```bash
npm run dev
```
Or drag-and-drop any `.db` file onto the page (works in both `npm run dev` and static builds from `npm run build`).

## Scripts

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm test            # Vitest unit + sql.js integration tests
npm run build       # Typecheck + production static bundle into dist/
```
