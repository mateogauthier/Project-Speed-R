// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig } from "vite";
import { localAssets } from "../../tools/vite-local-assets.ts";

/**
 * The page is served over HTTPS: with the certificate in `certs/` at the repository's root if
 * there is one (e.g. made with mkcert, which browsers on this machine trust; gitignored), else a
 * self-signed one the browser asks to accept once.
 */
const certs = resolve(import.meta.dirname, "../../certs");
const cert = resolve(certs, "dev.pem");
const key = resolve(certs, "dev-key.pem");
const own = existsSync(cert) && existsSync(key);

/** The race server (`pnpm server`), reached through this page's own address at `/race`. */
const raceServer = `http://localhost:${process.env.SPEEDR_RACE_PORT ?? 5180}`;

export default defineConfig({
  plugins: [localAssets(), ...(own ? [] : [basicSsl()])],
  server: {
    host: "localhost",
    port: 5174,
    strictPort: true,
    https: own ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined,
    // The page is HTTPS, so its race socket is too (wss): this server takes it and passes it on to
    // the race server's plain one, so one address and one certificate serve both.
    proxy: { "/race": { target: raceServer, ws: true } },
  },
  // The physics chunk inlines Rapier's WASM module as base64 (~4.3 MB); that size is expected.
  build: { chunkSizeWarningLimit: 4500 },
});
