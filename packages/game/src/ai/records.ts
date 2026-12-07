// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * The AI's output channels: what each behaviour's records ask of the driver's inputs
 * (`0x004f1c10`, docs/executable/ai.md#controls). Channels 4 and 6–9 are car-fu moves, named from
 * the debug strings the alliance behaviour prints; channel 5 isn't identified.
 */
export enum Channel {
  Throttle = 0,
  Steering = 1,
  Boost = 2,
  Slide = 3,
  Shunt = 4,
  Unknown5 = 5,
  HyperSpin = 6,
  Spin180 = 7,
  Spin360 = 8,
  JackJump = 9,
}

/** The number of channels: the arbitrator's slots. */
export const CHANNELS = 10;

/**
 * One wish of a behaviour (`{channel, weight, value, lock}`, 16 bytes in the original): the
 * arbitrator adds weight · value to the channel, or (lock) replaces what's there and ignores the
 * channel's later records.
 */
export interface AiRecord {
  channel: Channel;
  weight: number;
  value: number;
  lock: boolean;
}

/** A behaviour's record list, cleared at the start of each update (`0x003c8c20`). */
export class RecordList {
  readonly records: AiRecord[] = [];

  clear(): void {
    this.records.length = 0;
  }

  /** Appends a record (`0x003cbdf0`). */
  add(channel: Channel, weight: number, value: number, lock = false): void {
    this.records.push({ channel, weight, value, lock });
  }
}
