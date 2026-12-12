// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The race server (ours): browsers connect over a WebSocket, say hello with the protocol's
 * version (and the car they want to race in, or none to watch), and race or watch the room's
 * races (room.ts); a player's browser sends its controls for every step. One room for now, run
 * on a timer in this process.
 */

import { WebSocketServer, type WebSocket } from "ws";
import {
  decodeControls,
  loadRapier,
  NET_VERSION,
  type ClientMessage,
  type ServerMessage,
} from "@speed-r/game";
import { RaceData } from "./race-data.ts";
import { RaceRoom, type RoomOptions } from "./room.ts";

export interface ServerOptions extends RoomOptions {
  port: number;
  /** The extraction's asset folder (`extracted/assets`). */
  assets: string;
}

/** How often the room's timer runs (ms); the room catches up in fixed steps. */
const TIMER_MS = 4;

export async function startServer(options: ServerOptions): Promise<{ close(): Promise<void> }> {
  const rapier = await loadRapier();
  const data = new RaceData(options.assets);
  const room = new RaceRoom(rapier, data, options);
  const wss = new WebSocketServer({ port: options.port });

  wss.on("connection", (socket: WebSocket) => {
    const client = {
      send: (message: string | ArrayBuffer) => {
        if (socket.readyState === socket.OPEN) socket.send(message);
      },
    };
    let joined = false;
    const fail = (message: string) => {
      client.send(JSON.stringify({ type: "error", message } satisfies ServerMessage));
      socket.close();
    };
    socket.on("message", (raw, binary) => {
      if (binary) {
        if (!joined || !(raw instanceof Buffer)) return;
        const bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
        const input = decodeControls(bytes as ArrayBuffer);
        if (input) room.controls(client, input.tick, input.controls);
        return;
      }
      let message: ClientMessage;
      try {
        message = JSON.parse(raw.toString()) as ClientMessage;
      } catch {
        return fail("bad message");
      }
      if (message.type === "hello") {
        if (message.version !== NET_VERSION) return fail(`protocol ${NET_VERSION} needed`);
        if (joined) return;
        joined = true;
        client.send(
          JSON.stringify({ type: "welcome", version: NET_VERSION } satisfies ServerMessage),
        );
        room.join(client, message.play?.car);
      } else if (message.type === "ready" && joined) room.ready(client);
    });
    socket.on("close", () => {
      if (joined) room.leave(client);
    });
  });

  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    room.update((now - last) / 1000);
    last = now;
  }, TIMER_MS);

  await new Promise<void>((resolve) => wss.once("listening", resolve));
  return {
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(timer);
        room.close();
        for (const socket of wss.clients) socket.terminate();
        wss.close(() => resolve());
      }),
  };
}
