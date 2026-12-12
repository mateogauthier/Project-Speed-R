// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A race room (ours): one race at a time, run here with nothing drawn (`RaceSim`) at the game's
 * fixed step, its cars sent to every browser in the room as snapshots.
 *
 * A browser either plays (it asked for a seat, in a car of its choice) or watches. Each race seats
 * the players in the room, in the order they came, and bots fill the other seats. A player who
 * comes during a race watches it and races in the next, unless only bots are racing, which ends
 * that race for a new one at once. The race starts when every player has loaded it (or after
 * `READY_WAIT`; a room of watchers starts when the first one has), and the next is set up a few
 * seconds after each finish. A player who leaves mid-race is driven by a bot to the finish.
 */

import {
  encodeSnapshot,
  heldControls,
  RaceSim,
  seededRandom,
  SNAPSHOT_EVERY,
  STEP,
  type DriverControls,
  type NetRaceSetup,
  type Rapier,
  type ServerMessage,
  type SpeedClass,
  type VehicleControls,
} from "@speed-r/game";
import type { RaceData } from "./race-data.ts";

/** A browser in a room, however it's connected. */
export interface RoomClient {
  send(message: string | ArrayBuffer): void;
}

export interface RoomOptions {
  /** Cars on the grid. */
  seats: number;
  laps: number;
  carClass: SpeedClass;
  /** Picks each race's track, route, cars and seed. */
  seed: number;
  /** Seconds between a race's end and the next one's setup. */
  pause: number;
}

const ROUTES = ["short", "medium", "long"];
/** At most this many steps per update, so a stalled server doesn't spiral (as `Simulation`). */
const MAX_STEPS = 5;
/** Seconds the race waits for its players to load it before it starts without them. */
const READY_WAIT = 30;
/**
 * A player's controls queued ahead of the race at most (steps): more means the browser runs
 * ahead of us, and the oldest are dropped so its car doesn't answer ever later.
 */
const MAX_QUEUED = 6;
const NO_INPUT: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };

interface Member {
  /** The car it asked to race in; none for a watcher. */
  car?: string;
  /** Its seat in the current race, if it drives one. */
  seat?: number;
  ready: boolean;
}

/** A human seat's controls: those still to use (with their step tags), and the last used. */
interface SeatInput {
  queue: { tick: number; controls: DriverControls }[];
  last: DriverControls | VehicleControls;
  /** The step tag of the last controls used (the snapshots' `acks`). */
  ack: number;
}

export class RaceRoom {
  private readonly members = new Map<RoomClient, Member>();
  private readonly random: () => number;
  private setup?: NetRaceSetup;
  private sim?: RaceSim;
  private inputs: SeatInput[] = [];
  private state: "idle" | "waiting" | "running" | "over" = "idle";
  private tick = 0;
  private accumulator = 0;
  /** Seconds in the current state (waiting or over). */
  private stateTime = 0;

  constructor(
    private readonly rapier: Rapier,
    private readonly data: RaceData,
    private readonly options: RoomOptions,
  ) {
    this.random = seededRandom(options.seed);
  }

  get size(): number {
    return this.members.size;
  }

  /** A browser comes in: to play in `car` (an id from the extraction), or to watch. */
  join(client: RoomClient, car?: string): void {
    const playing = car !== undefined && this.data.cars.includes(car);
    this.members.set(client, { ready: false, ...(playing && { car }) });
    const botsOnly = this.setup?.bots.every(Boolean) ?? true;
    if (this.state === "idle" || (playing && botsOnly)) this.newRace();
    else if (this.setup) this.sendTo(client, { type: "race", setup: this.setup });
  }

  leave(client: RoomClient): void {
    const member = this.members.get(client);
    this.members.delete(client);
    // Nobody left: the race stops, and the next browser gets a new one.
    if (!this.members.size) return this.close();
    if (member?.seat !== undefined) this.sim?.takeOver(member.seat);
    if (this.state === "waiting") this.startIfReady();
  }

  /** A browser has built the race. */
  ready(client: RoomClient): void {
    const member = this.members.get(client);
    if (!member) return;
    member.ready = true;
    if (this.state === "waiting") this.startIfReady();
  }

  /** A player's controls for its step `tick`; anyone else's are ignored. */
  controls(client: RoomClient, tick: number, controls: DriverControls): void {
    const seat = this.members.get(client)?.seat;
    const input = seat === undefined ? undefined : this.inputs[seat];
    if (!input) return;
    input.queue.push({ tick, controls });
    if (input.queue.length > MAX_QUEUED) input.queue.shift();
  }

