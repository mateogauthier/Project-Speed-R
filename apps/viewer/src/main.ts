// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Developer tool for browsing the extracted models. State lives in the URL hash so views can be
 * shared and reproduced, e.g. `#m=game/models/v01_mach6/v01gsrp.glb&view=side`.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import {
  applyHiddenNodes,
  applyMaterialExtras,
  HttpAssetSource,
  NifAnimator,
  type AssetSource,
} from "@speed-r/engine";
import type { AssetManifestEntry } from "@speed-r/formats";

const assets: AssetSource = new HttpAssetSource("/assets/");

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const tree = $("tree");
const search = $<HTMLInputElement>("search");
const info = $("info");
const status = $("status");

// --- Scene -----------------------------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1d22);
const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 1000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.screenSpacePanning = true;
controls.zoomToCursor = true;

const lights = new THREE.Group();
lights.add(new THREE.HemisphereLight(0xffffff, 0x404048, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(0.6, 1, 0.4);
lights.add(sun);
scene.add(lights);

const content = new THREE.Group();
scene.add(content);
let grid = new THREE.GridHelper(10, 10, 0x3a3f48, 0x2a2e35);
scene.add(grid);

function resize(): void {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);

/** The models' own animation, played from when the page opened. */
const animators = new WeakMap<THREE.Object3D, NifAnimator>();
const started = performance.now();

renderer.setAnimationLoop(() => {
  const time = (performance.now() - started) / 1000;
  for (const object of loaded.values()) animators.get(object)?.update(time);
  controls.update();
  renderer.render(scene, camera);
});

// --- Loading ---------------------------------------------------------------------------------

const loader = new GLTFLoader();
const loaded = new Map<string, THREE.Object3D>();

async function loadModel(path: string): Promise<THREE.Object3D> {
  const data = await assets.read(path);
  const gltf = await new Promise<GLTF>((ok, fail) => loader.parse(data, "", ok, fail));
  gltf.scene.name = path;
  await applyMaterialExtras(gltf);
  applyHiddenNodes(gltf.scene);
  const animator = new NifAnimator(gltf.scene);
  if (animator.animated) animators.set(gltf.scene, animator);
  return gltf.scene;
}

/** Shows the given models (replacing the current scene). */
async function show(paths: string[], view?: string, focus?: string): Promise<void> {
  document.body.dataset.ready = "false";
  status.textContent = `Loading ${paths.length === 1 ? paths[0] : `${paths.length} models`}…`;
  try {
    const objects = await Promise.all(
      paths.map(async (p) => loaded.get(p) ?? (await loadModel(p))),
    );
    for (const child of [...content.children]) content.remove(child);
    loaded.clear();
    objects.forEach((o, i) => {
      loaded.set(paths[i]!, o);
      content.add(o);
    });
    applyWireframe();
    frame(view, focus);
    status.textContent = "";
  } catch (err) {
    status.textContent = `Failed: ${(err as Error).message}`;
  }
  updateInfo();
  markCurrent();
  writeHash(view, focus);
  document.body.dataset.ready = "true";
}

// --- Camera ----------------------------------------------------------------------------------

const VIEWS: Record<string, THREE.Vector3> = {
  iso: new THREE.Vector3(1, 0.7, 1),
  side: new THREE.Vector3(1, 0.15, 0),
  front: new THREE.Vector3(0, 0.15, 1),
  top: new THREE.Vector3(0, 1, 0.001),
  under: new THREE.Vector3(0, -1, 0.001),
};

/** Points the camera at the scene, or at one loaded model when `focus` names it. */
function frame(view = "iso", focus?: string): void {
  const target = (focus && loaded.get(focus)) || content;
  const box = new THREE.Box3().setFromObject(target);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3()).length();
  const center = box.getCenter(new THREE.Vector3());
  const dir = (VIEWS[view] ?? VIEWS.iso!).clone().normalize();
  camera.near = size / 2000;
  camera.far = size * 20;
  camera.position.copy(center).addScaledVector(dir, size * 1.1);
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();

  // Size the grid to the scene and put it at the bottom of the bounding box.
  scene.remove(grid);
  const step = 10 ** Math.floor(Math.log10(size / 4));
  const extent = Math.ceil(size / step) * step;
  grid = new THREE.GridHelper(extent, Math.round(extent / step), 0x3a3f48, 0x2a2e35);
  grid.position.set(center.x, box.min.y, center.z);
  grid.visible = $<HTMLInputElement>("grid").checked;
  scene.add(grid);
}

// --- Info ------------------------------------------------------------------------------------

function updateInfo(): void {
  let meshes = 0;
  let triangles = 0;
  const materials = new Set<THREE.Material>();
  content.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    meshes++;
    const g = o.geometry as THREE.BufferGeometry;
    triangles += (g.index?.count ?? g.attributes.position!.count) / 3;
    for (const m of [o.material].flat()) materials.add(m);
  });
  const box = new THREE.Box3().setFromObject(content);
  const size = box.isEmpty() ? null : box.getSize(new THREE.Vector3());
  info.textContent = loaded.size
    ? [
        [...loaded.keys()].join("\n"),
        `${meshes} meshes · ${Math.round(triangles).toLocaleString()} triangles · ${materials.size} materials`,
        size ? `size ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)}` : "",
      ].join("\n")
    : "";
}

