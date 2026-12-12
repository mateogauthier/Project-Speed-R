// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The browser's side of the race server (ours, net.ts in game): the lobby's rooms, the room it's
 * in, each race the room starts (built by the page, then `loaded`), the latest snapshot of the
 * cars for the frame loop to correct its own copy of the race to, and the player's controls for
 * every step. While connected it pings the server every 2 s, for the round trip and its load.
 */

import {
  decodeSnapshot,
  encodeControls,
  NET_VERSION,
  type ClientMessage,
  type DriverControls,
  type NetRaceSetup,
  type RoomSettings,
  type RoomState,
  type RoomSummary,
  type ServerMessage,
  type Snapshot,
} from "@speed-r/game";

export interface OnlineHandlers {
  /** The server greeted us: our name there, and the cars and tracks to choose from. */
  welcome(name: string, cars: string[], tracks: string[]): void;
  rooms(rooms: RoomSummary[]): void;
  /** Our room changed, or we left it (null). */
  room(room: RoomState | null): void;
  /**
   * Build this race, driving `seat` if there is one (else watching); the server hears `loaded`
   * once the promise settles.
   */
  race(setup: NetRaceSetup, seat: number | undefined): Promise<void>;
  /** The server refused something, or the connection failed or closed (`closed`). */
  error(message: string, closed: boolean): void;
  /** A ping's round trip (ms) and the share of a core the server's races use. */
  pong(rtt: number, load: number): void;
}

/** Ours: ms between pings. */
const PING_EVERY = 2000;

export class OnlineClient {
  private readonly socket: WebSocket;
  private latest: Snapshot | null = null;
  /** The server has started the current race (its first snapshot came). */
  started = false;
  /** The room we're in, as the server last said. */
  room: RoomState | null = null;
  closed = false;
  private readonly pinger: number;

  constructor(url: string, name: string, handlers: OnlineHandlers) {
    this.socket = new WebSocket(url);
    this.socket.binaryType = "arraybuffer";
    const ping = () => this.send({ type: "ping", time: performance.now() });
    this.socket.addEventListener("open", () => {
      this.send({ type: "hello", version: NET_VERSION, name });
      ping();
    });
    this.pinger = window.setInterval(ping, PING_EVERY);
    this.socket.addEventListener("message", (e) => {
      if (e.data instanceof ArrayBuffer) {
        const snapshot = decodeSnapshot(e.data);
        if (snapshot) {
          this.latest = snapshot;
          this.started = true;
        }
        return;
      }
      const message = JSON.parse(String(e.data)) as ServerMessage;
      switch (message.type) {
        case "welcome":
          handlers.welcome(message.name, message.cars, message.tracks);
          break;
        case "rooms":
          handlers.rooms(message.rooms);
          break;
        case "room":
          this.room = message.room;
          handlers.room(message.room);
          break;
        case "race":
          this.started = false;
          this.latest = null;
          void handlers.race(message.setup, message.seat).then(
            () => this.send({ type: "loaded" }),
            (err: Error) => handlers.error(err.message, false),
          );
          break;
        case "pong":
          handlers.pong(performance.now() - message.time, message.load);
          break;
        case "error":
          handlers.error(message.message, false);
          break;
      }
    });
    this.socket.addEventListener("close", () => {
      this.closed = true;
      clearInterval(this.pinger);
      handlers.error("Disconnected from the race server", true);
    });
  }

  /** A new room, hosted by us: its name, password (none if empty) and race settings. */
  create(name: string, password: string, settings: Partial<RoomSettings>): void {
    this.send({ type: "create", name, ...(password && { password }), settings });
  }

  join(room: string, password?: string): void {
    this.send({ type: "join", room, ...(password !== undefined && { password }) });
  }

  setName(name: string): void {
    this.send({ type: "name", name });
  }

  leave(): void {
    this.send({ type: "leave" });
  }

  setCar(car: string): void {
    this.send({ type: "car", car });
  }

  setReady(ready: boolean): void {
    this.send({ type: "ready", ready });
  }

  /** Our vote for the track: a track's folder, or `random`. */
  vote(track: string): void {
    this.send({ type: "vote", track });
  }

  start(): void {
    this.send({ type: "start" });
  }

  /** The newest snapshot since the last call, if any. */
  take(): Snapshot | null {
    const snapshot = this.latest;
    this.latest = null;
    return snapshot;
  }

  /** The player's controls for our step `tick`. */
  sendControls(tick: number, controls: DriverControls): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(encodeControls(tick, controls));
  }

  close(): void {
    this.socket.close();
  }

  private send(message: ClientMessage): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}
