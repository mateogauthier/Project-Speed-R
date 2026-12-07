// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Prototype: pick a track, layout, car and lap count, then race from the start grid with keyboard
 * or gamepad. The setup is mirrored in the URL hash (`#t=t01&l=short&car=mach_6&class=1&laps=2&go`),
 * so a session can be reproduced or opened straight into the race (`go`). Debug options: `demo`
 * (the car drives itself) and `at=<metres>` (start that far along the lap, with no countdown).
 */

import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import {
  ACTIONS,
  applyMaterialExtras,
  ChaseCamera,
  defaultBindings,
  familyName,
  glyphLabel,
  HttpAssetSource,
  InputManager,
  type Action,
  type AssetSource,
  type Bindings,
  type ControllerFamily,
  type InputFrame,
} from "@speed-r/engine";
import {
  parseGameSettings,
  parsePhysicsResources,
  parseVehicleCameras,
  physicsFileKey,
  type AssetManifest,
  type PhysicsObject,
  type TrackLayout,
  type TrackProfile,
  type VehicleCameraConfig,
} from "@speed-r/formats";
import {
  autopilotSteer,
  createTrackWorld,
  findCarModel,
  formatRaceTime,
  gridSlot,
  loadRapier,
  physicsFromJson,
  Race,
  sceneryFromResources,
  Simulation,
  STEP,
  TrackGuide,
  Vehicle,
  type CollisionMesh,
  type VehicleControls,
} from "@speed-r/game";
import { meshesFromScene } from "./collision.ts";

const assets: AssetSource = new HttpAssetSource("/assets/");

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const status = $("status");
const menu = $("menu");
const pauseMenu = $("pause");
const controlsMenu = $("controls");
const resultsMenu = $("results");
const hud = $("hud");

const BINDINGS_KEY = "speed-r.bindings";

// --- Rendering --------------------------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb4d8);
scene.add(new THREE.HemisphereLight(0xffffff, 0x50505a, 1.8));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(0.4, 1, 0.3);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 15000);

function resize(): void {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);

const loader = new GLTFLoader();
async function loadModel(path: string): Promise<THREE.Group> {
  const data = await assets.read(path);
  const gltf = await new Promise<GLTF>((ok, fail) => loader.parse(data, "", ok, fail));
  gltf.scene.name = path;
  await applyMaterialExtras(gltf);
  return gltf.scene;
}

const text = async (path: string) => new TextDecoder().decode(await assets.read(path));
const json = async <T>(path: string) => JSON.parse(await text(path)) as T;

// --- Catalogue ---------------------------------------------------------------------------------

interface TrackEntry {
  id: string;
  name: string;
  dir: string;
}
interface CarEntry {
  id: string;
  name: string;
  model: string;
  settings: string;
}

let manifest: AssetManifest;
let tracks: TrackEntry[] = [];
let cars: CarEntry[] = [];
let cameraConfigs: VehicleCameraConfig[] = [];

async function loadCatalogue(): Promise<void> {
  manifest = await assets.manifest();
  const paths = new Set(manifest.entries.map((e) => e.path));
  tracks = (await json<{ id: string; name: string }[]>("game/tracks.json")).map((t) => ({
    ...t,
    dir: t.id.toLowerCase(),
  }));
  const registry = await json<{
    vehicles: { id: string; carName: string; vehicleModel: string }[];
  }>("game/vehicles.json");
  cars = registry.vehicles.flatMap((v) => {
    const model = findCarModel(paths, v.vehicleModel);
    const settings = `game/vehicle_settings_${v.id}.xml`;
    if (!model || !paths.has(settings)) return [];
    return [{ id: v.id, name: v.carName, model, settings }];
  });
  cameraConfigs = parseVehicleCameras(await text("game/cameras.xml")).filter((c) => c.selectable);

  const trackSelect = $<HTMLSelectElement>("track");
  trackSelect.replaceChildren(...tracks.map((t) => new Option(t.name, t.dir)));
  const carSelect = $<HTMLSelectElement>("car");
  carSelect.replaceChildren(...cars.map((c) => new Option(c.name, c.id)));
}

// --- Session ------------------------------------------------------------------------------------

interface Setup {
  track: string;
  layout: string;
  car: string;
  carClass: 1 | 2 | 3 | 4;
  laps: number;
}

/** One visible wheel's nodes in the car model, with their modelled poses. */
interface WheelNode {
  node: THREE.Object3D;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** The tyre turns on its axle; the wheel's other node (`WH_…`) only moves and steers. */
  rolls: boolean;
}

