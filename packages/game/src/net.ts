// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Online races' messages (ours; the original has no online play). The server keeps a lobby of
 * rooms, each with a host who sets its race up and starts it. The server runs the race
 * (`RaceSim`) and is its authority; each browser runs its own copy of it and corrects every car to
 * the server's snapshots, and a player's browser sends its driver's controls for every step.
 * Control messages are JSON text; snapshots and controls are binary.
 */

import type { SpeedClass } from "./handling/index.ts";
import type { DriverControls, Vehicle } from "./vehicle.ts";

/** The protocol's version: a client and a server of different versions don't race together. */
export const NET_VERSION = 7;

/** The server sends a snapshot every this many physics steps (20 a second at 60 steps). */
export const SNAPSHOT_EVERY = 3;

/** A race as the server set it up: enough for a browser to build the same one. */
export interface NetRaceSetup {
  /** The track's folder (`t01`…). */
  track: string;
  /** The route: `short`, `medium` or `long`. */
  layout: string;
  carClass: SpeedClass;
  laps: number;
  /** Seeds the bots' forms and their AI. */
  seed: number;
  /** Every seat's car id, in the grid's pool order (humans first). */
  cars: string[];
  /** Which seats a bot drives. */
  bots: boolean[];
}

/**
 * A room's race settings: chosen by its host when it creates the room, except the track, which
 * its members vote for (the last race's, or the first, until a race is set up).
 */
export interface RoomSettings {
  track: string;
  layout: string;
  laps: number;
  carClass: SpeedClass;
  /** Bots fill the seats the players leave empty; without them only the players race. */
  bots: boolean;
}

/** A room as the lobby's list shows it. */
export interface RoomSummary {
  id: string;
  name: string;
  /** The host's name. */
  host: string;
  /** The members' names (players and watchers), the host first. */
  names: string[];
  /** Members (players and watchers). */
  members: number;
  /** Cars on the grid (the players, and bots in the other seats if the room has them). */
  seats: number;
  settings: RoomSettings;
  racing: boolean;
  /** During a race: the leader's lap (1-based). */
  lap?: number;
  /** Joining needs the room's password. */
  locked: boolean;
}

/** A room as its members see it. */
export interface RoomState extends RoomSummary {
  /**
   * The members in the order they came; the host first. `vote`: the track each votes for (a
   * track's folder, or `random`), if it has voted.
   */
  people: {
    id: number;
    name: string;
    car: string;
    ready: boolean;
    host: boolean;
    vote?: string;
  }[];
  /** The receiving browser's own member id. */
  you: number;
}

/** Server to browser (JSON). */
export type ServerMessage =
  /** After `hello`: the browser's name here, and the cars and tracks it can choose from. */
  | { type: "welcome"; version: number; name: string; cars: string[]; tracks: string[] }
  /** The answer to `ping`, with its time, and the share of a core the server's races use. */
  | { type: "pong"; time: number; load: number }
  /** The lobby's rooms, sent to the browsers in no room whenever they change. */
  | { type: "rooms"; rooms: RoomSummary[] }
  /** The browser's room, sent to its members whenever it changes; null once it has left. */
  | { type: "room"; room: RoomState | null }
  /**
   * A race to build; the browser answers `loaded` once it's loaded. `seat` is the one this
   * browser drives, if any (else it watches: it came during the race).
   */
  | { type: "race"; setup: NetRaceSetup; seat?: number }
  | { type: "error"; message: string };

/** Browser to server (JSON). */
export type ClientMessage =
  /** The first message: the protocol's version and the player's name. */
  | { type: "hello"; version: number; name?: string }
  /** A new name for the player. */
  | { type: "name"; name: string }
  /** Answered by `pong` with the same time (the browser's clock, ms). */
  | { type: "ping"; time: number }
  /** A new room, with the browser as its host; with a password, joining needs it. */
  | { type: "create"; name?: string; password?: string; settings?: Partial<RoomSettings> }
  | { type: "join"; room: string; password?: string }
  | { type: "leave" }
  /** In a room: the car to race in, and whether the player is ready. */
  | { type: "car"; car: string }
  | { type: "ready"; ready: boolean }
  /** In a room: the track voted for, a track's folder or `random`. */
  | { type: "vote"; track: string }
  /** The host: the start (once every player is ready). */
  | { type: "start" }
  /** The race announced by `race` is built. */
  | { type: "loaded" };

