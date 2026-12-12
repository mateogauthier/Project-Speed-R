// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A race room (ours). Its members wait in the room's own lobby: each picks a car and says when
 * it's ready, and the host (the first member; the next one if it leaves) picks the track, route,
 * laps and speed class, and starts the race once every other member is ready. The members race
 * in the first seats, in the order they came, and bots fill the rest.
 *
 * The host chooses the route, laps, class and bots when it creates the room; the members vote
 * for the track, settled when the race is set up (`votedTrack`). A room may have a password,
 * which joining it needs. Without bots, only its players race. No
 * two members have the same car: one who comes in a car that's taken gets the first free one,
 * and the bots race in cars no member has.
 *
 * The race is run here with nothing drawn (`RaceSim`) at the game's fixed step, its cars sent to
 * every member as snapshots. It starts when every player has loaded it (or after `LOAD_WAIT`).
 * A member who comes during a race watches it; one who leaves is driven to the finish by a bot. A
 * few seconds after the finish the room is back in its lobby.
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
  type RoomSettings,
  type RoomState,
  type RoomSummary,
  type ServerMessage,
  type SpeedClass,
  type VehicleControls,
} from "@speed-r/game";
import type { RaceData } from "./race-data.ts";

/** A browser, however it's connected. */
export interface RoomClient {
  send(message: string | ArrayBuffer): void;
}

/** A browser in the lobby, and in a room if it's in one. */
export interface Member {
  id: number;
  name: string;
  client: RoomClient;
  /** The car it races in. */
  car: string;
  /** Ready to race (the room's lobby). */
  ready: boolean;
  /** The track it votes for (a track's folder, or `random`). */
  vote?: string;
  /** It has built the race being loaded. */
  loaded: boolean;
  room?: RaceRoom;
  /** Its seat in the current race, if it drives one. */
  seat?: number;
}

export interface RoomOptions {
  /** Cars on the grid. */
  seats: number;
  /** A new room's laps and speed class. */
  laps: number;
  carClass: SpeedClass;
  /** Seeds the rooms' races. */
  seed: number;
  /** Seconds between a race's end and the room's lobby. */
  pause: number;
}

export const ROUTES = ["short", "medium", "long"] as const;
/** The vote for a track drawn at random. */
export const RANDOM = "random";
/** Ours: the laps a host can choose (the single race's). */
export const MAX_LAPS = 5;
/** At most this many steps per update, so a stalled server doesn't spiral (as `Simulation`). */
const MAX_STEPS = 5;
/** Seconds the race waits for its players to load it before it starts without them. */
const LOAD_WAIT = 30;
/**
 * A player's controls queued ahead of the race at most (steps): more means the browser runs
 * ahead of us, and the oldest are dropped so its car doesn't answer ever later.
 */
const MAX_QUEUED = 6;
const NO_INPUT: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };
/** A human seat's controls in the snapshots before its player's first ones: none. */
const IDLE: DriverControls = { driver: true, throttle: 0, steering: 0, boost: false, slide: false };

/** A human seat's controls: those still to use (with their step tags), and the last used. */
interface SeatInput {
  queue: { tick: number; controls: DriverControls }[];
  last: DriverControls | VehicleControls;
  /** The step tag of the last controls used (the snapshots' `acks`). */
  ack: number;
  /** Its player left, and a bot drives it. */
  taken: boolean;
}

export class RaceRoom {
  private readonly members: Member[] = [];
  private readonly random: () => number;
  readonly settings: RoomSettings;
  private setup?: NetRaceSetup;
  private sim?: RaceSim;
  private inputs: SeatInput[] = [];
  private state: "lobby" | "loading" | "running" | "over" = "lobby";
  private tick = 0;
  private accumulator = 0;
  /** Seconds in the current state (loading or over). */
  private stateTime = 0;

  constructor(
    private readonly rapier: Rapier,
    private readonly data: RaceData,
    readonly id: string,
    readonly name: string,
    private readonly options: RoomOptions,
    /** Called when what the lobby's list shows of the room changes. */
    private readonly listChanged: () => void,
    /** Joining needs it, unless it's empty. */
    private readonly password = "",
    settings: Partial<RoomSettings> = {},
  ) {
    this.random = seededRandom(options.seed + Number(id) * 7919);
    this.settings = {
      track: data.tracks[0]!,
      layout: "short",
      laps: options.laps,
      carClass: options.carClass,
      bots: true,
    };
    this.applySettings(settings);
  }

