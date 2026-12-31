# Baby Daybook Enhanced

A 100% client-side analytics dashboard for [Baby Daybook](https://babydaybook.app/) SQLite (`.db`) backups, built with **TypeScript + Vite + `sql.js` (WASM SQLite)**.

## Features

- **24-Hour Rhythm**: Day-by-day actogram raster across sleep, feeds, diapers, walks, tummy time, baths, and medicine, plus early vs. recent circadian shift curves.
- **Sleep**: Night vs. daytime sleep stacked trends (with accurate midnight & DST splitting), longest unbroken stretch tracking, weekly naps & wake windows, and an interactive **Nap Setting Advisor** that consolidates split naps and micro-dozes.
- **Feeding & Pumping**: Left vs. right breastfeeding balance, an optional custom-date **Breastfeeding Efficiency Comparison** (early vs. recent or before/after any milestone date), daily durations & counts, bottle/pumping volumes, weekly feed intervals, **Day vs. Night Feeding** tracking, and a **Bottle Uptake** tracker.
- **Growth & Milestones**: Weight, length, and head circumference plotted against **UK-WHO (RCPCH Red Book)**, **WHO 2006**, and **CDC 2000** standards (including zoomed Newborn 0–4w views), with explicit scale error margins (±20g clinical/HV vs. ±150–250g home), inverse-variance trend fitting, gain velocity, and a milestones/health timeline.
- **Diapers, Activities & Caregivers**: Daily diaper breakdown, walks outside & tummy time, Vitamin D adherence calendar, automatic breakdown of custom activity categories, and renameable caregiver logging patterns (stored locally in `localStorage`).

## Privacy

- **100% local in your browser**: SQLite backups are parsed client-side using WebAssembly (`sql.js`). Your family database never leaves your device.
- Personal SQLite backups (`*.db`, `data/`), environment files (`.env`, `.env.*` except `.env.example`), and build outputs (`node_modules/`, `dist/`) are ignored in `.gitignore`.

## Why `sql.js` (WASM SQLite)?

Based on a typical multi-month backup (~1.5 MB after a few months, ~6–7 MB at 1 year, ~15–20 MB at 3 years):
1. Even multi-year backups load and query in tens of milliseconds in the browser (~30–50 MB RAM).
2. Avoids native C++ compilation (`node-gyp`) and Node ABI mismatches.
3. Works both as a drag-and-drop static site (`dist/`, e.g. GitHub Pages) and with zero-click auto-load during `npm run dev`.

## Quick Start

1. Install dependencies:
```bash
npm install
```

2. Open the dashboard in dev mode:
```bash
npm run dev
```
You can drag and drop any Baby Daybook `.db` backup onto the page, or place backups in the gitignored `data/` folder (e.g. `data/BabyDaybook_YYYYMMDD.db`) for automatic loading in `npm run dev`.

### Optional: Auto-Sync Backup Folder in Dev Mode

Copy `.env.example` to `.env.local` and set `BABYDAYBOOK_BACKUP_DIR` to a local synced folder (e.g., Google Drive) to automatically copy the newest `*.db` backup into `data/` during `npm run dev`:
```env
BABYDAYBOOK_BACKUP_DIR=/path/to/your/Baby Daybook backups
```

## Known Limitations

- Growth reference curves currently cover **boys (0–6 months)**. Pull requests adding girls' LMS tables and extended age ranges are welcome.

## Scripts

```bash
npm run dev         # Start local Vite dev server (with optional data/ auto-load)
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm test            # Vitest unit + synthetic sql.js integration tests
npm run build       # Typecheck + production static bundle into dist/
npm run preview     # Preview the production dist/ build locally
```

## License

MIT — see [LICENSE](LICENSE).
