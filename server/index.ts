import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { config, loopbackBindError } from "./config.js";
import { createApp } from "./app.js";
import { RunStore } from "./store.js";

const bindError = loopbackBindError(config.host);
if (bindError) {
  console.error(bindError);
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, "../client");
const production = existsSync(path.join(clientDir, "index.html")) && here.replace(/\\/g, "/").endsWith("dist/server");

const store = new RunStore(config.dataDir);
const recovered = await store.recoverOrphans();
if (recovered.length) console.warn(`Marked ${recovered.length} run(s) left in progress by a previous server process as interrupted (not resumed).`);

const app = createApp(
  {
    store,
    getApiKey: () => config.olostepKey,
    defaults: {
      maxCredits: config.maxCreditsPerRun,
      maxRequests: config.maxRequestsPerRun,
      maxCompetitors: config.maxCompetitors,
      concurrency: config.concurrency,
      maxRetries: config.maxRetries,
    },
    timeoutMs: config.requestTimeoutMs,
  },
  production,
);

if (production) {
  app.use(express.static(clientDir, { index: false, maxAge: "1h" }));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(clientDir, "index.html")));
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({ server: { middlewareMode: true, hmr: { port: config.port + 1 } }, appType: "spa" });
  app.use(vite.middlewares);
}

// Express 5 passes listen errors (e.g. EADDRINUSE) to this callback instead of throwing.
app.listen(config.port, config.host, (error?: Error) => {
  if (error) {
    console.error(`Parallax could not start on ${config.host}:${config.port}: ${error.message}`);
    process.exit(1);
  }
  console.info(`Parallax ${production ? "(production)" : "(development)"} — http://${config.host === "127.0.0.1" ? "localhost" : config.host}:${config.port}`);
  console.info(`Olostep API key: ${config.olostepKey ? "configured" : "NOT configured — set OLOSTEP_API_KEY in .env"}`);
});
