// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRapier, STEP, type ServerMessage } from "@speed-r/game";
import { RaceData } from "../src/race-data.ts";
import { RaceRoom, type Member } from "../src/room.ts";

const ASSETS = resolve(import.meta.dirname, "../../../extracted/assets");
const hasData = existsSync(resolve(ASSETS, "manifest.json"));

describe.skipIf(!hasData)("race room", () => {
  it("goes back to its lobby a pause after the race ends", async () => {
    const rapier = await loadRapier();
    const data = new RaceData(ASSETS);
    const options = { seats: 4, laps: 1, carClass: 1 as const, seed: 3, pause: 2 };
    const room = new RaceRoom(rapier, data, "1", "Test", options, () => {});
    const messages: ServerMessage[] = [];
    const host: Member = {
      id: 1,
      name: "Host",
      client: { send: (m) => typeof m === "string" && messages.push(JSON.parse(m)) },
      car: data.cars[0]!,
      ready: false,
      loaded: false,
    };
    room.add(host);
    room.start(host);
    expect(messages.some((m) => m.type === "race")).toBe(true);
    room.loaded(host);
    expect(room.summary().racing).toBe(true);

    // The host's car stands still; the bots' finish starts the time limit. Ten minutes at most.
    for (let t = 0; t < 600 && room.summary().racing; t += 5 * STEP) room.update(5 * STEP);
    expect(room.summary().racing).toBe(false);
    const last = messages.findLast((m) => m.type === "room");
    expect(last?.type === "room" && last.room?.racing).toBe(false);
    room.close();
  }, 120_000);
});
