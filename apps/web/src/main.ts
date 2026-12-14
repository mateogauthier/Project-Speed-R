// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Prototype: pick a track, layout, car and lap count, then race from the start grid with keyboard
 * or gamepad. The setup is mirrored in the URL hash (`#t=t01&l=short&car=mach_6&class=1&laps=2&go`),
 * so a session can be reproduced or opened straight into the race (`go`). Opponents (19 from the
 * menu, `opp=0…19` in the URL for tests, cars picked at random with `seed=<n>`) are driven by the
 * original's AI (docs/gameplay/ai.md) and start ahead of the player on the original's grid. The
 * race itself is `RaceSim` (game), which runs the same with nothing drawn. Debug options: `demo`
 * (the car drives itself), `at=<metres>` (start that far along the lap, racing at once, with the
 * lap counter seeded as if past the line; no opponents) and `aiDebug` (each opponent's scan
 * ahead, its corner sample in red). The race rules are the original's
 * (docs/executable/race-rules.md); the HUD shows what the original's HUD (`0x0042b540`) shows.
 */

import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import {
  ACTIONS,
  applyHiddenNodes,
  applyMaterialExtras,
  ChaseCamera,
  defaultBindings,
  type EventVoice,
  familyName,
  GameAudio,
  type StreamVoice,
  glyphLabel,
  HttpAssetSource,
  InputManager,
  Jumbotron,
  NifAnimator,
  mergeBindings,
  fillUnboundKeys,
  PostEffects,
  POST_MASK_CAR_LAYER,
  POST_MASK_ROAD_LAYER,
  type GradingImage,
  type Action,
  type AssetSource,
  type Bindings,
  type ControllerFamily,
} from "@speed-r/engine";
import {
  modelAssetPath,
  parseGameSettings,
  parseModelResources,
  parsePhysicsResources,
  parsePostSettings,
  parseVehicleCameras,
  physicsFileKey,
  type AssetManifest,
  type PhysicsObject,
  type PostSettings,
  type TrackLayout,
  type TrackProfile,
  type VehicleCameraConfig,
} from "@speed-r/formats";
import {
  autopilotSteer,
  capMatrix,
  endCaps,
  BOOST_FULL_EVENT,
  boostEvent,
  carEventSounds,
  FINAL_LAP_EVENT,
  FINISH_EVENT,
  HEALTH_REFILL_EVENT,
  JACK_JUMP_EVENT,
  LAP_RECORD_EVENT,
  SHUNT_EVENT,
  SPEEDUP_EVENT,
  OBSTACLE_EVENT,
  EXPLOSION_EVENT,
  EngineSound,
  RaceSounds,
  type SoundCue,
  IMPACT_EVENT,
  ImpactSounds,
  SCRAPE_EVENT,
  SKID_EVENT,
  SurfaceSounds,
  type LoopCommand,
  MusicPlaylist,
  musicFadeIn,
  zoneSongName,
  ZoneMusic,
  CarScreenEffect,
  findCarModel,
  formatRaceTime,
  HumanDriver,
  heldControls,
  humanDriverControls,
  loadRapier,
  parseAiSettings,
  physicsFromJson,
  Race,
  type Racer,
  sceneryFromResources,
  playerActions,
  seededRandom,
  speechKey,
  speechSamples,
  SPEECH_EVENT,
  Simulation,
  STEP,
  slowmoScale,
  TRACE_TICKS,
  TraceRecorder,
  Vehicle,
  VehicleAi,
  type CollisionMesh,
  type DriverControls,
  type VehicleControls,
  RaceSim,
  OwnCarPrediction,
  type NetRaceSetup,
  type AiSettings,
} from "@speed-r/game";
import { meshesFromScene } from "./collision.ts";
import { OnlineLobby } from "./lobby-screens.ts";
import type { OnlineClient } from "./net-race.ts";
import { currentLanguage, loadStrings, readGamepads, type MenuScreen } from "./front-menu.ts";
import { applyAnisotropy, loadGraphics, saveGraphics, type Graphics } from "./graphics.ts";
import { ControlsScreen } from "./controls-screen.ts";
import { MenuMusic } from "./menu-music.ts";
import {
  homeScreen,
  optionsScreen,
  graphicsScreen,
  soundScreen,
  pauseScreen as makePauseScreen,
  reopenOptions,
  ourText,
  type ListScreen,
} from "./menu-screens.ts";
import { LoadingScreen } from "./loading-screen.ts";
import { applySound, loadSound, saveSound } from "./sound-settings.ts";
import { singlePlayerScreens } from "./single-player.ts";
import { OriginalHud, type SplitRow } from "./original-hud.ts";
import { RaceHud } from "./race-hud.ts";
import { EngineTrail, SpeedLines, type EffectTextures, type TrailOutlet } from "./car-effects.ts";
import { ObstacleMeshes } from "./obstacle-meshes.ts";
import { Explosions } from "./explosion.ts";
import { Sparks } from "./sparks.ts";
import { ZoneEffect } from "./zone-effect.ts";
import { SunShadows } from "./sun-shadows.ts";
import { TyreTrails, type WheelLocators } from "./tyre-trails.ts";
import { padMeshes } from "./pad-meshes.ts";
import { hideRoadBlockers } from "./road-blockers.ts";
import { PlacingsScreen, endMenuScreen, type PlacingRow } from "./race-end.ts";

const assets: AssetSource = new HttpAssetSource("/assets/");

/** The volume options (sound-settings.ts), as saved. */
let soundSettings = loadSound();
/** The game's sound, loaded with the first race; null when the assets have no sounds. */
let audio: GameAudio | null = null;
let audioLoad: Promise<GameAudio | null> | undefined;
/** The original's race music playlist (its position carries over from race to race). */
let playlist: MusicPlaylist | undefined;
/** The music track playing, if any. */
let music: StreamVoice | undefined;
/** The music's zone mode, and the zone song while it plays (docs/executable/audio.md#music). */
const zoneMusic = new ZoneMusic();
let zoneSong: StreamVoice | undefined;
let zoneSongEnded = false;
const loadAudio = () =>
  (audioLoad ??= GameAudio.load(assets).then((a) => {
    audio = a;
    if (a) {
      applySound(a, soundSettings);
      playlist = new MusicPlaylist(
        (a.group("SR/Music")?.events ?? []).map((path) => ({
          name: path.slice(path.lastIndexOf("/") + 1),
          theme: Number(a.event(path)?.properties["Theme"] ?? 0) > 0,
        })),
      );
    }
    return a;
  }));
// Browsers keep audio suspended until the page is used.
for (const type of ["keydown", "pointerdown"] as const) {
  window.addEventListener(type, () => {
    if (paused) return;
    audio?.resume();
    playMusic();
  });
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const status = $("status");
const menu = $("menu");
/** Shown while the game or a race loads (loading-screen.ts); up from the page's first paint. */
const loading = new LoadingScreen($("loading"));
/** An online race is built and waits for the server's first snapshot behind the loading screen. */
let awaitingServer = false;
const pauseMenu = $("pause");
const controlsMenu = $("controls");
const resultsMenu = $("results");
const hud = $("hud");

// Version 3: a default key for every action (2026-12-13). Version 2 (the original's action set
// and pad defaults, 2026-12-07) is read once and its unbound actions filled; older are dropped.
const BINDINGS_KEY = "speed-r.bindings.v3";
const BINDINGS_KEY_V2 = "speed-r.bindings.v2";

// --- Rendering --------------------------------------------------------------------------------

// The graphics options (graphics.ts). The canvas's own antialiasing (used without the screen
// filter) can only be chosen when it's made, so a change to it applies after a reload.
const graphics = loadGraphics();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: graphics.samples > 0 });
renderer.setPixelRatio(window.devicePixelRatio * graphics.scale);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb4d8);
scene.add(new THREE.HemisphereLight(0xffffff, 0x50505a, 1.8));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(0.4, 1, 0.3);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 15000);
// The track's screen filter (docs/executable/post-effects.md); off with the `nopost` flag.
const post = new PostEffects(renderer);
post.samples = Math.min(graphics.samples, renderer.capabilities.maxSamples);

/** The levels this GPU allows, for the options. */
const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
const maxSamples = renderer.capabilities.maxSamples;

/**
 * Where the HUD's red band starts (ours): the lowest engine speed at which the gearbox shifts up,
 * so the needle crosses it as a gear runs out and stays in it only at the top of the last gear.
 */
function redlineRpm(e: { maxRpm: number; upshiftRpm: number[] }): number {
  const shifts = e.upshiftRpm.slice(0, -1).filter((r) => r > 0 && r < e.maxRpm);
  return shifts.length ? Math.min(...shifts) : e.maxRpm * REDLINE_SHARE;
}

/** Ours: the red band's start when the car has no gears to shift (a share of the top speed). */
const REDLINE_SHARE = 0.85;

/** Ours: the HUD's list shows this many rows, centred on the player (the original-style HUD's 4). */
const STANDING_ROWS = 4;

/** The track's screen filter, from the options; the `nopost`, `ps2post` and `wiipost` flags win. */
function screenFilter(): Graphics["filter"] {
  return noPost ? "off" : ps2Post ? "ps2" : wiiPost ? "wii" : graphics.filter;
}

/**
 * The filter's settings and grading for the options: the Wii's (extracted from the Wii data, in
 * the track's `wii/`) for the Wii filter, else the PS2's (also when the Wii's are missing).
 */
function activePost(s: Session): [PostSettings | null, GradingImage | null] {
  return screenFilter() === "wii" && s.wiiPost[0] ? s.wiiPost : s.post;
}

function configurePost(): void {
  const filter = screenFilter();
  post.exact = filter === "ps2";
  const wii = filter === "wii" && session?.wiiPost[0] != null;
  post.mode = wii ? "wii" : "ps2";
  // The car's effects differ by platform too; a switch starts them again.
  if (session && session.screen.platform !== post.mode) {
    session.screen = new CarScreenEffect(Math.random, post.mode);
  }
  const [settings, grading] = session ? activePost(session) : [null, null];
  post.configure(filter === "off" ? null : settings, grading);
}

/** Applies changed graphics options at once and saves them. */
function setGraphics(next: Graphics): void {
  Object.assign(graphics, next);
  saveGraphics(graphics);
  renderer.setPixelRatio(window.devicePixelRatio * graphics.scale);
  resize();
  post.samples = Math.min(graphics.samples, maxSamples);
  applyAnisotropy(scene, Math.min(graphics.anisotropy, maxAnisotropy));
  if (session) configurePost();
}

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
  applyHiddenNodes(gltf.scene);
  return gltf.scene;
}

const text = async (path: string) => new TextDecoder().decode(await assets.read(path));
const json = async <T>(path: string) => JSON.parse(await text(path)) as T;

/**
 * The caps the original puts on the layout's open road ends and tunnel mouths (`endCaps`), with
 * the models the track's resource list names `track_endcap` and `track_tunnelcap`.
 */
