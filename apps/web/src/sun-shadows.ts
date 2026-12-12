// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The cars' shadows from a sun, with three.js shadow maps (ours; the original's silhouette shadow
 * is described in docs/executable/car-effects.md#shadows). The sun is a light of its own that
 * gives no light, only the shadows, lower than the scene's light so the shadows reach out from
 * under the cars; the scene's lighting is unchanged. Only the cars cast;
 * the track receives. Most of the track is pre-lit and unlit (lights don't change it), so it
 * receives through a copy of each mesh drawn with a `ShadowMaterial` on top, which only darkens
 * where the shadow falls; the copies are shown only near the shadow map's box, which follows the
 * player's car.
 */

import * as THREE from "three";

/** Ours: the shadowed share of the colour taken away, the map's size and the box's half width. */
const DARKNESS = 0.55;
const MAP_SIZE = 2048;
const HALF_WIDTH = 30;
/** Ours: the sun's distance from the box's centre, and the box's depth. */
const SUN_DISTANCE = 150;
const DEPTH = 300;
/** Ours: the direction towards the sun (about 45° up). */
const SUN = new THREE.Vector3(0.6, 1, 0.45).normalize();

interface Receiver {
  overlay: THREE.Mesh;
  sphere: THREE.Sphere;
}

export class SunShadows {
  private readonly direction = SUN;
  private readonly sun = new THREE.DirectionalLight(0xffffff, 0);
  private readonly material = new THREE.ShadowMaterial({
    opacity: DARKNESS,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  private readonly receivers: Receiver[] = [];

  constructor(
    renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
  ) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const sun = this.sun;
    sun.name = "shadow-sun";
    scene.add(sun, sun.target);
    sun.castShadow = true;
    sun.shadow.mapSize.set(MAP_SIZE, MAP_SIZE);
    const box = sun.shadow.camera;
    box.left = box.bottom = -HALF_WIDTH;
    box.right = box.top = HALF_WIDTH;
    box.near = 1;
    box.far = DEPTH;
    box.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
  }

  /** The cars cast (and don't receive, to keep them free of shadow acne). */
  addCar(model: THREE.Object3D): void {
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = false;
      }
    });
  }

  /** The track's meshes (static) receive, through their shadow-only copies. */
  addTrack(world: THREE.Object3D): void {
    world.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    world.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry.attributes.position) meshes.push(mesh);
    });
    for (const mesh of meshes) {
      const geometry = mesh.geometry;
      geometry.computeBoundingSphere();
      if (!geometry.boundingSphere) continue;
      const overlay = new THREE.Mesh(geometry, this.material);
      overlay.receiveShadow = true;
      overlay.visible = false;
      overlay.renderOrder = 1;
      mesh.add(overlay);
      const sphere = geometry.boundingSphere.clone().applyMatrix4(mesh.matrixWorld);
      this.receivers.push({ overlay, sphere });
    }
  }

  /** Moves the sun's box to follow `centre` (the player's car). */
  follow(centre: THREE.Vector3): void {
    this.sun.target.position.copy(centre);
    this.sun.position.copy(centre).addScaledVector(this.direction, SUN_DISTANCE);
    this.sun.target.updateMatrixWorld();
    const reach = HALF_WIDTH * Math.SQRT2;
    for (const { overlay, sphere } of this.receivers)
      overlay.visible = sphere.center.distanceTo(centre) < reach + sphere.radius;
  }

  /** Removes the sun and stops the shadows. */
  dispose(renderer: THREE.WebGLRenderer): void {
    this.scene.remove(this.sun, this.sun.target);
    this.sun.dispose();
    renderer.shadowMap.enabled = false;
    this.material.dispose();
  }
}
