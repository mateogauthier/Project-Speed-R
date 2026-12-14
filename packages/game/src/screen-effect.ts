// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The player car's effects on the screen filter (docs/executable/post-effects.md#the-cars-effects):
 * the part of the car's effect object (made by `0x004e32f0`, updated by `0x004e38f0`) that follows
 * the boost, the zone, the speed and the guided jumps, and what it adds to the track's filter
 * settings each frame (`0x004e3560`). A boost eases a "boost effect" towards 0.1, 0.25, 0.5 or 1
 * by its level; it brings in grading rows 8 to 15 (two random ones, cross-fading, in the zone; row
 * 9 otherwise), raises the tint, the glow and the trails, and blurs the view. The filter itself
 * (engine `PostEffects`) draws the zone's emblem and lowers the glow's share from the same numbers.
 *
 * The Wii's version (`platform: "wii"`, read from the Wii executable: `0x80166208`, `0x80167220`)
 * differs in its numbers and rows: a rise of 0.4 to 1 by level, no random rows (its grading
 * texture's row 1 is the boost's, blended over the track's row by the boost effect), no trails or
 * emblem, a smaller blur and glow; the filter blends the rows one over another (engine
 * `PostEffects`, `wii`).
 *
 * Not done: the tunnel's effects (`+0x64`…`+0x6c`, brightness and contrast), the impact flash
 * (`+0x4`…`+0x24`), the light rays (`+0x70`, `+0xbc`…`+0x13c`), the extra warm tint
 * (`0x004f84d0`), and the pre-capture's share (ours has no pre-capture).
 */

import type { PostSettings } from "@speed-r/formats";

/** One row of the grading texture and its weight in the palette (as the engine's `GradingRow`). */
export interface ScreenEffectRow {
  row: number;
  weight: number;
}

/** What the effect reads from the player's car each update. */
export interface ScreenEffectInput {
  /** The boost level (`+0x41c`), 0 to 4. */
  boostLevel: number;
  /** The speed-up's second timer (`+0x528`) is running. */
  speedupFlash: boolean;
  /** In a guided jump (`car+0x494`). */
  jumping: boolean;
  /** Speed (`+0x15c`) and the car's top speed (`+0x590`), in the same units. */
  speed: number;
  maxSpeed: number;
  /** Zones started (`+0x420`). */
  zones: number;
}

/** Which version of the effect: the PS2's (default) or the Wii's. */
export type ScreenEffectPlatform = "ps2" | "wii";

/** The numbers that differ between the PS2 and the Wii. */
interface PlatformNumbers {
  /** The rise a new level starts with, by level 1 to 4. */
  rise: readonly number[];
  /** How fast the rise fades, a second. */
  riseFade: number;
  /** The zone flash: its start, its fades (a second) on entering and leaving, its brightness cap. */
  zoneFlash: number;
  zoneInFade: number;
  zoneOutFade: number;
  liftMax: number;
  /** What the effects add to the blur's offset (by rise, by boost) and its strength's cap. */
  blurSizePerRise: number;
  blurSizePerBoost: number;
  blurAlphaMax: number;
  bloomPerBoost: number;
  /** The boost also raises the trails, brings in the zone's random rows and the emblem. */
  trails: boolean;
}

/** The PS2's (`0x004e38f0`, `0x004e3560`; level 1's rise is `0x005ebf40`). */
const PS2: PlatformNumbers = {
  rise: [0.7, 1, 1, 1],
  riseFade: 4,
  zoneFlash: 1,
  zoneInFade: 0.8,
  zoneOutFade: 3,
  liftMax: 1,
  blurSizePerRise: 3,
  blurSizePerBoost: 8,
  blurAlphaMax: 0.75,
  bloomPerBoost: 0.45,
  trails: true,
};

/** The Wii's (`0x80166208`, `0x80167220`; small-data constants read from the Wii executable). */
const WII: PlatformNumbers = {
  rise: [0.4, 0.6, 0.8, 1],
  riseFade: 2,
  zoneFlash: 0.6,
  zoneInFade: 0.8,
  zoneOutFade: 1.5,
  liftMax: 0.3,
  blurSizePerRise: 4,
  blurSizePerBoost: 1.5,
  blurAlphaMax: 0.65,
  bloomPerBoost: 0.15,
  trails: false,
};

/** The Wii's rows after the track's: 1 by the boost effect, 2 by the rise, 3 by the jump. */
const WII_BOOST_ROW = 1;
const WII_RISE_ROW = 2;
const WII_JUMP_ROW = 3;

/** The boost effect each level aims for (`0x004e38f0`; level 1 is `0x005ebe3c`). */
const BOOST_TARGETS = [0, 0.1, 0.25, 0.5, 1];
/** How fast the boost effect eases up and down, a share of the gap a second (`0x005ec028`, `0x005ec024`). */
const BOOST_UP = 1.8;
const BOOST_DOWN = 0.3;
/** The speed effect: twice the share of the top speed, eased up at 2 and down at 4 a second. */
const SPEED_UP = 2;
const SPEED_DOWN = 4;
/** The jump effect aims for 0.8 (`0x005ebf60`) in a guided jump, eased up at 1.2 (`0x005ec02c`) and down at 3. */
const JUMP_TARGET = 0.8;
const JUMP_UP = 1.2;
const JUMP_DOWN = 3;
/** The zone's two rows cross-fade on cycles of these speeds, in radians a second (`0x005ec030`, `0x005ec034`). */
const ROW_SPEEDS = [0.62832, 0.64721] as const;
/** Each cycle's weight is 0.5 − 0.495 · cos(phase) (`0x005ec038`), so a row is changed when its weight is near 0. */
const ROW_SWING = 0.495;
/** The rows the zone picks from, and the one a boost uses outside it. */
const FIRST_ZONE_ROW = 8;
const ZONE_ROWS = 8;
const BOOST_ROW = 9;

/** What `0x004e3560` adds, per effect (`gp` constants read from the executable). */
const TINT_PER_BOOST = 0.75;
const TINT_PER_JUMP = 0.6;
/** The speed effect blurs above this (`0x005ebf60`). */
const BLUR_SPEED_FROM = 0.8;
const BLACK_POINT_PER_BOOST = -0.25;
const TRAILS_FADE_PER_BOOST = -0.02;
const TRAILS_GATHER_PER_BOOST = 0.3;
const TRAILS_PER_BOOST = 0.5;

// The filter's own use of the boost effect (`0x0050a020`).
/** The emblem shows once the boost effect passes this (`0x005ebe3c`)… */
export const EMBLEM_FROM_BOOST = 0.1;
/** …at this strength (`0x005ebf74`) times the boost effect, the zones (up to 5) over 5 and a pulse. */
const EMBLEM_STRENGTH = 0.15;
const EMBLEM_ZONES = 5;
/** The pulse: (sin(2 · clock) + 1) / 2. */
const EMBLEM_PULSE_RATE = 2;
/** It's drawn only above this strength (`0x005ec118`). */
const EMBLEM_MIN = 0.01;

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);

