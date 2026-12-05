// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { defineConfig } from "vite";
import { localAssets } from "../../tools/vite-local-assets.ts";

export default defineConfig({
  plugins: [localAssets()],
  server: { host: "localhost", port: 5174, strictPort: true },
  // The physics chunk inlines Rapier's WASM module as base64 (~4.3 MB); that size is expected.
  build: { chunkSizeWarningLimit: 4500 },
});
