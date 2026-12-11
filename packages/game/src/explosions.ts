// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * When a car explodes (read, docs/executable/car-effects.md#the-explosion). Every wreck (driver
 * state 0, whatever its cause: health, scenery, falling out) takes the world's one explosion
 * (`0x004f78e0`, a pool of one) and sets it off (`0x004ca2a0`); the respawn hands it back
 * (`0x004bdd00`). It only goes off if 1.5 s have passed since the last one and its ribbon and
 * theme particles are all gone, so a second car wrecked meanwhile doesn't explode.
 */

/** Seconds between explosions (`0x004ca2a0`). */
export const EXPLOSION_INTERVAL = 1.5;

export class ExplosionSlot<Car> {
  private holder: Car | null = null;
  private last = -Infinity;

  /** The car holding the explosion, if any. */
  get car(): Car | null {
    return this.holder;
  }

  /**
   * A car was wrecked at time `now`: it takes the explosion if it's free, and the answer is
   * whether it goes off. `idle` says the last explosion's particles are all gone.
   */
  wreck(car: Car, now: number, idle = true): boolean {
    if (this.holder !== null && this.holder !== car) return false;
    this.holder = car;
    if (!idle || now < this.last + EXPLOSION_INTERVAL) return false;
    this.last = now;
    return true;
  }

  /** The car was put back: it gives the explosion back. */
  respawn(car: Car): void {
    if (this.holder === car) this.holder = null;
  }

  reset(): void {
    this.holder = null;
    this.last = -Infinity;
  }
}
