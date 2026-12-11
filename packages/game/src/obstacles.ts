// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The track's obstacles as the original's `SRTrackAttachedObjectPhysicsObstacle` treats them
 * (set-up `0x0045d830`, contact `0x0045dd50` → `0x0045d480`, reset `0x0045dc30`); see
 * docs/executable/track-loading.md#obstacles. Each is a capsule of radius 2 and length 20 standing
 * along the item's up. A car's contact with an intact obstacle is decided per hit:
 *
 * - slower than 20, the obstacle is solid, like the static world;
 * - at 20 or more, the obstacle breaks: it lets the car through from then on, the car loses
 *   health (outside the zone) and the impact's sound plays; the caller throws the hull pieces.
 *
 * Ours: the original gives the car one contact with the obstacle's loose body (mass 300) on the
 * tick it breaks (none in the zone); here the car passes straight through.
 */

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { GROUP_CAR, GROUP_OBSTACLE, groups, type Rapier } from "./physics-world.ts";
import type { PlacedItem } from "./track-items.ts";
import type { Vehicle } from "./vehicle.ts";

/** The capsule (`0x0045d830`): radius, and length between the caps' centres. */
export const OBSTACLE_RADIUS = 2;
export const OBSTACLE_LENGTH = 20;
/** At this speed or more a car breaks an obstacle (`0x0045d480`). */
export const OBSTACLE_BREAK_SPEED = 20;
/** The damage reaches its full amount this much above the breaking speed (`0x0045d480`). */
export const OBSTACLE_DAMAGE_RANGE = 80;

/** The share of the full obstacle damage a hit at `speed` deals: (speed − 20) / 80, clamped. */
export function obstacleDamage(speed: number): number {
  return Math.min(Math.max((speed - OBSTACLE_BREAK_SPEED) / OBSTACLE_DAMAGE_RANGE, 0), 1);
}

/** One obstacle: its placement, and whether it still stands. */
export interface Obstacle {
  name: string;
  /** Column-major 4×4 world transform (the model's too). */
  matrix: number[];
  intact: boolean;
}

/** An obstacle a car broke on the last step. */
export interface ObstacleBreak {
  obstacle: Obstacle;
  vehicle: Vehicle;
  /** The car's speed, and its unit direction of travel (the hull pieces fly along it). */
  speed: number;
  direction: THREE.Vector3;
  damage: number;
}

const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const scale = new THREE.Vector3();
const matrix = new THREE.Matrix4();

export class TrackObstacles {
  readonly obstacles: Obstacle[];
  private readonly byCollider = new Map<number, Obstacle>();
  private readonly cars = new Map<number, Vehicle>();
  private pending: { obstacle: Obstacle; vehicle: Vehicle; speed: number }[] = [];

  /** The contact hook to pass to `world.step` (the original's per-contact decision). */
  readonly hooks: RAPIER.PhysicsHooks;
  /**
   * An event queue for the same step: Rapier runs the hooks only with one. It empties itself
   * each step; nothing reads it.
   */
  readonly events: RAPIER.EventQueue;

  constructor(rapier: Rapier, world: RAPIER.World, items: readonly PlacedItem[]) {
    this.events = new rapier.EventQueue(true);
    const body = world.createRigidBody(rapier.RigidBodyDesc.fixed());
    this.obstacles = items.map((item) => {
      const obstacle: Obstacle = { name: item.name, matrix: item.matrix, intact: true };
      matrix.fromArray(item.matrix).decompose(position, rotation, scale);
      // A Rapier capsule stands along its local Y, as the original's turned capsule does.
      const collider = world.createCollider(
        rapier.ColliderDesc.capsule(OBSTACLE_LENGTH / 2, OBSTACLE_RADIUS)
          .setTranslation(position.x, position.y, position.z)
          .setRotation(rotation)
          .setFriction(0)
          .setCollisionGroups(groups(GROUP_OBSTACLE, GROUP_CAR))
          .setActiveHooks(rapier.ActiveHooks.FILTER_CONTACT_PAIRS),
        body,
      );
      this.byCollider.set(collider.handle, obstacle);
      return obstacle;
    });
    const solid = rapier.SolverFlags.COMPUTE_IMPULSE;
    const none = rapier.SolverFlags.EMPTY;
    this.hooks = {
      filterContactPair: (c1, c2, b1, b2) => {
        const obstacle = this.byCollider.get(c1) ?? this.byCollider.get(c2);
        if (!obstacle) return solid;
        const vehicle = this.cars.get(b1) ?? this.cars.get(b2);
        if (!vehicle) return solid;
        if (!obstacle.intact) return none;
        const speed = Math.abs(vehicle.state.speed);
        if (speed < OBSTACLE_BREAK_SPEED) return solid;
        obstacle.intact = false;
        this.pending.push({ obstacle, vehicle, speed });
        return none;
      },
      filterIntersectionPair: () => true,
    };
  }

  /** The cars whose contacts the hook judges. */
  setCars(vehicles: readonly Vehicle[]): void {
    this.cars.clear();
    for (const v of vehicles) this.cars.set(v.body.handle, v);
  }

  /**
   * Applies the last step's breaks to the cars (call after `world.step`, before the cars'
   * `afterStep`) and returns them, for the caller's model and debris.
   */
  resolve(): ObstacleBreak[] {
    const out = this.pending.map(({ obstacle, vehicle, speed }) => {
      const damage = obstacleDamage(speed);
      vehicle.obstacleHit(damage);
      const direction = vehicle.state.velocity.clone();
      if (direction.lengthSq() > 1e-12) direction.normalize();
      return { obstacle, vehicle, speed, direction, damage };
    });
    this.pending = [];
    return out;
  }

  /** Stands every obstacle up again (`0x0045dc30`, a restart). */
  reset(): void {
    for (const o of this.obstacles) o.intact = true;
    this.pending = [];
  }
}
