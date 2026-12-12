// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The online lobby's screens (ours; the original's multiplayer is split screen), in our menus'
 * style:
 * - the player's name, asked the first time (kept in the browser, changed in the options);
 * - the match table: "Create match", then the server's matches with their track, players and
 *   status, the focused one's host, rules and players on the card, and the server's round trip
 *   and load over the table. A match in progress is watched, and raced in the next round; one
 *   with a password asks for it;
 * - the match creation screen: its route, laps, speed class, bots, name and password, fixed once
 *   the match is made;
 * - a match's own screen: each member picks a car (the others' are skipped) and votes for the
 *   course's track (or random), and says it's ready; the host starts the race. The card follows
 *   the focus: the car's model and ratings, the track's map and the votes, or the match's rules.
 *   The players are listed under the rows. Back leaves the match, for the table.
 */

import type { NetRaceSetup, RoomSettings, RoomState, RoomSummary, SpeedClass } from "@speed-r/game";
import type * as THREE from "three";
import { menuText } from "@speed-r/formats";
import type { MenuScreen } from "./front-menu.ts";
import {
  ListScreen,
  makeCard,
  ourText,
  SettingsScreen,
  TextScreen,
  type ListItem,
  type Setting,
  type SettingsAction,
  type Strings,
} from "./menu-screens.ts";
import { OnlineClient } from "./net-race.ts";
import { carCard, RouteMap, type CarChoice } from "./single-player.ts";
import type { TrackLayout } from "@speed-r/formats";

const ROUTES = ["short", "medium", "long"] as const;
const LAPS = [1, 2, 3, 4, 5];
const CLASSES: SpeedClass[] = [1, 2, 3, 4];
/** Ours: the table shows this many rows, and scrolls through the rest. */
const LIST_ROWS = 6;
/** Where the player's name is kept. */
const NAME_KEY = "speed-r.online-name";
/** Ours: ms a refusal (a wrong password) shows over the table, in the server's line's place. */
const NOTE_MS = 4000;
/** The server's limits (lobby.ts). */
const MAX_PLAYER_NAME = 20;
const MAX_MATCH_NAME = 32;
const MAX_PASSWORD = 64;

export interface OnlineLobbyOptions {
  strings: Strings;
  cars: CarChoice[];
  loadModel: (path: string) => Promise<THREE.Object3D>;
  loadLayout: (dir: string) => Promise<TrackLayout>;
  tracks: { dir: string; name: string }[];
  /** The race server's WebSocket URL. */
  url: string;
  show(screen: MenuScreen): void;
  /** Back to the home screen. */
  home(): void;
  /** Builds and starts the race (the page's `start`); `seat` is ours, if we drive one. */
  race(setup: NetRaceSetup, seat: number | undefined): Promise<void>;
  /** Whether a race of ours is on screen. */
  racing(): boolean;
  /** The room is back in its lobby after a race: stop showing it. */
  endRace(): void;
  /** A short message for the player (an error, a lost connection). */
  notice(text: string): void;
}

/** A card whose text keeps its line breaks (lists of players). */
function listCard(art: string | HTMLElement): HTMLDivElement {
  const card = makeCard(art, "", "");
  card.querySelector<HTMLElement>(".home-card-text")!.style.whiteSpace = "pre-line";
  return card;
}

/** A match's players, under its screen's rows: a title, a row per member, and a note. */
function roster(): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "roster";
  el.innerHTML = `<div class="roster-title"></div><div class="roster-rows"></div><div class="roster-foot"></div>`;
  return el;
}

/** One member's row: their state's chip, name, "you", car and vote. */
function rosterRow(
  chip: string,
  kind: string,
  name: string,
  you: string,
  car: string,
  vote: string,
): HTMLElement {
  const row = document.createElement("div");
  row.className = `roster-row${you ? " you" : ""}`;
  for (const [cls, text] of [
    [`roster-chip ${kind}`, chip],
    ["roster-name", name],
    ["roster-you", you],
    ["roster-car", car],
    ["roster-vote", vote],
  ] as const) {
    if (!text && cls === "roster-you") continue;
    const el = document.createElement("span");
    el.className = cls;
    el.textContent = text;
    row.append(el);
  }
  return row;
}