async function trackCaps(
  dir: string,
  layout: TrackLayout,
  variant: string,
  profiles: Record<string, TrackProfile>,
): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = "caps";
  const models = parseModelResources(await text(`${dir}/resources.xml`));
  const load = async (name: string) => {
    const path = models.get(name);
    return path ? loadModel(modelAssetPath(path)).catch(() => null) : null;
  };
  const [end, tunnel] = await Promise.all([load("track_endcap"), load("track_tunnelcap")]);
  for (const cap of endCaps(layout, variant)) {
    const model = cap.kind === "end" ? end : tunnel;
    const piece = layout.pieces.find((p) => p.name === cap.piece);
    const m = model && piece ? capMatrix(piece, cap, profiles) : null;
    if (!m) continue;
    const copy = model!.clone();
    copy.matrixAutoUpdate = false;
    copy.matrix.fromArray(m);
    group.add(copy);
  }
  return group;
}

/**
 * The track's screen-filter settings and its grading texture, or nulls when the files are
 * missing (the grading PNG needs an extraction from after 2026-12-08).
 */
/** An extracted PNG as a texture (the pads' `level_speedup` and its billboard), or undefined. */
async function assetTexture(path: string): Promise<THREE.Texture | undefined> {
  try {
    const data = await assets.read(path);
    const url = URL.createObjectURL(new Blob([data], { type: "image/png" }));
    const texture = await new THREE.TextureLoader().loadAsync(url);
    URL.revokeObjectURL(url);
    return texture;
  } catch {
    return undefined;
  }
}

/** A track's screen filter: its `post_settings.xml` and `grading.png` in `dir`, null if missing. */
async function trackPost(dir: string): Promise<[PostSettings | null, GradingImage | null]> {
  const settings = await text(`${dir}/post_settings.xml`)
    .then(parsePostSettings)
    .catch(() => null);
  const grading = await assets
    .read(`${dir}/grading.png`)
    .then(decodeImage)
    .catch(() => null);
  return [settings, grading];
}

