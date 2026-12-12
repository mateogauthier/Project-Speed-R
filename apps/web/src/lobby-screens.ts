// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The online lobby's screens (ours; the original's multiplayer is split screen): the server's
 * rooms with "Create race" first, and a room's own screen, in our menus' style. In a room each
 * member picks a car and says it's ready; the host also picks the track, route, laps and speed
 * class, and starts the race. The card lists the members. Back leaves the room, for the list.
 */

import type { NetRaceSetup, RoomSettings, RoomState, RoomSummary, SpeedClass } from "@speed-r/game";
import { menuText } from "@speed-r/formats";
import type { MenuScreen } from "./front-menu.ts";
import {
  ListScreen,
  makeCard,
  ourText,
  SettingsScreen,
  type ListItem,
  type Setting,
  type SettingsAction,
  type Strings,
} from "./menu-screens.ts";
import { OnlineClient } from "./net-race.ts";

const ROUTES = ["short", "medium", "long"] as const;
const LAPS = [1, 2, 3, 4, 5];
const CLASSES: SpeedClass[] = [1, 2, 3, 4];
/** Ours: the list shows this many rows, and scrolls through the rest. */
const LIST_ROWS = 6;

export interface OnlineLobbyOptions {
  strings: Strings;
  cars: { id: string; name: string }[];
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

/** A room's screen: our car and readiness, the host's race settings, the members. */
class RoomScreen extends SettingsScreen {
  constructor(
    private readonly lobby: OnlineLobby,
    readonly car: Setting,
    readonly track: Setting,
    readonly route: Setting,
    readonly laps: Setting,
    readonly speed: Setting,
    readonly readyAction: SettingsAction,
    readonly startAction: SettingsAction,
    readonly members: HTMLElement,
    strings: Strings,
  ) {
    super({
      title: "",
      section: "player",
      settings: [car, track, route, laps, speed],
      card: members,
      // Back leaves the room (its prompt).
      actions: [readyAction, startAction],
      strings,
      change: () => lobby.changed(),
      accept: () => (startAction.hidden ? readyAction.run() : startAction.run()),
      back: () => lobby.leaveRoom(),
    });
  }

  title(text: string): void {
    this.setTitle(text);
  }
}

export class OnlineLobby {
  readonly list: ListScreen;
  readonly roomScreen: RoomScreen;
  private client?: OnlineClient;
  private rooms: RoomSummary[] = [];
  private seats = 20;

  constructor(private readonly o: OnlineLobbyOptions) {
    const { strings } = o;
    const ours = ourText();
    const text = (id: string) => menuText(`[ID_${id}]`, strings);
    this.list = new ListScreen({
      title: text("MULTI_PLAYER"),
      section: "player",
      rows: LIST_ROWS,
      strings,
      items: [],
      accept: (item) => {
        if (item.name === "retry") this.connect();
        else if (item.name === "create") this.client?.create();
        else this.client?.join(item.name);
      },
      back: () => o.home(),
    });
    const setting = (label: string, values: string[]): Setting => ({ label, values, index: 0 });
    const card = makeCard("flags", "", "");
    card.querySelector<HTMLElement>(".home-card-text")!.style.whiteSpace = "pre-line";
    const ready: SettingsAction = {
      label: ours.ready,
      run: () => {
        const me = this.me();
        if (me) this.client?.setReady(!me.ready);
      },
    };
    const start: SettingsAction = { label: ours.start, run: () => this.client?.start() };
    this.roomScreen = new RoomScreen(
      this,
      setting(
        ours.car,
        o.cars.map((c) => c.name),
      ),
      setting(
        ours.trackLabel,
        o.tracks.map((t) => t.name),
      ),
      setting(
        ours.route,
        ROUTES.map((r) => strings[r.toUpperCase()] ?? r),
      ),
      setting(strings.LAPS ?? "Laps", LAPS.map(String)),
      setting(
        ours.speedClass,
        CLASSES.map((c) => text(`SPEED_CLASS_${c}`)),
      ),
      ready,
      start,
      card,
      strings,
    );
  }

  /** Opens the lobby: connects if we aren't, and shows the rooms (or our room). */
  open(): void {
    if (!this.client || this.client.closed) this.connect();
    this.o.show(this.client?.room ? this.roomScreen : this.list);
  }

  /** The connection while it's open (the race's snapshots and controls). */
  get connection(): OnlineClient | undefined {
    return this.client;
  }

  /** Leaves our room (and its race), back to the rooms. */
  leaveRoom(): void {
    if (this.client && !this.client.closed) {
      this.client.leave();
      return;
    }
    // No server to answer: leave on our own.
    if (this.o.racing()) this.o.endRace();
    this.o.show(this.list);
  }