function fillCard(card: HTMLElement, title: string, text: string): void {
  card.querySelector(".home-card-title")!.textContent = title;
  card.querySelector(".home-card-text")!.textContent = text;
}

/** The race settings' rows on the creation screen (the track is voted for in the match). */
class RaceRows {
  readonly route: Setting;
  readonly laps: Setting;
  readonly speed: Setting;
  readonly bots: Setting;

  constructor(private readonly o: OnlineLobbyOptions) {
    const ours = ourText();
    const text = (id: string) => menuText(`[ID_${id}]`, o.strings);
    const setting = (label: string, values: string[]): Setting => ({ label, values, index: 0 });
    this.route = setting(
      ours.route,
      ROUTES.map((r) => o.strings[r.toUpperCase()] ?? r),
    );
    this.laps = setting(o.strings.LAPS ?? "Laps", LAPS.map(String));
    this.speed = setting(
      ours.speedClass,
      CLASSES.map((c) => text(`SPEED_CLASS_${c}`)),
    );
    this.bots = setting(ours.bots, [ours.on, ours.off]);
  }

  get all(): Setting[] {
    return [this.route, this.laps, this.speed, this.bots];
  }

  /** The settings as chosen. */
  read(): RoomSettings {
    return {
      track: this.o.tracks[0]!.dir,
      layout: ROUTES[this.route.index] ?? "short",
      laps: LAPS[this.laps.index] ?? 1,
      carClass: CLASSES[this.speed.index] ?? 1,
      bots: this.bots.index === 0,
    };
  }
}

/** One line on a match's rules: route, laps, class and bots. */
function rules(o: OnlineLobbyOptions, s: RoomSettings): string {
  const ours = ourText();
  const route = o.strings[s.layout.toUpperCase()] ?? s.layout;
  const laps = `${s.laps} × ${o.strings.LAPS ?? "Laps"}`;
  const speed = menuText(`[ID_SPEED_CLASS_${s.carClass}]`, o.strings);
  return `${route} · ${laps} · ${speed} · ${ours.bots}: ${s.bots ? ours.on : ours.off}`;
}

/** The vote for a track drawn at random (room.ts). */
const RANDOM = "random";

export class OnlineLobby {
  readonly list: ListScreen;
  readonly createScreen: SettingsScreen;
  readonly roomScreen: SettingsScreen;
  private readonly nameScreen: TextScreen;
  private readonly matchNameScreen: TextScreen;
  private readonly passwordScreen: TextScreen;
  private readonly create: RaceRows;
  /** The match's rows: the car (its last value: left or right skips taken), the track's vote. */
  private readonly car: Setting;
  private lastCar = 0;
  private readonly course: Setting;
  private readonly carView: ReturnType<typeof carCard>;
  private readonly courseMap = new RouteMap();
  private readonly courseCard: HTMLDivElement;
  private readonly rulesCard: HTMLDivElement;
  private readonly createName: SettingsAction;
  private readonly createPassword: SettingsAction;
  private readonly readyAction: SettingsAction;
  private readonly startAction: SettingsAction;
  private readonly members: HTMLElement;
  private client?: OnlineClient;
  private rooms: RoomSummary[] = [];
  /** The creation screen's name and password as typed. */
  private matchName = "";
  private matchPassword = "";
  /** Where the name screen goes on confirm and on back. */
  private afterName: () => void = () => {};
  private afterNameBack: () => void = () => {};
  /** The password screen's match to join; null: the new match's password. */
  private passwordFor: string | null = null;
  /** The table's line: the server's round trip and load, or a refusal until `noteUntil`. */
  private serverLine = "";
  private note = "";
  private noteUntil = 0;

