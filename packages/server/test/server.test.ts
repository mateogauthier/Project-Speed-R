// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  decodeSnapshot,
  encodeControls,
  NET_VERSION,
  type ServerMessage,
  type Snapshot,
} from "@speed-r/game";
import { RaceData, startServer } from "../src/index.ts";

const ASSETS = resolve(import.meta.dirname, "../../../extracted/assets");
const hasData = existsSync(resolve(ASSETS, "manifest.json"));
const PORT = 5199;

/** A browser over a real socket: its messages, its snapshots, and a way to wait for them. */
async function connect(play?: string) {
  const socket = new WebSocket(`ws://localhost:${PORT}`);
  const messages: ServerMessage[] = [];
  const snapshots: Snapshot[] = [];
  socket.on("message", (data, binary) => {
    if (!binary) {
      const message = JSON.parse(data.toString()) as ServerMessage;
      messages.push(message);
      // Built at once: ready.
      if (message.type === "race") socket.send(JSON.stringify({ type: "ready" }));
      return;
    }
    const buf = data as Buffer;
    const snapshot = decodeSnapshot(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
    );
    if (snapshot) snapshots.push(snapshot);
  });
  await new Promise((r) => socket.once("open", r));
  socket.send(
    JSON.stringify({ type: "hello", version: NET_VERSION, ...(play && { play: { car: play } }) }),
  );
  return { socket, messages, snapshots };
}

/** How far (m, across the ground) a car has gone between two snapshots. */
const travelled = (a: Snapshot, b: Snapshot, car: number) => {
  const [x, , z] = a.cars[car]!.position;
  const [x2, , z2] = b.cars[car]!.position;
  return Math.hypot(x2 - x, z2 - z);
};

const until = async (done: () => boolean, ms = 20_000) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  return done();
};

describe.skipIf(!hasData)("race server", () => {
  it("sends a browser the race, then the cars' snapshots once it's ready", async () => {
    const server = await startServer({
      port: PORT,
      assets: ASSETS,
      seats: 6,
      laps: 1,
      carClass: 1,
      seed: 3,
      pause: 8,
    });
    try {
      const socket = new WebSocket(`ws://localhost:${PORT}`);
      const messages: ServerMessage[] = [];
      const snapshots: Snapshot[] = [];
      socket.on("message", (data, binary) => {
        if (!binary) {
          const message = JSON.parse(data.toString()) as ServerMessage;
          messages.push(message);
          // Built at once: ready.
          if (message.type === "race") socket.send(JSON.stringify({ type: "ready" }));
          return;
        }
        const buf = data as Buffer;
        const snapshot = decodeSnapshot(
          buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
        );
        if (snapshot) snapshots.push(snapshot);
      });
      await new Promise((r) => socket.once("open", r));
      socket.send(JSON.stringify({ type: "hello", version: NET_VERSION }));
      // Until every car has driven 20 m from its grid slot (after the lights), or 20 s.
      const moved = () => {
        const first = snapshots[0]?.cars;
        const last = snapshots.at(-1)?.cars;
        if (!first || !last) return false;
        return last.every((c, k) => {
          const [x, , z] = first[k]!.position;
          return Math.hypot(c.position[0] - x, c.position[2] - z) > 20;
        });
      };
      const deadline = Date.now() + 20_000;
      while (!moved() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      socket.close();

      expect(messages[0]).toEqual({ type: "welcome", version: NET_VERSION });
      const race = messages.find((m) => m.type === "race");
      expect(race?.type === "race" && race.setup.cars).toHaveLength(6);
      expect(snapshots.length).toBeGreaterThanOrEqual(30);
      // 20 a second, in order, with every car.
      const ticks = snapshots.map((s) => s.tick);
      expect(ticks.every((t, k) => k === 0 || t > ticks[k - 1]!)).toBe(true);
      for (const s of snapshots) expect(s.cars).toHaveLength(6);
      // The cars leave the grid at the green.
      expect(moved()).toBe(true);
    } finally {
      await server.close();
    }
  }, 60_000);

  it("seats a player, drives its car with its controls, and gives it to a bot when it leaves", async () => {
    const server = await startServer({
      port: PORT,
      assets: ASSETS,
      seats: 4,
      laps: 1,
      carClass: 1,
      seed: 5,
      pause: 8,
    });
    try {
      const car = new RaceData(ASSETS).cars[0]!;
      const player = await connect(car);
      const watcher = await connect();
      await until(() => [player, watcher].every((b) => b.messages.some((m) => m.type === "race")));
      const race = player.messages.find((m) => m.type === "race");
      expect(race?.type === "race" && race.seat).toBe(0);
      expect(race?.type === "race" && race.setup.cars[0]).toBe(car);
      expect(race?.type === "race" && race.setup.bots).toEqual([false, true, true, true]);
      // The watcher has the same race, and no seat.
      const watched = watcher.messages.find((m) => m.type === "race");
      expect(watched?.type === "race" && watched.seat).toBeUndefined();

      // Full throttle every step (60 a second), as the browser sends it.
      let tick = 0;
      const throttle = setInterval(() => {
        const controls = {
          driver: true as const,
          throttle: 1,
          steering: 0,
          boost: false,
          slide: false,
        };
        player.socket.send(encodeControls(tick++, controls));
      }, 1000 / 60);
      const drove = await until(
        () =>
          player.snapshots.length > 1 &&
          travelled(player.snapshots[0]!, player.snapshots.at(-1)!, 0) > 30,
      );
      clearInterval(throttle);
      expect(drove).toBe(true);

      // The player leaves: a bot drives its car on.
      player.socket.close();
      const from = watcher.snapshots.length;
      const goesOn = await until(
        () =>
          watcher.snapshots.length > from + 40 &&
          travelled(watcher.snapshots[from]!, watcher.snapshots.at(-1)!, 0) > 30,
      );
      expect(goesOn).toBe(true);
      watcher.socket.close();
    } finally {
      await server.close();
    }
  }, 60_000);

  it("refuses a browser of another protocol version", async () => {
    const server = await startServer({
      port: PORT,
      assets: ASSETS,
      seats: 2,
      laps: 1,
      carClass: 1,
      seed: 1,
      pause: 8,
    });
    try {
      const socket = new WebSocket(`ws://localhost:${PORT}`);
      const reply = new Promise<ServerMessage>((r) =>
        socket.once("message", (d) => r(JSON.parse(d.toString()) as ServerMessage)),
      );
      await new Promise((r) => socket.once("open", r));
      socket.send(JSON.stringify({ type: "hello", version: NET_VERSION + 1 }));
      expect((await reply).type).toBe("error");
    } finally {
      await server.close();
    }
  });
});