/** Decodes a PNG to RGBA pixels, rows from the top. */
async function decodeImage(data: ArrayBuffer): Promise<GradingImage> {
  const bitmap = await createImageBitmap(new Blob([data]), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const { data: pixels } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  return { width: bitmap.width, height: bitmap.height, data: pixels };
}

// --- Catalogue ---------------------------------------------------------------------------------

interface TrackEntry {
  id: string;
  name: string;
  dir: string;
}
interface CarEntry {
  id: string;
  name: string;
  /** The registry's driver name and two-letter code (the HUD's split-time portraits). */
  driver: string;
  /** The registry's shorter form of the driver's name (`driverAlt`; the HUD's list). */
  shortDriver: string;
  code: string;
  model: string;
  settings: string;
  /** The registry's four ratings (0 to 1): the character screen's stat bars. */
  ratings: readonly number[];
}

let manifest: AssetManifest;
let tracks: TrackEntry[] = [];
let cars: CarEntry[] = [];
let cameraConfigs: VehicleCameraConfig[] = [];
/** The camera the zone switches to (`0x004c3760`), if `cameras.xml` has it. */
const ZONE_CAMERA = "ZoneMode";
let zoneCamera: VehicleCameraConfig | undefined;

async function loadCatalogue(): Promise<void> {
  manifest = await assets.manifest();
  const paths = new Set(manifest.entries.map((e) => e.path));
  tracks = (await json<{ id: string; name: string }[]>("game/tracks.json")).map((t) => ({
    ...t,
    dir: t.id.toLowerCase(),
  }));
  const registry = await json<{
    vehicles: {
      id: string;
      carName: string;
      driver: string;
      driverAlt: string;
      code: string;
      vehicleModel: string;
      ratings: number[];
      team: string;
      color: number[];
    }[];
  }>("game/vehicles.json");
  for (const v of registry.vehicles) carLooks.set(v.id, { team: v.team, color: v.color });
  cars = registry.vehicles.flatMap((v) => {
    const model = findCarModel(paths, v.vehicleModel);
    const settings = `game/vehicle_settings_${v.id}.xml`;
    if (!model || !paths.has(settings)) return [];
    return [
      {
        id: v.id,
        name: v.carName,
        driver: v.driver,
        shortDriver: v.driverAlt || v.driver,
        code: v.code,
        model,
        settings,
        ratings: v.ratings,
      },
    ];
  });
  const cameras = parseVehicleCameras(await text("game/cameras.xml"));
  cameraConfigs = cameras.filter((c) => c.selectable);
  zoneCamera = cameras.find((c) => c.name === ZONE_CAMERA);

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
  /** AI opponents, 0–19. */
  opponents: number;
  /** Picks the opponents' cars and seeds their AI. */
  seed: number;
  /**
   * An online race's cars, every seat's in the grid's order (`opponents` and the player's `car`
   * are then unused), and which seats a bot drives; the server's (net-race.ts).
   */
  field?: string[];
  bots?: boolean[];
  /** The seat of `field` this browser drives, if any (else it watches the first). */
  seat?: number;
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

/** A car in the scene: its vehicle, model and wheel nodes, and its AI for an opponent. */
interface Car {
  /** The car's name (the race summary's name column). */
  name: string;
  /** Its driver's name and code (the HUD's split-time list and finish notice). */
  driver?: string;
  /** The shorter form of the driver's name, for the HUD's list. */
  shortDriver?: string;
  /** The vehicle id (the speech portrait `portrait_<id>`). */
  id?: string;
  code?: string;
  vehicle: Vehicle;
  model: THREE.Object3D;
  wheels: WheelNode[][];
  ai?: VehicleAi;
  /** `aiDebug`: the scan's sample points. */
  scan?: THREE.Points;
  /** The engine trail (car-effects.ts), when the model has exhaust outlets. */
  trail?: EngineTrail;
  /** The tyre trails (tyre-trails.ts), when the model has wheel locators, and the respawns seen. */
  tyres?: TyreTrails;
  tyreRespawns?: number;
  /** The original's engine sound for this car, and its playing event once loaded. */
  engine: EngineSound;
  engineVoice?: EventVoice | null;
  /** A human driver's skid and scrape (the original gives other cars none). */
  surface?: { rules: SurfaceSounds; skid: LoopSound; scrape: LoopSound };
}

/** A looping event started and stopped by the game's rules; it may still be loading. */
class LoopSound {
  private voice: Promise<EventVoice | null> | null = null;
  current: EventVoice | null = null;
  constructor(private readonly event: string) {}

  apply(command: LoopCommand): void {
    if (!audio || !command) return;
    if (command === "start") {
      const voice = audio.playLoop(this.event);
      this.voice = voice;
      void voice.then((v) => {
        if (this.voice === voice) this.current = v;
        else v?.stop();
      });
      return;
    }
    const voice = this.voice;
    this.voice = null;
    this.current = null;
    void voice?.then((v) => v?.stop(command === "stop"));
  }

  stop(): void {
    this.apply("stop");
  }
}

interface Session {
  setup: Setup;
  /** The track's screen-filter settings and grading, kept for the graphics options. */
  post: [PostSettings | null, GradingImage | null];
  /** The same from the Wii data, for the Wii filter (nulls without the Wii data). */
  wiiPost: [PostSettings | null, GradingImage | null];
  /** The race's results were shown (once: the placings, then the end menu, stay as left). */
  resultsShown?: boolean;
  /** The player's speed lines (car-effects.ts). */
  speedLines?: SpeedLines;
  /**
   * Seconds left of the HUD's final-lap and best-lap notes, set by the stats' pulses, and of the
   * original HUD's finish notice (`PlayerWins`), set once when the player finishes.
   */
  notes: { finalLap: number; best: number; wins: number; finished: boolean };
  /** The race without its drawing (race-sim.ts in game); `sim` and `race` are its parts. */
  raceSim: RaceSim;
  /** An online race's connection (net-race.ts): its snapshots correct every car. */
  remote?: OnlineClient;
  /** Physics steps run, matched to the server's at its first snapshot. */
  tick: number;
  /** An online race's seat of each of our cars, in the server's order (its snapshots'). */
  pool?: number[];
  /** Playing online: our own car, run ahead of the server and kept to it. */
  prediction?: OwnCarPrediction;
  /**
   * Online: the other players' controls by server seat, from the latest snapshot (without their
   * presses), which drive their cars here until the next.
   */
  remoteControls?: (DriverControls | undefined)[];
  sim: Simulation;
  race: Race;
  vehicle: Vehicle;
  /** The track's obstacles as drawn, and their flying hull pieces. */
  obstacles: ObstacleMeshes | null;
  /** The wrecks' explosion and the cars' sparks (explosion.ts, sparks.ts). */
  explosions: Explosions;
  sparks: Sparks;
  /** The zone's particle tunnel for the player's car (zone-effect.ts). */
  zone: ZoneEffect;
  /** The player's zone count last tick (`HandlingState.zones`): a rise is a new zone. */
  zones: number;
  /** The zone's camera is on. */
  zoneCamera: boolean;
  /** The player car's effects on the screen filter (screen-effect.ts in game). */
  screen: CarScreenEffect;
  /** The cars' shadows from the sun (sun-shadows.ts). */
  shadows: SunShadows;
  /** Every car, the player's first. */
  cars: Car[];
  world: THREE.Group;
  chase: ChaseCamera;
  cameraIndex: number;
  /** The stadium screens showing a piece of the screen (`jumbotrn`). */
  jumbotron: Jumbotron;
  animator: NifAnimator;
  /** The scene time the models' animation plays on: race time, slowed with the slow motion. */
  sceneTime: number;
  /** `telemetry`: the player's car's last seconds, saved with `TRACE_KEY`. */
  recorder?: TraceRecorder;
  /** The impact sounds' shared wait (the original's global). */
  impacts: ImpactSounds;
  /** The human racer's lap and finish sounds. */
  raceSounds: RaceSounds;
}

let session: Session | undefined;
/** The running session, for code where a parameter named `session` hides it. */
const currentSession = () => session;
let paused = false;
/** `#…&demo`: the car drives itself along the driving line. */
let demo = false;
let noPost = false;
let ps2Post = false;
let wiiPost = false;
/**
 * `#…&telemetry`: logs every step that kicks the player's car along the track's up by more than
 * `KICK_SPEED`, with where the kick came from, to the console and `window.speedrKicks`; and
 * records the car's last `TRACE_TICKS` ticks, saved as a JSON file with `TRACE_KEY` (or read
 * with `window.speedrTrace()`).
 */
let telemetry = false;
/** Saves the recorded trace (`telemetry`; ours). */
const TRACE_KEY = "F9";
/** A kick worth logging (m/s in one step; ours). */
const KICK_SPEED = 1.5;
/** One logged kick. */
interface Kick {
  time: number;
  track: string;
  layout: string;
  distance: number;
  piece: number;
  speed: number;
  kick: number;
  cause: "handling" | "push" | "step";
  handling: number;
  push: number;
  step: number;
  contacts: number;
  maxDepth: number;
  onShape: boolean;
  wheels: number;
  jumping: boolean;
  grinding: boolean;
  edgeImpact: number;
  sinceHit: number;
}
const kicks: Kick[] = [];
(globalThis as { speedrKicks?: Kick[] }).speedrKicks = kicks;
/** `#…&at=<metres>`: start this far along the lap instead of at its start. */
let startAt = 0;
/** `#…&aiDebug`: draw each opponent's scan ahead. */
let aiDebug = false;
/** Opponents and seed when the menu has none to say (the URL's `opp` and `seed`). */
let seed = 1;

function readSetup(): Setup {
  return {
    track: $<HTMLSelectElement>("track").value,
    layout: $<HTMLSelectElement>("layout").value,
    car: $<HTMLSelectElement>("car").value,
    carClass: Number($<HTMLSelectElement>("class").value) as Setup["carClass"],
    laps: Number($<HTMLSelectElement>("laps").value),
    opponents: Number($<HTMLSelectElement>("opponents").value),
    seed,
  };
}

function writeHash(setup: Setup, go: boolean): void {
  const p = new URLSearchParams({
    t: setup.track,
    l: setup.layout,
    car: setup.car,
    class: String(setup.carClass),
    laps: String(setup.laps),
    opp: String(setup.opponents),
    seed: String(setup.seed),
  });
  const flags = `${go ? "&go" : ""}${demo ? "&demo" : ""}${aiDebug ? "&aiDebug" : ""}${noPost ? "&nopost" : ""}${ps2Post ? "&ps2post" : ""}${wiiPost ? "&wiipost" : ""}${telemetry ? "&telemetry" : ""}`;
  history.replaceState(null, "", `#${p}${flags}`);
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
  set("opponents", p.get("opp"));
  seed = Number(p.get("seed")) || 1;
  aiDebug = p.has("aiDebug");
  demo = p.has("demo");
  noPost = p.has("nopost");
  ps2Post = p.has("ps2post");
  wiiPost = p.has("wiipost");
  telemetry = p.has("telemetry");
  startAt = Number(p.get("at")) || 0;
  return p.has("go");
}

async function start(setup: Setup): Promise<void> {
  slowmo.left = 0;
  slowmo.sinceHit = -1;
  raceSummary?.hide();
  endScreen?.hide();
  document.body.dataset.ready = "false";
  menu.hidden = true;
  awaitingServer = false;
  const track = tracks.find((t) => t.dir === setup.track)!;
  loading.show(ourText().loadingTrack.replace("{track}", track.name));
  menuMusic?.stop();
  stop();
  const byId = (id: string) => {
    const found = cars.find((c) => c.id === id);
    if (!found) throw new Error(`No car ${id} in this extraction`);
    return found;
  };
  // An online race's seats with ours (or, watching, the first) listed first: the rest of the page
  // knows the player as the first car. Each keeps its grid slot (`RaceSim`'s `pool`).
  const own = setup.seat ?? 0;
  const order = setup.field && [own, ...[...setup.field.keys()].filter((k) => k !== own)];
  const field = order?.map((k) => setup.field![k]!);
  const bots = order?.map((k) => Boolean(setup.bots?.[k]));
  const car = byId(field?.[0] ?? setup.car);
  // The opponents' cars, at random from the catalogue without repeats or the player's car while
  // there are enough (ours: the original's choice of opponents isn't read), and their AI's
  // generator; or an online race's, as its server chose them.
  const random = seededRandom(setup.seed);
  let opponents: CarEntry[];
  if (field) opponents = field.slice(1).map(byId);
  else {
    const pool = cars.filter((c) => c.id !== car.id);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    opponents = startAt
      ? []
      : Array.from({ length: setup.opponents }, (_, k) => pool[k % pool.length] ?? car);
  }
  // Whether the first seat is driven here (else it's an online race's bot, and we watch it).
  const driven = !demo && !bots?.[0];
  try {
    const dir = `tracks/${track.dir}`;
    // The road, and the track's environment: the largest model in its models/ folder.
    const environment = manifest.entries
      .filter((e) => e.path.startsWith(`${dir}/models/`) && e.path.endsWith(".glb"))
      .sort((a, b) => b.bytes - a.bytes)[0]?.path;
    const physicsFiles = manifest.entries
      .filter((e) => e.path.startsWith(`${dir}/physics/`) && e.path.endsWith(".physics.json"))
      .map((e) => e.path);
    const aiFile = `game/ai_settings_class${setup.carClass}_class${setup.carClass}.xml`;
    // The bar counts the files below: 11 for the track and the player's car, one per rival.
    const counted = loading.track.bind(loading);
    loading.count(11 + opponents.length);
    const [
      rapier,
      layout,
      profiles,
      road,
      env,
      physics,
      resources,
      settings,
      carModel,
      aiText,
      rivals,
      [postSettings, grading],
      wiiPost,
    ] = await Promise.all([
      counted(loadRapier()),
      counted(json<TrackLayout>(`${dir}/layout.json`)),
      // The road profiles: the edges, u and the respawn slots (null if the extraction failed).
      counted(json<Record<string, TrackProfile> | null>("game/profiles.json").catch(() => null)),
      counted(loadModel(`${dir}/geo/fwd_${setup.layout}.glb`)),
      counted(environment ? loadModel(environment) : Promise.resolve(new THREE.Group())),
      counted(
        Promise.all(
          physicsFiles.map(
            async (p) =>
              [physicsFileKey(p), physicsFromJson(await json<PhysicsObject>(p))] as const,
          ),
        ),
      ),
      counted(text(`${dir}/physics_resources.xml`)),
      counted(text(car.settings)),
      counted(loadModel(car.model)),
      counted(opponents.length || bots?.[0] ? text(aiFile) : Promise.resolve("")),
      Promise.all(
        opponents.map((c) =>
          counted(
            (async () => ({
              name: c.name,
              id: c.id,
              driver: c.driver,
              shortDriver: c.shortDriver,
              code: c.code,
              settings: await text(c.settings),
              model: await loadModel(c.model),
            }))(),
          ),
        ),
      ),
      counted(trackPost(dir)),
      counted(trackPost(`${dir}/wii`)),
    ]);

    loading.say(ourText().buildingTrack);
    await nextFrame();
    const world = new THREE.Group();
    // `#…&hide=<node>[,<node>…]`: hides the scenery's nodes of those names (debugging what the
    // scenery draws, e.g. Skorost's GONDOLA group crossing the road).
    const hidden = new URLSearchParams(location.hash.slice(1)).get("hide")?.split(",") ?? [];
    if (hidden.length) env.traverse((o) => void (hidden.includes(o.name) && (o.visible = false)));
    world.add(road, env);
    const caps = profiles ? await trackCaps(dir, layout, setup.layout, profiles) : null;
    if (caps) world.add(caps);
    // The road and its caps for the Wii filter's mask.
    for (const part of [road, caps]) part?.traverse((o) => o.layers.enable(POST_MASK_ROAD_LAYER));
    scene.add(world);
    world.updateMatrixWorld(true);
    const roadMeshes: CollisionMesh[] = meshesFromScene(road);
    // The scenery as the original loads it: the files the track's resource list names, by kind.
    const scenery = sceneryFromResources(parsePhysicsResources(resources), new Map(physics));
    // The race itself (race-sim.ts in game): the player's seat first (the original's pool), at
    // the back of the grid, or (debugging) `at` metres along the lap; the opponents ahead, driven
    // by the original's AI.
    let ai: AiSettings | undefined;
    if (rivals.length || !driven) {
      const parsed = parseAiSettings(parseGameSettings(aiText));
      if (parsed.missing.length) console.warn(`${aiFile}: missing ${parsed.missing.join(", ")}`);
      ai = parsed.settings;
    }
    // The track's environment id (`T01`…), for the fastest-time key.
    const environmentId = track.id.toUpperCase();
    const raceSim = new RaceSim(
      rapier,
      { layout, route: setup.layout, profiles, road: roadMeshes, scenery },
      [
        { settings: parseGameSettings(settings), bot: Boolean(bots?.[0]) },
        ...rivals.map((r, k) => ({
          settings: parseGameSettings(r.settings),
          bot: bots?.[k + 1] ?? true,
        })),
      ],
      {
        laps: setup.laps,
        carClass: setup.carClass,
        ai,
        random,
        seed: setup.seed,
        startAt,
        pool: order,
        record: (_racer, time) =>
          fastestTimeCheck(fastestTimeKey(environmentId, setup), time, car.name),
      },
    );
    const { guide } = raceSim;
    // Scenery the layout drives through at a car's height (road-blockers.ts, ours).
    const blockers = hideRoadBlockers(env, guide);
    if (blockers.length) console.info(`Hidden scenery across the road: ${blockers.join(", ")}`);
    // The pads drawn on the road with the track's pad texture (`level_speedup`) and the
    // billboard (`level_speedup_billboard`), when the extraction has them. `&nopads` hides them.
    if (!new URLSearchParams(location.hash.slice(1)).has("nopads")) {
      const [padMap, signMap] = await Promise.all([
        assetTexture(`${dir}/${track.dir.toLowerCase()}tspd1_colr.png`),
        assetTexture("tracks/generic/t99tspdb1_colr.png"),
      ]);
      world.add(padMeshes(layout, guide, padMap, signMap));
    }
    // The track's obstacles (`level_obstacle`) on the layout's road, as drawn.
    const { obstacles } = raceSim;
    let obstacleMeshes: ObstacleMeshes | null = null;
    const obstaclePath = parseModelResources(await text(`${dir}/resources.xml`)).get(
      "level_obstacle",
    );
    const obstacleModel = obstaclePath
      ? await loadModel(modelAssetPath(obstaclePath)).catch(() => null)
      : null;
    if (obstacleModel && obstacles.obstacles.length) {
      obstacleMeshes = new ObstacleMeshes(obstacleModel, obstacles.obstacles);
      world.add(obstacleMeshes.group);
    }
    const vehicle = raceSim.vehicles[0]!;
    // The original draws the model at the car's `magical_scale`.
    carModel.scale.setScalar(vehicle.modelScale);
    carModel.traverse((o) => o.layers.enable(POST_MASK_CAR_LAYER));
    scene.add(carModel);
    const carList: Car[] = [
      {
        name: car.name,
        id: car.id,
        driver: car.driver,
        shortDriver: car.shortDriver,
        code: car.code,
        vehicle,
        model: carModel,
        wheels: wheelNodes(carModel),
        // The player's car has a human driver, unless it drives itself (`demo`) or we watch it.
        engine: new EngineSound(driven),
        ai: raceSim.bots[0],
        surface: !driven
          ? undefined
          : {
              rules: new SurfaceSounds(),
              skid: new LoopSound(SKID_EVENT),
              scrape: new LoopSound(SCRAPE_EVENT),
            },
      },
    ];
    rivals.forEach((rival, k) => {
      const opponent = raceSim.vehicles[k + 1]!;
      rival.model.scale.setScalar(opponent.modelScale);
      scene.add(rival.model);
      const entry: Car = {
        name: rival.name,
        id: rival.id,
        driver: rival.driver,
        shortDriver: rival.shortDriver,
        code: rival.code,
        vehicle: opponent,
        model: rival.model,
        wheels: wheelNodes(rival.model),
        engine: new EngineSound(false),
        ai: raceSim.bots[k + 1],
      };
      if (aiDebug) {
        entry.scan = new THREE.Points(
          new THREE.BufferGeometry(),
          new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, vertexColors: true }),
        );
        scene.add(entry.scan);
      }
      carList.push(entry);
    });

    // The cars' shadows from the sun (sun-shadows.ts): the track receives, before the effects
    // join the world.
    const shadows = new SunShadows(renderer, scene);
    shadows.addTrack(world);
    for (const c of carList) shadows.addCar(c.model);
    // The cars' engine trails (from their models' exhaust outlets) and the player's speed lines
    // (car-effects.ts), in the race's world so they go with it.
    const fx: EffectTextures = {
      trail: await assetTexture("game/fx/enginetrail_texture_0.png"),
      diamonds: await assetTexture("game/fx/enginetrail_shot_diamonds_texture_0.png"),
      corona: await assetTexture("game/fx/corona_texture_0.png"),
      speedLines: await assetTexture("game/fx/speedlines_0.png"),
    };
    await Promise.all(
      carList.map(async (c, k) => {
        const modelPath = k === 0 ? car.model : opponents[k - 1]?.model;
        if (!modelPath) return;
        try {
          const outlets = JSON.parse(
            new TextDecoder().decode(
              await assets.read(modelPath.replace(/\.glb$/i, ".trail.json")),
            ),
          ) as TrailOutlet[];
          c.trail = new EngineTrail(outlets, fx);
          c.model.add(c.trail.local);
          world.add(c.trail.world);
        } catch {
          // No outlets for this model in the extraction.
        }
      }),
    );
    const speedLines = new SpeedLines(fx);
    world.add(speedLines.mesh);
    // The tyre trails from each model's wheel locators, the sparks and the wrecks' explosion.
    const tyreTexture = (await assetTexture("game/fx/tyre_trail_textures.png")) ?? null;
    await Promise.all(
      carList.map(async (c, k) => {
        const modelPath = k === 0 ? car.model : opponents[k - 1]?.model;
        if (!modelPath) return;
        try {
          const wheels = JSON.parse(
            new TextDecoder().decode(
              await assets.read(modelPath.replace(/\.glb$/i, ".wheels.json")),
            ),
          ) as WheelLocators;
          c.tyres = new TyreTrails(wheels, tyreTexture);
          world.add(c.tyres.mesh);
        } catch {
          // No wheel locators for this model in the extraction.
        }
      }),
    );
    const sparks = new Sparks();
    world.add(sparks.object);
    const explosions = new Explosions({
      flash: await assetTexture("game/fx/explosion_flash_0.png"),
      smoke: await assetTexture("game/fx/explosion_cartoon_smoke.png"),
      ribbons: await assetTexture("game/fx/explosion_ribbons.png"),
    });
    world.add(explosions.group);
    const zone = new ZoneEffect((await assetTexture("game/fx/camera_flash.png")) ?? null);
    world.add(zone.group);
    // The zone's emblem in the screen filter (`pyros`, found by the car's effect object).
    post.emblem?.dispose();
    post.emblem = (await assetTexture("game/fx/pyros.png")) ?? null;

    const chase = new ChaseCamera(camera, cameraConfigs[0]!);
    // The models' own animation (glows, banners, screens, the obstacles' lights), before the
    // screens take their textures.
    const animator = new NifAnimator(world);
    animator.update(0);
    const jumbotron = new Jumbotron(renderer);
    jumbotron.attach(world);
    applyAnisotropy(scene, Math.min(graphics.anisotropy, maxAnisotropy));
    session = {
      setup,
      post: [postSettings, grading],
      wiiPost,
      speedLines,
      notes: { finalLap: 0, best: 0, wins: 0, finished: false },
      raceSim,
      remote: setup.field ? online?.connection : undefined,
      pool: order,
      prediction: setup.field && driven ? new OwnCarPrediction() : undefined,
      tick: 0,
      sim: raceSim.simulation,
      obstacles: obstacleMeshes,
      explosions,
      sparks,
      zone,
      zones: 0,
      zoneCamera: false,
      screen: new CarScreenEffect(),
      shadows,
      race: raceSim.race,
      vehicle,
      cars: carList,
      world,
      chase,
      cameraIndex: 0,
      jumbotron,
      animator,
      sceneTime: 0,
      recorder: telemetry ? new TraceRecorder(vehicle, TRACE_TICKS, STEP) : undefined,
      impacts: new ImpactSounds(),
      raceSounds: new RaceSounds(),
    };
    // An online race comes from its server, not the link.
    if (!setup.field) writeHash(setup, true);
    // Online, the race waits for every player's load: the screen stays until the server starts it.
    if (setup.field) {
      awaitingServer = true;
      loading.count(0);
      loading.say(ourText().waitingPlayers);
    } else loading.hide();
    hud.hidden = false;
    resultsMenu.hidden = true;
    paused = false;
    syncCars();
    // The track's screen filter, as the options and flags choose (`ps2post`: the original's
    // buffer sizes, low resolution on today's screens).
    configurePost();
    chase.snap();
    startEngineSounds(session);
    startMusic(session, track.name);
    document.body.dataset.ready = "true";
  } catch (err) {
    // Back to the menus, saying why (the old setup form only when they never came).
    loading.hide();
    status.textContent = ourText().loadFailed.replace("{error}", (err as Error).message);
    if (mainScreen) showScreen(mainScreen);
    else menu.hidden = false;
    throw err;
  }
}

