// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Our single player screens (menu-screens.ts), in place of the original's chain: the mode, the
 * speed class, the car, the track, the route and our race settings (laps). Kept from the
 * original: the chain's order, its texts and its section colours. Ours: the car's turning 3D
 * model and stat bars (the registry's ratings) where the original shows character art, the route
 * maps drawn from the track layouts where it shows logos, and the race settings screen. The
 * original's reverse routes aren't offered (forward racing only, docs/gameplay/race-flow.md).
 */

import * as THREE from "three";
import {
  layoutPath,
  menuText,
  polylineLength,
  sampleSpline,
  type TrackLayout,
} from "@speed-r/formats";
import type { MenuScreen } from "./front-menu.ts";
import {
  ListScreen,
  SettingsScreen,
  makeCard,
  ourText,
  type ListItem,
  type Setting,
  type Strings,
} from "./menu-screens.ts";

export interface CarChoice {
  id: string;
  name: string;
  driver: string;
  team: string;
  /** The registry's colour (0 to 1). */
  color: readonly number[];
  /** Speed, acceleration, handling, strength (0 to 1). */
  ratings: readonly number[];
  model: string;
}

export interface TrackChoice {
  dir: string;
  name: string;
}

export interface RaceChoice {
  track: string;
  layout: string;
  car: string;
  carClass: 1 | 2 | 3 | 4;
  laps: number;
  opponents: number;
}

export interface SinglePlayerOptions {
  strings: Strings;
  cars: CarChoice[];
  tracks: TrackChoice[];
  /** The choices to start from (the last race's). */
  initial: RaceChoice;
  loadModel: (path: string) => Promise<THREE.Object3D>;
  loadLayout: (dir: string) => Promise<TrackLayout>;
  show: (screen: MenuScreen) => void;
  home: () => void;
  start: (choice: RaceChoice) => void;
}

/** The routes offered, as the layouts are named. */
const ROUTES = ["short", "medium", "long"] as const;
/** Ours: the race settings' ranges (the old setup form's). */
const LAPS = [1, 2, 3, 4, 5];
/** A race's rivals: always 19, so 20 cars in all, bots in the empty seats (ours). */
const OPPONENTS = 19;

const colour = (c: readonly number[]) =>
  `rgb(${c
    .slice(0, 3)
    .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255))
    .join(" ")})`;

/** The single player screens; `first` is the mode screen. */
export function singlePlayerScreens(o: SinglePlayerOptions): {
  first: MenuScreen;
  all: MenuScreen[];
} {
  const { strings } = o;
  const text = (id: string) => menuText(`[ID_${id}]`, strings);
  const ours = ourText();
  const choice: RaceChoice = { ...o.initial };
  let timeTrial = false;

  // The race settings: the laps, then start; 19 rivals in a race, none in a time trial.
  const laps: Setting = {
    label: strings.LAPS ?? "Laps",
    values: LAPS.map(String),
    index: Math.max(0, LAPS.indexOf(choice.laps)),
  };
  const summaryMap = new RouteMap();
  const summary = makeCard(summaryMap.element, "", "");
  const startRace = () =>
    o.start({
      ...choice,
      laps: LAPS[laps.index]!,
      opponents: timeTrial ? 0 : OPPONENTS,
    });
  const settings = new SettingsScreen({
    title: text(timeTrial ? "TIME_TRIAL" : "SINGLE_RACE"),
    section: "main",
    settings: [laps],
    card: summary,
    actions: [{ label: ours.start, run: startRace }],
    strings,
    change: () => {
      const track = o.tracks.find((t) => t.dir === choice.track);
      const car = o.cars.find((c) => c.id === choice.car);
      summary.querySelector(".home-card-title")!.textContent =
        `${track?.name ?? ""} · ${strings[choice.layout.toUpperCase()] ?? choice.layout}`;
      summary.querySelector(".home-card-text")!.textContent =
        `${car?.name ?? ""} · ${text(`SPEED_CLASS_${choice.carClass}`)}`;
      void o.loadLayout(choice.track).then((l) => summaryMap.draw(l, choice.layout));
    },
    accept: startRace,
    back: () => o.show(route),
  });

  // The route: short, medium and long, each with its map and lap length.
  const routeMap = new RouteMap();
  const routeCard = makeCard(routeMap.element, "", "");
  const route = new ListScreen({
    title: text("SELECT_TRACK"),
    section: "player",
    strings,
    items: ROUTES.map((r) => ({ name: r, label: strings[r.toUpperCase()] ?? r })),
    card: routeCard,
    focus: (item) => {
      const track = o.tracks.find((t) => t.dir === choice.track);
      routeCard.querySelector(".home-card-title")!.textContent =
        `${track?.name ?? ""} · ${item.label}`;
      const textEl = routeCard.querySelector(".home-card-text")!;
      textEl.textContent = ours.loading;
      void o.loadLayout(choice.track).then((l) => {
        const length = routeMap.draw(l, item.name);
        textEl.textContent = `${ours.length}: ${(length / 1000).toFixed(2)} km`;
      });
    },
    accept: (item) => {
      choice.layout = item.name;
      o.show(settings);
    },
    back: () => o.show(track),
  });

  // The track: its name and the map of its long route.
  const trackMap = new RouteMap();
  const trackCard = makeCard(trackMap.element, "", ours.track);
  const track = new ListScreen({
    title: text("SELECT_EVENT"),
    section: "player",
    strings,
    items: o.tracks.map((t) => ({ name: t.dir, label: t.name })),
    card: trackCard,
    focus: (item) => {
      trackCard.querySelector(".home-card-title")!.textContent = item.label;
      void o.loadLayout(item.name).then((l) => trackMap.draw(l, "long"));
    },
    accept: (item) => {
      choice.track = item.name;
      route.select(choice.layout);
      o.show(route);
    },
    back: () => o.show(car),
  });
  track.select(choice.track);

  // The car: a list of the cars, and the focused one's model turning, its driver and ratings.
  const { screen: car } = carSelectScreen({
    strings,
    cars: o.cars,
    loadModel: o.loadModel,
    accept: (id) => {
      choice.car = id;
      o.show(track);
    },
    back: () => o.show(speed),
  });
  car.select(choice.car);

  // The speed class.
  const speed = new ListScreen({
    title: text("SPEED_CLASS"),
    section: "speed",
    strings,
    items: [1, 2, 3, 4].map((n) => ({
      name: String(n),
      label: text(`SPEED_CLASS_${n}`),
      card: makeCard("speedo", text(`SPEED_CLASS_${n}`), ours[`SpeedClass${n}` as "SpeedClass1"]),
    })),
    accept: (item) => {
      choice.carClass = Number(item.name) as RaceChoice["carClass"];
      o.show(car);
    },
    back: () => o.show(mode),
  });
  speed.select(String(choice.carClass));

  // The mode: the championship isn't there yet.
  const modes: [string, string, string, boolean][] = [
    ["Championship", "CHAMPIONSHIP", "trophy", true],
    ["SingleRace", "SINGLE_RACE", "road", false],
    ["TimeTrial", "TIME_TRIAL", "stopwatch", false],
  ];
  const mode = new ListScreen({
    title: text("SINGLE_PLAYER"),
    section: "player",
    strings,
    items: modes.map(([name, id, art, locked]) => ({
      name,
      label: text(id),
      locked,
      card: makeCard(
        art,
        text(id),
        locked ? `${ours.soon} · ${ours[name as "Championship"]}` : ours[name as "SingleRace"],
      ),
    })),
    accept: (item) => {
      timeTrial = item.name === "TimeTrial";
      settings.element.querySelector(".home-title")!.textContent = text(
        timeTrial ? "TIME_TRIAL" : "SINGLE_RACE",
      );
      o.show(speed);
    },
    back: o.home,
  });
  mode.select("SingleRace");

  return { first: mode, all: [mode, speed, car, track, route, settings] };
}

export interface CarSelectOptions {
  strings: Strings;
  cars: CarChoice[];
  loadModel: (path: string) => Promise<THREE.Object3D>;
  accept: (id: string) => void;
  back: () => void;
}

/**
 * The car screen: a list of the cars, and the focused one's model turning, its driver and
 * ratings. `setTaken` marks cars that can't be chosen (an online match's other players' cars).
 */
export function carSelectScreen(o: CarSelectOptions): {
  screen: ListScreen;
  setTaken(taken: ReadonlySet<string>, tag: string): void;
} {
  const card = carCard(o);
  const items = (taken: ReadonlySet<string> = new Set(), tag = "") =>
    o.cars.map((c): ListItem => ({
      name: c.id,
      label: c.name,
      detail: c.driver,
      swatch: colour(c.color),
      ...(taken.has(c.id) && { locked: true, tag }),
    }));
  const screen = new ListScreen({
    title: menuText("[ID_SELECT_CHARACTER]", o.strings),
    section: "player",
    strings: o.strings,
    rows: 7,
    items: items(),
    card: card.element,
    focus: (item) => card.show(item.name),
    accept: (item) => o.accept(item.name),
    back: o.back,
  });
  // The preview draws only while the car screen shows.
  const show = screen.show.bind(screen);
  const hide = screen.hide.bind(screen);
  screen.show = () => {
    show();
    card.run(true);
  };
  screen.hide = () => {
    hide();
    card.run(false);
  };
  return { screen, setTaken: (taken, tag) => screen.setItems(items(taken, tag)) };
}

/**
 * A car's card: its model turning, name, driver and team, and its ratings as bars. `run` starts
 * and stops the drawing (only while the card shows).
 */
export function carCard(o: Pick<CarSelectOptions, "strings" | "cars" | "loadModel">): {
  element: HTMLDivElement;
  show(id: string): void;
  run(on: boolean): void;
} {
  const text = (id: string) => menuText(`[ID_${id}]`, o.strings);
  const preview = new CarPreview(o.loadModel);
  const element = makeCard(preview.element, "", "");
  const stats = document.createElement("div");
  stats.className = "home-stats";
  const statBars = ["SPEED", "ACCEL", "HANDLING", "STRENGTH"].map((id) => {
    const row = document.createElement("div");
    row.className = "home-stat";
    row.innerHTML = `<span></span><div class="home-stat-bar"><div></div></div>`;
    row.querySelector("span")!.textContent = text(`CHAR_STAT_${id}`);
    stats.append(row);
    return row.querySelector<HTMLElement>(".home-stat-bar > div")!;
  });
  element.append(stats);
  element.classList.add("home-car-card");
  return {
    element,
    show: (id) => {
      const c = o.cars.find((x) => x.id === id);
      if (!c) return;
      element.querySelector(".home-card-title")!.textContent = c.name;
      element.querySelector(".home-card-text")!.textContent = `${c.driver} · ${c.team}`;
      statBars.forEach((bar, k) => (bar.style.width = `${(c.ratings[k] ?? 0) * 100}%`));
      preview.show(c.model);
    },
    run: (on) => preview.run(on),
  };
}

/** A route's map: the layout's driving line from above, and the start line. */
export class RouteMap {
  readonly element: HTMLDivElement;

  constructor() {
    this.element = document.createElement("div");
    this.element.className = "home-map";
  }

  /** Draws the route; returns its lap length (world units are metres). */
  draw(layout: TrackLayout, variant: string): number {
    const name = layout.layouts.some((l) => l.name === variant) ? variant : layout.layouts[0]!.name;
    const steps = layoutPath(layout, name).steps;
    const points: [number, number][] = [];
    let length = 0;
    let startAt = 0;
    for (const [k, step] of steps.entries()) {
      const piece = layout.pieces.find((p) => p.name === step.piece)!;
      const line = sampleSpline(piece.splines[step.spline]!, 6);
      if (!step.forward) line.reverse();
      length += polylineLength(line);
      // The start line is on the last piece, at 0.9 of it (docs/gameplay/race-flow.md).
      if (k === steps.length - 1) startAt = points.length + Math.floor(line.length * 0.9);
      for (const p of line) points.push([p[0], p[2]]);
    }
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const size = Math.max(x1 - x0, y1 - y0) || 1;
    const scale = 90 / size;
    const ox = 50 - ((x0 + x1) / 2) * scale;
    const oy = 50 - ((y0 + y1) / 2) * scale;
    const at = ([x, y]: [number, number]) =>
      `${(x * scale + ox).toFixed(1)},${(y * scale + oy).toFixed(1)}`;
    const d = `M${points.map(at).join("L")}Z`;
    const [sx, sy] = at(points[Math.min(startAt, points.length - 1)]!).split(",");
    this.element.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><path class="home-map-shadow" d="${d}"/><path class="home-map-road" d="${d}"/><path class="home-map-line" d="${d}"/><circle class="home-map-start" cx="${sx}" cy="${sy}" r="2.6"/></svg>`;
    return length;
  }
}

/**
 * The focused car's model turning on its own small renderer (ours). Models load once; the
 * renderer draws only while its screen shows.
 */
class CarPreview {
  readonly element: HTMLDivElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 100);
  private readonly turntable = new THREE.Group();
  private readonly models = new Map<string, Promise<THREE.Object3D>>();
  private wanted = "";
  private running = false;
  private last = 0;

  constructor(private readonly load: (path: string) => Promise<THREE.Object3D>) {
    this.element = document.createElement("div");
    this.element.className = "home-car";
    const canvas = document.createElement("canvas");
    this.element.append(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.add(this.turntable);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    sun.position.set(3, 5, 4);
    this.scene.add(sun);
    this.camera.position.set(0, 2, 8);
    this.camera.lookAt(0, -0.1, 0);
  }

  show(path: string): void {
    this.wanted = path;
    let model = this.models.get(path);
    if (!model) {
      model = this.load(path).then((m) => {
        // Centred on the turntable and scaled to a common length.
        // The visible meshes only: the models carry helper nodes beyond the body.
        const box = new THREE.Box3();
        m.updateMatrixWorld(true);
        m.traverse((o) => {
          if ((o as THREE.Mesh).isMesh && o.visible) box.expandByObject(o, true);
        });
        const size = box.getSize(new THREE.Vector3());
        const centre = box.getCenter(new THREE.Vector3());
        const holder = new THREE.Group();
        m.position.sub(centre);
        holder.add(m);
        holder.scale.setScalar(5.6 / Math.max(size.x, size.z, 0.001));
        return holder;
      });
      this.models.set(path, model);
    }
    void model.then((m) => {
      if (this.wanted !== path) return;
      this.turntable.clear();
      this.turntable.add(m);
    });
  }

  run(on: boolean): void {
    if (on === this.running) return;
    this.running = on;
    if (!on) return;
    this.last = performance.now();
    const frame = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.turntable.rotation.y += dt * 0.6;
      const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
      if (w && h) {
        const canvas = this.renderer.domElement;
        const pr = this.renderer.getPixelRatio();
        if (canvas.width !== Math.round(w * pr) || canvas.height !== Math.round(h * pr)) {
          this.renderer.setSize(w, h, false);
          this.camera.aspect = w / h;
          this.camera.updateProjectionMatrix();
        }
        this.renderer.render(this.scene, this.camera);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}