  constructor(private readonly o: OnlineLobbyOptions) {
    const { strings } = o;
    const ours = ourText();
    const text = (id: string) => menuText(`[ID_${id}]`, strings);

    this.list = new ListScreen({
      title: text("MULTI_PLAYER"),
      section: "player",
      rows: LIST_ROWS,
      strings,
      header: [ours.colMatch, ours.colTrack, ours.colPlayers, ours.colStatus],
      items: [],
      accept: (item) => this.choose(item.name),
      back: () => o.home(),
    });

    this.nameScreen = new TextScreen({
      title: ours.yourName,
      section: "player",
      label: ours.yourName,
      card: makeCard("person", ours.yourName, ours.YourName),
      maxLength: MAX_PLAYER_NAME,
      strings,
      accept: (value) => {
        if (!value) return;
        localStorage.setItem(NAME_KEY, value);
        if (this.client && !this.client.closed) this.client.setName(value);
        this.afterName();
      },
      back: () => this.afterNameBack(),
    });

    // The creation screen.
    this.create = new RaceRows(o);
    this.createName = {
      label: "",
      run: () => this.editMatchName(),
      card: makeCard("flags", ours.matchName, ours.MatchNameHint),
    };
    this.createPassword = {
      label: "",
      run: () => this.editPassword(null),
      card: makeCard("lock", ours.password, ours.PasswordHint),
    };
    this.createScreen = new SettingsScreen({
      title: ours.createMatch,
      section: "player",
      settings: this.create.all,
      card: makeCard("flags", ours.createMatch, ours.MatchSettings),
      actions: [
        this.createName,
        this.createPassword,
        { label: ours.create, run: () => this.createMatch() },
      ],
      strings,
      accept: () => this.createMatch(),
      back: () => this.showList(),
    });
    this.matchNameScreen = new TextScreen({
      title: ours.matchName,
      section: "player",
      label: ours.matchName,
      card: makeCard("flags", ours.matchName, ours.MatchNameHint),
      maxLength: MAX_MATCH_NAME,
      strings,
      accept: (value) => {
        this.matchName = value;
        this.showCreate();
      },
      back: () => this.showCreate(),
    });
    this.passwordScreen = new TextScreen({
      title: ours.password,
      section: "player",
      label: ours.password,
      card: makeCard("lock", ours.password, ours.EnterPassword),
      maxLength: MAX_PASSWORD,
      secret: true,
      strings,
      accept: (value) => {
        if (this.passwordFor === null) {
          this.matchPassword = value;
          this.showCreate();
        } else {
          this.client?.join(this.passwordFor, value);
          this.showList();
        }
      },
      back: () => (this.passwordFor === null ? this.showCreate() : this.showList()),
    });

    // A match's screen.
    this.carView = carCard({ strings, cars: o.cars, loadModel: o.loadModel });
    this.car = {
      label: ours.car,
      values: o.cars.map((c) => c.name),
      index: 0,
      card: this.carView.element,
    };
    this.courseCard = listCard(this.courseMap.element);
    this.course = {
      label: ours.course,
      values: [ours.random, ...o.tracks.map((t) => t.name)],
      index: 0,
      card: this.courseCard,
    };
    this.rulesCard = listCard("flags");
    this.members = roster();
    this.readyAction = {
      label: ours.ready,
      run: () => {
        const me = this.me();
        if (me) this.client?.setReady(!me.ready);
      },
    };
    this.startAction = { label: ours.start, run: () => this.client?.start() };
    this.roomScreen = new SettingsScreen({
      title: "",
      section: "player",
      settings: [this.car, this.course],
      card: this.rulesCard,
      below: this.members,
      // Back leaves the match (its prompt).
      actions: [this.readyAction, this.startAction],
      strings,
      change: () => this.changed(),
      accept: () => (this.startAction.hidden ? this.readyAction.run() : this.startAction.run()),
      back: () => this.leaveRoom(),
    });
    // The car turns only while the match's screen shows.
    const show = this.roomScreen.show.bind(this.roomScreen);
    const hide = this.roomScreen.hide.bind(this.roomScreen);
    this.roomScreen.show = () => {
      show();
      this.carView.run(true);
    };
    this.roomScreen.hide = () => {
      hide();
      this.carView.run(false);
    };
  }

