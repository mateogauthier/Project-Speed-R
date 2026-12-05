// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { defineConfig } from "vite";
import { localAssets } from "../../tools/vite-local-assets.ts";

export default defineConfig({
  plugins: [localAssets()],
  server: { host: "localhost", port: 5173, strictPort: true },
});