/** The car model's wheel nodes, in the handling's order: front left, front right, back left, back right. */
function wheelNodes(model: THREE.Object3D): WheelNode[][] {
  return ["FL", "FR", "RL", "RR"].map((corner) =>
    [`WHEEL_${corner}`, `WH_${corner}`].flatMap((name) => {
      const node = model.getObjectByName(name);
      return node
        ? [
            {
              node,
              position: node.position.clone(),
              quaternion: node.quaternion.clone(),
              rolls: name.startsWith("WHEEL_"),
            },
          ]
        : [];
    }),
  );
}

interface Session {
  setup: Setup;
  sim: Simulation;
  race: Race;
  vehicle: Vehicle;
  carModel: THREE.Object3D;
  wheels: WheelNode[][];
  world: THREE.Group;
  chase: ChaseCamera;
  cameraIndex: number;
}

let session: Session | undefined;
let paused = false;
/** `#…&demo`: the car drives itself along the driving line. */
let demo = false;
/** `#…&at=<metres>`: start this far along the lap instead of at its start. */
let startAt = 0;

function readSetup(): Setup {
  return {
    track: $<HTMLSelectElement>("track").value,
    layout: $<HTMLSelectElement>("layout").value,
    car: $<HTMLSelectElement>("car").value,
    carClass: Number($<HTMLSelectElement>("class").value) as Setup["carClass"],
    laps: Number($<HTMLSelectElement>("laps").value),
  };
}

function writeHash(setup: Setup, go: boolean): void {
  const p = new URLSearchParams({
    t: setup.track,
    l: setup.layout,
    car: setup.car,
    class: String(setup.carClass),
    laps: String(setup.laps),
  });
  history.replaceState(null, "", `#${p}${go ? "&go" : ""}${demo ? "&demo" : ""}`);
}

function applyHash(): boolean {
  const p = new URLSearchParams(location.hash.slice(1));
  const set = (id: string, value: string | null) => {
    const el = $<HTMLSelectElement>(id);
    if (value && [...el.options].some((o) => o.value === value)) el.value = value;
  };
  set("track", p.get("t"));
  set("layout", p.get("l"));
  set("car", p.get("car"));
  set("class", p.get("class"));
  set("laps", p.get("laps"));
  demo = p.has("demo");
  startAt = Number(p.get("at")) || 0;
  return p.has("go");
}

async function start(setup: Setup): Promise<void> {
  document.body.dataset.ready = "false";
  menu.hidden = true;
  stop();
  const track = tracks.find((t) => t.dir === setup.track)!;
  const car = cars.find((c) => c.id === setup.car)!;
  try {
    status.textContent = `Loading ${track.name}…`;
    const dir = `tracks/${track.dir}`;
    // The road, and the track's environment: the largest model in its models/ folder.
    const environment = manifest.entries
      .filter((e) => e.path.startsWith(`${dir}/models/`) && e.path.endsWith(".glb"))
      .sort((a, b) => b.bytes - a.bytes)[0]?.path;
    const physicsFiles = manifest.entries
      .filter((e) => e.path.startsWith(`${dir}/physics/`) && e.path.endsWith(".physics.json"))
      .map((e) => e.path);
    const [rapier, layout, profiles, road, env, physics, resources, settings, carModel] =
      await Promise.all([
        loadRapier(),
        json<TrackLayout>(`${dir}/layout.json`),
        // The road profiles: the edges, u and the respawn slots (null if the extraction failed).
        json<Record<string, TrackProfile> | null>("game/profiles.json").catch(() => null),
        loadModel(`${dir}/geo/fwd_${setup.layout}.glb`),
        environment ? loadModel(environment) : Promise.resolve(new THREE.Group()),
        Promise.all(
          physicsFiles.map(
            async (p) =>
              [physicsFileKey(p), physicsFromJson(await json<PhysicsObject>(p))] as const,
          ),
        ),
        text(`${dir}/physics_resources.xml`),
        text(car.settings),
        loadModel(car.model),
      ]);

    status.textContent = "Building collision…";
    await nextFrame();
    const world = new THREE.Group();
    world.add(road, env);
    scene.add(world);
    world.updateMatrixWorld(true);
    const roadMeshes: CollisionMesh[] = meshesFromScene(road);
    // The scenery as the original loads it: the files the track's resource list names, by kind.
    const scenery = sceneryFromResources(parsePhysicsResources(resources), new Map(physics));
    const physicsWorld = createTrackWorld(rapier, roadMeshes, scenery);

    const guide = TrackGuide.fromLayout(layout, setup.layout, profiles ?? undefined);
    // From pole position on the grid, or (debugging) from `at` metres along the lap.
    const start = startAt
      ? {
          index: Math.max(
            0,
            guide.samples.findIndex((sample) => sample.distance >= startAt % guide.length),
          ),
          lateral: 0,
        }
      : gridSlot(guide, 0);
    const vehicle = new Vehicle(rapier, physicsWorld, parseGameSettings(settings), guide, {
      carClass: setup.carClass,
      startIndex: start.index,
      startLateral: start.lateral,
    });
    // The original draws the model at the car's `magical_scale`.
    carModel.scale.setScalar(vehicle.modelScale);
    scene.add(carModel);

    const chase = new ChaseCamera(camera, cameraConfigs[0]!);
    session = {
      setup,
      sim: new Simulation(physicsWorld, [vehicle]),
      race: new Race(guide, [vehicle], {
        laps: setup.laps,
        ...(startAt ? { countdown: 0 } : {}),
      }),
      vehicle,
      carModel,
      wheels: wheelNodes(carModel),
      world,
      chase,
      cameraIndex: 0,
    };
    writeHash(setup, true);
    status.textContent = "";
    hud.hidden = false;
    resultsMenu.hidden = true;
    paused = false;
    syncCar();
    chase.snap();
    document.body.dataset.ready = "true";
  } catch (err) {
    status.textContent = `Could not load: ${(err as Error).message}`;
    menu.hidden = false;
    throw err;
  }
}