  /** Every screen of the lobby, for the page to hide. */
  get screens(): MenuScreen[] {
    return [
      this.list,
      this.createScreen,
      this.roomScreen,
      this.nameScreen,
      this.matchNameScreen,
      this.passwordScreen,
    ];
  }

  /** Opens the lobby: asks the player's name the first time, connects, shows the table. */
  open(): void {
    if (!this.name) {
      this.askName(
        () => this.open(),
        () => this.o.home(),
      );
      return;
    }
    if (!this.client || this.client.closed) this.connect();
    if (this.client?.room) this.o.show(this.roomScreen);
    else this.showList();
  }

  /** The options' "online name": the name screen, then `back`. */
  editName(back: () => void): void {
    this.askName(back, back);
  }

  /** The connection while it's open (the race's snapshots and controls). */
  get connection(): OnlineClient | undefined {
    return this.client;
  }

  /** Leaves our match (and its race), back to the table. */
  leaveRoom(): void {
    if (this.client && !this.client.closed) {
      this.client.leave();
      return;
    }
    // No server to answer: leave on our own.
    if (this.o.racing()) this.o.endRace();
    this.showList();
  }

  private get name(): string {
    return localStorage.getItem(NAME_KEY) ?? "";
  }

  private askName(next: () => void, back: () => void): void {
    this.afterName = next;
    this.afterNameBack = back;
    this.nameScreen.value = this.name;
    this.o.show(this.nameScreen);
  }

  private showList(): void {
    this.o.show(this.list);
  }

  private showCreate(): void {
    const ours = ourText();
    this.createName.label = `${ours.matchName}: ${this.matchName || this.defaultMatchName()}`;
    this.createPassword.label = `${ours.password}: ${this.matchPassword ? "••••••" : ours.noPassword}`;
    this.createScreen.refresh();
    this.o.show(this.createScreen);
  }

  private defaultMatchName(): string {
    return `${this.name}'s race`.slice(0, MAX_MATCH_NAME);
  }

  private editMatchName(): void {
    this.matchNameScreen.value = this.matchName || this.defaultMatchName();
    this.o.show(this.matchNameScreen);
  }

  /** The password screen: for the new match (`room` null) or to join `room`. */
  private editPassword(room: string | null): void {
    this.passwordFor = room;
    this.passwordScreen.value = room === null ? this.matchPassword : "";
    this.o.show(this.passwordScreen);
  }

  private createMatch(): void {
    this.client?.create(
      this.matchName || this.defaultMatchName(),
      this.matchPassword,
      this.create.read(),
    );
  }

  /** A table row chosen. */
  private choose(name: string): void {
    if (name === "retry") this.connect();
    else if (name === "create") {
      this.matchName = "";
      this.matchPassword = "";
      this.showCreate();
    } else {
      const room = this.rooms.find((r) => r.id === name);
      if (!room) return;
      if (room.locked) this.editPassword(room.id);
      else this.client?.join(room.id);
    }
  }