  /** A setting changed on the room screen: tell the server what differs from its state. */
  changed(): void {
    const room = this.client?.room;
    const me = this.me();
    if (!room || !me) return;
    const s = this.roomScreen;
    const car = this.o.cars[s.car.index]?.id;
    if (car && car !== me.car) this.client!.setCar(car);
    if (!this.isHost()) return;
    const want: RoomSettings = {
      track: this.o.tracks[s.track.index]?.dir ?? room.settings.track,
      layout: ROUTES[s.route.index] ?? room.settings.layout,
      laps: LAPS[s.laps.index] ?? room.settings.laps,
      carClass: CLASSES[s.speed.index] ?? room.settings.carClass,
    };
    const differs = (Object.keys(want) as (keyof RoomSettings)[]).some(
      (k) => want[k] !== room.settings[k],
    );
    if (differs) this.client!.setSettings(want);
  }

  private connect(): void {
    const ours = ourText();
    this.o.notice(ours.connecting);
    this.list.setItems([]);
    this.client = new OnlineClient(this.o.url, {
      welcome: () => this.o.notice(""),
      rooms: (rooms) => {
        this.rooms = rooms;
        this.seats = rooms[0]?.seats ?? this.seats;
        this.list.setItems([this.createItem(), ...rooms.map((r) => this.roomItem(r))]);
      },
      room: (room) => this.roomChanged(room),
      race: (setup, seat) => this.o.race(setup, seat),
      error: (message, closed) => {
        if (!closed) {
          this.o.notice(message);
          return;
        }
        // Lost or never made: the lobby stays, offering to connect again. A race on screen
        // keeps going on its own copy until the player leaves it.
        this.o.notice(this.o.racing() ? message : "");
        this.rooms = [];
        this.list.setItems([this.retryItem()]);
        if (!this.o.racing()) this.o.show(this.list);
      },
    });
  }

  private roomChanged(room: RoomState | null): void {
    if (!room) {
      if (this.o.racing()) this.o.endRace();
      this.o.show(this.list);
      return;
    }
    this.seats = room.seats;
    this.showRoom(room);
    // Back in the room's lobby after a race (or just come in): its screen.
    if (!room.racing) {
      if (this.o.racing()) this.o.endRace();
      if (this.roomScreen.element.hidden) this.o.show(this.roomScreen);
    }
  }

  /** The room screen as the server's state has it. */
  private showRoom(room: RoomState): void {
    const ours = ourText();
    const s = this.roomScreen;
    const me = room.people.find((p) => p.id === room.you);
    const host = me?.host ?? false;
    s.title(room.name);
    s.car.index = Math.max(
      0,
      this.o.cars.findIndex((c) => c.id === me?.car),
    );
    s.track.index = Math.max(
      0,
      this.o.tracks.findIndex((t) => t.dir === room.settings.track),
    );
    s.route.index = Math.max(0, ROUTES.indexOf(room.settings.layout as (typeof ROUTES)[number]));
    s.laps.index = Math.max(0, LAPS.indexOf(room.settings.laps));
    s.speed.index = Math.max(0, CLASSES.indexOf(room.settings.carClass));
    for (const setting of [s.track, s.route, s.laps, s.speed]) setting.hidden = !host;
    s.readyAction.hidden = host;
    s.readyAction.label = me?.ready ? ours.notReady : ours.ready;
    s.startAction.hidden = !host;
    const carName = (id: string) => this.o.cars.find((c) => c.id === id)?.name ?? id;
    const lines = room.people.map((p) => {
      const tags = [p.host ? ours.host : "", p.id === room.you ? ours.you : ""].filter(Boolean);
      const mark = p.host ? "★" : p.ready ? "✓" : "·";
      return `${mark} ${p.name}${tags.length ? ` (${tags.join(", ")})` : ""} · ${carName(p.car)}`;
    });
    const track = this.o.tracks.find((t) => t.dir === room.settings.track)?.name ?? "";
    s.members.querySelector(".home-card-title")!.textContent =
      `${ours.players} ${room.people.length}/${room.seats} · ${track}`;
    s.members.querySelector(".home-card-text")!.textContent = [
      ...lines,
      "",
      host ? ours.hostHint : ours.waitingHost,
    ].join("\n");
    s.refresh();
  }

  private me(): RoomState["people"][number] | undefined {
    const room = this.client?.room;
    return room?.people.find((p) => p.id === room.you);
  }

  private isHost(): boolean {
    return this.me()?.host ?? false;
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
    return {
      name: "create",
      label: ours.createRace,
      card: makeCard("flags", ours.createRace, ours.CreateRace),
    };
  }

  private roomItem(r: RoomSummary): ListItem {
    const ours = ourText();
    const track = this.o.tracks.find((t) => t.dir === r.settings.track)?.name ?? r.settings.track;
    const route = this.o.strings[r.settings.layout.toUpperCase()] ?? r.settings.layout;
    return {
      name: r.id,
      label: r.name,
      detail: r.racing ? ours.racingNow : `${r.members}/${r.seats}`,
      card: makeCard("flag", r.name, `${track} · ${route} · ${ours.JoinRace}`),
    };
  }
}
