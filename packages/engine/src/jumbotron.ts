// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The stadium screens (`jumbotrn`), as the original drives them (docs/executable/jumbotron.md).
 * After loading a level it makes a small texture and puts it in place of every texture whose file
 * is named `jumbotrn` (`0x004ff740`, `0x00430960`, `0x00430b20`); the file's own texture is plain
 * white. Each frame the texture gets a rectangle of the screen, shrunk (`0x004306f0`), and every
 * 2 to 6 s the rectangle moves to a random place (`0x00430810`). So the screens show a live,
 * blurry piece of the race that jumps around.
 */

import * as THREE from "three";

/** The texture's size (`0x00430960`). */
export const JUMBOTRON_TEXTURE: Readonly<{ width: number; height: number }> = {
  width: 64,
  height: 32,
};

/**
 * Half the copied rectangle's size on the PS2's screen (`0x004ff740`): 256 × 128, or 128 × 64
 * with two or more players; the copy takes twice that (`0x004306f0`).
 */
const HALF_RECT = { width: 256, height: 128 };

/** Ours: the PS2 screen's height the rectangle's size is measured against (the GS's 448 lines). */
const PS2_SCREEN_HEIGHT = 448;

/** A new place after a random 2 to 6 s (`0x00430810`). */
const HOLD_MIN = 2;
const HOLD_RANGE = 4;

/** The name a texture's file must have, without folders or extension, case ignored. */
export function isJumbotronTexture(name: string): boolean {
  const file = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  const dot = file.indexOf(".");
  return (dot < 0 ? file : file.slice(0, dot)).toLowerCase() === "jumbotrn";
}

/**
 * The rectangle of a `width` × `height` screen to copy, as the original clamps it
 * (`0x004306f0`): the chosen place `(x, y)` (from the top left), kept inside the screen. The
 * rectangle's size is twice `half`.
 */
export function jumbotronRect(
  x: number,
  y: number,
  width: number,
  height: number,
  half: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const w = 2 * half.width;
  const h = 2 * half.height;
  return {
    x: Math.max(0, Math.min(x, width - w)),
    y: Math.max(0, Math.min(y, height - (height & 1) - h)),
    width: w,
    height: h,
  };
}

/** The screens of a level: put in place with `attach`, then `update` and `capture` every frame. */
export class Jumbotron {
  readonly target = new THREE.WebGLRenderTarget(JUMBOTRON_TEXTURE.width, JUMBOTRON_TEXTURE.height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  private grab: THREE.FramebufferTexture | null = null;
  private readonly blit: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly blitScene = new THREE.Scene();
  private readonly blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private timer = 0;
  private place = { x: 0, y: 0 };
  private readonly origin = new THREE.Vector2();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly random: () => number = Math.random,
  ) {
    // The copy's rows run from the bottom and the screens' UVs from the top (as glTF images do), so
    // the quad turns the copy upside down: the texture's first row is the rectangle's top.
    const quad = new THREE.PlaneGeometry(2, 2);
    const uv = quad.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    this.blit = new THREE.Mesh(
      quad,
      new THREE.MeshBasicMaterial({ toneMapped: false, depthTest: false, depthWrite: false }),
    );
    this.blitScene.add(this.blit);
  }

  /**
   * Puts the screen texture in place of every texture named `jumbotrn` under `root`; returns how
   * many materials changed.
   */
  attach(root: THREE.Object3D): number {
    let count = 0;
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const material = m as THREE.MeshBasicMaterial & { emissiveMap?: THREE.Texture | null };
        let changed = false;
        if (material.map && isJumbotronTexture(material.map.name)) {
          material.map = this.target.texture;
          changed = true;
        }
        if (material.emissiveMap && isJumbotronTexture(material.emissiveMap.name)) {
          material.emissiveMap = this.target.texture;
          changed = true;
        }
        if (changed) {
          material.needsUpdate = true;
          count++;
        }
      }
    });
    return count;
  }

  /** Counts down the hold and picks a new place on the screen when it runs out (`0x00430810`). */
  update(dt: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = HOLD_MIN + this.random() * HOLD_RANGE;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.place = {
      x: Math.floor(this.random() * size.x),
      y: Math.floor(this.random() * size.y),
    };
  }

  /** Copies the frame just drawn to the canvas into the screens (`0x004306f0`). */
  capture(): void {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const scale = size.y / PS2_SCREEN_HEIGHT;
    const half = {
      width: Math.round(HALF_RECT.width * scale),
      height: Math.round(HALF_RECT.height * scale),
    };
    const rect = jumbotronRect(this.place.x, this.place.y, size.x, size.y, half);
    if (rect.width < 1 || rect.height < 1 || rect.width > size.x || rect.height > size.y) return;
    if (
      !this.grab ||
      this.grab.image.width !== rect.width ||
      this.grab.image.height !== rect.height
    ) {
      this.grab?.dispose();
      this.grab = new THREE.FramebufferTexture(rect.width, rect.height);
      this.grab.colorSpace = THREE.SRGBColorSpace;
      this.blit.material.map = this.grab;
      this.blit.material.needsUpdate = true;
    }
    // WebGL counts rows from the bottom.
    this.origin.set(rect.x, size.y - rect.y - rect.height);
    this.renderer.copyFramebufferToTexture(this.grab, this.origin);
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.blitScene, this.blitCamera);
    this.renderer.setRenderTarget(previous);
  }

  dispose(): void {
    this.grab?.dispose();
    this.target.dispose();
    this.blit.geometry.dispose();
    this.blit.material.dispose();
  }
}