  /** A setting changed on the match's screen: tell the server what differs from its state. */
  private changed(): void {
    const room = this.client?.room;
    const me = this.me();
    if (!room || !me) return;
    // The car's row skips the others' cars, on in the way it was moved.
    const n = this.o.cars.length;
    if (this.car.index !== this.lastCar) {
      const by = (this.car.index - this.lastCar + n) % n === 1 ? 1 : -1;
      const taken = (k: number) =>
        room.people.some((p) => p.id !== me.id && p.car === this.o.cars[k]?.id);
      for (let i = 0; i < n && taken(this.car.index); i++) {
        this.car.index = (this.car.index + by + n) % n;
      }
      this.lastCar = this.car.index;
      this.roomScreen.refresh();
    }
    const car = this.o.cars[this.car.index]?.id;
    if (car && car !== me.car) this.client!.setCar(car);
    const vote = this.course.index ? this.o.tracks[this.course.index - 1]!.dir : RANDOM;
    if (vote !== me.vote) this.client!.vote(vote);
    this.showCar(car);
    this.showCourse(room, vote);
  }

  /** The car's card. */
  private showCar(id: string | undefined): void {
    if (id) this.carView.show(id);
  }

  /** The course's card: the voted track's map on the match's route, and the votes so far. */
  private showCourse(room: RoomState, vote: string): void {
    const ours = ourText();
    const counts = new Map<string, number>();
    for (const p of room.people) if (p.vote) counts.set(p.vote, (counts.get(p.vote) ?? 0) + 1);
    const name = (v: string) =>
      v === RANDOM ? ours.random : (this.o.tracks.find((t) => t.dir === v)?.name ?? v);
    const tally = [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([v, n]) => `${name(v)}: ${n}`)
      .join(" · ");
    fillCard(this.courseCard, name(vote), `${ours.votes} — ${tally || ours.noVotes}`);
    const map = this.courseMap.element;
    map.style.visibility = vote === RANDOM ? "hidden" : "";
    if (vote !== RANDOM) {
      void this.o.loadLayout(vote).then((l) => this.courseMap.draw(l, room.settings.layout));
    }
  }

  private connect(): void {
    const ours = ourText();
    this.o.notice(ours.connecting);
    this.list.setItems([]);
    this.list.setStatus("");
    this.client = new OnlineClient(this.o.url, this.name, {
      welcome: () => this.o.notice(""),
      rooms: (rooms) => {
        this.rooms = rooms;
        this.list.setItems([this.createItem(), ...rooms.map((r) => this.roomItem(r))]);
      },
      room: (room) => this.roomChanged(room),
      race: (setup, seat) => this.o.race(setup, seat),
      pong: (rtt, load) => {
        this.serverLine = `${ours.server} · ${Math.round(rtt)} ms · ${ours.load} ${Math.round(load * 100)}%`;
        this.showStatus();
      },
      error: (message, closed) => {
        if (!closed) {
          // A refusal: over the table, or (in a match or race) the page's notice.
          this.note = message;
          this.noteUntil = performance.now() + NOTE_MS;
          this.showStatus();
          if (this.list.element.hidden) this.o.notice(message);
          return;
        }
        // Lost or never made: the lobby stays, offering to connect again. A race on screen
        // keeps going on its own copy until the player leaves it.
        this.o.notice(this.o.racing() ? message : "");
        this.rooms = [];
        this.serverLine = "";
        this.list.setStatus("");
        this.list.setItems([this.retryItem()]);
        if (!this.o.racing()) this.showList();
      },
    });
  }

  private showStatus(): void {
    const noting = performance.now() < this.noteUntil;
    this.list.setStatus(noting ? `⚠ ${this.note}` : this.serverLine);
    if (noting) setTimeout(() => this.showStatus(), this.noteUntil - performance.now() + 10);
  }

  private roomChanged(room: RoomState | null): void {
    if (!room) {
      if (this.o.racing()) this.o.endRace();
      this.showList();
      return;
    }
    this.o.notice("");
    this.showRoom(room);
    // Back in the match's lobby after a race (or just come in): its screen.
    if (!room.racing) {
      if (this.o.racing()) this.o.endRace();
      if (this.roomScreen.element.hidden) this.o.show(this.roomScreen);
    }
  }