/** One car in a snapshot: its body's pose and velocities, as Rapier holds them. */
export interface CarSnapshot {
  position: [number, number, number];
  rotation: [number, number, number, number];
  linvel: [number, number, number];
  angvel: [number, number, number];
}

export interface Snapshot {
  /** The server's physics step the snapshot was taken after. */
  tick: number;
  cars: CarSnapshot[];
  /**
   * For each human seat (the first ones), the step tag of the last controls the server used
   * there (`encodeControls`'s `tick`): which of its own steps the player's browser compares the
   * car with.
   */
  acks: number[];
  /**
   * For each human seat, the controls the server used on its last step there: the other
   * players' browsers drive those cars with them (without their presses, `heldControls`) until
   * the next snapshot.
   */
  controls: DriverControls[];
  /** For each human seat, whether a bot drives it now (its player left: `RaceSim.takeOver`). */
  taken: boolean[];
}

/** A human seat in a snapshot: its acknowledged step tag and the controls used there. */
export interface SnapshotSeat {
  ack: number;
  controls: DriverControls;
  /** A bot drives the seat now. */
  taken?: boolean;
}

/** Message kind bytes of the binary messages. */
const SNAPSHOT = 1;
const CONTROLS = 2;
/** Floats per car: position 3, rotation 4, linear 3 and angular velocity 3. */
const CAR_FLOATS = 13;
/** Kind (1), count (1), human seats (1), padding (1), tick (4). */
const HEADER = 8;

/**
 * The cars' bodies after step `tick`, and each human seat's acknowledged step and the controls
 * used there (in the controls message's layout, the ack as its step), as a binary message.
 */
export function encodeSnapshot(
  tick: number,
  vehicles: readonly Vehicle[],
  seats: readonly SnapshotSeat[] = [],
): ArrayBuffer {
  const carBytes = vehicles.length * CAR_FLOATS * 4;
  const buffer = new ArrayBuffer(HEADER + carBytes + seats.length * CONTROLS_BYTES);
  const view = new DataView(buffer);
  view.setUint8(0, SNAPSHOT);
  view.setUint8(1, vehicles.length);
  view.setUint8(2, seats.length);
  view.setUint32(4, tick, true);
  seats.forEach((s, k) =>
    writeControls(view, HEADER + carBytes + k * CONTROLS_BYTES, s.ack, s.controls, s.taken),
  );
  const f = new Float32Array(buffer, HEADER, vehicles.length * CAR_FLOATS);
  vehicles.forEach((v, k) => {
    const p = v.body.translation();
    const q = v.body.rotation();
    const l = v.body.linvel();
    const a = v.body.angvel();
    f.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w, l.x, l.y, l.z, a.x, a.y, a.z], k * CAR_FLOATS);
  });
  return buffer;
}

/** A binary message's snapshot, or null if it isn't one. */
export function decodeSnapshot(buffer: ArrayBuffer): Snapshot | null {
  if (buffer.byteLength < HEADER) return null;
  const view = new DataView(buffer);
  if (view.getUint8(0) !== SNAPSHOT) return null;
  const count = view.getUint8(1);
  const seatCount = view.getUint8(2);
  const carBytes = count * CAR_FLOATS * 4;
  if (buffer.byteLength !== HEADER + carBytes + seatCount * CONTROLS_BYTES) return null;
  const f = new Float32Array(buffer, HEADER, count * CAR_FLOATS);
  const cars = Array.from({ length: count }, (_, k): CarSnapshot => {
    const o = k * CAR_FLOATS;
    return {
      position: [f[o]!, f[o + 1]!, f[o + 2]!],
      rotation: [f[o + 3]!, f[o + 4]!, f[o + 5]!, f[o + 6]!],
      linvel: [f[o + 7]!, f[o + 8]!, f[o + 9]!],
      angvel: [f[o + 10]!, f[o + 11]!, f[o + 12]!],
    };
  });
  const seats = Array.from({ length: seatCount }, (_, k) =>
    readControls(view, HEADER + carBytes + k * CONTROLS_BYTES),
  );
  return {
    tick: view.getUint32(4, true),
    cars,
    acks: seats.map((s) => s.tick),
    controls: seats.map((s) => s.controls),
    taken: seats.map((s) => s.taken),
  };
}

