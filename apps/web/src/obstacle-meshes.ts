// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Draws the track's obstacles (`level_obstacle`) and their break (docs/executable/
 * track-loading.md#obstacles). A broken obstacle's model is hidden and its hull pieces
 * (`GEO_HULL_PIECES`) fly off as the original's debris spawner throws them (debris.ts), at the
 * car's speed along its direction.
 * Ours: the hull pieces are hidden on a standing obstacle (they lie over its model; the original's
 * visual set-up isn't read).
 */

import type { Obstacle, ObstacleBreak } from "@speed-r/game";
import * as THREE from "three";
import { Debris } from "./debris.ts";

const HULL = "GEO_HULL_PIECES";

export class ObstacleMeshes {
  readonly group = new THREE.Group();
  private readonly models = new Map<Obstacle, THREE.Object3D>();
  private readonly debris: Debris;

  constructor(
    model: THREE.Object3D,
    obstacles: readonly Obstacle[],
    random: () => number = Math.random,
  ) {
    this.group.name = "obstacles";
    this.debris = new Debris(random);
    this.group.add(this.debris.group);
    for (const obstacle of obstacles) {
      const copy = model.clone();
      copy.matrixAutoUpdate = false;
      copy.matrix.fromArray(obstacle.matrix);
      copy.traverse((o) => void (o.name === HULL && (o.visible = false)));
      this.group.add(copy);
      this.models.set(obstacle, copy);
    }
    this.group.updateMatrixWorld(true);
  }

  /** Hides a broken obstacle and throws its hull pieces. */
  break(hit: ObstacleBreak): void {
    const model = this.models.get(hit.obstacle);
    if (!model || !model.visible) return;
    model.visible = false;
    const hull = model.getObjectByName(HULL);
    if (hull) this.debris.throw(hull, hit.speed, hit.direction);
  }

  /** Moves the flying pieces on by `dt` seconds. */
  update(dt: number): void {
    this.debris.update(dt);
  }
}