function stop(): void {
  if (!session) return;
  scene.remove(session.world);
  for (const c of session.cars) {
    scene.remove(c.model);
    if (c.scan) scene.remove(c.scan);
  }
  for (const c of session.cars) {
    c.engineVoice?.stop();
    c.surface?.skid.stop();
    c.surface?.scrape.stop();
  }
  music?.stop();
  music = undefined;
  session.sim.world.free();
  session.jumbotron.dispose();
  session.explosions.dispose();
  session.zone.dispose();
  endZoneSong();
  session.sparks.dispose();
  session.shadows.dispose(renderer);
  for (const c of session.cars) c.tyres?.dispose();
  post.configure(null);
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
  /** The track's direction at the car, and the camera's up source (`0x004c47f0`). */
  trackForward: new THREE.Vector3(0, 0, -1),
  upSource: new THREE.Vector3(0, 1, 0),
};

const pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };

/**
 * Places every car model at the pose `alpha` of the way through the current physics step; the
 * player's pose is also the camera's view.
 */
function syncCars(alpha = 1): void {
  if (!session) return;
  for (const car of session.cars) syncCar(car, alpha);
  const { vehicle } = session;
  vehicle.interpolatedPose(alpha, view);
  const { state } = vehicle;
  view.boost = state.boost;
  view.velocity.copy(state.velocity);
  view.ground.point.copy(state.position).addScaledVector(state.groundNormal, -vehicle.rideHeight);
  view.ground.normal.copy(state.groundNormal);
  const hs = vehicle.handling.state;
  view.trackForward.copy(hs.trackForward);
  const touching = hs.bodyContact || hs.wheels.some((w) => w.grounded);
  view.upSource.copy(touching ? hs.groundNormal : hs.trackUp);
}

