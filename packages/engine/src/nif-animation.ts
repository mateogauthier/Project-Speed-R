// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Plays the animation the extractor records in node extras (`extras.animations`, three.js puts
 * them in `userData`; see docs/formats/nif.md#animation): transforms, visibility and texture
 * transforms, all on one scene time, as Gamebryo's time controllers play them.
 */

import * as THREE from "three";
import { nif } from "@speed-r/formats";

type Track = nif.AnimationTrack;

/** The texture each texturing-property slot became in the glTF material. */
const SLOT_MAPS: Partial<Record<number, "map" | "emissiveMap">> = { 0: "map", 4: "emissiveMap" };

interface Moving {
  object: THREE.Object3D;
  tracks: nif.TransformTrack[];
  rest: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 };
}

interface Showing {
  object: THREE.Object3D;
  tracks: nif.VisibilityTrack[];
}

interface Scrolling {
  rest: nif.TextureTransform;
  tracks: nif.UvTrack[];
  texture: THREE.Texture;
}

/**
 * Hides the nodes the extractor kept but marked hidden (`extras.hidden`): ones an animation shows
 * later, and the geometry the game shows itself (a wreck's `GEO_DEATH`, pieces to throw).
 */
export function applyHiddenNodes(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (object.userData.hidden) object.visible = false;
  });
}

/**
 * The animated nodes below `root`, found once; {@link update} poses them for a scene time.
 * Objects that start hidden (`extras.hidden`) are hidden here. Materials with animated texture
 * transforms are cloned (with their textures), once per material and animation, so meshes that
 * share them still move together and other meshes don't move with them.
 */
export class NifAnimator {
  private readonly moving: Moving[] = [];
  private readonly showing: Showing[] = [];
  private readonly scrolling: Scrolling[] = [];

  constructor(root: THREE.Object3D) {
    const clones = new Map<string, THREE.Material>();
    root.traverse((object) => {
      const data = object.userData as { animations?: Track[]; hidden?: boolean };
      if (data.hidden) object.visible = false;
      const tracks = data.animations;
      if (!tracks?.length) return;
      const transforms = tracks.filter((t): t is nif.TransformTrack => t.kind === "transform");
      if (transforms.length) {
        this.moving.push({
          object,
          tracks: transforms,
          rest: {
            position: object.position.clone(),
            quaternion: object.quaternion.clone(),
            scale: object.scale.clone(),
          },
        });
      }
      const visibility = tracks.filter((t): t is nif.VisibilityTrack => t.kind === "visibility");
      if (visibility.length) this.showing.push({ object, tracks: visibility });
      const uv = tracks.filter((t): t is nif.UvTrack => t.kind === "uv");
      const rests = (object.userData.textureTransforms ?? []) as nif.TextureTransform[];
      if (uv.length && rests.length) this.cloneScrolling(object, uv, rests, clones);
    });
  }

  /** Whether anything below the root is animated. */
  get animated(): boolean {
    return this.moving.length + this.showing.length + this.scrolling.length > 0;
  }

  /** Poses everything for scene time `time` (seconds). */
  update(time: number): void {
    for (const { object, tracks, rest } of this.moving) {
      object.position.copy(rest.position);
      object.quaternion.copy(rest.quaternion);
      object.scale.copy(rest.scale);
      for (const track of tracks) {
        const pose = nif.sampleTransform(track, time);
        if (pose.translation) object.position.fromArray(pose.translation);
        if (pose.rotation) object.quaternion.fromArray(pose.rotation);
        if (pose.scale !== null) object.scale.setScalar(pose.scale);
      }
    }
    for (const { object, tracks } of this.showing) {
      object.visible = tracks.every((t) => nif.sampleVisibility(t, time));
    }
    for (const { rest, tracks, texture } of this.scrolling) {
      const [a, b, c, d, e, f] = nif.textureMatrix(nif.sampleTextureTransform(rest, tracks, time));
      texture.matrix.set(a, b, c, d, e, f, 0, 0, 1);
    }
  }

  /** Gives the object's meshes their own copies of the materials its UV tracks animate. */
  private cloneScrolling(
    object: THREE.Object3D,
    tracks: nif.UvTrack[],
    rests: nif.TextureTransform[],
    clones: Map<string, THREE.Material>,
  ): void {
    // A node with one primitive is the mesh; with several (a decal layer) its children are.
    const meshes = (object as THREE.Mesh).isMesh
      ? [object as THREE.Mesh]
      : object.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);
    const key = JSON.stringify([tracks, rests]);
    for (const mesh of meshes) {
      const material = mesh.material as THREE.Material;
      // The decal pass has its own texturing (the property's decal slots).
      if (Array.isArray(material) || material.userData.layer === "decal") continue;
      const id = `${material.uuid}|${key}`;
      let clone = clones.get(id);
      if (!clone) {
        const copy = material.clone();
        copy.onBeforeCompile = material.onBeforeCompile;
        copy.customProgramCacheKey = material.customProgramCacheKey;
        for (const rest of rests) {
          const slot = SLOT_MAPS[rest.slot];
          const source = slot && (copy as THREE.MeshStandardMaterial)[slot];
          if (!slot || !source) continue;
          const texture = source.clone();
          texture.matrixAutoUpdate = false;
          (copy as THREE.MeshStandardMaterial)[slot] = texture;
          const scrolling = { rest, tracks: tracks.filter((t) => t.slot === rest.slot), texture };
          this.scrolling.push(scrolling);
        }
        clone = copy;
        clones.set(id, clone);
      }
      mesh.material = clone;
    }
  }
}
