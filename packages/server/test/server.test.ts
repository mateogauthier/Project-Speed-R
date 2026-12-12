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
  type ClientMessage,
  type ServerMessage,
  type Snapshot,
} from "@speed-r/game";
import { startServer, type ServerOptions } from "../src/index.ts";

const ASSETS = resolve(import.meta.dirname, "../../../extracted/assets");
const hasData = existsSync(resolve(ASSETS, "manifest.json"));
const PORT = 5199;

const options = (o: Partial<ServerOptions> = {}): ServerOptions => ({
  port: PORT,
  assets: ASSETS,
  seats: 4,
  laps: 1,
  carClass: 1,
  seed: 5,
  pause: 8,
  ...o,
});

const until = async (done: () => boolean, ms = 20_000) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  return done();
};

/** A browser over a real socket: what it got, and a way to talk and wait. */
async function connect(version = NET_VERSION, name?: string) {
  const socket = new WebSocket(`ws://localhost:${PORT}`);
  const messages: ServerMessage[] = [];
  const snapshots: Snapshot[] = [];
  socket.on("message", (data, binary) => {
    if (!binary) {
      const message = JSON.parse(data.toString()) as ServerMessage;
      messages.push(message);
      // Built at once: loaded.
      if (message.type === "race") socket.send(JSON.stringify({ type: "loaded" }));
      return;
    }
    const buf = data as Buffer;
    const snapshot = decodeSnapshot(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
    );
    if (snapshot) snapshots.push(snapshot);
  });
  await new Promise((r) => socket.once("open", r));
  const send = (m: ClientMessage) => socket.send(JSON.stringify(m));
  send({ type: "hello", version, ...(name && { name }) });
  const last = <T extends ServerMessage["type"]>(type: T) =>
    messages.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  return { socket, messages, snapshots, send, last };
}

/** How far (m, across the ground) a car has gone between two snapshots. */
const travelled = (a: Snapshot, b: Snapshot, car: number) => {
  const [x, , z] = a.cars[car]!.position;
  const [x2, , z2] = b.cars[car]!.position;
  return Math.hypot(x2 - x, z2 - z);
};

