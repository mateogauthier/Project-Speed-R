// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The browser's side of an online race (ours, net.ts in game): connects to a race server (to play,
 * in a car, or to watch), builds each race it announces (`race`), says when it's ready, keeps the
 * latest snapshot of the cars for the frame loop to correct its own copy of the race to, and
 * sends the player's controls for every step.
 */

import {
  decodeSnapshot,
  encodeControls,
  NET_VERSION,
  type ClientMessage,
  type DriverControls,
  type NetRaceSetup,
  type ServerMessage,
  type Snapshot,
} from "@speed-r/game";

export interface RaceClientHandlers {
  /**
   * Build this race, driving `seat` if there is one (else watching); the server hears `ready`
   * once the promise settles.
   */
  race(setup: NetRaceSetup, seat: number | undefined): Promise<void>;
  /** The connection failed or closed, or the server refused us. */
  error(message: string): void;
}

export class RaceClient {
  private readonly socket: WebSocket;
  private latest: Snapshot | null = null;
  /** The server has started the current race (its first snapshot came). */
  started = false;

  /** `play`: the car to race in; without it we watch. */
  constructor(url: string, handlers: RaceClientHandlers, play?: { car: string }) {
    this.socket = new WebSocket(url);
    this.socket.binaryType = "arraybuffer";
    this.socket.addEventListener("open", () =>
      this.send({ type: "hello", version: NET_VERSION, ...(play && { play }) }),
    );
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
      if (message.type === "race") {
        this.started = false;
        this.latest = null;
        void handlers.race(message.setup, message.seat).then(
          () => this.send({ type: "ready" }),
          (err: Error) => handlers.error(err.message),
        );
      } else if (message.type === "error") handlers.error(message.message);
    });
    this.socket.addEventListener("close", () => handlers.error("Disconnected from the server"));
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