function stop(): void {
  if (!session) return;
  scene.remove(session.world, session.carModel);
  session.sim.world.free();
  session = undefined;
  hud.hidden = true;
  resultsMenu.hidden = true;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

/** The car's pose as drawn: interpolated between physics steps (see `interpolatedPose`). */
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const wheelTurn = new THREE.Quaternion();
const wheelRoll = new THREE.Quaternion();

const view = {
  position: new THREE.Vector3(),
  quaternion: new THREE.Quaternion(),
  boost: 0,
  velocity: new THREE.Vector3(),
  /** The camera's ground plane: under the car (ride height) along the road normal. */
  ground: { point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0) },
};

/** Places the car model at the pose `alpha` of the way through the current physics step. */
function syncCar(alpha = 1): void {
  if (!session) return;
  session.vehicle.interpolatedPose(alpha, view);
  const { state } = session.vehicle;
  view.boost = state.boost;
  view.velocity.copy(state.velocity);
  view.ground.point
    .copy(state.position)
    .addScaledVector(state.groundNormal, -session.vehicle.rideHeight);
  view.ground.normal.copy(state.groundNormal);
  session.carModel.position.copy(view.position);
  session.carModel.quaternion.copy(view.quaternion);
  // The wheels: down to the road, turned to their heading, rolling on their axle.
  session.wheels.forEach((nodes, i) => {
    const yaw = wheelTurn.setFromAxisAngle(Y_AXIS, state.wheelYaw[i]!);
    const roll = wheelRoll.setFromAxisAngle(X_AXIS, -state.wheelRoll);
    for (const wheel of nodes) {
      wheel.node.position.copy(wheel.position);
      wheel.node.position.y += state.wheelDrop[i]!;
      wheel.node.quaternion.copy(yaw);
      if (wheel.rolls) wheel.node.quaternion.multiply(roll);
      wheel.node.quaternion.multiply(wheel.quaternion);
    }
  });
}

// --- Input ------------------------------------------------------------------------------------

function loadBindings(): Bindings {
  try {
    const saved = localStorage.getItem(BINDINGS_KEY);
    if (saved) return { ...defaultBindings(), ...(JSON.parse(saved) as Bindings) };
  } catch {
    // Ignore unreadable saved bindings.
  }
  return defaultBindings();
}

const input = new InputManager(window, () => navigator.getGamepads(), loadBindings());
const saveBindings = () => localStorage.setItem(BINDINGS_KEY, JSON.stringify(input.bindings));

const ACTION_NAMES: Record<Action, string> = {
  accelerate: "Accelerate",
  brake: "Brake / reverse",
  steerLeft: "Steer left",
  steerRight: "Steer right",
  boost: "Boost",
  camera: "Change camera",
  reset: "Back on track",
  pause: "Pause",
};

function deviceBindings(family: ControllerFamily): Bindings["keyboard"] {
  return family === "keyboard" ? input.bindings.keyboard : input.bindings.gamepad;
}