describe.skipIf(!hasData)("race server", () => {
  it("lists rooms, seats a room's members in their cars, and starts when they're ready", async () => {
    const server = await startServer(options());
    try {
      const host = await connect();
      const guest = await connect();
      await until(() => !!guest.last("rooms"));
      expect(host.last("welcome")?.cars.length).toBeGreaterThan(1);
      const cars = host.last("welcome")!.cars;

      // The host creates a room; the guest sees it in the list and joins.
      host.send({
        type: "create",
        name: "Friday",
        settings: { layout: "medium", laps: 2 },
      });
      await until(() => guest.last("rooms")?.rooms.length === 1);
      const listed = guest.last("rooms")!.rooms[0]!;
      expect(listed).toMatchObject({ name: "Friday", members: 1, racing: false });
      guest.send({ type: "join", room: listed.id });
      await until(() => host.last("room")?.room?.people.length === 2);
      const room = host.last("room")!.room!;
      expect(room.people.map((p) => p.host)).toEqual([true, false]);
      expect(room.you).toBe(room.people[0]!.id);
      // Both came in the first car: the guest got the first free one.
      expect(room.people.map((p) => p.car)).toEqual([cars[0], cars[1]]);

      // Another member's car is refused.
      guest.send({ type: "car", car: cars[0]! });
      await until(() => !!guest.last("error"));
      expect(guest.last("error")?.message).toMatch(/taken/);

      // Both cars, and both vote for the track (an unknown one is ignored).
      host.send({ type: "car", car: cars[3]! });
      guest.send({ type: "car", car: cars[2]! });
      host.send({ type: "vote", track: "t02" });
      guest.send({ type: "vote", track: "nowhere" });
      guest.send({ type: "vote", track: "t02" });
      await until(() => guest.last("room")?.room?.people[1]?.car === cars[2]);
      await until(() => host.last("room")?.room?.people.every((p) => p.vote === "t02") ?? false);
      expect(guest.last("room")!.room!.settings).toMatchObject({ layout: "medium", laps: 2 });

      // Not before the guest is ready.
      host.send({ type: "start" });
      await until(() => !!host.last("error"));
      expect(host.last("error")?.message).toMatch(/ready/);
      expect(host.last("race")).toBeUndefined();

      guest.send({ type: "ready", ready: true });
      await until(() => guest.last("room")?.room?.people[1]?.ready === true);
      host.send({ type: "start" });
      await until(() => !!host.last("race") && !!guest.last("race"));
      const race = host.last("race")!;
      expect(race.seat).toBe(0);
      expect(guest.last("race")!.seat).toBe(1);
      expect(race.setup).toMatchObject({ track: "t02", layout: "medium", laps: 2 });
      expect(race.setup.cars.slice(0, 2)).toEqual([cars[3], cars[2]]);
      expect(race.setup.bots).toEqual([false, false, true, true]);
      // The bots race in cars no player has, and no two the same.
      expect(new Set(race.setup.cars).size).toBe(race.setup.cars.length);

      // Snapshots once both have loaded it, with both seats' acknowledgements.
      expect(await until(() => host.snapshots.length > 5)).toBe(true);
      expect(host.snapshots[0]!.cars).toHaveLength(4);
      expect(host.snapshots[0]!.acks).toHaveLength(2);
      host.socket.close();
      guest.socket.close();
    } finally {
      await server.close();
    }
  }, 60_000);

  it("drives a player's car with its controls, and gives it to a bot when it leaves", async () => {
    const server = await startServer(options());
    try {
      const player = await connect();
      const friend = await connect();
      player.send({ type: "create" });
      await until(() => (friend.last("rooms")?.rooms.length ?? 0) > 0);
      friend.send({ type: "join", room: friend.last("rooms")!.rooms[0]!.id });
      friend.send({ type: "ready", ready: true });
      await until(() => player.last("room")?.room?.people[1]?.ready === true);
      player.send({ type: "start" });
      await until(() => !!friend.last("race"));

      // Full throttle every step (60 a second), as the browser sends it.
      let tick = 0;
      const controls = {
        driver: true as const,
        throttle: 1,
        steering: 0,
        boost: false,
        slide: false,
      };
      const throttle = setInterval(
        () => player.socket.send(encodeControls(++tick, controls)),
        1000 / 60,
      );
      const drove = await until(
        () =>
          player.snapshots.length > 1 &&
          travelled(player.snapshots[0]!, player.snapshots.at(-1)!, 0) > 30,
      );
      clearInterval(throttle);
      expect(drove).toBe(true);
      expect(player.snapshots.at(-1)!.acks[0]).toBeGreaterThan(0);

      // The player leaves: the friend sees a bot drive its car on.
      player.socket.close();
      await until(() => friend.last("room")?.room?.people.length === 1);
      expect(friend.last("room")!.room!.people[0]!.host).toBe(true);
      const from = friend.snapshots.length;
      const goesOn = await until(
        () =>
          friend.snapshots.length > from + 40 &&
          travelled(friend.snapshots[from]!, friend.snapshots.at(-1)!, 0) > 30,
      );
      expect(goesOn).toBe(true);
      friend.socket.close();
    } finally {
      await server.close();
    }
  }, 60_000);

  it("names players, locks a room with a password, races without bots, and answers pings", async () => {
    const server = await startServer(options());
    try {
      const host = await connect(NET_VERSION, "  Speed\u0007  Racer ");
      const guest = await connect(NET_VERSION, "Trixie");
      await until(() => !!guest.last("rooms"));
      expect(host.last("welcome")?.name).toBe("Speed Racer");

      host.send({
        type: "create",
        name: "Night race",
        password: "chim",
        settings: { track: "t02", laps: 3, bots: false },
      });
      await until(() => guest.last("rooms")?.rooms.length === 1);
      const listed = guest.last("rooms")!.rooms[0]!;
      expect(listed).toMatchObject({
        name: "Night race",
        host: "Speed Racer",
        names: ["Speed Racer"],
        locked: true,
        racing: false,
        settings: { track: "t02", laps: 3, bots: false },
      });

      // The password: a wrong one is refused, the right one lets the guest in.
      guest.send({ type: "join", room: listed.id, password: "spritle" });
      await until(() => !!guest.last("error"));
      expect(guest.last("error")?.message).toMatch(/password/i);
      expect(guest.last("room")).toBeUndefined();
      guest.send({ type: "join", room: listed.id, password: "chim" });
      await until(() => host.last("room")?.room?.people.length === 2);

      // A new name shows in the room.
      guest.send({ type: "name", name: "Trixie 2" });
      await until(() => host.last("room")?.room?.people[1]?.name === "Trixie 2");

      // Without bots, only the two players race.
      guest.send({ type: "ready", ready: true });
      await until(() => host.last("room")?.room?.people[1]?.ready === true);
      host.send({ type: "start" });
      await until(() => !!host.last("race"));
      expect(host.last("race")!.setup.bots).toEqual([false, false]);

      // A ping is answered with its time and the server's load.
      host.send({ type: "ping", time: 1234.5 });
      await until(() => !!host.last("pong"));
      expect(host.last("pong")).toMatchObject({ time: 1234.5 });
      expect(host.last("pong")!.load).toBeGreaterThanOrEqual(0);
      host.socket.close();
      guest.socket.close();
    } finally {
      await server.close();
    }
  }, 60_000);

  it("closes an empty room", async () => {
    const server = await startServer(options());
    try {
      const a = await connect();
      const b = await connect();
      a.send({ type: "create" });
      await until(() => b.last("rooms")?.rooms.length === 1);
      a.send({ type: "leave" });
      await until(() => b.last("rooms")?.rooms.length === 0);
      expect(b.last("rooms")!.rooms).toHaveLength(0);
      expect(a.last("room")?.room).toBeNull();
      a.socket.close();
      b.socket.close();
    } finally {
      await server.close();
    }
  });

  it("refuses a browser of another protocol version", async () => {
    const server = await startServer(options());
    try {
      const old = await connect(NET_VERSION + 1);
      await until(() => old.messages.length > 0);
      expect(old.messages[0]?.type).toBe("error");
    } finally {
      await server.close();
    }
  });
});