/** Controls: kind (1), flags (1), jack, shunt, spin, spin held (1 each), step (4), 3 floats. */
const CONTROLS_BYTES = 20;
/** Bits of the flags byte; `taken` only in snapshots. */
const FLAG = { boost: 1, slide: 2, torpedo: 4, lifeSupport: 8, roll: 16, taken: 32 } as const;

/** A driver's controls for the browser's step `tick`, as a binary message. */
export function encodeControls(tick: number, c: DriverControls): ArrayBuffer {
  const buffer = new ArrayBuffer(CONTROLS_BYTES);
  writeControls(new DataView(buffer), 0, tick, c);
  return buffer;
}

/** A binary message's controls and their step, or null if it isn't controls. */
export function decodeControls(
  buffer: ArrayBuffer,
): { tick: number; controls: DriverControls } | null {
  if (buffer.byteLength !== CONTROLS_BYTES) return null;
  const view = new DataView(buffer);
  if (view.getUint8(0) !== CONTROLS) return null;
  const { tick, controls } = readControls(view, 0);
  return { tick, controls };
}

function writeControls(
  view: DataView,
  at: number,
  tick: number,
  c: DriverControls,
  taken = false,
): void {
  const f = c.carfu ?? {};
  view.setUint8(at, CONTROLS);
  view.setUint8(
    at + 1,
    (c.boost ? FLAG.boost : 0) |
      (c.slide ? FLAG.slide : 0) |
      (f.torpedo ? FLAG.torpedo : 0) |
      (f.lifeSupport ? FLAG.lifeSupport : 0) |
      (f.roll ? FLAG.roll : 0) |
      (taken ? FLAG.taken : 0),
  );
  view.setInt8(at + 2, f.jack ?? 0);
  view.setInt8(at + 3, f.shunt ?? 0);
  view.setInt8(at + 4, f.spin ?? 0);
  view.setInt8(at + 5, f.spinHeld ?? 0);
  view.setUint32(at + 6, tick, true);
  view.setFloat32(at + 10, c.throttle, true);
  view.setFloat32(at + 14, c.steering, true);
  // The strafe needs less: a signed byte's steps of 1/127.
  view.setInt8(at + 18, Math.round(Math.max(-1, Math.min(1, c.strafe ?? 0)) * 127));
}

function readControls(
  view: DataView,
  at: number,
): { tick: number; controls: DriverControls; taken: boolean } {
  const flags = view.getUint8(at + 1);
  const finite = (v: number, min: number, max: number) =>
    Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : 0;
  const small = (v: number, max: number) => Math.max(-max, Math.min(max, v));
  return {
    tick: view.getUint32(at + 6, true),
    taken: Boolean(flags & FLAG.taken),
    controls: {
      driver: true,
      // The human driver's ranges (player.ts): a throttle of −1 to 1, the steering −1 to 1.
      throttle: finite(view.getFloat32(at + 10, true), -1, 1),
      steering: finite(view.getFloat32(at + 14, true), -1, 1),
      strafe: view.getInt8(at + 18) / 127,
      boost: Boolean(flags & FLAG.boost),
      slide: Boolean(flags & FLAG.slide),
      carfu: {
        jack: Math.max(0, Math.min(5, view.getInt8(at + 2))),
        shunt: small(view.getInt8(at + 3), 1),
        spin: small(view.getInt8(at + 4), 1),
        spinHeld: small(view.getInt8(at + 5), 1),
        torpedo: Boolean(flags & FLAG.torpedo),
        lifeSupport: Boolean(flags & FLAG.lifeSupport),
        roll: Boolean(flags & FLAG.roll),
      },
    },
  };
}

/**
 * The controls a step uses when the player's next ones haven't come: the same stick and held
 * buttons, without the presses (a press counts on one step only).
 */
export function heldControls(c: DriverControls): DriverControls {
  const f = c.carfu ?? {};
  return {
    ...c,
    boost: false,
    carfu: { jack: f.jack, spinHeld: f.spinHeld, roll: f.roll },
  };
}
