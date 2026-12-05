// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";

const ASSET_ROOT = resolve(import.meta.dirname, "../../extracted/assets");
const TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".xml": "application/xml",
};

/**
 * Serves the locally extracted assets at /assets/ during development. The dev server listens on
 * localhost only, so extracted game data is never exposed to the network.
 */
function localAssets(): Plugin {
  return {
    name: "speed-r-local-assets",
    configureServer(server) {
      server.middlewares.use("/assets", (req, res, next) => {
        const path = decodeURIComponent((req.url ?? "/").split("?")[0]!);
        const file = resolve(ASSET_ROOT, `.${path}`);
        if (!file.startsWith(ASSET_ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
          if (path === "/manifest.json") {
            res.statusCode = 404;
            res.end("No extracted assets found. Run `pnpm extract` first.");
            return;
          }
          return next();
        }
        res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [localAssets()],
  server: { host: "localhost", port: 5173, strictPort: true },
});