/** Places one car's model and wheels, and (`aiDebug`) its scan points. */
function syncCar(car: Car, alpha: number): void {
  car.vehicle.interpolatedPose(alpha, pose);
  const { state } = car.vehicle;
  car.model.position.copy(pose.position);
  car.model.quaternion.copy(pose.quaternion);
  if (car.scan && car.ai) {
    const fs = car.ai.driver.followSpline;
    const points = fs.samples.flatMap((s) => s.position.toArray());
    const colours = fs.samples.flatMap((_, i) => (i === fs.corner ? [1, 0, 0] : [1, 1, 0]));
    car.scan.geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    car.scan.geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  }
  // The wheels: down to the road, turned to their heading, rolling on their axle.
  car.wheels.forEach((nodes, i) => {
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
    if (saved) return mergeBindings(JSON.parse(saved));
    const older = localStorage.getItem(BINDINGS_KEY_V2);
    if (older) {
      const bindings = fillUnboundKeys(mergeBindings(JSON.parse(older)));
      localStorage.setItem(BINDINGS_KEY, JSON.stringify(bindings));
      localStorage.removeItem(BINDINGS_KEY_V2);
      return bindings;
    }
  } catch {
    // Ignore unreadable saved bindings.
  }
  return defaultBindings();
}

const input = new InputManager(window, readGamepads, loadBindings());
const saveBindings = () => localStorage.setItem(BINDINGS_KEY, JSON.stringify(input.bindings));
const human = new HumanDriver();

/** Car-fu moves: read from the pad like the original, but the handling has no car-fu yet. */
const NOT_YET = " (car-fu, not in the game yet)";
const ACTION_NAMES: Record<Action, string> = {
  accelerate: "Accelerate",
  brake: "Brake / reverse",
  steerLeft: "Steer left",
  steerRight: "Steer right",
  strafeLeft: "Strafe left (while sliding)",
  strafeRight: "Strafe right (while sliding)",
  boost: "Boost",
  shuntLeft: "Shunt left" + NOT_YET,
  shuntRight: "Shunt right" + NOT_YET,
  spin: "Spin" + NOT_YET,
  handBrake: "Hand brake (no effect found yet)",
  jackForward: "Jack jump forward" + NOT_YET,
  jackBack: "Jack jump back" + NOT_YET,
  jackLeft: "Jack jump left" + NOT_YET,
  jackRight: "Jack jump right" + NOT_YET,
  jumpJack: "Jump jack" + NOT_YET,
  lifeSupport: "Life support" + NOT_YET,
  camera: "Change camera",
  reset: "Back on track",
  pause: "Pause",
};

let promptFamily: ControllerFamily | undefined;
/** The family of the last pad used, for the controls screen's button names. */
let padFamily: ControllerFamily = "xbox";
/** The device in use, on the race setup. */
function renderPrompts(family: ControllerFamily): void {
  if (family === promptFamily) return;
  promptFamily = family;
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

// --- Menus --------------------------------------------------------------------------------------

function setPaused(value: boolean): void {
  paused = value;
  // For headless checks.
  document.body.dataset.paused = String(value);
  if (value) {
    audio?.suspend();
    music?.pause();
    zoneSong?.pause();
  } else {
    audio?.resume();
    playMusic();
  }
  if (pauseScreen) {
    if (value) {
      pauseScreen.select("ResumeGame");
      pauseScreen.show();
    } else {
      pauseScreen.hide();
      // Out of the race's controls screen too (restart or quit can't come from it, but be sure).
      if (session) controlsScreen?.hide();
    }
  } else pauseMenu.hidden = !value;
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
  // An online race is the room's: only its host starts one, from the room.
  if (!session || session.remote) return;
  const { setup } = session;
  setPaused(false);
  void start(setup);
};
const quit = () => {
  // Online: leaving the race leaves the room (the server says so, and the lobby shows).
  if (session?.remote && online) {
    online.leaveRoom();
    return;
  }
  setPaused(false);
  stop();
  history.replaceState(null, "", location.pathname);
  raceSummary?.hide();
  endScreen?.hide();
  pauseScreen?.hide();
  if (mainScreen) showScreen(mainScreen);
  // A race started from the address (a reload keeps it) has no menus yet: make them now.
  else void openFrontMenu().then(() => (menu.hidden = !!mainScreen));
};
$("restart").addEventListener("click", restart);
$("again").addEventListener("click", restart);
$("quit").addEventListener("click", quit);
$("results-quit").addEventListener("click", quit);

// --- Main loop ------------------------------------------------------------------------------------

// Our race HUD (race-hud.ts); `&originalhud` draws the original's (original-hud.ts) over it,
// keeping only our start lights.
let raceHud: RaceHud | null = null;
let originalHud: OriginalHud | null = null;
void RaceHud.create(assets).then((h) => {
  raceHud = h;
  hud.append(h.element);
  if (new URLSearchParams(location.hash.slice(1)).has("originalhud")) {
    h.lightsOnly(true);
    void OriginalHud.create(assets).then((o) => {
      originalHud = o;
      hud.append(o.element);
    });
  }
});
let last = performance.now();
/** The car-fu slow motion's seconds left, and the player's car's `sinceHit` last frame (−1: none yet). */
const slowmo = { left: 0, sinceHit: -1 };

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
  // An online race the server has started: off with the loading screen.
  if (awaitingServer && session?.remote?.started) {
    awaitingServer = false;
    loading.hide();
  }
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const frame = input.poll();
  const pausePressed = frame.pressed.has("pause") && !swallowPause;
  swallowPause = false;
  if (frame.family !== "keyboard") padFamily = frame.family;
  renderPrompts(frame.family);

  if (session) {
    // Not while the controls screen is open (Escape there cancels or goes back), nor just after
    // a menu's back closed the pause menu or the controls.
    const canPause =
      controlsMenu.hidden &&
      (controlsScreen?.element.hidden ?? true) &&
      (raceSummary?.element.hidden ?? true) &&
      (endScreen?.element.hidden ?? true);
    if (pausePressed && canPause) setPaused(!paused);
    // An online race goes on under the pause menu.
    if (!paused || session.remote) {
      const { race, vehicle, remote } = session;
      if (frame.pressed.has("reset") && race.canDrive(vehicle) && !remote) {
        vehicle.respawn();
        session.chase.snap();
      }
      if (frame.pressed.has("camera") && cameraConfigs.length > 1) {
        session.cameraIndex = (session.cameraIndex + 1) % cameraConfigs.length;
        session.chase.config = cameraConfigs[session.cameraIndex]!;
      }
      const demoControls: VehicleControls = {
        throttle: 1,
        brake: 0,
        steer: autopilotSteer(vehicle),
        boost: false,
      };
      if (!demo) human.setActions(playerActions(frame));
      let playerControls: VehicleControls | DriverControls = NO_INPUT;
      // The player's seat; the opponents' AI drives them inside the race (`RaceSim`). Online, the
      // player's controls go to the server too, and the other players' cars drive with the
      // controls the latest snapshot says they used.
      const drive = (seat: number, v: Vehicle): VehicleControls | DriverControls => {
        if (seat !== 0) {
          const server = session!.pool?.[seat] ?? seat;
          return session!.remoteControls?.[server] ?? NO_INPUT;
        }
        playerControls = controlsFor(v);
        if (remote && "driver" in playerControls) {
          remote.sendControls(session!.tick, playerControls);
          session!.prediction?.sent(session!.tick, performance.now());
        }
        return playerControls;
      };
      const controlsFor = (v: Vehicle): VehicleControls | DriverControls => {
        if (!demo) {
          // Every tick reads the player (`0x0042cf40`), so a press made while the car can't
          // drive is used up there and not kept for later. Held on the grid (state 1) every
          // input but the boost is read, and the car only revs its engine for the start boost.
          const stateFour = v.state.destroyed;
          const beforeStart = race.held(v);
          return humanDriverControls(
            human.tick({
              enabled: (race.canDrive(v) || beforeStart) && !stateFour,
              beforeStart,
              stateFour,
            }),
          );
        }
        return race.canDrive(v) ? demoControls : NO_INPUT;
      };
      const respawns = vehicle.state.respawns;
      const { notes } = session;
      // Held on the grid until green, and coasting after the finish (ours: the original's
      // autopilot drives on). The stats' pulses last one step, so they're read after each.
      // The car-fu slow motion (slowmo.ts): a new hit on the player's car (its `sinceHit` back
      // to 0) starts it; it runs on real time and scales the simulation's.
      if (slowmo.sinceHit >= 0 && vehicle.state.sinceHit < slowmo.sinceHit) {
        slowmo.left = vehicle.settings.slowmoDuration;
      }
      slowmo.sinceHit = vehicle.state.sinceHit;
      // Not online: the server's race runs at its own pace.
      const timeScale = remote ? 1 : slowmoScale(slowmo.left, vehicle.settings.slowmoDuration);
      slowmo.left = Math.max(0, slowmo.left - dt);
      let seconds = dt * timeScale;
      if (remote) {
        // Held on the grid until the server starts the race. Each new snapshot puts every car
        // where the server has it, carried on by the steps we're ahead of it (or back by those
        // we're behind); our step count starts at the first one's, so we show the race about
        // the snapshots' travel time late.
        const snapshot = remote.take();
        if (snapshot) {
          if (session.tick === 0) session.tick = snapshot.tick;
          const { pool, prediction } = session;
          // Playing: our car runs ahead of the server, kept to it by the prediction
          // (prediction.ts in game); the others are carried on by the round trip, to be where
          // the server will have them when our controls reach it.
          const ahead = prediction
            ? Math.min(prediction.rtt, MAX_AHEAD)
            : Math.max(-MAX_AHEAD, Math.min(MAX_AHEAD, (session.tick - snapshot.tick) * STEP));
          session.remoteControls = snapshot.controls.map(heldControls);
          session.raceSim.vehicles.forEach((v, k) => {
            const seat = pool?.[k] ?? k;
            const car = snapshot.cars[seat];
            if (!car) return;
            // A player who left: a bot drives the car on the server, and so here.
            if (snapshot.taken[seat] && k !== 0) session!.raceSim.takeOver(k);
            const ack = snapshot.acks[seat];
            if (k === 0 && prediction && ack !== undefined) {
              prediction.reconcile(v, car, ack, session!.tick, performance.now());
            } else v.correct(car, ahead);
          });
        }
        if (!remote.started) seconds = 0;
      }
      const alpha = session.raceSim.advance(seconds, drive, () => {
        session!.prediction?.record(session!.tick, vehicle);
        session!.tick++;
        carSoundsTick(session!);
        carEffectsTick(session!);
        const { stats } = race.racers[0]!;
        notes.finalLap = stats.finalLap ? FINAL_LAP_SECONDS : Math.max(0, notes.finalLap - STEP);
        notes.best = stats.newBest ? BEST_LAP_SECONDS : Math.max(0, notes.best - STEP);
        if (telemetry) {
          noteKick(vehicle, session!);
          session!.recorder?.record(playerControls);
        }
      });
      if (vehicle.state.respawns !== respawns) session.chase.snap();
      if (remote) for (const v of session.raceSim.vehicles) v.easeDrawing(dt);
      syncCars(alpha);
      // Obstacles broken on these steps: hidden, their hull pieces thrown.
      for (const hit of session.sim.takeBreaks()) session.obstacles?.break(hit);
      session.obstacles?.update(dt * timeScale);
      session.sceneTime += dt * timeScale;
      session.animator.update(session.sceneTime);
      const { state } = vehicle;
      session.chase.update(dt, view);
      updateEngineSounds(session);
      updateMusic(dt);
      // The cars' effects (car-effects.ts), after the camera moved: the diamonds face it.
      const now = performance.now() / 1000;
      const effectCar = (c: Car) => ({
        model: c.model,
        velocity: c.vehicle.state.velocity,
        health: c.vehicle.state.health / c.vehicle.settings.healthbarMaxLevel,
        boostLevel: c.vehicle.state.boostLevel,
        speed: Math.abs(c.vehicle.state.speed),
      });
      chatter(session);
      session.cars.forEach((c, k) =>
        c.trail?.update({ ...effectCar(c), player: k === 0 }, camera, now),
      );
      updateWearEffects(session, dt * timeScale);
      const player = session.cars[0];
      if (player)
        session.speedLines?.update(effectCar(player), player.model.position, dt * timeScale);
      session.jumbotron.update(dt);
      // As the original's HUD: the bar's fill over its maximum, the health over its maximum.
      // World units are metres (roads are 10–30 wide), so m/s × 3.6 is km/h.
      const s = vehicle.settings;
      const racer = race.racers[0]!;
      // The finish notice: once, when the player finishes, for its 2.5 s.
      if (racer.finished && !notes.finished) notes.wins = WINS_SECONDS;
      notes.finished = racer.finished;
      notes.wins = Math.max(0, notes.wins - dt);
      const winner = race.racers.findIndex((r) => r.place === 1);
      const values = {
        wins:
          notes.wins > 0
            ? {
                player: winner === 0,
                winner: session.cars[winner]?.driver ?? session.cars[winner]?.name ?? "",
              }
            : null,
        place: racer.place > 0 ? racer.place : 1,
        racers: race.racers.length,
        lap: Math.min(Math.max(racer.stats.lap, 1), Math.max(race.laps, 1)),
        laps: race.laps,
        speed: Math.abs(state.speed) * 3.6,
        speedRatio: Math.abs(state.speed) / s.maxSpeed,
        boostRatio: Math.min(1, state.boostFill / s.boostbarMaxLevel),
        healthRatio: Math.min(1, state.health / s.healthbarMaxLevel),
        lowHealth: state.lowHealth,
        boosts: state.boosts,
        gear: state.gear,
        rpm: state.rpm,
        maxRpm: s.engine.maxRpm,
        redlineRpm: redlineRpm(s.engine),
        neutral: !vehicle.handling.engine.engaged,
        reversing: vehicle.handling.state.reversing,
        wrongWay: racer.wrongWay,
        finalLap: notes.finalLap > 0,
        splits: splitRows(race, session.cars, STANDING_ROWS),
        points: carfuPoints.points,
        newBest: notes.best > 0,
        light: startLight(race),
      };
      raceHud?.update(values);
      originalHud?.update({ ...values, splits: splitRows(race, session.cars, 4) });
      updateRaceHud(race);
    }
  }
  const [settings, grading] = session ? activePost(session) : [null, null];
  if (session && settings && post.enabled) {
    const screen = session.screen;
    post.setCarEffects({
      settings: screen.apply(settings, grading !== null),
      rows: screen.rows(settings.gradientRow),
      boost: screen.filterBoost,
      emblem: screen.emblem(session.tick * STEP),
    });
  }
  post.render(scene, camera);
  session?.jumbotron.capture();
}

/**
 * Starts each car's engine event (docs/executable/audio.md#engine-sound). `load` goes to its
 * maximum once, as the original sets it; `rpm` follows the car from then on.
 */
function startEngineSounds(s: Session): void {
  void loadAudio().then(async (a) => {
    if (!a) return console.warn("No sounds in the assets: run pnpm extract with ffmpeg installed.");
    if (!paused) a.resume();
    const sounds = [IMPACT_EVENT, SKID_EVENT, SCRAPE_EVENT, SHUNT_EVENT, JACK_JUMP_EVENT];
    sounds.push(SPEEDUP_EVENT, BOOST_FULL_EVENT, HEALTH_REFILL_EVENT, LAP_RECORD_EVENT);
    sounds.push(OBSTACLE_EVENT, EXPLOSION_EVENT);
    sounds.push(FINAL_LAP_EVENT, FINISH_EVENT, ...[1, 2, 3, 4].map(boostEvent));
    for (const name of sounds) a.preload(name);
    await Promise.all(
      s.cars.map(async (c) => {
        const voice = await a.playLoop(c.engine.event, { volume: c.engine.volume });
        if (session !== s) return voice?.stop();
        const load = voice?.event.parameters.find((p) => p.name === "load");
        if (load) voice!.setParameter("load", load.max);
        c.engineVoice = voice;
      }),
    );
    // For headless checks: how many engine events are playing.
    document.body.dataset.engines = String(s.cars.filter((c) => c.engineVoice).length);
  });
}

/**
 * The race music (docs/executable/audio.md#music): the track's name is the theme, then the
 * playlist's next enabled track plays, and at its end the one after.
 */
function startMusic(s: Session, theme: string): void {
  void loadAudio().then((a) => {
    if (!a || !playlist || session !== s) return;
    playlist.setTheme(theme);
    const playNext = async (): Promise<void> => {
      const track = playlist!.next();
      if (!track || session !== s) return;
      const voice = await a.playStream(`SR/Music/${track.name}`, () => void playNext());
      if (!voice) return;
      if (session !== s) return voice.stop();
      music?.stop();
      music = voice;
      // For headless checks: the track playing.
      document.body.dataset.music = track.name;
      voice.fade(0);
      if (!paused) voice.play();
    };
    void playNext();
  });
}

/** One simulation tick of the cars' sounds: engines, skid and scrape, impacts. */
function carSoundsTick(s: Session): void {
  for (const c of s.cars) {
    const { state, settings } = c.vehicle;
    c.engine.tick(state.rpm, settings.engine.maxRpm);
    if (c.surface) {
      const { skid, scrape } = c.surface.rules.tick(state);
      c.surface.skid.apply(skid);
      c.surface.scrape.apply(scrape);
    }
  }
  const impacts = s.impacts.step(
    STEP,
    s.cars.map((c) => ({
      state: c.vehicle.state,
      edgeImpactMin: c.vehicle.settings.edgeImpactMinImpactVel,
    })),
  );
  for (const p of impacts) void audio?.playOnce(IMPACT_EVENT, [p.x, p.y, p.z]);
  const cues: SoundCue[] = s.cars.flatMap((c) => carEventSounds(c.vehicle.state, c.engine.human));
  // The player's racer is the first; its sounds are a human's (not with `demo`).
  const player = s.race.racers[0];
  if (player && !demo) cues.push(...s.raceSounds.tick(player));
  for (const { event, at } of cues)
    void audio?.playOnce(event, at ? [at.x, at.y, at.z] : undefined);
  // For headless checks: how many impact sounds started.
  if (impacts.length) {
    const body = document.body.dataset;
    body.impacts = String(Number(body.impacts ?? 0) + impacts.length);
  }
}

/**
 * One simulation tick of the cars' effects: the sparks the handling recorded, and the wrecks'
 * explosion with its sound (docs/executable/car-effects.md).
 */
function carEffectsTick(s: Session): void {
  for (const c of s.cars) s.sparks.emit(c.vehicle.handling.state.sparks, camera.position);
  const fired = s.explosions.step(
    s.cars.map((c) => ({
      model: c.model,
      position: c.vehicle.state.position,
      velocity: c.vehicle.state.velocity,
      wrecked: c.vehicle.state.wrecked,
      respawns: c.vehicle.state.respawns,
    })),
    STEP,
  );
  for (const at of fired) void audio?.playOnce(EXPLOSION_EVENT, [at.x, at.y, at.z]);
  zoneTick(s);
  const hs = s.vehicle.handling.state;
  s.screen.update(STEP, {
    boostLevel: hs.boostLevel,
    speedupFlash: hs.speedupFlash > 0,
    jumping: hs.jump.active,
    speed: s.vehicle.state.speed,
    maxSpeed: s.vehicle.handling.settings.maxSpeed,
    zones: hs.zones,
  });
}

/**
 * One simulation tick of the zone for the player's car (docs/executable/vehicle-handling.md#boost):
 * its particle tunnel while the boost level is 4; on a new zone (`0x004d85a0`) the `ZoneMode`
 * camera and the zone song; when the level drops, the selected camera again (`0x004d9ed0`).
 */
function zoneTick(s: Session): void {
  const v = s.vehicle;
  const hs = v.handling.state;
  s.zone.step(s.tick * STEP, STEP, v);
  if (hs.zones > s.zones) {
    if (zoneCamera) {
      s.chase.config = zoneCamera;
      s.zoneCamera = true;
    }
    startZoneSong();
  }
  s.zones = hs.zones;
  if (s.zoneCamera && hs.boostLevel !== 4) {
    s.zoneCamera = false;
    s.chase.config = cameraConfigs[s.cameraIndex]!;
  }
}

/**
 * The zone asks for its song (`0x00438070`): the race track pauses, and the zone version of the
 * track playing starts once loaded. Online races count too: each browser has one player.
 */
function startZoneSong(): void {
  const track = playlist?.current;
  if (!audio || !music || !track) return;
  zoneMusic.request();
  music.pause();
  zoneSong?.stop();
  zoneSong = undefined;
  zoneSongEnded = false;
  const a = audio;
  void a
    .playStream(`SR/Music/${zoneSongName(track)}`, () => {
      zoneSongEnded = true;
    })
    .then((voice) => {
      if (!voice) return;
      if (zoneMusic.phase !== "zone" || zoneSong) return voice.stop();
      zoneSong = voice;
      voice.fade(0);
      if (!paused) voice.play();
    });
}

/** Each frame: the race track's fade, and the zone song's (its event's own fade-in). */
function updateMusic(dt: number): void {
  if (zoneMusic.update(dt, zoneSongEnded)) {
    zoneSong?.stop(true);
    zoneSong = undefined;
    if (!paused) music?.play();
  }
  if (zoneSong) {
    const fadeIn = zoneSong.event.fadeIn / 1000;
    zoneSong.fade(fadeIn > 0 ? Math.min(1, zoneSong.time / fadeIn) : 1);
  }
  music?.fade(zoneMusic.raceTrackFade ?? musicFadeIn(music.time));
}

/** Ends the zone song at once (the race is over). */
function endZoneSong(): void {
  zoneSong?.stop(true);
  zoneSong = undefined;
  zoneMusic.phase = "off";
}

/** Plays whichever music the race has now: the zone song while the zone mode has it. */
function playMusic(): void {
  if (zoneMusic.phase === "zone") zoneSong?.play();
  else music?.play();
}

/** Each frame, after the cars moved and the camera followed: tyre trails, sparks, explosions. */
function updateWearEffects(s: Session, dt: number): void {
  for (const c of s.cars) {
    if (!c.tyres) continue;
    if (c.tyreRespawns !== c.vehicle.state.respawns) {
      c.tyreRespawns = c.vehicle.state.respawns;
      c.tyres.clear();
    }
    c.tyres.update(dt, {
      model: c.model,
      state: c.vehicle.handling.state,
      speed: Math.abs(c.vehicle.state.speed),
      maxSpeed: c.vehicle.handling.settings.maxSpeed,
    });
  }
  s.sparks.update(dt, camera);
  s.explosions.update(dt, camera);
  s.zone.update(dt, camera);
  const player = s.cars[0];
  if (player) s.shadows.follow(player.model.position);
}

const listenerForward = new THREE.Vector3();
const listenerUp = new THREE.Vector3();

/** Each frame: the engines' `rpm` and positions, and the listener at the camera. */
function updateEngineSounds(s: Session): void {
  if (!audio) return;
  camera.getWorldDirection(listenerForward);
  listenerUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const p = camera.position;
  audio.setListener([p.x, p.y, p.z], listenerForward.toArray(), listenerUp.toArray());
  for (const c of s.cars) {
    const m = c.model.position;
    c.surface?.skid.current?.setPosition(m.x, m.y, m.z);
    c.surface?.scrape.current?.setPosition(m.x, m.y, m.z);
    if (!c.engineVoice) continue;
    c.engineVoice.setParameter("rpm", c.engine.rpm);
    c.engineVoice.setPosition(m.x, m.y, m.z);
  }
}

/** Logs the player's car's latest step if it kicked the car along the track's up (`telemetry`). */
function noteKick(vehicle: Vehicle, session: Session): void {
  const t = vehicle.telemetry;
  const kick = t.handling + t.push + t.step;
  if (kick < KICK_SPEED) return;
  const parts = { handling: t.handling, push: t.push, step: t.step };
  const cause = (Object.keys(parts) as (keyof typeof parts)[]).reduce((a, b) =>
    parts[b] > parts[a] ? b : a,
  );
  const s = vehicle.state;
  const entry: Kick = {
    time: Math.round(performance.now()) / 1000,
    track: session.setup.track,
    layout: session.setup.layout,
    distance: Math.round(s.guide.distance),
    piece: vehicle.guide.pieceAt(s.guide.distance),
    speed: Math.round(s.speed * 3.6),
    kick: +kick.toFixed(2),
    cause,
    handling: +t.handling.toFixed(2),
    push: +t.push.toFixed(2),
    step: +t.step.toFixed(2),
    contacts: t.contacts,
    maxDepth: +t.maxDepth.toFixed(3),
    onShape: t.onShape,
    wheels: s.wheelsOnGround,
    jumping: s.jumping,
    grinding: s.grinding,
    edgeImpact: +s.edgeImpact.toFixed(1),
    sinceHit: +s.sinceHit.toFixed(2),
  };
  kicks.push(entry);
  console.log(
    `kick ${entry.kick} m/s (${cause}) at ${entry.track} ${entry.layout} ${entry.distance} m, ${entry.speed} km/h`,
    entry,
  );
}

/** The recorded trace with what it was recorded on, or null without `telemetry`. */
function currentTrace() {
  if (!session?.recorder) return null;
  const { setup } = session;
  return session.recorder.trace({
    track: setup.track,
    layout: setup.layout,
    car: setup.car,
    carClass: setup.carClass,
    savedAt: new Date().toISOString(),
  });
}
(globalThis as { speedrTrace?: typeof currentTrace }).speedrTrace = currentTrace;

/** Downloads the recorded trace as a JSON file (`TRACE_KEY`). */
function saveTrace(): void {
  const trace = currentTrace();
  if (!trace) return;
  const stamp = trace.meta.savedAt as string;
  const name = `speedr-trace-${trace.meta.track}-${trace.meta.layout}-${stamp.replace(/[:.]/g, "-")}.json`;
  const url = URL.createObjectURL(new Blob([JSON.stringify(trace)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Firefox can drop a download whose link is revoked at once.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  const last = trace.samples.at(-1);
  console.log(
    `trace saved: ${name}, ${trace.samples.length} ticks${last ? `, ending at ${Math.round(last.distance)} m` : ""}`,
  );
}

window.addEventListener("keydown", (e) => {
  if (e.code === TRACE_KEY && session?.recorder) {
    e.preventDefault();
    saveTrace();
  }
});

const NO_INPUT: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };
/** The player's car-fu points, and each car's last `sinceHit` and place (chatter() below). */
const carfuPoints = { points: 0, session: null as Session | null };
const lastSeen = new Map<Car, { sinceHit: number; place: number }>();
/** The speech lines (`ui/language/speech_strings_*`), `<code>_<event>_<nn>`. */
let speechLines: Record<string, string> | null = null;
/** The lines' recordings (`sounds/speech.json`) by `speechKey` (speech.ts in game). */
let speechAudio: Map<string, string> | null = null;
let speechQuiet = 0;
/** The original says the overtaking lines only after this much race time (s, race-rules.md). */
const OVERTAKE_SPEECH_AFTER = 20;
/** Ours: the shortest gap between two lines (ms), and how long a line's text stays after it. */
const SPEECH_GAP_MS = 4000;
const SPEECH_TAIL_MS = 600;

/**
 * The car-fu popups and points, and the rivals' speech (race-hud.ts, original-hud.ts). Ours, since the
 * original's rules weren't read: the player's hit as attacker pops its move and score and adds the
 * score to the points; a rival in a hit with the player says CARFUWIN or CARFULOSE, one passing or
 * passed by the player OTSPLAY or OTBYPLAY (after 20 s of race time, as the original), one taking
 * first RIVALTAKEFIRST; one line at a time, at most one every 4 s, picked at random among the
 * driver's lines for that event, and spoken through `Speech/Speech` with its recording.
 */
function chatter(session: Session): void {
  if (!raceHud && !originalHud) return;
  if (carfuPoints.session !== session) {
    carfuPoints.session = session;
    carfuPoints.points = 0;
    lastSeen.clear();
  }
  if (!speechLines) {
    speechLines = {};
    void json<Record<string, string>>(
      `ui/language/speech_strings_${currentLanguage()}.strings.json`,
    )
      .then((t) => (speechLines = t))
      .catch(() => {});
    void json<{ samples: { name: string; path: string }[] }>("sounds/speech.json")
      .then((bank) => (speechAudio = speechSamples(bank.samples)))
      .catch(() => {});
  }
  const say = (car: Car, event: string) => {
    if (performance.now() < speechQuiet || !car.code || !car.id || !speechLines) return;
    const prefix = `${car.code}_${event}_`;
    const lines = Object.keys(speechLines).filter((k) => k.startsWith(prefix));
    if (!lines.length) return;
    const key = lines[Math.floor(Math.random() * lines.length)]!;
    const line = speechLines[key]!;
    speechQuiet = performance.now() + SPEECH_GAP_MS;
    const id = car.id;
    const show = (ms?: number) => {
      if (originalHud) originalHud.say(id, line);
      else raceHud?.say(id, car.driver ?? car.name, line, ms);
    };
    const recording = speechAudio?.get(speechKey(key));
    if (!recording) return show();
    // The text shows when the line starts, for as long as it's spoken.
    void loadAudio().then(async (a) => {
      const seconds = (await a?.playProgrammer(SPEECH_EVENT, recording)) ?? 0;
      if (session !== currentSession()) return;
      const ms = seconds * 1000 + SPEECH_TAIL_MS;
      speechQuiet = Math.max(speechQuiet, performance.now() + ms);
      show(seconds > 0 ? ms : undefined);
    });
  };
  const racers = session.race.racers;
  const player = session.cars[0]!;
  // The player's place last time, read before the loop updates it.
  const mineBefore = lastSeen.get(player)?.place ?? 0;
  const overtakes = (racers[0]?.stats.total ?? 0) > OVERTAKE_SPEECH_AFTER;
  const playerHit = (lastSeen.get(player)?.sinceHit ?? Infinity) > player.vehicle.state.sinceHit;
  session.cars.forEach((car, k) => {
    const { sinceHit, lastHit } = car.vehicle.state;
    const place = racers[k]?.place ?? 0;
    const before = lastSeen.get(car);
    lastSeen.set(car, { sinceHit, place });
    if (!before) return;
    const hit = sinceHit < before.sinceHit && lastHit;
    if (k === 0) {
      if (hit && lastHit.attacker) {
        carfuPoints.points += Math.round(lastHit.score);
        if (originalHud) originalHud.popup(lastHit.kind, lastHit.score);
        else raceHud?.popup(lastHit.kind, lastHit.score);
      }
      return;
    }
    if (hit && playerHit) say(car, lastHit.attacker ? "CARFUWIN" : "CARFULOSE");
    const me = racers[0]?.place ?? 0;
    if (place > 0 && me > 0 && before.place > 0 && mineBefore > 0) {
      if (overtakes && before.place > mineBefore && place < me) say(car, "OTSPLAY");
      else if (overtakes && before.place < mineBefore && place > me) say(car, "OTBYPLAY");
      if (place === 1 && before.place !== 1) say(car, "RIVALTAKEFIRST");
    }
  });
}

/** The original HUD's finish notice (s; `hide_playerwins` is queued 2.5 s after it, `0x0042ad90`). */
const WINS_SECONDS = 2.5;
/** The HUD's final-lap note after the final-lap pulse (s, `0x0042b540`). */
const FINAL_LAP_SECONDS = 2.5;

/**
 * The split-time list's rows: `count` drivers by place around the player (the original shows
 * four and centres the player; our HUD shows every car), each with its driver's name. The
 * player's row shows its race time; a rival's shows its gap at the latest 30 m split mark both
 * have passed on the same lap ("-" ahead of the player, "+" behind). Ours: which ones, the gap's
 * sign, and no gap across laps.
 */
function splitRows(race: Race, cars: Car[], count: number): SplitRow[] {
  const me = race.racers[0]!;
  const order = race.racers
    .map((r, k) => ({ r, k }))
    .sort((a, b) => (a.r.place || 99) - (b.r.place || 99));
  const at = order.findIndex((o) => o.k === 0);
  const start = Math.max(0, Math.min(at - Math.floor(count / 2), order.length - count));
  const clock = (s: string) => s.replace(":", "'").replace(".", ",");
  return order.slice(start, start + count).map(({ r, k }, i) => {
    let time = "";
    if (k === 0) time = clock(formatRaceTime(me.stats.total));
    else if (r.stats.lap === me.stats.lap) {
      const mark = Math.min(me.lastSplit, r.lastSplit);
      const gap = mark >= 0 ? r.splits[mark]! - me.splits[mark]! : NaN;
      if (Number.isFinite(gap))
        time = `${gap < 0 ? "-" : "+"}${Math.abs(gap).toFixed(2).replace(".", ",")}`;
    }
    return {
      name: cars[k]?.shortDriver ?? cars[k]?.driver ?? cars[k]?.name ?? `car ${k + 1}`,
      code: cars[k]?.code,
      place: r.place > 0 ? r.place : start + i + 1,
      time,
      player: k === 0,
    };
  });
}
/** The HUD's best-lap note after the new-record pulse (s, `0x0042b540`). */
const BEST_LAP_SECONDS = 5;
/** Ours: how long the green light stays up after the start (s). */
const GREEN_SECONDS = 1.5;

/**
 * The start lights: red at 1 s, amber at 2 s, green at 3 s of phase 3, all dark before; green
 * stays up for GREEN_SECONDS (ours).
 */
function startLight(race: Race): "off" | "dark" | "red" | "amber" | "green" {
  if (race.light === "green" && race.clock > GREEN_SECONDS) return "off";
  if (race.light === "off") return race.phase === "lights" ? "dark" : "off";
  return race.light;
}

/** At the end of the race, the results. */
function updateRaceHud(race: Race): void {
  // Once per race: shown again each frame, the placings came back over the end menu.
  if (race.phase === "results" && !session!.resultsShown) {
    session!.resultsShown = true;
    showResults(race);
  }
}

function showResults(race: Race): void {
  const racer = race.racers[0]!;
  const { stats } = racer;
  const fastest = race.fastestLap();
  $("results-title").textContent = `Finished · ${ordinal(racer.place > 0 ? racer.place : 1)}`;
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
      // After a debug start (`at=`) lap 1 is untimed, so the timed laps begin at lap 2.
      ...racer.lapTimes.map((t, i) => {
        const lap = i + (startAt ? 2 : 1);
        return row(
          `Lap ${lap}${lap === stats.bestLap && race.laps > 1 ? " (best)" : ""}`,
          formatRaceTime(t),
        );
      }),
      ...(stats.best > 0 ? [row("Best lap", formatRaceTime(stats.best))] : []),
      row("Total", formatRaceTime(stats.total), "total"),
      ...(fastest
        ? [row(`Fastest lap (${racerName(race, fastest.racer)})`, formatRaceTime(fastest.time))]
        : []),
    );
  if (raceSummary && session) {
    // The placings: every driver by place (unplaced ones after), with the car's name.
    const rows: PlacingRow[] = race.racers.map((r, k) => ({
      place: r.place > 0 ? r.place : race.racers.length,
      driver: session!.cars[k]?.driver ?? session!.cars[k]?.name ?? `car ${k + 1}`,
      car: session!.cars[k]?.name ?? "",
      code: session!.cars[k]?.code,
      ...(r.finished ? { time: r.stats.total } : {}),
      ...(r.stats.best > 0 ? { best: r.stats.best } : {}),
      player: k === 0,
    }));
    rows.sort((a, b) => a.place - b.place);
    raceSummary.showRows(rows);
    return;
  }
  resultsMenu.hidden = false;
}

function racerName(race: Race, racer: Racer): string {
  return racer === race.racers[0] ? "you" : `car ${race.racers.indexOf(racer) + 1}`;
}

// --- Fastest times ------------------------------------------------------------------------------

/**
 * The original's fastest-time key (`0x003ff6e0`): environment, layout, direction ("Fowards",
 * sic), class and "Racing" (or "TimeTrial"). Ours: stored in localStorage under a prefix.
 */
function fastestTimeKey(environment: string, setup: Setup): string {
  return `speed-r.fastest.${environment}_${setup.layout}_Fowards_class${setup.carClass}_Racing`;
}

/** A new time replaces the stored one when it isn't slower (`0x003ff450`): ties count. */
function fastestTimeCheck(key: string, time: number, car: string): boolean {
  try {
    const saved = localStorage.getItem(key);
    const stored = saved ? (JSON.parse(saved) as { time: number }).time : Infinity;
    if (time > stored) return false;
    localStorage.setItem(key, JSON.stringify({ time, car }));
    return true;
  } catch {
    return false;
  }
}

function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

// --- The menus ---------------------------------------------------------------------------------

/**
 * Our menu screens (menu-screens.ts, single-player.ts). `frontMenu` is the screen the old setup
 * form goes back to (shown only when a track fails to load); unset with older extractions (no
 * menu data: the form stays).
 */
let frontMenu: MenuScreen | undefined;
const screens: MenuScreen[] = [];
/** Our home screen, where quitting a race returns. */
let mainScreen: MenuScreen | undefined;
/** Our pause menu over the race (menu-screens.ts), and the controls screen it shares. */
let pauseScreen: ListScreen | undefined;
let controlsScreen: ControlsScreen | undefined;
/** Where the controls screen's back goes: the options, or the pause menu. */
let controlsBack: () => void = () => {};
/**
 * Set when a menu's back (Escape, or the pad's back) closes the pause menu or the controls: the
 * next frame ignores the pause button, so the same key doesn't pause again (ours).
 */
let swallowPause = false;
const guardPause = () => (swallowPause = true);

/** The controls screen, made once (the options and the pause menu both open it). */
function controlsFor(strings: Record<string, string>): ControlsScreen {
  if (!controlsScreen) {
    controlsScreen = new ControlsScreen({
      strings,
      input,
      padFamily: () => padFamily,
      changed: () => {
        saveBindings();
        promptFamily = undefined;
      },
      back: () => controlsBack(),
    });
    document.body.append(controlsScreen.element);
  }
  return controlsScreen;
}

/**
 * The race's own screens: the pause menu, the placings and the end menu. They need only the
 * language's strings, so a race started from the address has them too.
 */
async function buildRaceMenus(): Promise<void> {
  const strings = await loadStrings(assets);
  const placings = new PlacingsScreen(
    strings,
    (code) => raceHud?.portrait(code) ?? Promise.resolve(""),
    () => {
      placings.hide();
      end.select("Restart");
      end.show();
    },
  );
  const end = endMenuScreen(strings, {
    Restart: restart,
    MainMenu: quit,
    back: () => {
      end.hide();
      placings.show();
    },
  });
  raceSummary = placings;
  endScreen = end;
  document.body.append(placings.element, end.element);
  const controls = controlsFor(strings);
  const pause = makePauseScreen(strings, {
    ResumeGame: () => {
      guardPause();
      setPaused(false);
    },
    Restart: restart,
    Controls: () => {
      controlsBack = () => {
        guardPause();
        controls.hide();
        pause.show();
      };
      pause.hide();
      controls.show();
    },
    QuitGame: quit,
  });
  pauseScreen = pause;
  document.body.append(pause.element);
}
/** The race placings and, after them, the race end menu (race-end.ts). */
let raceSummary: PlacingsScreen | undefined;
let endScreen: ListScreen | undefined;

/** The menus' music, when there's a playlist (music/README.md). */
let menuMusic: MenuMusic | undefined;

function showScreen(screen: MenuScreen): void {
  loading.hide();
  awaitingServer = false;
  menuMusic?.play();
  for (const s of screens) s.hide();
  // The race's own screens too (placings, end menu, pause), so none stays over the menus.
  raceSummary?.hide();
  endScreen?.hide();
  pauseScreen?.hide();
  menu.hidden = true;
  screen.show();
}

/** The registry's colour and team for the car screen (vehicles.json). */
const carLooks = new Map<string, { team: string; color: number[] }>();
const layouts = new Map<string, Promise<TrackLayout>>();

async function openFrontMenu(): Promise<void> {
  let main: MenuScreen, options: MenuScreen, controls: MenuScreen, graphicsMenu: MenuScreen;
  let soundMenu: MenuScreen;
  let single: { first: MenuScreen; all: MenuScreen[] };
  const music = MenuMusic.load();
  try {
    const strings = await loadStrings(assets);
    const initial = readSetup();
    // A track's layout (its route maps), read once.
    const loadTrackLayout = (dir: string) => {
      let layout = layouts.get(dir);
      if (!layout) {
        layout = json<TrackLayout>(`tracks/${dir}/layout.json`);
        layouts.set(dir, layout);
      }
      return layout;
    };
    const carChoices = cars.map((c) => ({
      ...c,
      team: carLooks.get(c.id)?.team ?? "",
      color: carLooks.get(c.id)?.color ?? [1, 1, 1],
    }));
    single = singlePlayerScreens({
      strings,
      cars: carChoices,
      tracks,
      initial,
      loadModel,
      loadLayout: loadTrackLayout,
      show: showScreen,
      home: () => showScreen(main),
      start: (choice) => {
        for (const s of screens) s.hide();
        $<HTMLSelectElement>("track").value = choice.track;
        $<HTMLSelectElement>("layout").value = choice.layout;
        $<HTMLSelectElement>("car").value = choice.car;
        $<HTMLSelectElement>("class").value = String(choice.carClass);
        $<HTMLSelectElement>("laps").value = String(choice.laps);
        $<HTMLSelectElement>("opponents").value = String(choice.opponents);
        void start(readSetup());
      },
    });
    online = new OnlineLobby({
      strings,
      cars: carChoices,
      loadModel,
      loadLayout: loadTrackLayout,
      tracks: tracks.map((t) => ({ dir: t.dir, name: t.name })),
      url: serverUrl(),
      show: showScreen,
      home: () => showScreen(main),
      race: raceOnline,
      racing: () => Boolean(session?.remote),
      endRace: endOnlineRace,
      notice: (text) => (status.textContent = text),
    });
    main = homeScreen(strings, {
      SinglePlayer: () => showScreen(single.first),
      MultiPlayer: () => online?.open(),
      Options: () => showScreen(options),
    });
    options = optionsScreen(
      strings,
      () => showScreen(main),
      () => {
        controlsBack = () => showScreen(options);
        showScreen(controls);
      },
      () => showScreen(graphicsMenu),
      () => online?.editName(() => showScreen(options)),
      () => showScreen(soundMenu),
    );
    soundMenu = soundScreen(
      strings,
      soundSettings,
      (next) => {
        soundSettings = next;
        saveSound(next);
        if (audio) applySound(audio, next);
        menuMusic?.setVolume(next.music);
      },
      () => showScreen(options),
    );
    graphicsMenu = graphicsScreen(
      strings,
      graphics,
      { maxAnisotropy, maxSamples },
      setGraphics,
      () => showScreen(options),
    );
    controls = controlsFor(strings);
    screens.push(
      main,
      options,
      soundMenu,
      graphicsMenu,
      controls,
      ...single.all,
      ...online.screens,
    );
    mainScreen = main;
    frontMenu = single.all.at(-1);
  } catch {
    // Without our menus, the old setup form.
    loading.hide();
    menu.hidden = false;
    return;
  }
  document.body.append(...screens.map((s) => s.element));
  menuMusic = await music;
  menuMusic?.setVolume(soundSettings.music);
  if (menuMusic) document.body.append(menuMusic.element);
  // `#front=<screen>` opens one of them (for screenshots): options, graphics, controls, single, speed, car,
  // track, route, race; pause (over the home), summary (sample rows), end (the race end menu).
  const first = new URLSearchParams(location.hash.slice(1)).get("front");
  const [mode, speed, car, track, route, race] = single.all;
  // After a language change the page comes back to the options.
  const opening = reopenOptions()
    ? options
    : ({
        options,
        sound: soundMenu,
        graphics: graphicsMenu,
        controls,
        single: mode,
        speed,
        car,
        track,
        route,
        race,
      }[first ?? ""] ?? main);
  showScreen(opening!);
  if (first === "pause") pauseScreen?.show();
  if (first === "end") endScreen?.show();
  if (first === "summary") {
    // Sample rows, only for the screenshot (`&opp=` sets the rivals, 5 by default).
    const rivals = Number(new URLSearchParams(location.hash.slice(1)).get("opp") ?? 5);
    const field = cars.slice(0, rivals + 1);
    raceSummary?.showRows(
      field.map((c, k) => ({
        place: k + 1,
        driver: c.driver,
        car: c.name,
        code: c.code,
        ...(k < field.length - 2 ? { time: 95.3 + k * 2.71, best: 30.12 + k * 0.4 } : {}),
        player: k === (field.length > 7 ? 12 : 2),
      })),
    );
  }
}

// The gamepad on the race setup (front-menu.ts sends its commands when no screen is shown):
// accept starts the race, back returns to the track type screen. Ignored anywhere else.
window.addEventListener("front-pad", (e) => {
  const command = (e as CustomEvent<string>).detail;
  if (menu.hidden || !controlsMenu.hidden || !frontMenu) return;
  if (command === "accept") $<HTMLFormElement>("setup").requestSubmit();
  else if (command === "back") showScreen(frontMenu);
});

// Escape on the race setup goes back to the track type screen.
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !menu.hidden && controlsMenu.hidden && frontMenu) {
    e.preventDefault();
    showScreen(frontMenu);
  }
});

