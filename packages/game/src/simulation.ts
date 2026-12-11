// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type RAPIER from "@dimforge/rapier3d-compat";
import type { ObstacleBreak, TrackObstacles } from "./obstacles.ts";
import type { DriverControls, Vehicle, VehicleControls } from "./vehicle.ts";

/** Physics rate. Fixed, so results don't depend on the display's frame rate. */
export const STEP = 1 / 60;
/** At most this many steps per frame, so a stalled tab doesn't spiral. */
const MAX_STEPS = 5;

/** Advances the world in fixed steps; returns the leftover fraction of a step (for interpolation). */
export class Simulation {
  private accumulator = 0;
  /** The obstacles broken since the caller last took them (`takeBreaks`). */
  private breaks: ObstacleBreak[] = [];

  constructor(
    readonly world: RAPIER.World,
    readonly vehicles: Vehicle[],
    readonly obstacles?: TrackObstacles,
  ) {
    world.timestep = STEP;
    for (const v of vehicles) v.peers = vehicles;
    obstacles?.setCars(vehicles);
  }

  /** The obstacles broken since the last call. */
  takeBreaks(): ObstacleBreak[] {
    const out = this.breaks;
    this.breaks = [];
    return out;
  }

  /**
   * Runs as many fixed steps as `frameSeconds` covers, calling `afterStep` after each (race
   * logic, say, so it advances in step with the physics).
   */
  advance(
    frameSeconds: number,
    controls: (vehicle: Vehicle) => VehicleControls | DriverControls,
    afterStep?: () => void,
  ): number {
    this.accumulator = Math.min(this.accumulator + frameSeconds, STEP * MAX_STEPS);
    while (this.accumulator >= STEP) {
      this.step(controls);
      afterStep?.();
      this.accumulator -= STEP;
    }
    return this.accumulator / STEP;
  }

  step(controls: (vehicle: Vehicle) => VehicleControls | DriverControls): void {
    for (const v of this.vehicles) v.update(STEP, controls(v));
    this.world.step(this.obstacles?.events, this.obstacles?.hooks);
    if (this.obstacles) this.breaks.push(...this.obstacles.resolve());
    for (const v of this.vehicles) v.afterStep();
  }
}
