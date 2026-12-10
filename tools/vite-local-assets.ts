// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import type { Plugin } from "vite";

const ASSET_ROOT = resolve(import.meta.dirname, "../extracted/assets");
const MUSIC_ROOT = resolve(import.meta.dirname, "../music");
const TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".xml": "application/xml",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".m4a": "audio/mp4",
};

/**
 * Serves the locally extracted assets at /assets/ (and the menu music at /music/) during development. Use it only with a dev
 * server bound to localhost, so extracted game data is never exposed to the network. (Serving
 * invited players is the job of the server package, behind authentication.)
 */
export function localAssets(): Plugin {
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
      // The operator's menu music (music/README.md), also only on localhost.
      server.middlewares.use("/music", (req, res) => {
        const path = decodeURIComponent((req.url ?? "/").split("?")[0]!);
        const file = resolve(MUSIC_ROOT, `.${path}`);
        if (!file.startsWith(MUSIC_ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const size = statSync(file).size;
        res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
        res.setHeader("Accept-Ranges", "bytes");
        // Ranges, so the browser can stream and seek.
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
        if (range && (range[1] || range[2])) {
          const start = range[1] ? Number(range[1]) : size - Number(range[2]);
          const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
          res.statusCode = 206;
          res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
          res.setHeader("Content-Length", String(end - start + 1));
          createReadStream(file, { start, end }).pipe(res);
          return;
        }
        res.setHeader("Content-Length", String(size));
        createReadStream(file).pipe(res);
      });
    },
  };
}
