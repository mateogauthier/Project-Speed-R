// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "tools/test/**/*.test.ts"],
    // Tests that read real game data from extracted/ skip themselves when it is absent.
    testTimeout: 120_000,
  },
});
