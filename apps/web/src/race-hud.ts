// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Our race HUD, drawn in code (HTML, CSS and SVG) in the menus' style (menu-screens.ts), laid out
 * for wide screens: it keeps to the window's corners instead of the original's 640 × 480 screen.
 * What it shows follows the original's player HUD updater (`SRHUDUpdaterPlayer`, original-hud.ts
 * has the details): the lap as "n/count", the speed as three digits, the boost bar
 * and health as fill ratios (health green above 0.7, yellow above 0.3, red below, pulsing when
 * low), one mark per stored boost, the car-fu points, the split-time list with the drivers'
 * portraits, the wrong-way, final-lap, new-best-lap and finish notices, the car-fu popups and the
 * rivals' lines. Ours: the layout, the shapes, the fonts, the icons, the engine-speed ring with its
 * red band (from the lowest up-shift to the engine's top speed), the gear, the list showing every
 * car and standing in for the place (the player's row), and the popups' and notices' timing and
 * motion.
 * The only original images it uses are the drivers' portraits.
 */

import type { AssetSource } from "@speed-r/engine";
import { json, loadStrings } from "./front-menu.ts";

/** What the HUD shows, per frame. */
export interface RaceHudValues {
  place: number;
  racers: number;
  lap: number;
  laps: number;
  /** In the shown units (km/h). */
  speed: number;
  /** 0 to 1: speed over the class's top speed (ours). */
  speedRatio: number;
  boostRatio: number;
  healthRatio: number;
  lowHealth: boolean;
  boosts: number;
  gear: number;
  /** The engine's speed, its top speed and where the red band starts (rpm). */
  rpm: number;
  maxRpm: number;
  redlineRpm: number;
  /** Out of gear (held on the grid), and reversing: the gear shows N and R. */
  neutral: boolean;
  reversing: boolean;
  /** A new best lap was set in the last few seconds. */
  newBest: boolean;
  /** The player's car is going the wrong way (the race's own test). */
  wrongWay: boolean;
  /** The final lap has just started (shown for a few seconds). */
  finalLap: boolean;
  /** The split-time list's rows, top first. */
  splits: StandingRow[];
  /** The player's car-fu points (`CarFuPoints`). */
  points: number;
  /** The finish notice while it shows: whether the player won, and the winner. */
  wins: { player: boolean; winner: string } | null;
  /** The start lights ("off" hides them, "dark" shows them unlit). */
  light: "off" | "dark" | "red" | "amber" | "green";
}

/** One row of the split-time list. */
export interface StandingRow {
  name: string;
  place: number;
  /** The player's race time, or a rival's gap to the player ("" when there's none yet). */
  time: string;
  player: boolean;
  /** The driver's two-letter code: its portrait is `hud_splittime_<code>`. */
  code?: string;
}

/** The original's health colours and thresholds (`0x0042b540`, original-hud.ts). */
const HEALTH_HIGH = 0.7;
const HEALTH_MID = 0.3;
const HEALTH_COLOURS = ["rgb(227 0 0)", "rgb(255 246 47)", "rgb(30 169 44)"] as const;

/** At most this many rows in the list (the caller sends 4, centred on the player). */
const STANDING_ROWS = 6;
/** The original's boost marks (`hud3_speedo_boost1`…`4`). */
const BOOST_MARKS = 4;
/** Ours: how long a car-fu popup and a rival's line stay (ms). */
const POPUP_MS = 1400;
const SPEECH_MS = 3200;
/** How long the boost-ready note shows after a new boost (s; the original's glyph pulses 1 s). */
const BOOST_READY_SECONDS = 1.2;

/** Ours: the car-fu moves' names on the popup (from the moves' debug names, carfu-hits.ts). */
const MOVE_NAMES: Record<number, string> = {
  0: "Shunt",
  1: "Smack Down",
  2: "Tail Toss",
  3: "Hyperspin",
  4: "Boost Bash",
  5: "Roundhouse",
  6: "Spin Attack",
  7: "Torpedo",
  9: "Car-Fu",
};

// --- The speedometer's geometry (a 200 × 200 box; angles in degrees, clockwise from +x) ---------

const C = 100;
const polar = (r: number, a: number) => {
  const t = (a * Math.PI) / 180;
  return [C + r * Math.cos(t), C + r * Math.sin(t)] as const;
};
/** An arc from angle a0 to a1 (clockwise when a1 > a0). */
function arc(r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(r, a0);
  const [x1, y1] = polar(r, a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** The engine-speed ring: 270°, open at the bottom. */
const SPEED_FROM = 135;
const SPEED_TO = 405;
/** Ticks on the ring: this many, every fifth a major one. */
const TICKS = 30;
/** The needle: from just outside the side bars to past the ring's outer edge (radii). */
const NEEDLE_FROM = 67;
const NEEDLE_TO = 95;
/** Our icons, in 0–1 boxes: a lightning bolt (boost) and a shield (health). */
const BOLT = "M0.62 0L0.08 0.58H0.44L0.34 1L0.92 0.38H0.55Z";
const SHIELD =
  "M0.5 0L0.94 0.16V0.46C0.94 0.73 0.75 0.91 0.5 1C0.25 0.91 0.06 0.73 0.06 0.46V0.16Z";
/**
 * An icon path placed in a w × h box at x, y. The placement is on a group, so the path's own CSS
 * transform (the pop) doesn't move it.
 */
const icon = (d: string, x: number, y: number, w: number, h: number, cls: string) =>
  `<g transform="translate(${x} ${y}) scale(${w} ${h})"><path class="${cls}" d="${d}" vector-effect="non-scaling-stroke"/></g>`;
/** The boost (left) and health (right) arcs, inside it, centred on the sides, filling upwards. */
const BOOST_FROM = 140;
const BOOST_TO = 220;
const HEALTH_FROM = 400;
const HEALTH_TO = 320;

function speedoSvg(): string {
  const ticks: string[] = [];
  for (let i = 0; i <= TICKS; i++) {
    const a = SPEED_FROM + ((SPEED_TO - SPEED_FROM) * i) / TICKS;
    const major = i % 5 === 0;
    const [x0, y0] = polar(major ? 70 : 74, a);
    const [x1, y1] = polar(79, a);
    ticks.push(
      `<line x1="${x0.toFixed(2)}" y1="${y0.toFixed(2)}" x2="${x1.toFixed(2)}" y2="${y1.toFixed(2)}" class="${major ? "major" : ""}"/>`,
    );
  }
  // The stored boosts: one bolt each, along the ring's opening.
  const marks: string[] = [];
  for (let i = 0; i < BOOST_MARKS; i++) marks.push(icon(BOLT, 71 + i * 16, 164, 10, 14, "rh-mark"));
  return `<svg class="rh-dial" viewBox="0 0 200 200" aria-hidden="true">
    <circle class="rh-face" cx="${C}" cy="${C}" r="97"/>
    <path class="rh-track" d="${arc(88, SPEED_FROM, SPEED_TO)}"/>
    <path class="rh-redzone" d="${arc(88, SPEED_FROM, SPEED_TO)}" pathLength="100" stroke-dasharray="0 100"/>
    <g class="rh-ticks">${ticks.join("")}</g>
    <path class="rh-track thin" d="${arc(62, BOOST_FROM, BOOST_TO)}"/>
    <path class="rh-boost" d="${arc(62, BOOST_FROM, BOOST_TO)}" pathLength="100" stroke-dasharray="0 100"/>
    <path class="rh-track thin" d="${arc(62, HEALTH_FROM, HEALTH_TO)}"/>
    <path class="rh-health" d="${arc(62, HEALTH_FROM, HEALTH_TO)}" pathLength="100" stroke-dasharray="0 100"/>
    ${icon(BOLT, 58, 124, 11, 15, "rh-boost-icon")}
    ${icon(SHIELD, 131, 124, 12, 15, "rh-health-icon")}
    <text class="rh-digits" x="${C}" y="104">000</text>
    <text class="rh-units" x="${C}" y="122">km/h</text>
    <rect class="rh-gear-chip" x="${C - 12}" y="133" width="24" height="19" rx="4"/>
    <text class="rh-gear" x="${C}" y="147.5">N</text>
    <g class="rh-marks">${marks.join("")}</g>
    <g class="rh-needle" style="transform: rotate(${SPEED_FROM - 270}deg)">
      <path class="rh-needle-glow" d="M${C} ${C - NEEDLE_FROM}V${C - NEEDLE_TO}"/>
      <path class="rh-needle-line" d="M${C} ${C - NEEDLE_FROM}V${C - NEEDLE_TO}"/>
    </g>
  </svg>`;
}

interface RowElements {
  el: HTMLElement;
  place: HTMLElement;
  face: HTMLElement;
  name: HTMLElement;
  time: HTMLElement;
}

/** Ours: alpha at or above this counts as part of a portrait when cropping. */
const CROP_ALPHA = 96;
/** Ours: the cropped portraits' size (px). */
const CROP_SIZE = 96;

/**
 * A portrait cropped round its visible part, as an object URL. The original's portraits sit in
 * a corner of a larger texture (the split-time faces fill 42×38 of 64×64, the speech portraits
 * 126×88 of 128×128), so drawn whole they come out small and off-centre. `square` takes the
 * largest centred square, for our round frames; otherwise the whole visible part is kept, for
 * the speech portraits, which carry their own frame.
 */
async function cropFace(png: Blob, square: boolean): Promise<string> {
  const bitmap = await createImageBitmap(png);
  const { width: w, height: h } = bitmap;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3]! < CROP_ALPHA) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return URL.createObjectURL(png);
  let sw = x1 - x0 + 1;
  let sh = y1 - y0 + 1;
  let sx = x0;
  let sy = y0;
  if (square) {
    // The largest square inside the visible box, centred, so the round frame is filled.
    const side = Math.min(sw, sh);
    sx = (x0 + x1 + 1 - side) / 2;
    sy = (y0 + y1 + 1 - side) / 2;
    sw = sh = side;
  }
  const scale = CROP_SIZE / Math.min(sw, sh);
  const out = document.createElement("canvas");
  out.width = Math.round(sw * scale);
  out.height = Math.round(sh * scale);
  const o = out.getContext("2d")!;
  o.imageSmoothingQuality = "high";
  o.drawImage(bitmap, sx, sy, sw, sh, 0, 0, out.width, out.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => out.toBlob(done, "image/png"));
  return URL.createObjectURL(blob ?? png);
}

export class RaceHud {
  readonly element = document.createElement("div");
  private readonly q: Record<string, HTMLElement> = {};
  private readonly svg: Record<string, SVGElement> = {};
  private readonly rows: RowElements[] = [];
  private readonly portraits = new Map<string, Promise<string>>();
  private strings: Record<string, string> = {};
  private notice = "";
  private lastBoosts = 0;
  private boostReadyUntil = 0;
  private speechTimer = 0;
  private assets: AssetSource | null = null;
  private textures: Record<string, string> = {};

  static async create(assets: AssetSource): Promise<RaceHud> {
    const hud = new RaceHud();
    hud.assets = assets;
    const [strings, textures] = await Promise.all([
      loadStrings(assets).catch(() => ({}) as Record<string, string>),
      json<Record<string, string>>(assets, "ui/menus/textures-4x3.json").catch(() => ({})),
    ]);
    hud.strings = strings;
    hud.textures = textures;
    hud.labels();
    return hud;
  }

  private constructor() {
    this.element.className = "rh";
    this.element.innerHTML = `
      <ol class="rh-standings" data-q="standings"></ol>
      <div class="rh-lap rh-plate rh-right">
        <div class="rh-label" data-q="lapLabel"></div>
        <div class="rh-big"><span data-q="lap">1</span><small data-q="laps">/1</small></div>
      </div>
      <div class="rh-points rh-plate rh-right" hidden>
        <div class="rh-label" data-q="pointsLabel"></div>
        <div class="rh-value" data-q="points">0</div>
      </div>
      <div class="rh-lights" data-q="lights"><i class="red"></i><i class="amber"></i><i class="green"></i></div>
      <div class="rh-notice" data-q="notice"><span data-q="noticeText"></span></div>
      <div class="rh-popups" data-q="popups"></div>
      <div class="rh-speech" data-q="speech">
        <div class="rh-speech-face" data-q="speechFace"></div>
        <div class="rh-speech-body">
          <div class="rh-speech-name" data-q="speechName"></div>
          <div class="rh-speech-text" data-q="speechText"></div>
        </div>
      </div>
      <div class="rh-speedo" data-q="speedo">
        ${speedoSvg()}
        <div class="rh-tag" data-q="tag"></div>
      </div>`;
    for (const el of this.element.querySelectorAll<HTMLElement>("[data-q]"))
      this.q[el.dataset.q!] = el;
    for (const name of ["needle", "redzone", "boost", "health", "digits", "units", "gear"]) {
      this.svg[name] = this.element.querySelector<SVGElement>(`.rh-${name}`)!;
    }
    for (let i = 0; i < STANDING_ROWS; i++) {
      const el = document.createElement("li");
      el.className = "rh-row";
      el.innerHTML = `<span class="rh-row-place"></span><span class="rh-row-face"></span><span class="rh-row-name"></span><span class="rh-row-time"></span>`;
      const [place, face, name, time] = [...el.children] as HTMLElement[];
      this.q.standings!.append(el);
      this.rows.push({ el, place: place!, face: face!, name: name!, time: time! });
    }
  }

  /** The original's texts where it has them. */
  private labels(): void {
    const s = this.strings;
    this.q.lapLabel!.textContent = s.LAP ?? "Lap";
    this.q.pointsLabel!.textContent = s.CARFU_POINTS ?? "Car-Fu Points";
    this.svg.units!.textContent = s.HUD_KMH ?? "km/h";
  }

  /** An image by texture name, as an object URL ("" when it's missing). */
  private image(name: string, square = true): Promise<string> {
    let url = this.portraits.get(name);
    if (!url) {
      const path = this.textures[name];
      url =
        path && this.assets
          ? this.assets
              .read(path)
              .then((d) => cropFace(new Blob([d], { type: "image/png" }), square))
              .catch(() => "")
          : Promise.resolve("");
      this.portraits.set(name, url);
    }
    return url;
  }

  /** A driver's split-time portrait (`hud_splittime_<code>`), as an object URL ("" if none). */
  portrait(code: string): Promise<string> {
    return this.image(`hud_splittime_${code}`);
  }

  private setFace(
    el: HTMLElement,
    texture: string | undefined,
    initials: string,
    square = true,
  ): void {
    const key = texture ?? "";
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.style.backgroundImage = "";
    el.textContent = initials;
    if (!texture) return;
    void this.image(texture, square).then((url) => {
      if (!url || el.dataset.key !== key) return;
      el.style.backgroundImage = `url(${url})`;
      el.textContent = "";
    });
  }

  private set(key: string, text: string): void {
    const el = this.q[key];
    if (el && el.textContent !== text) el.textContent = text;
  }

  /** A car-fu hit's popup: the move's name and its score. */
  popup(kind: number, score: number): void {
    const el = document.createElement("div");
    el.className = "rh-popup";
    el.innerHTML = `<span class="rh-popup-name"></span><span class="rh-popup-score"></span>`;
    el.firstElementChild!.textContent = MOVE_NAMES[kind] ?? "Car-Fu";
    el.lastElementChild!.textContent = `+${Math.round(score).toLocaleString("en-US")}`;
    this.q.popups!.append(el);
    setTimeout(() => el.remove(), POPUP_MS);
  }

  /** A rival's line, with its portrait (`portrait_<vehicle id>`) and the driver's name. */
  say(vehicleId: string, driver: string, text: string, ms = SPEECH_MS): void {
    this.setFace(this.q.speechFace!, `portrait_${vehicleId}`, "", false);
    this.set("speechName", driver);
    this.set("speechText", text);
    const box = this.q.speech!;
    box.classList.remove("shown");
    void box.offsetWidth;
    box.classList.add("shown");
    clearTimeout(this.speechTimer);
    this.speechTimer = window.setTimeout(() => box.classList.remove("shown"), ms);
  }

  /** Shows only the start lights (the `originalhud` flag draws the original's HUD instead). */
  lightsOnly(on: boolean): void {
    this.element.classList.toggle("lights-only", on);
  }

  update(v: RaceHudValues): void {
    const now = performance.now() / 1000;
    this.set("lap", String(v.lap));
    this.set("laps", `/${v.laps}`);
    this.set("points", v.points.toLocaleString("en-US"));
    this.q.lights!.dataset.light = v.light;

    // The dial.
    const digits = String(Math.min(999, Math.round(v.speed))).padStart(3, "0");
    if (this.svg.digits!.textContent !== digits) this.svg.digits!.textContent = digits;
    const dash = (el: SVGElement, ratio: number) => {
      const d = `${(Math.max(0, Math.min(1, ratio)) * 100).toFixed(1)} 100`;
      if (el.style.strokeDasharray !== d) el.style.strokeDasharray = d;
    };
    const max = v.maxRpm > 0 ? v.maxRpm : 1;
    const rpm = Math.max(0, Math.min(1, v.rpm / max));
    const red = Math.max(0, Math.min(1, v.redlineRpm / max));
    // The needle points up when drawn (270°); the ring runs from SPEED_FROM to SPEED_TO.
    const turn = `rotate(${(SPEED_FROM + (SPEED_TO - SPEED_FROM) * rpm - 270).toFixed(1)}deg)`;
    if (this.svg.needle!.style.transform !== turn) this.svg.needle!.style.transform = turn;
    // The red band: a gap up to its start, then the rest of the ring.
    const zone = `0 ${(red * 100).toFixed(1)} ${((1 - red) * 100).toFixed(1)}`;
    if (this.svg.redzone!.getAttribute("stroke-dasharray") !== zone) {
      this.svg.redzone!.setAttribute("stroke-dasharray", zone);
      this.element.querySelectorAll(".rh-ticks line").forEach((t, i) => {
        t.classList.toggle("red", i / TICKS >= red - 1e-6);
      });
    }
    // In the band the needle and the gear chip's outline turn red.
    this.q.speedo!.classList.toggle("redline", rpm >= red);
    dash(this.svg.boost!, v.boostRatio);
    this.q.speedo!.classList.toggle("boost-full", v.boostRatio >= 1);
    dash(this.svg.health!, v.healthRatio);
    const health = v.healthRatio > HEALTH_HIGH ? 2 : v.healthRatio > HEALTH_MID ? 1 : 0;
    this.q.speedo!.style.setProperty("--rh-health", HEALTH_COLOURS[health]);
    this.q.speedo!.classList.toggle("low", v.lowHealth);
    this.q.speedo!.style.setProperty("--rh-boosts", String(v.boosts));
    const fresh = v.boosts > this.lastBoosts;
    this.element.querySelectorAll(".rh-mark").forEach((m, i) => {
      m.classList.toggle("on", i < v.boosts);
      // The newest boost's bolt pops once.
      if (fresh && i === v.boosts - 1) {
        m.classList.remove("pop");
        void (m as SVGGraphicsElement).getBBox();
        m.classList.add("pop");
      }
    });
    this.q.speedo!.classList.toggle("boosts-full", v.boosts >= BOOST_MARKS);
    const gear = v.neutral ? "N" : v.reversing ? "R" : v.gear > 0 ? String(v.gear) : "N";
    if (this.svg.gear!.textContent !== gear) this.svg.gear!.textContent = gear;
    if (fresh) this.boostReadyUntil = now + BOOST_READY_SECONDS;
    this.lastBoosts = v.boosts;
    const tag = v.lowHealth
      ? (this.strings.HEALTH_LOW ?? "Health Low!")
      : now < this.boostReadyUntil
        ? (this.strings.BOOST_READY ?? "Boost Ready!")
        : "";
    this.set("tag", tag);
    this.q.tag!.className = `rh-tag${tag ? " shown" : ""}${v.lowHealth ? " warn" : ""}`;

    // The notice in the middle: the finish first, then wrong way, final lap, new best lap.
    const s = this.strings;
    let kind = "";
    let text = "";
    if (v.wins) {
      kind = "win";
      text = v.wins.player
        ? (s.YOU_WIN ?? "You Win")
        : (s.XXX_WINS ?? "[GMUI_GetWinningDriverName()]\\nWins")
            .replace("[GMUI_GetWinningDriverName()]", v.wins.winner)
            .replace(/\\n/g, " ");
    } else if (v.wrongWay) [kind, text] = ["warn", s.WRONG_WAY ?? "Wrong Way"];
    else if (v.finalLap) [kind, text] = ["final", s.FINAL_LAP ?? "Final Lap"];
    else if (v.newBest) [kind, text] = ["best", s.NEW_BEST_LAP ?? "New Best Lap!"];
    const key = `${kind}|${text}`;
    if (key !== this.notice) {
      this.notice = key;
      this.set("noticeText", text);
      const box = this.q.notice!;
      box.className = "rh-notice";
      if (kind) {
        void box.offsetWidth;
        box.classList.add("shown", kind);
      }
    }

    // The standings.
    this.rows.forEach((row, i) => {
      const r = v.splits[i];
      row.el.hidden = !r;
      if (!r) return;
      row.el.classList.toggle("player", r.player);
      row.el.classList.toggle("first", r.place === 1);
      const place = String(r.place);
      if (row.place.textContent !== place) row.place.textContent = place;
      if (row.name.textContent !== r.name) row.name.textContent = r.name;
      if (row.time.textContent !== r.time) row.time.textContent = r.time;
      const code = r.code ?? (r.player ? "SP" : undefined);
      const initials = r.name
        .split(/\s+/)
        .map((w) => w[0] ?? "")
        .join("")
        .slice(0, 2);
      this.setFace(row.face, code ? `hud_splittime_${code}` : undefined, initials);
    });
  }
}
