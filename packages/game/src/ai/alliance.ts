// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The alliance behaviour (`SRAllianceBehaviour`; constructor `0x003cb9f0`, loader `0x003c8c40`,
 * update `0x003c9d30`, gate `0x003cb390`; docs/executable/ai.md#alliance-allies-rivals-car-fu-player-attraction):
 * which racer to attack and with which car-fu move, the pacing towards a rival, and the player
 * attraction (the AI's only catch-up). Its moves go out on the car-fu channels (4, 6–9) and the
 * torpedo channel (5); the handling (handling/carfu.ts) carries them out.
 */

import type { AiContext, AllianceRacer } from "./context.ts";
import type { Random } from "./random.ts";
import { Channel, RecordList } from "./records.ts";
import type { AiGlobals, AllianceSettings } from "./settings.ts";

/** The behaviour's states (`+0x2c`). */
export enum AllianceState {
  /** Looking for a target. */
  Normal = 0,
  /** After a side jack jump: waiting for the roll that lets a torpedo start. */
  Torpedo = 1,
  /** After a 180 spin: full brake, until facing the target or a second has passed. */
  Brake = 2,
  /** Waiting for a 180 spin to end (also entered by a spin-out). */
  Spin = 3,
}

/** Jack jump commands (`+0x450`). */
export const JACK_FRONT = 1;
export const JACK_BACK = 2;
export const JACK_LEFT = 3;
export const JACK_RIGHT = 4;

/** Above this speed reading a car sliding the wrong way counts towards a spin-out (literal). */
export const SPIN_OUT_SPEED = 150;
/** Facing further from the track than 150° (−cos 30°, `0x005aa1e8` from `0x005ebed0`). */
const SPIN_OUT_HEADING = -Math.cos(Math.PI / 6);
/** A spin-out lasting longer than this (s) puts the behaviour in its spin state. */
const SPIN_OUT_SECONDS = 1;
/** A spin of this angle or more (a 360) doesn't hold the behaviour (`0x005ec144`). */
const FULL_TURN = 2 * Math.PI;
/** Braking after a 180 spin: the target within this many car lengths (`0x005ec2e0`)… */
const BRAKE_REACH = 1.4;
/** …and within this cosine of the nose (`0x005ec0b0`) gets a front jack jump. */
const BRAKE_FACING = 0.9;
/** Otherwise the brake ends after this long (s), or once the target is ahead along the track. */
const BRAKE_SECONDS = 1;
/** A torpedo needs this roll rate (rad/s, `0x004d8220`). */
export const TORPEDO_ROLL = 6;
/** The car's `+0x688`, set by the vehicle loader `0x004d4a10`: a human within this is a target. */
export const PLAYER_RANGE = 50;
/** Ahead or behind: within 25° of the nose or the tail (`0x005ec2e4`)… */
const AHEAD_COS = Math.cos(0.4363323);
/** …beside: within 45° of the side (`0x005ec2d8`). */
const BESIDE_COS = Math.cos(Math.PI / 4);
/** A target closer ahead than this many car lengths gets a spin or a front jack jump (`0x005ebec0`). */
const CLOSE_AHEAD = 1.3;
/** Behind: a 360 spin with this chance (`0x005ebf18`)… */
const SPIN360_CHANCE = 0.4;
/** …or when the target is more than this many car widths across (`0x005ec02c`). */
const ACROSS_WIDTHS = 1.2;
/** A negative attraction isn't applied below this speed reading (the constructor's `+0xdc`). */
export const ATTRACTION_MIN_SPEED = 80;
/** The rival pacing's value at a gap of 0 (`0x005ec66c`, `0x005ec670`: 0, no writer found). */
const PACE_AT_ZERO = 0;
/** The halved attraction between `ATTRACTION_MIN_SPEED` and `min_throttle_speed`. */
const ATTRACTION_HALF = 0.5;

/** The original's `rand()`: an integer in [0, 2³¹). */
const randInt = (random: Random) => Math.floor(random() * 2147483648);
/** ±1 from a coin (`rand() & 1`: 0 → −1). */
const side = (random: Random) => ((randInt(random) & 1) === 0 ? -1 : 1);

export class Alliance {
  readonly list = new RecordList();
  state = AllianceState.Normal;
  /** The car-fu wait (`+0x58`) and the last wait drawn (`+0x5c`). */
  wait: number;
  lastWait: number;
  /** Re-arms the wait when no attack was tried for `carfu_reset_wait` (`+0x60`). */
  resetTimer = 0;
  /** The brake's timer (`+0x64`) and the spin-out's (`+0x68`). */
  brakeTime = 0;
  spinOutTime = 0;
  /** The target (`+0x6c`), kept for the brake after a 180 spin. */
  target: unknown = null;
  /** No gate call yet this tick (`+0x70`). */
  private idle = true;

  constructor(
    readonly settings: AllianceSettings,
    readonly globals: AiGlobals,
    readonly random: Random,
  ) {
    // The constructor draws a wait from its own starting values (3 + 3 · rand); the loader then
    // zeroes it and arms it again through the gate with the file's values.
    this.lastWait = 3 + 3 * random();
    this.wait = 0;
    this.gate(1, null, false);
    this.resetTimer = settings.carfuResetWait;
  }

  /**
   * The gate (`0x003cb390`): counts the wait down (by `neutral_wait_time_multiplier` · dt for a
   * target that isn't a rival); when it runs out it draws a new one and says yes with the
   * attack's chance (`ai_vs_player_probability` or `ai_vs_ai_probability`, times
   * `neutral_carfu_probability` for a target that is neither ally nor rival), or yes outright
   * without a target.
   */
  private gate(dt: number, target: AllianceRacer | null, neutral: boolean): boolean {
    const s = this.settings;
    this.idle = false;
    this.wait -= neutral ? dt * s.neutralWaitTimeMultiplier : dt;
    if (this.wait > 0) return false;
    this.wait = this.lastWait = s.carfuWaitMinTime + s.carfuWaitLength * this.random();
    if (!target) return true;
    let p = target.human ? s.aiVsPlayerProbability : s.aiVsAiProbability;
    if (!target.ally && !target.rival) p *= s.neutralCarfuProbability;
    return this.random() <= p;
  }

  /** The spin state: held while a 180 spin runs, then back to normal (`0x003c9d30`). */
  private waitForSpin(ctx: AiContext): void {
    const a = ctx.alliance!;
    if (a.spinning && a.spinAngle < FULL_TURN) return;
    // The original draws a random number here when the car faces against the track, unused.
    if (ctx.car.forward.dot(ctx.track.direction) < 0) this.random();
    this.state = AllianceState.Normal;
  }

  update(dt: number, ctx: AiContext): void {
    const { list, settings: s, random } = this;
    const { car, track, race } = ctx;
    const a = ctx.alliance;
    list.clear();
    if (!a || !race.racing || race.clock < this.globals.raceStartControlTimer) return;
    const speed = track.slow;
    let shunt = 0;
    let jack = 0;
    let hyper = 0;
    let spin180 = 0;
    let spin360 = 0;

    switch (this.state) {
      case AllianceState.Spin:
        return this.waitForSpin(ctx);
      case AllianceState.Normal:
        if (speed > SPIN_OUT_SPEED) {
          const sliding = car.sliding && car.boostLevel !== 4;
          if (sliding && car.forward.dot(track.direction) < SPIN_OUT_HEADING) {
            this.spinOutTime += dt;
            if (this.spinOutTime > SPIN_OUT_SECONDS) {
              this.state = AllianceState.Spin;
              this.spinOutTime = 0;
            }
            return this.waitForSpin(ctx);
          }
        }
        this.spinOutTime = 0;
        break;
      case AllianceState.Torpedo:
        if (Math.abs(a.roll) >= TORPEDO_ROLL) {
          this.state = AllianceState.Normal;
          list.add(Channel.Torpedo, 1, 1);
        }
        return;
      case AllianceState.Brake: {
        list.add(Channel.Throttle, 1, -1, true);
        list.add(Channel.Steering, 1, 0, true);
        const target = a.racers.find((r) => r.id === this.target);
        if (!target) {
          // Ours: the target left the race's list; the original would still read its car.
          this.endBrake();
          return;
        }
        const d = target.position.clone().sub(car.position);
        const distance = d.length();
        const u = d.divideScalar(distance || 1);
        if (a.spinning && a.spinAngle < FULL_TURN) return;
        if (distance >= BRAKE_REACH * a.length || car.forward.dot(u) <= BRAKE_FACING) {
          if (u.dot(track.direction) > 0) return this.endBrake();
          if (this.brakeTime === 0) this.brakeTime = BRAKE_SECONDS;
          this.brakeTime -= dt;
          if (this.brakeTime < 0) this.endBrake();
          return;
        }
        this.brakeTime = 0;
        jack = JACK_FRONT;
        this.target = null;
        this.state = AllianceState.Normal;
        break;
      }
    }

    // The other racers: the nearest of all, of the rivals and of the neutrals by lap distance,
    // and the nearest human by race distance.
    let nearestAbs = Infinity;
    let nearestAhead = Infinity;
    let rival: AllianceRacer | null = null;
    let rivalDistance = Infinity;
    let neutral: AllianceRacer | null = null;
    let neutralDistance = Infinity;
    let human: AllianceRacer | null = null;
    let humanGap = Infinity;
    let humanDistance = Infinity;
    let humansFarAhead = true;
    for (const o of a.racers) {
      if (!o.racing) continue;
      const lap = Math.abs(o.lapAhead);
      if (lap < nearestAbs) {
        nearestAbs = lap;
        nearestAhead = o.lapAhead;
      }
      if (o.rival) {
        if (lap < rivalDistance) {
          rivalDistance = lap;
          rival = o;
        }
      } else if (!o.ally && lap < neutralDistance) {
        neutralDistance = lap;
        neutral = o;
      }
      if (o.human) {
        if (humansFarAhead) humansFarAhead = s.carFuEffectRange < o.raceAhead;
        if (Math.abs(o.raceAhead) < humanDistance) {
          humanGap = o.raceAhead;
          humanDistance = Math.abs(o.raceAhead);
          human = o;
        }
      }
    }

    // Car-fu is off in the air, while spinning, below `min_car_fu_speed`, with every human more
    // than 50 ahead (or none), on a jump piece, and before a jump (then the rival pacing runs).
    let blocked =
      a.airborne ||
      a.hyperspin ||
      a.spinning ||
      speed < s.minCarFuSpeed ||
      (humansFarAhead && humanGap > PLAYER_RANGE) ||
      a.jumpDistance === 0;
    if (!blocked) blocked = a.jumpDistance < s.carFuJumpDisableRange;

    // The target.
    this.idle = true;
    let target: AllianceRacer | null = rival;
    if (target && !target.human && humanGap > 0) target = null;
    if (target?.mercy) target = null;
    let notRival = false;
    if (!target || rivalDistance > s.rivalRange) {
      const range = s.carFuEffectRange;
      if (human && humanDistance < range && !human.ally) {
        target = human;
        notRival = true;
      } else if (neutralDistance < range) {
        target = neutral;
        notRival = true;
      } else if (human && range < humanGap && humanGap < PLAYER_RANGE && !human.ally) {
        target = human;
        notRival = true;
      }
      // The original's last branch here needs FLT_MAX < 50: it never runs.
    }
    if (target && human?.ally && humanDistance < s.carFuEffectRange) target = null;
    if (target?.mercy) target = null;
    this.target = target?.id ?? null;

    let paceWeight = 0;
    let pace = 0;
    if (target) {
      const d = target.position.clone().sub(car.position);
      const distance = d.length();
      const u = d.divideScalar(distance || 1);
      const signed = car.forward.dot(u) < 0 ? -distance : distance;
      const across = car.left.dot(u);
      if (blocked) {
        // Pacing towards the nearest rival: faster when the nearest racer is ahead, slower
        // when it's behind, by the rival's gap against `rival_range` (with no rival, the most).
        if (s.carFuEffectRange < rivalDistance) {
          const f = Math.min(rivalDistance / s.rivalRange, 1);
          paceWeight = 1;
          pace =
            nearestAhead > 0
              ? f * (s.rivalSpeedup - PACE_AT_ZERO) + PACE_AT_ZERO
              : f * (-s.rivalSlowdown - PACE_AT_ZERO) + PACE_AT_ZERO;
        }
      } else if (distance < s.carFuEffectRange) {
        if (this.gate(dt, target, notRival)) {
          const c = car.forward.dot(u);
          const ahead = c > AHEAD_COS;
          const behind = c < -AHEAD_COS;
          const beside = !ahead && !behind && -BESIDE_COS < c && c < BESIDE_COS;
          let pick = randInt(random) % 3;
          if (ahead && signed > 0 && signed < CLOSE_AHEAD * a.length) {
            pick = -1;
            if ((randInt(random) & 1) === 0) {
              if ((randInt(random) & 3) === 0) {
                spin180 = side(random);
                this.state = AllianceState.Brake;
              } else spin360 = side(random);
            } else jack = JACK_FRONT;
          }
          while (pick === 2 && !beside) pick = randInt(random) & 1;
          if (pick === 2) shunt = across;
          else if (pick === 1) {
            if (ahead) jack = (randInt(random) & 1) === 0 ? JACK_BACK : JACK_FRONT;
            else if (beside) jack = across > 0 ? JACK_RIGHT : JACK_LEFT;
            else if (behind) {
              if (
                random() <= SPIN360_CHANCE ||
                !target.human ||
                ACROSS_WIDTHS * a.width <= Math.abs(target.targetOffsetAhead)
              ) {
                spin360 = side(random);
              } else {
                spin180 = side(random);
                this.state = AllianceState.Brake;
              }
            }
          } else if (pick === 0) {
            if (car.boosts < a.boostsForHyperSpin) {
              if ((randInt(random) & 3) === 0) spin180 = side(random);
              else spin360 = side(random);
            } else hyper = side(random);
          }
        }
      } else {
        // Farther: a side jack jump towards a target a little ahead, which rolls the car for a
        // torpedo when there are boosts for it.
        const gap = target.raceAhead;
        if (0.5 * s.carFuEffectRange < gap && gap < PLAYER_RANGE) {
          if (
            this.gate(dt, target, notRival) &&
            s.jackJumpCornerDistance < a.cornerDistance &&
            a.boostsForTorpedo <= car.boosts
          ) {
            this.state = AllianceState.Torpedo;
            jack = target.offsetAhead > 0 ? JACK_RIGHT : JACK_LEFT;
          }
        }
      }
    }

    // No attack tried for `carfu_reset_wait`: the wait is drawn again.
    if (!this.idle) this.resetTimer = s.carfuResetWait;
    else {
      this.resetTimer -= dt;
      if (this.resetTimer <= 0) {
        this.resetTimer = s.carfuResetWait;
        this.wait = 0;
        this.gate(1, null, notRival);
      }
    }

    // The player attraction: throttle from the gap to the nearest human, outside the race's last
    // `end_of_race_disable_catchup_zone`.
    if (human && a.raceDistance < race.lapLength * race.laps - s.endOfRaceDisableCatchupZone) {
      const forward = humanGap < 0;
      let w = forward ? s.playerAttractionWeightInnerFwd : s.playerAttractionWeightInnerBeh;
      if (human === rival) w *= s.rivalCatchUpWeight;
      let scale = 1;
      if (w < 0) {
        if (speed < ATTRACTION_MIN_SPEED) scale = 0;
        else if (speed < s.minThrottleSpeed) scale = ATTRACTION_HALF;
      }
      const inner = s.playerAttractionZoneInner;
      if (humanDistance < inner) list.add(Channel.Throttle, 1, w * scale);
      else {
        const f = Math.min((humanDistance - inner) / (s.playerAttractionZoneOuter - inner), 1);
        const outer = forward ? s.playerAttractionWeightOuterFwd : s.playerAttractionWeightOuterBeh;
        list.add(Channel.Throttle, 1, (f * (outer - w) + w) * scale);
      }
    }
    if (paceWeight !== 0) list.add(Channel.Throttle, paceWeight, pace);
    if (shunt !== 0) list.add(Channel.Shunt, 1, shunt);
    if (jack !== 0) list.add(Channel.JackJump, 1, jack);
    if (hyper !== 0) list.add(Channel.HyperSpin, 1, hyper);
    if (spin180 !== 0) list.add(Channel.Spin180, 1, spin180);
    if (spin360 !== 0) list.add(Channel.Spin360, 1, spin360);
  }

  private endBrake(): void {
    this.brakeTime = 0;
    this.target = null;
    this.state = AllianceState.Spin;
  }
}

/**
 * Championship relations (ours: the original's `SRAllianceState` table, `gp-0x6960`, filled by
 * the championship's alliance requests; only read in championship mode, id 2). A racer is my
 * rival if listed, or if it isn't my ally and is a rival of one of my allies (`0x003cb550`).
 * Simplified (ours): one symmetric table (`set` writes both ways) stands for each AI's own ally
 * and rival lists (`+0x3c`, `+0x50`, copied from the global table by `0x003c96a0`) and for the
 * global matrix that `0x003ccae0` reads for the allies' rivals. The original's per-racer lists
 * need not be symmetric, and its ally test reads only the racer's own list. Unused so far:
 * nothing passes `relations` yet; rebuild it from those lists with the championship.
 */
export class AllianceTable<T = unknown> {
  private readonly table = new Map<T, Map<T, "ally" | "rival">>();

  set(a: T, b: T, relation: "ally" | "rival" | null): void {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const) {
      let row = this.table.get(x);
      if (!row) this.table.set(x, (row = new Map()));
      if (relation) row.set(y, relation);
      else row.delete(y);
    }
  }

  ally(me: T, other: T): boolean {
    return this.table.get(me)?.get(other) === "ally";
  }

  rival(me: T, other: T): boolean {
    const row = this.table.get(me);
    if (row?.get(other) === "rival") return true;
    if (this.ally(me, other)) return false;
    for (const [x, r] of row ?? [])
      if (r === "ally" && this.table.get(x)?.get(other) === "rival") return true;
    return false;
  }
}