  /** Runs the steps `seconds` of real time covers; call often (the server's timer). */
  update(seconds: number): void {
    this.stateTime += seconds;
    if (this.state === "over") {
      if (this.stateTime >= this.options.pause) this.newRace();
      return;
    }
    if (this.state === "waiting" && this.stateTime >= READY_WAIT) this.start();
    const sim = this.sim;
    if (this.state !== "running" || !sim) return;
    this.accumulator = Math.min(this.accumulator + seconds, STEP * MAX_STEPS);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      sim.step((seat) => this.seatControls(seat));
      this.tick++;
      if (this.tick % SNAPSHOT_EVERY === 0) {
        const acks = this.inputs.map((i) => i.ack);
        this.broadcast(encodeSnapshot(this.tick, sim.vehicles, acks));
      }
      if (sim.race.phase === "over") {
        this.state = "over";
        this.stateTime = 0;
        return;
      }
    }
  }

  /** Frees the race. */
  close(): void {
    this.sim?.free();
    this.sim = undefined;
    this.setup = undefined;
    this.inputs = [];
    this.state = "idle";
    for (const member of this.members.values()) delete member.seat;
  }

  /** A human seat's controls this step: the next sent, or the last held without its presses. */
  private seatControls(seat: number): DriverControls | VehicleControls {
    const input = this.inputs[seat];
    if (!input) return NO_INPUT;
    const next = input.queue.shift();
    if (next) {
      input.last = next.controls;
      input.ack = next.tick;
    } else if ("driver" in input.last) input.last = heldControls(input.last);
    return input.last;
  }

  /** Starts the race once every player in it has loaded it (a room of watchers: the first). */
  private startIfReady(): void {
    const members = [...this.members.values()];
    const players = members.filter((m) => m.seat !== undefined);
    if (players.length ? players.every((m) => m.ready) : members.some((m) => m.ready)) {
      this.start();
    }
  }

  private start(): void {
    this.state = "running";
    this.tick = 0;
    this.accumulator = 0;
    this.stateTime = 0;
  }

  /**
   * A new race on a random track and route: the players in the room seated first, in the order
   * they came, in their cars; bots in random cars in the other seats. Sent to everyone in the room.
   */
  private newRace(): void {
    this.close();
    const pick = <T>(list: readonly T[]) => list[Math.floor(this.random() * list.length)]!;
    const pool = [...this.data.cars];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    const { seats, laps, carClass } = this.options;
    const players = [...this.members.values()].filter((m) => m.car).slice(0, seats);
    players.forEach((m, k) => (m.seat = k));
    const cars = Array.from(
      { length: seats },
      (_, k) => players[k]?.car ?? pool[(k - players.length) % pool.length]!,
    );
    const setup: NetRaceSetup = {
      track: pick(this.data.tracks),
      layout: pick(ROUTES),
      carClass,
      laps,
      seed: Math.floor(this.random() * 2 ** 31),
      cars,
      bots: cars.map((_, k) => k >= players.length),
    };
    this.sim = raceFromSetup(this.rapier, this.data, setup);
    this.inputs = players.map(() => ({ queue: [], last: NO_INPUT, ack: 0 }));
    this.setup = setup;
    this.state = "waiting";
    this.stateTime = 0;
    for (const [client, member] of this.members) {
      member.ready = false;
      this.sendTo(client, {
        type: "race",
        setup,
        ...(member.seat !== undefined && { seat: member.seat }),
      });
    }
  }

  private sendTo(client: RoomClient, message: ServerMessage): void {
    client.send(JSON.stringify(message));
  }

  private broadcast(message: string | ArrayBuffer): void {
    for (const client of this.members.keys()) client.send(message);
  }
}

/** The race a setup describes; the browsers build the same one from it. */
export function raceFromSetup(rapier: Rapier, data: RaceData, setup: NetRaceSetup): RaceSim {
  return new RaceSim(
    rapier,
    data.track(setup.track, setup.layout),
    setup.cars.map((id, k) => ({ settings: data.carSettings(id), bot: setup.bots[k] })),
    {
      laps: setup.laps,
      carClass: setup.carClass,
      // Also for the human seats: a bot takes over a player who leaves.
      ai: data.aiSettings(setup.carClass),
      random: seededRandom(setup.seed),
      seed: setup.seed,
    },
  );
}