function glyph(action: Action, family: ControllerFamily): string {
  const b = deviceBindings(family)[action][0];
  return b ? glyphLabel(b, family) : "—";
}

let promptFamily: ControllerFamily | undefined;
function renderPrompts(family: ControllerFamily): void {
  if (family === promptFamily) return;
  promptFamily = family;
  const prompt = (keys: string[], label: string) => {
    const el = document.createElement("span");
    el.className = "prompt";
    for (const k of keys) {
      const g = document.createElement("span");
      g.className = `glyph ${family}`;
      g.textContent = k;
      el.append(g);
    }
    el.append(label);
    return el;
  };
  const steer =
    family === "keyboard"
      ? [glyph("steerLeft", family), glyph("steerRight", family)]
      : [glyph("steerLeft", family).replace(/ ←$/, "")];
  $("prompts").replaceChildren(
    prompt([glyph("accelerate", family)], "Accelerate"),
    prompt([glyph("brake", family)], "Brake"),
    prompt(steer, "Steer"),
    prompt([glyph("boost", family)], "Boost"),
    prompt([glyph("camera", family)], "Camera"),
    prompt([glyph("reset", family)], "Reset"),
    prompt([glyph("pause", family)], "Pause"),
  );
  $("device").textContent = `Using: ${familyName(family)}`;
}

function renderBindings(): void {
  const rows = ACTIONS.map((action) => {
    const tr = document.createElement("tr");
    const name = document.createElement("td");
    name.textContent = ACTION_NAMES[action];
    tr.append(name);
    for (const device of ["keyboard", "gamepad"] as const) {
      const td = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      const family: ControllerFamily =
        device === "keyboard"
          ? "keyboard"
          : promptFamily === "keyboard"
            ? "xbox"
            : (promptFamily ?? "xbox");
      button.textContent =
        input.bindings[device][action].map((b) => glyphLabel(b, family)).join(" / ") || "—";
      button.addEventListener("click", async () => {
        button.textContent = device === "keyboard" ? "Press a key…" : "Press a button…";
        button.classList.add("listening");
        await input.rebind(action, device);
        saveBindings();
        promptFamily = undefined;
        renderBindings();
      });
      td.append(button);
      tr.append(td);
    }
    return tr;
  });
  $("bindings")
    .querySelector("tbody")!
    .replaceChildren(...rows);
}

function controls(frame: InputFrame): VehicleControls {
  return {
    throttle: frame.values.accelerate,
    brake: frame.values.brake,
    steer: frame.steer,
    boost: frame.values.boost >= 0.5,
  };
}

// --- Menus --------------------------------------------------------------------------------------

function setPaused(value: boolean): void {
  paused = value;
  pauseMenu.hidden = !value;
  if (!value) controlsMenu.hidden = true;
}

function openControls(): void {
  renderBindings();
  controlsMenu.hidden = false;
}

$("setup").addEventListener("submit", (e) => {
  e.preventDefault();
  void start(readSetup());
});
$("open-controls").addEventListener("click", openControls);
$("pause-controls").addEventListener("click", openControls);
$("close-controls").addEventListener("click", () => {
  input.cancelRebind();
  controlsMenu.hidden = true;
});
$("reset-bindings").addEventListener("click", () => {
  input.bindings = defaultBindings();
  saveBindings();
  promptFamily = undefined;
  renderBindings();
});
$("resume").addEventListener("click", () => setPaused(false));
const restart = () => {
  if (!session) return;
  const { setup } = session;
  setPaused(false);
  void start(setup);
};
const quit = () => {
  setPaused(false);
  stop();
  history.replaceState(null, "", location.pathname);
  menu.hidden = false;
};
$("restart").addEventListener("click", restart);
$("again").addEventListener("click", restart);
$("quit").addEventListener("click", quit);
$("results-quit").addEventListener("click", quit);

// --- Main loop ------------------------------------------------------------------------------------

const progress = $("progress");
const speedValue = $("speed-value");
const grind = $("grind");
const gearValue = $("gear");
let last = performance.now();

let loopError: string | undefined;

renderer.setAnimationLoop((now) => {
  try {
    frameUpdate(now);
  } catch (err) {
    // Report once instead of throwing every frame.
    const message = `Error: ${(err as Error).message}`;
    if (message !== loopError) console.error(err);
    loopError = message;
    status.textContent = message;
  }
  document.body.dataset.frames = String(Number(document.body.dataset.frames ?? 0) + 1);
});

