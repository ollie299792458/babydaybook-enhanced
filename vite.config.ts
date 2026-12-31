import fs from "node:fs";
import path from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";

function localDbPlugin(backupDir: string): Plugin {
  const dataDir = path.resolve(__dirname, "data");

  function extractBackupDateKey(name: string): string {
    const m = /(\d{8})/.exec(name);
    return m ? m[1] : "";
  }

  function sortNewestDbFiles(dir: string): Array<{ name: string; fullPath: string; dateKey: string; mtimeMs: number; size: number }> {
    if (!dir || !fs.existsSync(dir)) return [];
    const entries: Array<{ name: string; fullPath: string; dateKey: string; mtimeMs: number; size: number }> = [];
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".db")) continue;
      const fullPath = path.join(dir, name);
      try {
        const st = fs.statSync(fullPath);
        if (st.isFile()) {
          entries.push({ name, fullPath, dateKey: extractBackupDateKey(name), mtimeMs: st.mtimeMs, size: st.size });
        }
      } catch {
        // Ignore transient unreadable files
      }
    }
    return entries.sort((a, b) => {
      if (a.dateKey !== b.dateKey) return b.dateKey.localeCompare(a.dateKey);
      if (Math.abs(b.mtimeMs - a.mtimeMs) > 1000) return b.mtimeMs - a.mtimeMs;
      return b.name.localeCompare(a.name);
    });
  }

  function syncLatestFromBackupDir(): string | null {
    if (!backupDir) return null;
    try {
      const candidates = sortNewestDbFiles(backupDir);
      if (!candidates.length) return null;
      const newest = candidates[0];
      fs.mkdirSync(dataDir, { recursive: true });
      const destPath = path.join(dataDir, newest.name);
      let needsCopy = true;
      if (fs.existsSync(destPath)) {
        const destStat = fs.statSync(destPath);
        if (destStat.size === newest.size && Math.abs(destStat.mtimeMs - newest.mtimeMs) <= 1000) {
          needsCopy = false;
        }
      }
      if (needsCopy) {
        const tmpPath = path.join(dataDir, `${newest.name}.tmp`);
        fs.copyFileSync(newest.fullPath, tmpPath);
        const srcStat = fs.statSync(newest.fullPath);
        fs.utimesSync(tmpPath, srcStat.atime, srcStat.mtime);
        fs.renameSync(tmpPath, destPath);
      }
      return newest.name;
    } catch {
      // Offline / unmounted backup folder — fall back to local data/
      return null;
    }
  }

  function listDbFiles(): string[] {
    return sortNewestDbFiles(dataDir).map((f) => f.name);
  }

  return {
    name: "babydaybook-local-db",
    configureServer(server) {
      syncLatestFromBackupDir();

      server.middlewares.use((req, res, next) => {
        const url = (req.url || "").split("?", 1)[0];

        if (url === "/dev-db/list") {
          syncLatestFromBackupDir();
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ files: listDbFiles() }));
          return;
        }

        if (url === "/dev-db/meta") {
          syncLatestFromBackupDir();
          const newest = sortNewestDbFiles(dataDir)[0];
          if (!newest) {
            res.statusCode = 404;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: "No local .db backup found in data/" }));
            return;
          }
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(
            JSON.stringify({
              file: newest.name,
              size: newest.size,
              mtimeMs: Math.round(newest.mtimeMs),
            })
          );
          return;
        }

        if (url === "/dev-db/latest" || url.startsWith("/dev-db/file/")) {
          if (url === "/dev-db/latest") {
            syncLatestFromBackupDir();
          }
          const files = listDbFiles();
          const requested =
            url === "/dev-db/latest"
              ? files[0]
              : path.basename(decodeURIComponent(url.slice("/dev-db/file/".length)));

          if (!requested || !files.includes(requested)) {
            res.statusCode = 404;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: "No local .db backup found in data/" }));
            return;
          }

          const fullPath = path.join(dataDir, requested);
          const stat = fs.statSync(fullPath);
          const buf = fs.readFileSync(fullPath);
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("X-Db-Filename", requested);
          res.setHeader("X-Db-Signature", `${requested}:${stat.size}:${Math.round(stat.mtimeMs)}`);
          res.setHeader("Cache-Control", "no-store");
          res.end(buf);
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backupDir = (env.BABYDAYBOOK_BACKUP_DIR || process.env.BABYDAYBOOK_BACKUP_DIR || "").trim();
  return {
    base: "./",
    plugins: [localDbPlugin(backupDir)],
    optimizeDeps: {
      include: ["sql.js"],
    },
    server: {
      port: 5173,
    },
  };
});