// --- Toolbar ---------------------------------------------------------------------------------

function applyWireframe(): void {
  const on = $<HTMLInputElement>("wireframe").checked;
  content.traverse((o) => {
    if (o instanceof THREE.Mesh) for (const m of [o.material].flat()) m.wireframe = on;
  });
}

$("frame").addEventListener("click", () => frame());
$("wireframe").addEventListener("change", applyWireframe);
$("grid").addEventListener(
  "change",
  (e) => (grid.visible = (e.target as HTMLInputElement).checked),
);
$("lighting").addEventListener("change", (e) => {
  lights.visible = (e.target as HTMLInputElement).checked;
  scene.environment = null;
});
$("clear").addEventListener("click", () => void show([]));
window.addEventListener("keydown", (e) => {
  if (e.key === "f" && document.activeElement !== search) frame();
});

// --- Model list ------------------------------------------------------------------------------

let models: AssetManifestEntry[] = [];

function buildTree(filter = ""): void {
  const f = filter.trim().toLowerCase();
  const groups = new Map<string, Map<string, AssetManifestEntry[]>>();
  for (const m of models) {
    if (f && !m.path.toLowerCase().includes(f)) continue;
    const parts = m.path.split("/");
    const top = parts.length > 2 ? parts.slice(0, 2).join("/") : parts[0]!;
    const sub = parts.length > 3 ? parts.slice(2, -1).join("/") : "";
    if (!groups.has(top)) groups.set(top, new Map());
    const g = groups.get(top)!;
    if (!g.has(sub)) g.set(sub, []);
    g.get(sub)!.push(m);
  }
  tree.replaceChildren();
  for (const [top, subs] of [...groups].sort()) {
    const d = document.createElement("details");
    d.open = f.length > 0;
    d.innerHTML = `<summary>${top}</summary>`;
    for (const [sub, entries] of [...subs].sort()) {
      const parent = sub ? document.createElement("details") : d;
      if (sub) {
        parent.innerHTML = `<summary>${sub}</summary>`;
        (parent as HTMLDetailsElement).open = f.length > 0;
        d.append(parent);
      }
      for (const m of entries) {
        const b = document.createElement("button");
        b.dataset.path = m.path;
        b.title = m.path;
        const name = document.createElement("span");
        name.textContent = m.path
          .split("/")
          .pop()!
          .replace(/\.glb$/, "");
        const tris = document.createElement("small");
        tris.textContent = `${(m.stats?.triangles ?? 0).toLocaleString()} ▲`;
        b.append(name, tris);
        b.addEventListener("click", (e) => {
          const paths = e.shiftKey ? [...new Set([...loaded.keys(), m.path])] : [m.path];
          void show(paths);
        });
        parent.append(b);
      }
    }
    tree.append(d);
  }
  markCurrent();
}

function markCurrent(): void {
  for (const b of tree.querySelectorAll<HTMLButtonElement>("button")) {
    b.setAttribute("aria-current", String(loaded.has(b.dataset.path!)));
  }
}

search.addEventListener("input", () => buildTree(search.value));

// --- URL state -------------------------------------------------------------------------------

function readHash(): { paths: string[]; view: string | undefined; focus: string | undefined } {
  const params = new URLSearchParams(location.hash.slice(1));
  const paths = (params.get("m") ?? "").split(",").filter(Boolean);
  return { paths, view: params.get("view") ?? undefined, focus: params.get("focus") ?? undefined };
}

function writeHash(view?: string, focus?: string): void {
  const params = new URLSearchParams();
  if (loaded.size) params.set("m", [...loaded.keys()].join(","));
  if (view) params.set("view", view);
  if (focus && loaded.has(focus)) params.set("focus", focus);
  history.replaceState(null, "", `#${params.toString().replace(/%2F/g, "/").replace(/%2C/g, ",")}`);
}

// --- Start -----------------------------------------------------------------------------------

async function start(): Promise<void> {
  try {
    const manifest = await assets.manifest();
    models = manifest.entries.filter((e) => e.kind === "model" && (e.stats?.meshes ?? 0) > 0);
    buildTree();
  } catch (err) {
    status.textContent = `${(err as Error).message}\nRun \`pnpm extract\` to create extracted/assets.`;
    document.body.dataset.ready = "true";
    return;
  }
  const { paths, view, focus } = readHash();
  if (paths.length) await show(paths, view, focus);
  else document.body.dataset.ready = "true";
}

void start();
