// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    // Tests that read real game data from extracted/ skip themselves when it is absent.
    testTimeout: 120_000,
  },
});