function frameUpdate(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const frame = input.poll();
  renderPrompts(frame.family);

  if (session) {
    if (frame.pressed.has("pause") && controlsMenu.hidden) setPaused(!paused);
    if (!paused) {
      const { race, vehicle } = session;
      if (frame.pressed.has("reset") && race.canDrive(vehicle)) {
        vehicle.respawn();
        session.chase.snap();
      }
      if (frame.pressed.has("camera") && cameraConfigs.length > 1) {
        session.cameraIndex = (session.cameraIndex + 1) % cameraConfigs.length;
        session.chase.config = cameraConfigs[session.cameraIndex]!;
      }
      const c = demo
        ? { throttle: 1, brake: 0, steer: autopilotSteer(vehicle), boost: false }
        : controls(frame);
      const respawns = vehicle.state.respawns;
      // Held on the grid during the countdown, and coasting after the finish.
      const alpha = session.sim.advance(
        dt,
        (v) => (race.canDrive(v) ? c : NO_INPUT),
        () => race.step(STEP),
      );
      if (vehicle.state.respawns !== respawns) session.chase.snap();
      syncCar(alpha);
      const { state } = vehicle;
      session.chase.update(dt, view);
      // World units are metres (roads are 10–30 wide), so m/s × 3.6 is km/h.
      speedValue.textContent = String(Math.round(Math.abs(state.speed) * 3.6));
      // One label for the car's state at the road edge or past the tyres' grip.
      grind.textContent = state.grinding ? "GRIND" : state.sliding ? "SLIDE" : "DRIFT";
      grind.hidden = !(state.grinding || state.sliding || state.drifting);
      gearValue.textContent = `gear ${state.gear} · boosts ${state.boosts}`;
      updateRaceHud(race);
    }
  }
  renderer.render(scene, camera);
}

const NO_INPUT: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };
const banner = $("banner");
/** Seconds the "GO!" and "FINAL LAP" banners stay up. */
const BANNER_SECONDS = 1.5;

function showBanner(text: string, kind: "" | "small" | "warning" = ""): void {
  if (banner.textContent !== text) banner.textContent = text;
  banner.className = kind;
}

/** Lap counter, timers, banners and, at the finish, the results panel. */
function updateRaceHud(race: Race): void {
  const racer = race.racers[0]!;
  const lap = Math.min(racer.laps + 1, race.laps);
  const best = Race.bestLap(racer);
  const lapTime = racer.finishTime === undefined ? race.time - racer.lapStart : 0;
  progress.textContent = [
    `Lap ${lap}/${race.laps}`,
    `Time ${formatRaceTime(racer.finishTime ?? race.time)}`,
    `Lap time ${formatRaceTime(lapTime)}`,
    ...(best !== undefined ? [`Best ${formatRaceTime(best)}`] : []),
    cameraConfigs[session!.cameraIndex]?.name ?? "",
  ].join(" · ");

  if (race.phase === "countdown") showBanner(String(Math.ceil(race.countdown)));
  else if (racer.finishTime !== undefined) showBanner("");
  else if (racer.wrongWay) showBanner("WRONG WAY", "warning");
  else if (race.time < BANNER_SECONDS && racer.laps === 0) showBanner("GO!");
  else if (
    race.laps > 1 &&
    racer.laps === race.laps - 1 &&
    race.time - racer.lapStart < BANNER_SECONDS
  )
    showBanner("FINAL LAP", "small");
  else showBanner("");

  if (racer.finishTime !== undefined && resultsMenu.hidden) showResults(race);
}

function showResults(race: Race): void {
  const racer = race.racers[0]!;
  const best = Race.bestLap(racer);
  $("results-title").textContent = `Finished · ${ordinal(racer.place ?? 1)}`;
  const row = (label: string, value: string, className = "") => {
    const tr = document.createElement("tr");
    tr.className = className;
    for (const text of [label, value]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    }
    return tr;
  };
  $("lap-times")
    .querySelector("tbody")!
    .replaceChildren(
      ...racer.lapTimes.map((t, i) =>
        row(`Lap ${i + 1}${t === best && race.laps > 1 ? " (best)" : ""}`, formatRaceTime(t)),
      ),
      row("Total", formatRaceTime(racer.finishTime ?? race.time), "total"),
    );
  resultsMenu.hidden = false;
}

function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

// --- Boot ---------------------------------------------------------------------------------------

status.textContent = "Loading…";
loadCatalogue()
  .then(() => {
    status.textContent = "";
    if (applyHash()) void start(readSetup());
  })
  .catch((err: Error) => {
    status.textContent = err.message;
  });
