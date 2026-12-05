// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import * as THREE from "three";

/**
 * Applies blend modes that glTF can't express, recorded by the extractor in material extras
 * (three.js puts them in `material.userData`). Currently: `blend: "additive"` for glows, coronas
 * and screens, which Gamebryo draws with a destination factor of ONE. Call once per loaded scene.
 */
export function applyBlendModes(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (material.userData.blend !== "additive") continue;
      material.blending = THREE.AdditiveBlending;
      material.transparent = true;
      material.depthWrite = false;
      material.needsUpdate = true;
    }
  });
}
