// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import * as THREE from "three";

/** The parts of a three.js `GLTF` result that {@link applyMaterialExtras} needs. */
export interface LoadedGltf {
  scene: THREE.Object3D;
  parser: { getDependency(type: "texture", index: number): Promise<THREE.Texture> };
}

/** `extras.envMap` as written by the extractor. */
interface EnvMapExtras {
  index: number;
  mapping: "sphere";
  blend: "additive";
  /** Gloss map scaling the reflection per texel, read with UV set 0 (Wii materials). */
  mask?: { index: number };
}

/**
 * Applies the material features that glTF can't express, recorded by the extractor in material
 * extras (three.js puts them in `material.userData`; see docs/formats/nif.md):
 *
 * - `blend: "additive"`: glows, coronas and screens (Gamebryo destination factor ONE).
 * - `layer: "decal"`: a decal pass drawn over the same vertices as the base pass; it gets a depth
 *   offset so it never loses the depth test to the surface it sits on.
 * - `envMap`: a sphere-mapped environment texture added on top of the lit colour (car paint and
 *   windscreens), optionally scaled by a gloss map (`envMap.mask`).
 *
 * Call once per loaded glTF.
 */
export async function applyMaterialExtras(gltf: LoadedGltf): Promise<void> {
  const materials = new Set<THREE.Material>();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      materials.add(m);
  });
  const textures = new Map<string, Promise<THREE.Texture>>();
  /** A texture by glTF index: colour data is sRGB, masks are raw values. */
  const texture = (index: number, colorSpace: THREE.ColorSpace) => {
    const key = `${index}:${colorSpace}`;
    let t = textures.get(key);
    if (!t) {
      t = gltf.parser.getDependency("texture", index).then((tex) => {
        // getDependency caches per index, so clone before changing the colour space.
        const out = tex.colorSpace === colorSpace ? tex : tex.clone();
        out.colorSpace = colorSpace;
        return out;
      });
      textures.set(key, t);
    }
    return t;
  };

  await Promise.all(
    [...materials].map(async (material) => {
      const extras = material.userData;
      if (extras.blend === "additive") {
        material.blending = THREE.AdditiveBlending;
        material.transparent = true;
        material.depthWrite = false;
      }
      if (extras.layer === "decal") {
        material.polygonOffset = true;
        material.polygonOffsetFactor = -1;
        material.polygonOffsetUnits = -1;
      }
      const env = extras.envMap as EnvMapExtras | undefined;
      if (env?.mapping === "sphere") {
        const map = await texture(env.index, THREE.SRGBColorSpace);
        const mask = env.mask ? await texture(env.mask.index, THREE.NoColorSpace) : undefined;
        addSphereMap(material, map, mask);
      }
      material.needsUpdate = true;
    }),
  );
}

/** How strongly the reflection is added. Not a game value: Gamebryo adds the map unscaled. */
const SPHERE_MAP_INTENSITY = 1;

/**
 * Adds a sphere-mapped reflection (classic fixed-function `GL_SPHERE_MAP` coordinates) to the
 * material's final colour. three.js dropped sphere mapping, so it is patched into the shader.
 */
function addSphereMap(material: THREE.Material, map: THREE.Texture, mask?: THREE.Texture): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sphereMap = { value: map };
    shader.uniforms.sphereMask = { value: mask ?? null };
    shader.uniforms.sphereMapIntensity = { value: SPHERE_MAP_INTENSITY };
    const define = mask ? "#define SPHERE_MASK\n" : "";
    shader.vertexShader = shader.vertexShader
      .replace(
        "void main() {",
        define +
          "varying vec3 vSphereNormal;\nvarying vec3 vSphereView;\nvarying vec2 vSphereMaskUv;\n" +
          "void main() {",
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\n" +
          "vSphereNormal = normalize(normalMatrix * normal);\n" +
          "vSphereView = mvPosition.xyz;\n" +
          "vSphereMaskUv = uv;", // three.js always declares the uv (set 0) attribute
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "void main() {",
        define +
          "uniform sampler2D sphereMap;\nuniform sampler2D sphereMask;\n" +
          "uniform float sphereMapIntensity;\n" +
          "varying vec3 vSphereNormal;\nvarying vec3 vSphereView;\nvarying vec2 vSphereMaskUv;\n" +
          "void main() {",
      )
      .replace(
        "#include <opaque_fragment>",
        `{
          vec3 n = normalize(vSphereNormal) * (gl_FrontFacing ? 1.0 : -1.0);
          vec3 r = reflect(normalize(vSphereView), n);
          float m = 2.0 * sqrt(r.x * r.x + r.y * r.y + (r.z + 1.0) * (r.z + 1.0));
          // glTF textures aren't flipped, so t = 0 (the bottom in GL terms) is the last row.
          vec2 uv = vec2(r.x / m + 0.5, 0.5 - r.y / m);
          vec3 reflection = texture2D(sphereMap, uv).rgb * sphereMapIntensity;
          #ifdef SPHERE_MASK
            reflection *= texture2D(sphereMask, vSphereMaskUv).rgb;
          #endif
          outgoingLight += reflection;
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => (mask ? "sphere-map-masked" : "sphere-map");
}