  /** Whether `password` lets someone in. */
  admits(password: string | undefined): boolean {
    return !this.password || password === this.password;
  }

  get size(): number {
    return this.members.length;
  }

  summary(): RoomSummary {
    const racing = this.state !== "lobby";
    const lap = racing && this.sim ? leaderLap(this.sim) : undefined;
    return {
      id: this.id,
      name: this.name,
      host: this.members[0]?.name ?? "",
      names: this.members.map((m) => m.name),
      members: this.members.length,
      seats: this.options.seats,
      settings: { ...this.settings },
      racing,
      ...(lap !== undefined && { lap }),
      locked: Boolean(this.password),
    };
  }

  add(member: Member): void {
    member.room = this;
    member.ready = false;
    member.loaded = false;
    delete member.seat;
    if (this.taken(member.car, member)) {
      member.car = this.data.cars.find((c) => !this.taken(c, member)) ?? member.car;
    }
    this.members.push(member);
    this.changed();
    // During a race: it watches.
    if (this.setup && this.state !== "over") {
      send(member.client, { type: "race", setup: this.setup });
    }
  }

  remove(member: Member): void {
    const k = this.members.indexOf(member);
    if (k < 0) return;
    this.members.splice(k, 1);
    delete member.room;
    if (member.seat !== undefined) {
      this.sim?.takeOver(member.seat);
      const input = this.inputs[member.seat];
      if (input) input.taken = true;
    }
    delete member.seat;
    if (!this.members.length) return;
    if (this.state === "loading") this.startIfLoaded();
    this.changed();
  }

  /** Whether another member races in `car`. */
  private taken(car: string, member: Member): boolean {
    return this.members.some((m) => m !== member && m.car === car);
  }

  /** A member changed its name. */
  renamed(): void {
    this.changed();
  }

  setCar(member: Member, car: string): void {
    if (this.state !== "lobby") return;
    if (this.taken(car, member)) {
      send(member.client, { type: "error", message: "That car is taken" });
      // Its screen shows its car again.
      this.changed(false);
      return;
    }
    member.car = car;
    this.changed(false);
  }

  setReady(member: Member, ready: boolean): void {
    if (this.state !== "lobby") return;
    member.ready = ready;
    this.changed(false);
  }

  /** A member's vote for the track: a track's folder or `random` (anything else is ignored). */
  setVote(member: Member, track: string): void {
    if (this.state !== "lobby") return;
    if (track !== RANDOM && !this.data.tracks.includes(track)) return;
    member.vote = track;
    this.changed(false);
  }

  /**
   * The track the votes choose: the most voted (a tie drawn at random); `random`, or no votes at
   * all, draws one of every track.
   */
  private votedTrack(): string {
    const counts = new Map<string, number>();
    for (const m of this.members) if (m.vote) counts.set(m.vote, (counts.get(m.vote) ?? 0) + 1);
    const most = Math.max(0, ...counts.values());
    const leaders = [...counts].filter(([, n]) => n === most).map(([t]) => t);
    const pick = <T>(list: readonly T[]) => list[Math.floor(this.random() * list.length)]!;
    const winner = leaders.length ? pick(leaders) : RANDOM;
    return winner === RANDOM ? pick(this.data.tracks) : winner;
  }

  private applySettings(s: Partial<RoomSettings>): void {
    if (s.track && this.data.tracks.includes(s.track)) this.settings.track = s.track;
    if (s.layout && (ROUTES as readonly string[]).includes(s.layout))
      this.settings.layout = s.layout;
    if (Number.isInteger(s.laps) && s.laps! >= 1 && s.laps! <= MAX_LAPS)
      this.settings.laps = s.laps!;
    if (s.carClass && [1, 2, 3, 4].includes(s.carClass)) this.settings.carClass = s.carClass;
    if (typeof s.bots === "boolean") this.settings.bots = s.bots;
  }

  /** The host starts the race, once every other member is ready. */
  start(member: Member): void {
    if (this.state !== "lobby" || member !== this.members[0]) return;
    if (this.members.slice(1).some((m) => !m.ready)) {
      send(member.client, { type: "error", message: "Not everyone is ready" });
      return;
    }
    this.newRace();
  }

  /** A member has built the race. */
  loaded(member: Member): void {
    member.loaded = true;
    if (this.state === "loading") this.startIfLoaded();
  }

