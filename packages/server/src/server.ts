// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The race server (ours): browsers connect over a WebSocket and say hello with the protocol's
 * version; then they're in the lobby (lobby.ts), where they create or join rooms and race in them
 * (room.ts). A player's browser sends its controls for every step as binary messages. The rooms'
 * races run on a timer in this process.
 */

import { WebSocketServer, type WebSocket } from "ws";
import { decodeControls, loadRapier, type ClientMessage, type ServerMessage } from "@speed-r/game";
import { Lobby } from "./lobby.ts";
import { RaceData } from "./race-data.ts";
import type { RoomOptions } from "./room.ts";

export interface ServerOptions extends RoomOptions {
  port: number;
  /** The extraction's asset folder (`extracted/assets`). */
  assets: string;
}

/** How often the rooms' timer runs (ms); each room catches up in fixed steps. */
const TIMER_MS = 4;
/** Ours: the longest text message taken (bytes). */
const MAX_MESSAGE = 4096;

export async function startServer(options: ServerOptions): Promise<{ close(): Promise<void> }> {
  const rapier = await loadRapier();
  const data = new RaceData(options.assets);
  const lobby = new Lobby(rapier, data, options);
  const wss = new WebSocketServer({ port: options.port, maxPayload: MAX_MESSAGE });

  wss.on("connection", (socket: WebSocket) => {
    const client = {
      send: (message: string | ArrayBuffer) => {
        if (socket.readyState === socket.OPEN) socket.send(message);
      },
    };
    let greeted = false;
    socket.on("message", (raw, binary) => {
      if (binary) {
        if (!greeted || !(raw instanceof Buffer)) return;
        const bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
        const input = decodeControls(bytes as ArrayBuffer);
        if (input) lobby.controls(client, input.tick, input.controls);
        return;
      }
      let message: ClientMessage;
      try {
        message = JSON.parse(raw.toString()) as ClientMessage;
      } catch {
        client.send(
          JSON.stringify({ type: "error", message: "bad message" } satisfies ServerMessage),
        );
        socket.close();
        return;
      }
      if (message?.type === "hello") {
        greeted = lobby.hello(client, message.version, message.name);
        if (!greeted) socket.close();
      } else if (greeted && message && typeof message === "object") lobby.message(client, message);
    });
    socket.on("close", () => lobby.disconnect(client));
  });

  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    lobby.update((now - last) / 1000);
    last = now;
  }, TIMER_MS);

  await new Promise<void>((resolve) => wss.once("listening", resolve));
  return {
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(timer);
        lobby.close();
        for (const socket of wss.clients) socket.terminate();
        wss.close(() => resolve());
      }),
  };
}
