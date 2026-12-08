// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's engine and gearbox (docs/executable/vehicle-handling.md, "Engine and gears").
 * The gear only moves the engine speed along the torque curve: it doesn't multiply the force.
 */

import type { EngineSettings } from "./settings.ts";

export interface EngineState {
  /** A stopped engine gives no torque and resists by `deadEngineResistance`. */
  running: boolean;
  /** In gear; false is neutral, where the throttle only revs the engine. */
  engaged: boolean;
  /** Current gear, from 0. */
  gear: number;
  rpm: number;
  /** Seconds left of the gear change in progress, during which the engine gives no force. */
  shiftTime: number;
  shifting: boolean;
}

/** Below this engine speed the torque is a fixed share of the maximum (constants `0x005eca40`, `0x005eca44`). */
const LOW_RPM = 2500;
const LOW_RPM_TORQUE = 0.8;
/** Torque past the maximum engine speed (a literal in `0x004c51d0`). */
const OVER_REV_TORQUE = 1000;

export function createEngine(): EngineState {
  return { running: true, engaged: true, gear: 0, rpm: 0, shiftTime: 0, shifting: false };
}

/**
 * Sets the engine speed for this tick (`0x004c50f0`). In gear it follows the car's speed; in
 * neutral or during a gear change it falls, and in neutral the throttle raises it.
 */
export function updateEngineSpeed(
  engine: EngineState,
  e: EngineSettings,
  dt: number,
  speed: number,
  throttle: number,
): void {
  if (engine.engaged && !engine.shifting) {
    engine.rpm = (e.optimalRpm * e.gearRatios[engine.gear]! * speed) / e.maxSpeed;
  } else {
    engine.rpm -= e.revLossPerSec * dt;
    if (!engine.shifting) {
      engine.rpm = Math.min(engine.rpm + 2 * e.revLossPerSec * throttle * dt, e.maxRpm);
    }
  }
  engine.rpm = Math.max(engine.rpm, engine.running ? e.minRpm : 0);
}

/** Changes gear by engine speed (`0x004c4ff0`); reversing selects first gear at once. */
export function updateGears(
  engine: EngineState,
  e: EngineSettings,
  dt: number,
  reversing: boolean,
): void {
  if (!engine.engaged || !engine.running) return;
  if (engine.shifting) {
    engine.shiftTime -= dt;
    if (engine.shiftTime <= 0) engine.shifting = false;
    return;
  }
  if (reversing) {
    engine.gear = 0;
    return;
  }
  const { gear } = engine;
  if (gear > 0 && engine.rpm < e.downshiftRpm[gear]!) shift(engine, e, gear - 1);
  else if (gear < e.gearRatios.length - 1 && engine.rpm > e.upshiftRpm[gear]!)
    shift(engine, e, gear + 1);
}

/** Starts a gear change: the engine gives no force for `gearChangeTime`. */
export function shift(engine: EngineState, e: EngineSettings, gear: number): void {
  engine.gear = gear;
  engine.shifting = true;
  engine.shiftTime = e.gearChangeTime;
}

/**
 * The engine's output for a throttle of −1..1 (`0x004c51d0`): the torque curve times the
 * throttle, less the engine's friction against it. With no throttle there is no engine braking.
 */
export function engineOutput(engine: EngineState, e: EngineSettings, throttle: number): number {
  if (engine.shifting || !engine.engaged) return 0;
  let torque = 0;
  let friction = e.deadEngineResistance * engine.rpm;
  if (engine.running) {
    torque = torqueAt(e, engine.rpm);
    friction = e.frictionRate * (engine.rpm - e.minRpm);
  }
  return torque * throttle - friction * Math.sign(throttle);
}

/** The torque curve: two parabolas meeting at the optimal engine speed. */
export function torqueAt(e: EngineSettings, rpm: number): number {
  if (rpm < LOW_RPM) return e.maxTorque * LOW_RPM_TORQUE;
  if (rpm < e.optimalRpm) {
    const x = (rpm - e.optimalRpm) / (e.optimalRpm - e.minRpm);
    return e.maxTorque * (1 - x * x * (1 - e.minRpmTorqueFactor));
  }
  if (rpm < e.maxRpm) {
    const x = (rpm - e.optimalRpm) / (e.maxRpm - e.optimalRpm);
    return e.maxTorque * (1 - x * x * (1 - e.maxRpmTorqueFactor));
  }
  return OVER_REV_TORQUE;
}