/** Eases `x` towards `target`, a share `up` or `down` of the gap a second, without passing it. */
function ease(x: number, target: number, dt: number, up: number, down: number): number {
  if (x < target) return Math.min(x + up * dt * (target - x), target);
  return Math.max(x - down * dt * (x - target), target);
}

/** The player car's screen effect (`0x004e38f0`'s boost, zone, speed and jump parts). */
export class CarScreenEffect {
  /** The level last update (`+0x44`): the boost level, or 1 while a speed-up's timer runs. */
  level = 0;
  /** The boost effect's aim (`+0x48`) and value (`+0x4c`). */
  boostTarget = 0;
  boost = 0;
  /** A new level's rise (`+0x50`). */
  rise = 0;
  /** The flash on entering or leaving the zone (`+0x30`), on while `zoneFlashOn` (`+0x34`). */
  zoneFlash = 0;
  zoneFlashOn = false;
  private zoneFlashFade = 0;
  /** Speed (`+0x5c`) and jump (`+0x60`) effects. */
  speed = 0;
  jump = 0;
  /** The zone's two rows (`+0x8c`, `+0x90`) and their cycles (`+0x84`, `+0x88`). */
  readonly zoneRows: [number, number];
  readonly phases: [number, number];
  /** The car is in the zone (boost level 4) this update. */
  inZone = false;
  zones = 0;

  private readonly numbers: PlatformNumbers;

  constructor(
    private readonly random: () => number = Math.random,
    readonly platform: ScreenEffectPlatform = "ps2",
  ) {
    this.numbers = platform === "wii" ? WII : PS2;
    this.phases = [random(), random()];
    this.zoneRows = [this.pickRow(), this.pickRow()];
  }

  /** One update, `dt` seconds after the last. */
  update(dt: number, input: ScreenEffectInput): void {
    const before = this.level;
    const level = input.boostLevel === 0 && input.speedupFlash ? 1 : input.boostLevel;
    this.level = level;
    this.inZone = input.boostLevel === 4;
    this.zones = input.zones;
    if (level < 1) {
      this.boostTarget = 0;
    } else if (level > before) {
      this.boostTarget = BOOST_TARGETS[Math.min(level, 4)]!;
      this.rise = this.numbers.rise[Math.min(level, 4) - 1]!;
    }
    if (level !== before) {
      if (this.inZone) this.startZoneFlash(this.numbers.zoneInFade);
      else if (before === 4) this.startZoneFlash(this.numbers.zoneOutFade);
    }
    if (this.zoneFlashOn) this.zoneFlash = Math.max(0, this.zoneFlash - this.zoneFlashFade * dt);
    this.boost = clamp(ease(this.boost, this.boostTarget, dt, BOOST_UP, BOOST_DOWN), 0, 1);
    this.rise = clamp(this.rise - this.numbers.riseFade * dt, 0, 1);
    const speed = clamp((input.speed * 2) / input.maxSpeed, 0, 1);
    this.speed = ease(this.speed, Number.isFinite(speed) ? speed : 0, dt, SPEED_UP, SPEED_DOWN);
    this.jump = ease(this.jump, input.jumping ? JUMP_TARGET : 0, dt, JUMP_UP, JUMP_DOWN);
    for (const k of [0, 1] as const) {
      this.phases[k] += ROW_SPEEDS[k] * dt;
      while (this.phases[k] >= 2 * Math.PI) {
        this.phases[k] -= 2 * Math.PI;
        // A new row, not the other one's.
        do this.zoneRows[k] = this.pickRow();
        while (this.zoneRows[k] === this.zoneRows[1 - k]);
      }
    }
  }