// --- Online races -------------------------------------------------------------------------------

/** Ours: online, the other cars are carried on by at most this long (s) from a snapshot. */
const MAX_AHEAD = 0.3;

/** The online lobby (lobby-screens.ts), once the menus are built. */
let online: OnlineLobby | undefined;

/** The race server: `#server=<host:port>` (or a `ws://`/`wss://` URL), else `/race` on this page's own address (the dev server passes it on). */
function serverUrl(): string {
  const address =
    new URLSearchParams(location.hash.slice(1)).get("server") ?? `${location.host}/race`;
  if (/^wss?:\/\//.test(address)) return address;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${address}`;
}

/** Builds and starts a race the server's room started, driving `seat` if it's ours. */
function raceOnline(setup: NetRaceSetup, seat: number | undefined): Promise<void> {
  for (const s of screens) s.hide();
  return start({
    track: setup.track,
    layout: setup.layout,
    car: setup.cars[0]!,
    carClass: setup.carClass,
    laps: setup.laps,
    opponents: setup.cars.length - 1,
    seed: setup.seed,
    field: setup.cars,
    bots: setup.bots,
    seat,
  });
}

/** An online race is over for us (the room is back in its lobby, or we left): no more of it. */
function endOnlineRace(): void {
  loading.hide();
  awaitingServer = false;
  setPaused(false);
  stop();
  raceSummary?.hide();
  endScreen?.hide();
  pauseScreen?.hide();
}

// --- Boot ---------------------------------------------------------------------------------------

loading.show(ourText().loadingGame);
loadCatalogue()
  .then(() => {
    void buildRaceMenus();
    if (applyHash()) void start(readSetup());
    else void openFrontMenu();
  })
  .catch((err: Error) => loading.fail(ourText().loadFailed.replace("{error}", err.message)));
