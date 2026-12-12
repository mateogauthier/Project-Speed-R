// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The lobby (ours): the browsers connected to the server and its rooms. A browser in no room sees
 * the rooms' list, updated whenever it changes; it can create a room (and host it) or join one.
 * An empty room closes.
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

/** Ours: rooms the server keeps at most, and the longest room name. */
const MAX_ROOMS = 32;
const MAX_NAME = 32;

export class Lobby {
  private readonly people = new Map<RoomClient, Member>();
  private readonly rooms = new Map<string, RaceRoom>();
  private nextPerson = 1;
  private nextRoom = 1;

  constructor(
    private readonly rapier: Rapier,
    private readonly data: RaceData,
    private readonly options: RoomOptions,
  ) {}

  /** A browser said hello with its protocol's version; false if it's refused. */
  hello(client: RoomClient, version: number): boolean {
    if (version !== NET_VERSION) {
      send(client, { type: "error", message: `protocol ${NET_VERSION} needed` });
      return false;
    }
    if (this.people.has(client)) return true;
    const id = this.nextPerson++;
    const member: Member = {
      id,
      name: `Player ${id}`,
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
      case "create": {
        if (room) return;
        if (this.rooms.size >= MAX_ROOMS) {
          send(client, { type: "error", message: "The server has no room for another race" });
          return;
        }
        const id = String(this.nextRoom++);
        const name = (message.name ?? "").trim().slice(0, MAX_NAME) || `${member.name}'s race`;
        const created = new RaceRoom(this.rapier, this.data, id, name, this.options, () =>
          this.roomsChanged(),
        );
        this.rooms.set(id, created);
        created.add(member);
        return;
      }
      case "join":
        if (!room) this.rooms.get(message.room)?.add(member);
        return;
      case "leave":
        if (room) this.leaveRoom(member, room);
        return;
      case "car":
        if (this.data.cars.includes(message.car)) room?.setCar(member, message.car);
        return;
      case "ready":
        room?.setReady(member, Boolean(message.ready));
        return;
      case "settings":
        room?.setSettings(member, message.settings);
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
    for (const room of this.rooms.values()) room.update(seconds);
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

  /** The list changed: sent to everyone in no room. */
  private roomsChanged(): void {
    const message: ServerMessage = { type: "rooms", rooms: this.summaries() };
    for (const person of this.people.values()) if (!person.room) send(person.client, message);
  }
}

function send(client: RoomClient, message: ServerMessage): void {
  client.send(JSON.stringify(message));
}
