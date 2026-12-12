// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * `pnpm server [--port 5180] [--assets extracted/assets] [--seats 20] [--laps 1] [--class 1]`:
 * runs the race server until stopped. `--laps` and `--class` are a new room's (its host changes
 * them).
 */

import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { SpeedClass } from "@speed-r/game";
import { MAX_LAPS } from "./room.ts";
import { startServer } from "./server.ts";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "5180" },
    assets: { type: "string", default: "extracted/assets" },
    seats: { type: "string", default: "20" },
    laps: { type: "string", default: "1" },
    class: { type: "string", default: "1" },
    seed: { type: "string", default: String(Date.now() % 2 ** 31) },
  },
});

const options = {
  port: Number(values.port),
  assets: resolve(values.assets),
  seats: Math.min(20, Math.max(1, Number(values.seats))),
  laps: Math.min(MAX_LAPS, Math.max(1, Number(values.laps))),
  carClass: Math.min(4, Math.max(1, Number(values.class))) as SpeedClass,
  seed: Number(values.seed),
  pause: 8,
};
await startServer(options);
console.log(
  `Race server on ws://localhost:${options.port} (${options.seats} cars, assets ${options.assets})`,
);