  /**
   * The palette's rows for the track's `gradientRow` (`0x004e38f0`'s five): the track's row
   * (weighted by 1 − the boost effect in the zone), rows 1 and 2 by the rise and jump effects, and
   * two zone rows cross-fading in the zone (row 9 twice outside it), weighted by the boost effect.
   */
  rows(gradientRow: number): ScreenEffectRow[] {
    const b = this.boost;
    if (this.platform === "wii") {
      // Blended one over another in this order by the filter (`0x80111bc8`).
      return [
        { row: gradientRow, weight: 1 },
        { row: WII_BOOST_ROW, weight: b },
        { row: WII_RISE_ROW, weight: this.rise },
        { row: WII_JUMP_ROW, weight: this.jump },
      ].filter((r, i) => i === 0 || r.weight !== 0);
    }
    const rows: ScreenEffectRow[] = [
      { row: gradientRow, weight: this.inZone ? 1 - b : 1 },
      { row: 1, weight: this.rise },
      { row: 2, weight: this.jump },
    ];
    if (this.inZone) {
      const [a, c] = this.phases.map((p) => 0.5 - ROW_SWING * Math.cos(p)) as [number, number];
      rows.push({ row: this.zoneRows[0], weight: (a / (a + c)) * b });
      rows.push({ row: this.zoneRows[1], weight: (c / (a + c)) * b });
    } else {
      rows.push({ row: BOOST_ROW, weight: b }, { row: BOOST_ROW, weight: b });
    }
    return rows.filter((r) => r.weight !== 0);
  }

  /**
   * The track's settings with the effects added (`0x004e3560`). `grading`: the track has its
   * grading texture (the tint is raised only then). The filter clamps the result.
   */
  apply(s: PostSettings, grading: boolean): PostSettings {
    const b = this.boost;
    const rise = this.rise;
    const n = this.numbers;
    const lift = Math.min(this.zoneFlash, n.liftMax);
    const trails = n.trails ? 1 : 0;
    const blurAlpha = s.blurAlpha + rise + b + Math.max(this.speed - BLUR_SPEED_FROM, 0);
    return {
      ...s,
      gradientAlpha: grading
        ? s.gradientAlpha + rise + TINT_PER_BOOST * b + TINT_PER_JUMP * this.jump
        : s.gradientAlpha,
      // The fourth (unused) part gets 1.
      brightness: [
        s.brightness[0] + lift,
        s.brightness[1] + lift,
        s.brightness[2] + lift,
        s.brightness[3] + 1,
      ],
      blurSize: s.blurSize + n.blurSizePerRise * rise + n.blurSizePerBoost * b,
      blurAlpha: clamp(blurAlpha, 0, n.blurAlphaMax),
      bloomBlackPoint: s.bloomBlackPoint + BLACK_POINT_PER_BOOST * b,
      bloomAlpha: s.bloomAlpha + n.bloomPerBoost * b,
      persistenceBlackPoint: s.persistenceBlackPoint + trails * TRAILS_FADE_PER_BOOST * b,
      persistenceAccumulate:
        s.persistenceAccumulate + trails * (TRAILS_GATHER_PER_BOOST * b + rise),
      persistenceAlpha: s.persistenceAlpha + trails * (TRAILS_PER_BOOST * b + rise),
    };
  }

  /** The boost effect as the filter uses it to lower the glow's share (the Wii's doesn't). */
  get filterBoost(): number {
    return this.numbers.trails ? this.boost : 0;
  }

  /**
   * The emblem's strength at `clock` seconds (`0x0050a020`): with the boost effect above 0.1,
   * 0.15 × the boost effect × min(zones, 5) / 5 × (sin(2 · clock) + 1) / 2; 0 under 0.01.
   */
  emblem(clock: number): number {
    if (!this.numbers.trails || !(this.boost > EMBLEM_FROM_BOOST)) return 0;
    const zones = Math.min(this.zones, EMBLEM_ZONES) / EMBLEM_ZONES;
    const pulse = (Math.sin(EMBLEM_PULSE_RATE * clock) + 1) / 2;
    const strength = this.boost * EMBLEM_STRENGTH * zones * pulse;
    return strength > EMBLEM_MIN ? strength : 0;
  }

  private startZoneFlash(fade: number): void {
    this.zoneFlash = this.numbers.zoneFlash;
    this.zoneFlashOn = true;
    this.zoneFlashFade = fade;
  }

  private pickRow(): number {
    return FIRST_ZONE_ROW + Math.min(ZONE_ROWS - 1, Math.floor(this.random() * ZONE_ROWS));
  }
}