  /** A player's controls for its step `tick`; anyone else's are ignored. */
  controls(member: Member, tick: number, controls: DriverControls): void {
    const input = member.seat === undefined ? undefined : this.inputs[member.seat];
    if (!input) return;
    input.queue.push({ tick, controls });
    if (input.queue.length > MAX_QUEUED) input.queue.shift();
  }

  /** Runs the steps `seconds` of real time covers; call often (the server's timer). */
  update(seconds: number): void {
    this.stateTime += seconds;
    if (this.state === "over") {
      if (this.stateTime >= this.options.pause) this.backToLobby();
      return;
    }
    if (this.state === "loading" && this.stateTime >= LOAD_WAIT) this.run();
    const sim = this.sim;
    if (this.state !== "running" || !sim) return;
    this.accumulator = Math.min(this.accumulator + seconds, STEP * MAX_STEPS);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      sim.step((seat) => this.seatControls(seat));
      this.tick++;
      if (this.tick % SNAPSHOT_EVERY === 0) {
        const seats = this.inputs.map((i) => ({
          ack: i.ack,
          controls: "driver" in i.last ? i.last : IDLE,
          taken: i.taken,
        }));
        this.broadcast(encodeSnapshot(this.tick, sim.vehicles, seats));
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
    for (const member of this.members) delete member.seat;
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

  /** Starts the race once every player in it has loaded it. */
  private startIfLoaded(): void {
    if (this.members.filter((m) => m.seat !== undefined).every((m) => m.loaded)) this.run();
  }

  private run(): void {
    this.state = "running";
    this.tick = 0;
    this.accumulator = 0;
    this.stateTime = 0;
  }

  private backToLobby(): void {
    this.close();
    this.state = "lobby";
    for (const m of this.members) m.ready = false;
    this.changed();
  }

  /**
   * The room's race: its members seated first, in the order they came, in their cars; bots in
   * random cars in the other seats, if the room has bots. Sent to every member.
   */
  private newRace(): void {
    this.close();
    const players = this.members.slice(0, this.options.seats);
    // The bots' cars: those no player has, shuffled (all of them again if they run out).
    const free = this.data.cars.filter((c) => !players.some((m) => m.car === c));
    const pool = free.length ? free : [...this.data.cars];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    players.forEach((m, k) => (m.seat = k));
    const seats = this.settings.bots ? this.options.seats : players.length;
    const cars = Array.from(
      { length: seats },
      (_, k) => players[k]?.car ?? pool[(k - players.length) % pool.length]!,
    );
    this.settings.track = this.votedTrack();
    const { track, layout, laps, carClass } = this.settings;
    const setup: NetRaceSetup = {
      track,
      layout,
      laps,
      carClass,
      seed: Math.floor(this.random() * 2 ** 31),
      cars,
      bots: cars.map((_, k) => k >= players.length),
    };
    this.sim = raceFromSetup(this.rapier, this.data, setup);
    this.inputs = players.map(() => ({ queue: [], last: NO_INPUT, ack: 0, taken: false }));
    this.setup = setup;
    this.state = "loading";
    this.stateTime = 0;
    this.changed();
    for (const member of this.members) {
      member.loaded = false;
      send(member.client, {
        type: "race",
        setup,
        ...(member.seat !== undefined && { seat: member.seat }),
      });
    }
  }

  /** Tells every member the room's state, and the lobby if its list changes too. */
  private changed(list = true): void {
    const summary = this.summary();
    for (const member of this.members) {
      const room: RoomState = {
        ...summary,
        people: this.members.map((m, k) => ({
          id: m.id,
          name: m.name,
          car: m.car,
          ready: m.ready,
          host: k === 0,
          ...(m.vote && { vote: m.vote }),
        })),
        you: member.id,
      };
      send(member.client, { type: "room", room });
    }
    if (list) this.listChanged();
  }

  private broadcast(message: ArrayBuffer): void {
    for (const member of this.members) member.client.send(message);
  }
}

/** The leader's lap (1-based, at most the race's laps). */
function leaderLap(sim: RaceSim): number {
  const lap = Math.max(...sim.race.racers.map((r) => r.stats.lap));
  return Math.min(Math.max(lap, 1), sim.race.laps);
}

function send(client: RoomClient, message: ServerMessage): void {
  client.send(JSON.stringify(message));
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
