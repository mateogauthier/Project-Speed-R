// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Draws the track's obstacles (`level_obstacle`) and their break (docs/executable/
 * track-loading.md#obstacles). A broken obstacle's model is hidden and its hull pieces
 * (`GEO_HULL_PIECES`) fly off, as the original's debris spawner `0x003f64d0` throws them: each
 * piece lives 1.25 s, with a velocity of the car's speed times its direction, plus a random
 * share (−1 to 1) of that speed on the two horizontal axes; at most 128 pieces fly at once, the
 * oldest going first.
 * Ours: the hull pieces are hidden on a standing obstacle (they lie over its model; the original's
 * visual set-up isn't read), and the pieces fall under DEBRIS_GRAVITY without turning or touching
 * anything (the original's debris bodies aren't read).
 */

import type { Obstacle, ObstacleBreak } from "@speed-r/game";
import * as THREE from "three";

/** How long a piece flies (s), and the most pieces at once (`0x003f64d0`). */
const DEBRIS_SECONDS = 1.25;
const DEBRIS_MAX = 128;
/** The share of the speed added at random across (`0x003f64d0`'s spread). */
const DEBRIS_SPREAD = 1;
/** Ours: the pieces' fall (m/s²). */
const DEBRIS_GRAVITY = 9.81;
const HULL = "GEO_HULL_PIECES";

interface Piece {
  object: THREE.Object3D;
  velocity: THREE.Vector3;
  left: number;
}

export class ObstacleMeshes {
  readonly group = new THREE.Group();
  private readonly models = new Map<Obstacle, THREE.Object3D>();
  private readonly pieces: Piece[] = [];

  constructor(
    model: THREE.Object3D,
    obstacles: readonly Obstacle[],
    private readonly random: () => number = Math.random,
  ) {
    this.group.name = "obstacles";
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
    model.updateMatrixWorld(true);
    const hull = model.getObjectByName(HULL);
    for (const node of hull?.children ?? []) {
      const object = node.clone();
      object.visible = true;
      object.traverse((o) => (o.visible = true));
      node.matrixWorld.decompose(object.position, object.quaternion, object.scale);
      object.matrixAutoUpdate = true;
      const across = () => DEBRIS_SPREAD * (this.random() * 2 - 1);
      const velocity = new THREE.Vector3(
        hit.speed * (hit.direction.x + across()),
        hit.speed * hit.direction.y,
        hit.speed * (hit.direction.z + across()),
      );
      if (this.pieces.length >= DEBRIS_MAX) this.remove(0);
      this.pieces.push({ object, velocity, left: DEBRIS_SECONDS });
      this.group.add(object);
    }
  }

  /** Moves the flying pieces on by `dt` seconds. */
  update(dt: number): void {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i]!;
      piece.left -= dt;
      if (piece.left <= 0) {
        this.remove(i);
        continue;
      }
      piece.velocity.y -= DEBRIS_GRAVITY * dt;
      piece.object.position.addScaledVector(piece.velocity, dt);
    }
  }

  private remove(index: number): void {
    const [piece] = this.pieces.splice(index, 1);
    if (piece) this.group.remove(piece.object);
  }
}