  /** The match's screen as the server's state has it. */
  private showRoom(room: RoomState): void {
    const ours = ourText();
    const me = room.people.find((p) => p.id === room.you);
    const host = me?.host ?? false;
    this.roomScreen.setTitle(room.name);
    this.car.index = Math.max(
      0,
      this.o.cars.findIndex((c) => c.id === me?.car),
    );
    this.lastCar = this.car.index;
    const vote = me?.vote ?? RANDOM;
    this.course.index = vote === RANDOM ? 0 : this.o.tracks.findIndex((t) => t.dir === vote) + 1;
    this.readyAction.hidden = host;
    this.readyAction.label = me?.ready ? ours.notReady : ours.ready;
    this.startAction.hidden = !host;
    const carName = (id: string) => this.o.cars.find((c) => c.id === id)?.name ?? id;
    const voteName = (v?: string) =>
      !v ? "" : v === RANDOM ? ours.random : (this.o.tracks.find((t) => t.dir === v)?.name ?? v);
    const list = this.members;
    list.querySelector(".roster-title")!.textContent =
      `${ours.players} ${room.people.length}/${room.seats}`;
    list.querySelector(".roster-rows")!.replaceChildren(
      ...room.people.map((p) => {
        const [chip, kind] = p.host
          ? [`★ ${ours.host}`, "host"]
          : p.ready
            ? [`✓ ${ours.ready}`, "ready"]
            : [ours.notReady, "waiting"];
        const you = p.id === room.you ? ours.you : "";
        return rosterRow(chip, kind, p.name, you, carName(p.car), voteName(p.vote));
      }),
    );
    const free = Math.max(0, room.seats - room.people.length);
    list.querySelector(".roster-foot")!.textContent = room.settings.bots
      ? ours.botsFill.replace("{n}", String(free))
      : `${ours.bots}: ${ours.off}`;
    fillCard(
      this.rulesCard,
      ours.matchRules,
      `${rules(this.o, room.settings)}\n\n${host ? ours.hostHint : ours.waitingHost}`,
    );
    this.showCar(me?.car);
    this.showCourse(room, vote);
    this.roomScreen.refresh();
  }

  private me(): RoomState["people"][number] | undefined {
    const room = this.client?.room;
    return room?.people.find((p) => p.id === room.you);
  }

  private retryItem(): ListItem {
    const ours = ourText();
    return {
      name: "retry",
      label: ours.retry,
      card: makeCard("globe", ours.noServer, ours.NoServer),
    };
  }

  private createItem(): ListItem {
    const ours = ourText();
    const card = listCard("flags");
    fillCard(
      card,
      ours.createMatch,
      this.rooms.length ? ours.CreateMatch : `${ours.CreateMatch}\n\n${ours.noMatches}`,
    );
    return { name: "create", label: ours.createMatch, card };
  }

  private roomItem(r: RoomSummary): ListItem {
    const ours = ourText();
    const track = r.racing
      ? (this.o.tracks.find((t) => t.dir === r.settings.track)?.name ?? r.settings.track)
      : ours.voting;
    const status = r.racing ? `${ours.lap} ${r.lap ?? 1}/${r.settings.laps}` : ours.waiting;
    const card = listCard(r.locked ? "lock" : "flag");
    fillCard(
      card,
      r.name,
      [
        `${ours.hostLabel}: ${r.host}`,
        r.racing ? `${track} · ${rules(this.o, r.settings)}` : rules(this.o, r.settings),
        "",
        ...r.names.map((n) => `· ${n}`),
        ...(r.racing || r.locked ? [""] : []),
        ...(r.racing ? [ours.inProgress] : []),
        ...(r.locked ? [ours.locked] : []),
      ].join("\n"),
    );
    return {
      name: r.id,
      label: r.name,
      mark: r.locked ? "lock" : undefined,
      columns: [track, `${r.members}/${r.seats}`, status],
      card,
    };
  }
}
