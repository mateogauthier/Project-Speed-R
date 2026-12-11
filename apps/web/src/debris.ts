// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's debris spawner (`0x003f64d0`; docs/executable/track-loading.md#obstacles): it
 * throws the children of a model's piece group (`GEO_HULL_PIECES`, `GEO_DEBRIS`). Each piece
 * lives 1.25 s, with a velocity of the given speed times the direction, plus a random share
 * (−spread to spread) of that speed on the two horizontal axes; at most 128 pieces fly at once,
 * the oldest going first.
 * Ours: the pieces fall under DEBRIS_GRAVITY without turning or touching anything (the
 * original's debris bodies aren't read).
 */

import * as THREE from "three";

/** How long a piece flies (s), and the most pieces at once (`0x003f64d0`). */
const DEBRIS_SECONDS = 1.25;
const DEBRIS_MAX = 128;
/** Ours: the pieces' fall (m/s²). */
const DEBRIS_GRAVITY = 9.81;

interface Piece {
  object: THREE.Object3D;
  velocity: THREE.Vector3;
  left: number;
}

export class Debris {
  readonly group = new THREE.Group();
  private readonly pieces: Piece[] = [];

  constructor(private readonly random: () => number = Math.random) {
    this.group.name = "debris";
  }

  /**
   * Throws copies of `pieces`' children where they are now, at `speed` along `direction` (a unit
   * vector) with the horizontal `spread`.
   */
  throw(pieces: THREE.Object3D, speed: number, direction: THREE.Vector3Like, spread = 1): void {
    pieces.updateWorldMatrix(true, true);
    for (const node of pieces.children) {
      const object = node.clone();
      object.traverse((o) => (o.visible = true));
      node.matrixWorld.decompose(object.position, object.quaternion, object.scale);
      object.matrixAutoUpdate = true;
      const across = () => spread * (this.random() * 2 - 1);
      const velocity = new THREE.Vector3(
        speed * (direction.x + across()),
        speed * direction.y,
        speed * (direction.z + across()),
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
