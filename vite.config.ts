import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

function localDbPlugin(): Plugin {
  const dataDir = path.resolve(__dirname, "data");

  function listDbFiles(): string[] {
    if (!fs.existsSync(dataDir)) return [];
    return fs
      .readdirSync(dataDir)
      .filter((f) => f.endsWith(".db"))
      .sort()
      .reverse();
  }

  return {
    name: "babydaybook-local-db",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || "").split("?", 1)[0];

        if (url === "/dev-db/list") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ files: listDbFiles() }));
          return;
        }

        if (url === "/dev-db/latest" || url.startsWith("/dev-db/file/")) {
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
          const buf = fs.readFileSync(fullPath);
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("X-Db-Filename", requested);
          res.setHeader("Cache-Control", "no-store");
          res.end(buf);
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [localDbPlugin()],
  optimizeDeps: {
    include: ["sql.js"],
  },
  server: {
    port: 5173,
  },
});
