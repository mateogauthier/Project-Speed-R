// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The lobby (ours): the browsers connected to the server and its rooms. A browser in no room sees
 * the rooms' list, updated whenever it changes (and every second during races, for their laps);
 * it can create a room (and host it), with a password if it likes, or join one. An empty room
 * closes. Each player has a name it chose; `ping` measures the way to the server, and its answer
 * says how busy the server's races keep it.
 */

import {
  NET_VERSION,
  type ClientMessage,
  type DriverControls,
  type Rapier,
  type RoomSummary,
  type ServerMessage,
} from "@speed-r/game";
import type { RaceData } from "./race-data.ts";
import { RaceRoom, type Member, type RoomClient, type RoomOptions } from "./room.ts";

/** Ours: rooms the server keeps at most, the longest room name, player name and password. */
const MAX_ROOMS = 32;
const MAX_NAME = 32;
const MAX_PLAYER_NAME = 20;
const MAX_PASSWORD = 64;
/** Ours: seconds between the list's updates during races, and over which the load is measured. */
const LIST_EVERY = 1;

export class Lobby {
  private readonly people = new Map<RoomClient, Member>();
  private readonly rooms = new Map<string, RaceRoom>();
  private nextPerson = 1;
  private nextRoom = 1;
  /** The share of a core the races used over the last `LIST_EVERY` seconds. */
  private load = 0;
  private busy = 0;
  private since = 0;
  private lastList = "";

  constructor(
    private readonly rapier: Rapier,
    private readonly data: RaceData,
    private readonly options: RoomOptions,
  ) {}

  /** A browser said hello with its protocol's version and name; false if it's refused. */
  hello(client: RoomClient, version: number, name?: string): boolean {
    if (version !== NET_VERSION) {
      send(client, { type: "error", message: `protocol ${NET_VERSION} needed` });
      return false;
    }
    if (this.people.has(client)) return true;
    const id = this.nextPerson++;
    const member: Member = {
      id,
      name: playerName(name) || `Player ${id}`,
      client,
      car: this.data.cars[0]!,
      ready: false,
      loaded: false,
    };
    this.people.set(client, member);
    send(client, {
      type: "welcome",
      version: NET_VERSION,
      name: member.name,
      cars: this.data.cars,
      tracks: this.data.tracks,
    });
    send(client, { type: "rooms", rooms: this.summaries() });
    return true;
  }

  /** One of a greeted browser's messages. */
  message(client: RoomClient, message: ClientMessage): void {
    const member = this.people.get(client);
    if (!member) return;
    const room = member.room;
    switch (message.type) {
      case "ping":
        if (Number.isFinite(message.time)) {
          send(client, { type: "pong", time: message.time, load: this.load });
        }
        return;
      case "name": {
        const name = playerName(message.name);
        if (!name || name === member.name) return;
        member.name = name;
        room?.renamed();
        return;
      }
      case "create": {
        if (room) return;
        if (this.rooms.size >= MAX_ROOMS) {
          send(client, { type: "error", message: "The server has no room for another race" });
          return;
        }
        const id = String(this.nextRoom++);
        const name = text(message.name, MAX_NAME) || `${member.name}'s race`;
        const password = typeof message.password === "string" ? message.password : "";
        const created = new RaceRoom(
          this.rapier,
          this.data,
          id,
          name,
          this.options,
          () => this.roomsChanged(),
          password.slice(0, MAX_PASSWORD),
          typeof message.settings === "object" && message.settings ? message.settings : {},
        );
        this.rooms.set(id, created);
        created.add(member);
        return;
      }
      case "join": {
        const target = this.rooms.get(message.room);
        if (room || !target) return;
        if (!target.admits(message.password)) {
          send(client, { type: "error", message: "Wrong password" });
          return;
        }
        target.add(member);
        return;
      }
      case "leave":
        if (room) this.leaveRoom(member, room);
        return;
      case "car":
        if (this.data.cars.includes(message.car)) room?.setCar(member, message.car);
        return;
      case "ready":
        room?.setReady(member, Boolean(message.ready));
        return;
      case "vote":
        if (typeof message.track === "string") room?.setVote(member, message.track);
        return;
      case "start":
        room?.start(member);
        return;
      case "loaded":
        room?.loaded(member);
        return;
    }
  }

  /** A player's controls for its step `tick`. */
  controls(client: RoomClient, tick: number, controls: DriverControls): void {
    const member = this.people.get(client);
    member?.room?.controls(member, tick, controls);
  }

  /** The browser went away. */
  disconnect(client: RoomClient): void {
    const member = this.people.get(client);
    if (!member) return;
    this.people.delete(client);
    if (member.room) this.leaveRoom(member, member.room, false);
  }

  /** Runs every room's race; call often (the server's timer). */
  update(seconds: number): void {
    const start = performance.now();
    for (const room of this.rooms.values()) room.update(seconds);
    this.busy += (performance.now() - start) / 1000;
    this.since += seconds;
    if (this.since < LIST_EVERY) return;
    this.load = this.busy / this.since;
    this.busy = 0;
    this.since = 0;
    // The races' laps move on: the list, if it changed.
    if ([...this.rooms.values()].some((r) => r.summary().racing)) this.roomsChanged();
  }

  close(): void {
    for (const room of this.rooms.values()) room.close();
    this.rooms.clear();
  }

  private leaveRoom(member: Member, room: RaceRoom, tell = true): void {
    room.remove(member);
    if (!room.size) {
      room.close();
      this.rooms.delete(room.id);
      this.roomsChanged();
    }
    if (tell) {
      send(member.client, { type: "room", room: null });
      send(member.client, { type: "rooms", rooms: this.summaries() });
    }
  }

  private summaries(): RoomSummary[] {
    return [...this.rooms.values()].map((r) => r.summary());
  }

  /** The list changed (if it did): sent to everyone in no room. */
  private roomsChanged(): void {
    const message: ServerMessage = { type: "rooms", rooms: this.summaries() };
    const json = JSON.stringify(message);
    if (json === this.lastList) return;
    this.lastList = json;
    for (const person of this.people.values()) if (!person.room) person.client.send(json);
  }
}

/** A name or title as given, trimmed, without control characters, at most `max` long. */
function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const playerName = (value: unknown) => text(value, MAX_PLAYER_NAME);

function send(client: RoomClient, message: ServerMessage): void {
  client.send(JSON.stringify(message));
}
