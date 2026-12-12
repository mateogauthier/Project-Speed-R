// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildTrackProfile,
  decodePhysics,
  decodeProfileSplines,
  decodeTrackLayout,
  parseGameSettings,
  parsePhysicsResources,
  parseXds,
  physicsFileKey,
} from "@speed-r/formats";
import * as THREE from "three";
import {
  autopilotSteer,
  createTrackWorld,
  gridSlot,
  Race,
  RaceSim,
  OwnCarPrediction,
  encodeSnapshot,
  decodeSnapshot,
  SNAPSHOT_EVERY,
  type VehicleControls,
  loadRapier,
  parseAiSettings,
  castShapeRay,
  profileSection,
  roadShapeAt,
  roadSurface,
  sceneryFromResources,
  seasonForms,
  seededRandom,
  Simulation,
  STEP,
  TrackGuide,
  Vehicle,
  VehicleAi,
  ImpactSounds,
  SurfaceSounds,
  glbTriangles,
  type AiSettings,
} from "../src/index.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const PS2 = resolve(ROOT, "extracted/ps2-raw/zip/ps2_ps2");
const ROAD = resolve(ROOT, "extracted/assets/tracks/t01/geo/fwd_short.glb");
const hasData = existsSync(PS2);

/** A track's scenery as the original loads it: the files its resource list names, by kind. */
function trackScenery(track: string) {
  const dir = resolve(PS2, "tracks", track);
  const files = new Map(
    readdirSync(resolve(dir, "physics")).map((f) => [
      physicsFileKey(f),
      decodePhysics(parseXds(readFileSync(resolve(dir, "physics", f)))),
    ]),
  );
  const list = readFileSync(resolve(dir, "physics_resources.xml"), "latin1");
  return sceneryFromResources(parsePhysicsResources(list), files);
}

const layout = (track: string) =>
  decodeTrackLayout(parseXds(readFileSync(resolve(PS2, `tracks/${track}/${track}.xds`))));

/** The road profiles, built as the extractor builds `game/profiles.json`. */
function profiles() {
  const tolerance = Number(
    parseGameSettings(readFileSync(resolve(PS2, "game/roadbuilder_settings.xml"), "latin1"))[
      "profile_tangent_variance_deg_lod0"
    ],
  );
  const splines = decodeProfileSplines(
    parseXds(readFileSync(resolve(PS2, "game/profile_dictionary.xds"))),
  );
  return new Map([...splines].map(([name, s]) => [name, buildTrackProfile(s, tolerance)]));
}

describe.skipIf(!hasData)("track guides from the PS2 data", () => {
  it("builds a closed, smooth guide for every layout", () => {
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const data = layout(track);
      for (const variant of ["short", "medium", "long"]) {
        const guide = TrackGuide.fromLayout(data, variant);
        const s = guide.samples;
        let maxGap = 0;
        let maxTurn = 0;
        for (let i = 0; i < s.length; i++) {
          const a = s[i]!;
          const b = s[(i + 1) % s.length]!;
          maxGap = Math.max(maxGap, Math.hypot(...a.position.map((v, k) => v - b.position[k]!)));
          maxTurn = Math.max(
            maxTurn,
            Math.acos(
              Math.min(
                1,
                a.forward.reduce((d, v, k) => d + v * b.forward[k]!, 0),
              ),
            ),
          );
        }
        expect(maxGap, `${track} ${variant}`).toBeLessThan(40);
        // The samples carry the spline's own tangent (before, a chord over two intervals, which
        // smoothed it): on Fuji's sharpest crest (t03 medium and long) the frame's direction turns
        // 0.6 rad within 4 m, and two samples there differ by 0.65 rad. A wrong branch or a piece
        // turned round would show as a turn far above that.
        expect(maxTurn, `${track} ${variant}`).toBeLessThan(0.7);
        expect(guide.length).toBeGreaterThan(3000);
      }
    }
  });
});

describe.skipIf(!hasData)("the layouts' circuits", () => {
  it("chain every layout's entries in listed order under the original's append rule", () => {
    const backward: string[] = [];
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const data = layout(track);
      const joins = new Map(data.joins.map((j) => [j.name, j]));
      for (const l of data.layouts) {
        // Entry k's piece-before must be entry k − 1's piece-after (`0x00462f10`), round the loop.
        const sides = l.joins.map(({ join, forward }) => {
          const j = joins.get(join)!;
          return forward ? [j.from.piece, j.to.piece] : [j.to.piece, j.from.piece];
        });
        sides.forEach(([before], k) => {
          expect(before, `${track} ${l.name} entry ${k}`).toBe(
            sides[(k - 1 + sides.length) % sides.length]![1],
          );
        });
        // Our guide's pieces are the entries' pieces-after, in order: the start piece is last.
        const guide = TrackGuide.fromLayout(data, l.name);
        expect(guide.pieces.map((p) => p.name)).toEqual(sides.map(([, after]) => after));
        if (l.joins.some((e) => !e.forward)) backward.push(`${track} ${l.name}`);
      }
    }
    expect(backward.sort()).toEqual(["t03 medium", "t04 medium", "t05 medium"]);
  });
});

describe.skipIf(!hasData || !existsSync(ROAD))("driving on Thunderhead", () => {
  it("stays on the road at full throttle for 20 seconds with simple line following", async () => {
    const rapier = await loadRapier();
    const world = createTrackWorld(rapier, [glbTriangles(readFileSync(ROAD))]);
    const guide = TrackGuide.fromLayout(layout("t01"), "short");
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const car = new Vehicle(rapier, world, settings, guide);
    const sim = new Simulation(world, [car]);
    let grounded = 0;
    let travelled = 0;
    const frames = 60 * 20;
    for (let i = 0; i < frames; i++) {
      const before = car.state.guide.distance;
      sim.step(() => ({ throttle: 1, brake: 0, steer: autopilotSteer(car), boost: false }));
      if (car.state.wheelsOnGround > 0) grounded++;
      const L = guide.length;
      travelled += ((((car.state.guide.distance - before) % L) + 1.5 * L) % L) - L / 2;
    }
    expect(car.state.respawns).toBe(0);
    expect(grounded / frames).toBeGreaterThan(0.95);
    expect(travelled).toBeGreaterThan(1100);
  });

  it("completes a lap with the environment colliders (the tunnel used to be closed off)", async () => {
    const rapier = await loadRapier();
    const world = createTrackWorld(rapier, [glbTriangles(readFileSync(ROAD))], trackScenery("t01"));
    const guide = TrackGuide.fromLayout(layout("t01"), "short");
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const car = new Vehicle(rapier, world, settings, guide);
    const sim = new Simulation(world, [car]);
    // From the start of the first piece, just past the line: the (untimed) lap to the line counts.
    const race = new Race(guide, [car], { laps: 1, startRacing: true });
    let slowest = Infinity;
    for (let i = 0; i < 60 * 70 && !race.racers[0]!.finished; i++) {
      sim.step(() => ({ throttle: 1, brake: 0, steer: autopilotSteer(car), boost: false }));
      race.step(STEP);
      if (i > 60 * 5) slowest = Math.min(slowest, car.state.speed);
    }
    expect(race.racers[0]!.finished).toBe(true);
    expect(car.state.respawns).toBe(0);
    expect(slowest).toBeGreaterThan(40); // never blocked

    // Rendering interpolates between the last two physics poses.
    const before = car.state.position.clone();
    sim.step(() => ({ throttle: 1, brake: 0, steer: 0, boost: false }));
    const pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    car.interpolatedPose(0, pose);
    expect(pose.position.distanceTo(before)).toBeLessThan(1e-6);
    car.interpolatedPose(0.5, pose);
    expect(pose.position.distanceTo(before.clone().lerp(car.state.position, 0.5))).toBeLessThan(
      1e-6,
    );
  });
});

describe.skipIf(!hasData || !existsSync(ROAD))(
  "the track frame and the profiles on the baked roads",
  () => {
    it("puts the rolled up, the edges, u and the road's shape on the road of every layout", async () => {
      const rapier = await loadRapier();
      const byName = profiles();
      for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
        const data = layout(track);
        for (const variant of ["short", "medium", "long"]) {
          const road = resolve(ROOT, `extracted/assets/tracks/${track}/geo/fwd_${variant}.glb`);
          const world = createTrackWorld(rapier, [glbTriangles(readFileSync(road))]);
          world.step();
          const surface = roadSurface(world)!;
          const guide = TrackGuide.fromLayout(data, variant, byName);
          const ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
          /** The road along −up from `above` m above `p` (within twice that), or null. */
          const below = (p: THREE.Vector3, up: THREE.Vector3, above = 1) => {
            ray.origin = p.clone().addScaledVector(up, above);
            ray.dir = up.clone().negate();
            const hit = world.castRayAndGetNormal(ray, 2 * above, true);
            return hit
              ? {
                  point: p.clone().addScaledVector(up, above - hit.timeOfImpact),
                  normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
                }
              : null;
          };
          const angles: number[] = [];
          let samples = 0;
          let edgesOnRoad = 0;
          const uError: number[] = [];
          const shapeGap: number[] = [];
          let shapeSamples = 0;
          for (let d = 0; d < guide.length; d += 4) {
            if (guide.pieces[guide.pieceAt(d)]!.jump) continue;
            const f = guide.frameAt(d);
            const up = new THREE.Vector3(...f.up);
            samples++;
            const hit = below(new THREE.Vector3(...f.position), up);
            if (hit) {
              const angle = (up.angleTo(hit.normal) * 180) / Math.PI;
              angles.push(Math.min(angle, 180 - angle));
            }
            const section = profileSection(guide, d)!;
            const point = (x: number, y: number) =>
              section.origin.clone().addScaledVector(section.x, x).addScaledVector(section.y, y);
            // 0.3 m inside each edge point: road at the edge's height.
            const e1 = section.edge1!;
            const e7 = section.edge7!;
            if (below(point(e1.x + 0.3, e1.y), up) && below(point(e7.x - 0.3, e7.y), up)) {
              edgesOnRoad++;
            }
            // u from the profile against the road texture's (road-u.ts), halfway to edge 1.
            // From the edges' height down: the road rises towards them in half-pipes.
            const across = below(point(e1.x / 2, e1.y / 2), up, Math.abs(e1.y) / 2 + 1);
            const textureU = across && surface.at(across.point, 0.5);
            if (across && textureU != null) {
              uError.push(Math.abs(section.u!(across.point)! - textureU));
            }
            // The road's shape (road-shape.ts) against the baked road, down from 1 m above.
            // None at a jump piece's start, where `place` already reads the jump.
            const shape = roadShapeAt(guide, d, f);
            const down = up.clone().negate();
            for (const x of shape ? [-3, 0, 3] : []) {
              const from = point(x, 1);
              const mesh = below(point(x, 0), up);
              const own = castShapeRay(shape!, from, down, 2);
              if (!mesh) continue;
              shapeSamples++;
              if (own)
                shapeGap.push(
                  Math.abs(1 - own.distance - mesh.point.clone().sub(point(x, 0)).dot(up)),
                );
            }
          }
          const label = `${track} ${variant}`;
          const p99 = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.99)]!;
          // The rolled up meets the road square (17° at worst, on t06 long; 2026-12-07).
          expect(angles.length / samples, label).toBeGreaterThan(0.99);
          expect(p99(angles), label).toBeLessThan(10);
          expect(Math.max(...angles), label).toBeLessThan(20);
          // The profile's edges lie on the road's edges, and its u is the texture's, mirrored.
          expect(edgesOnRoad / samples, label).toBeGreaterThan(0.95);
          expect(uError.length / samples, label).toBeGreaterThan(0.9);
          expect(p99(uError), label).toBeLessThan(0.05);
          // The road's shape meets the baked road wherever it is (2026-12-08: medians 2-7 cm,
          // 95 % within 0.26 m, 0.58 m at worst, on t03 short).
          const at = (q: number) =>
            shapeGap.sort((a, b) => a - b)[Math.floor(shapeGap.length * q)]!;
          expect(shapeGap.length / shapeSamples, label).toBeGreaterThan(0.99);
          expect(at(0.5), label).toBeLessThan(0.1);
          expect(at(0.95), label).toBeLessThan(0.35);
          expect(Math.max(...shapeGap), label).toBeLessThan(0.8);
          world.free();
        }
      }
    }, 120_000);
  },
);

/** The class 1 AI settings, as the original picks them outside a championship. */
const aiSettings = (): AiSettings =>
  parseAiSettings(
    parseGameSettings(readFileSync(resolve(PS2, "game/ai_settings_class1_class1.xml"), "utf8")),
  ).settings;

describe.skipIf(!hasData || !existsSync(ROAD))("racing", () => {
  /**
   * Layouts not expected to finish yet. t05 medium: car 1 comes to rest on the road's edge at
   * 8,578 m, nose along the track, and nothing respawns it (docs/gameplay/ai.md#known-problems);
   * whether a run reaches that spot is chaotic (it did once the corner shift took its side from
   * the original's sample, 2026-12-07).
   */
  const KNOWN_UNFINISHED = new Set<string>(["t05 medium"]);

  it("fits a 20-car grid on every layout's start piece", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const byName = profiles();
    const count = 20;
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const scenery = trackScenery(track);
      for (const variant of ["short", "medium", "long"]) {
        const label = `${track} ${variant}`;
        const road = resolve(ROOT, `extracted/assets/tracks/${track}/geo/fwd_${variant}.glb`);
        const world = createTrackWorld(rapier, [glbTriangles(readFileSync(road))], scenery);
        const guide = TrackGuide.fromLayout(layout(track), variant, byName);
        const slots = Array.from({ length: count }, (_, i) => gridSlot(guide, i, count));
        // Every row on the start piece, none clamped onto the same spot.
        expect(Math.min(...slots.map((s) => s.t)), label).toBeGreaterThan(0);
        const cars = slots.map(
          ({ piece, t, lateral }) =>
            new Vehicle(rapier, world, settings, guide, {
              startPiece: { piece, t },
              startLateral: lateral,
            }),
        );
        const start = cars.map((c) => new THREE.Vector3().copy(c.body.translation()));
        // Apart on the grid (a car is about 5 m long, the rows' columns 3 m apart).
        let nearest = Infinity;
        for (let i = 0; i < count; i++)
          for (let j = i + 1; j < count; j++)
            nearest = Math.min(nearest, start[i]!.distanceTo(start[j]!));
        expect(nearest, label).toBeGreaterThan(5);
        // Two seconds held on the grid (before the green): every car settles where it was put.
        const sim = new Simulation(world, cars);
        const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
        for (let i = 0; i < 2 / STEP; i++) sim.step(() => idle);
        cars.forEach((c, k) => {
          const moved = new THREE.Vector3().copy(c.body.translation()).distanceTo(start[k]!);
          expect(moved, `${label} car ${k}`).toBeLessThan(1);
        });
        world.free();
      }
    }
  }, 120_000);

  it("races two AI cars from the original's grid to the finish on every layout", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const ai = aiSettings();
    const byName = profiles();
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const scenery = trackScenery(track);
      for (const variant of ["short", "medium", "long"]) {
        const road = resolve(ROOT, `extracted/assets/tracks/${track}/geo/fwd_${variant}.glb`);
        const world = createTrackWorld(rapier, [glbTriangles(readFileSync(road))], scenery);
        const guide = TrackGuide.fromLayout(layout(track), variant, byName);
        const count = 2;
        const cars = Array.from({ length: count }, (_, i) => {
          const { piece, t, lateral } = gridSlot(guide, i, count);
          return new Vehicle(rapier, world, settings, guide, {
            startPiece: { piece, t },
            startLateral: lateral,
          });
        });
        const sim = new Simulation(world, cars);
        const pilots = new Map(cars.map((c, k) => [c, new VehicleAi(c, ai, { seed: k + 1 })]));
        // Every car counted as human, with no time limit, so each has to finish on its own.
        const race = new Race(guide, cars, { laps: 1, humans: count, timeLimit: Infinity });
        const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
        for (let i = 0; i < 60 * 480 && race.phase !== "over"; i++) {
          sim.step((car) => (race.canDrive(car) ? pilots.get(car)!.controls(STEP, race) : idle));
          race.step(STEP);
        }
        const label = `${track} ${variant}`;
        world.free();
        if (KNOWN_UNFINISHED.has(label)) continue;
        expect(race.phase, label).toBe("over");
        // Each car crossed from the grid, passed all seven eighths and crossed again.
        for (const r of race.racers) {
          expect(r.stats.project, label).toBe(false);
          expect(r.lapTimes, label).toHaveLength(1);
        }
        // The AI drives along the road's edges, where our edge and scenery sometimes wreck it
        // (docs/gameplay/ai.md#known-problems); each time it's put back.
        const most = 8;
        for (const car of cars) expect(car.state.respawns, label).toBeLessThan(most);
      }
    }
  }, 300_000);
});

describe.skipIf(!hasData || !existsSync(ROAD))("RaceSim", () => {
  it("runs a 20-car race with nothing drawn: one human seat and 19 bots, all to the finish", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const sim = new RaceSim(
      rapier,
      {
        layout: layout("t01"),
        route: "short",
        profiles: profiles(),
        road: [glbTriangles(readFileSync(ROAD))],
        scenery: trackScenery("t01"),
      },
      [{ settings }, ...Array.from({ length: 19 }, () => ({ settings, bot: true }))],
      { laps: 1, carClass: 1, ai: aiSettings(), random: seededRandom(1), seed: 1 },
    );
    expect(sim.humans).toBe(1);
    expect(sim.bots.filter(Boolean)).toHaveLength(19);
    // The human seat follows the driving line (the autopilot), as a remote player's inputs would.
    const human = (_seat: number, v: Vehicle) =>
      sim.race.canDrive(v)
        ? { throttle: 1, brake: 0, steer: autopilotSteer(v), boost: false }
        : { throttle: 0, brake: 0, steer: 0, boost: false };
    for (let i = 0; i < 60 * 240 && sim.race.phase !== "over"; i++) sim.step(human);
    sim.free();
    expect(sim.race.phase).toBe("over");
    // Every car finished, or was still racing when the time limit ran out (projected).
    for (const r of sim.race.racers) expect(r.finished || r.stats.project).toBe(true);
    expect(sim.race.racers[0]!.lapTimes).toHaveLength(1);
  }, 120_000);

  it("keeps every car's grid slot when a browser lists its own seat first", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const track = {
      layout: layout("t01"),
      route: "short",
      road: [glbTriangles(readFileSync(ROAD))],
      scenery: [],
    };
    const options = {
      laps: 1,
      carClass: 1,
      ai: aiSettings(),
      random: seededRandom(1),
      seed: 1,
    } as const;
    // The server's pool: two players, then three bots; the second player's browser order.
    const bots = [false, false, true, true, true];
    const server = new RaceSim(
      rapier,
      track,
      bots.map((bot) => ({ settings, bot })),
      options,
    );
    const order = [1, 0, 2, 3, 4];
    const browser = new RaceSim(
      rapier,
      track,
      order.map((k) => ({ settings, bot: bots[k] })),
      { ...options, random: seededRandom(1), pool: order },
    );
    order.forEach((k, i) => {
      const a = server.vehicles[k]!.body.translation();
      const b = browser.vehicles[i]!.body.translation();
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-4);
      expect(browser.race.racers[i]!.human).toBe(!bots[k]);
    });
    server.free();
    browser.free();
  });

  it("keeps an online player's own car with the server's over a 100 ms each-way delay", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const track = {
      layout: layout("t01"),
      route: "short",
      profiles: profiles(),
      road: [glbTriangles(readFileSync(ROAD))],
      scenery: trackScenery("t01"),
    };
    const seats = [{ settings }, ...Array.from({ length: 3 }, () => ({ settings, bot: true }))];
    const options = (seed: number) =>
      ({ laps: 1, carClass: 1, ai: aiSettings(), random: seededRandom(seed), seed }) as const;
    const server = new RaceSim(rapier, track, seats, options(4));
    const browser = new RaceSim(rapier, track, seats, options(4));
    const DELAY = 6; // steps each way
    const up: { at: number; tick: number; controls: VehicleControls }[] = [];
    const down: { at: number; snapshot: ArrayBuffer }[] = [];
    const queue: { tick: number; controls: VehicleControls }[] = [];
    let held: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };
    let ack = 0;
    const prediction = new OwnCarPrediction();
    const errors: number[] = [];
    const corrections = { none: 0, blend: 0, snap: 0 };
    const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
    // 40 s of racing: both copies step together; the browser's controls reach the server
    // `DELAY` steps later, and the server's snapshots reach the browser `DELAY` steps later.
    for (let tick = 1; tick <= 60 * 40; tick++) {
      // The browser: its own car driven at once (along the driving line), its controls sent.
      browser.step((_seat, v) => {
        const controls = browser.race.canDrive(v)
          ? { throttle: 1, brake: 0, steer: autopilotSteer(v), boost: false }
          : idle;
        up.push({ at: tick + DELAY, tick, controls });
        prediction.sent(tick, tick * STEP * 1000);
        return controls;
      });
      prediction.record(tick, browser.vehicles[0]!);
      // The server: the controls that have come, one a step, held when none has.
      while (up[0] && up[0].at <= tick) queue.push(up.shift()!);
      server.step(() => {
        const next = queue.shift();
        if (next) [held, ack] = [next.controls, next.tick];
        return held;
      });
      if (tick % SNAPSHOT_EVERY === 0) {
        down.push({ at: tick + DELAY, snapshot: encodeSnapshot(tick, server.vehicles, [ack]) });
      }
      // The browser: the snapshots that have come.
      while (down[0] && down[0].at <= tick) {
        const snapshot = decodeSnapshot(down.shift()!.snapshot)!;
        const kind = prediction.reconcile(
          browser.vehicles[0]!,
          snapshot.cars[0]!,
          snapshot.acks[0]!,
          tick,
          tick * STEP * 1000,
        );
        corrections[kind]++;
        if (Number.isFinite(prediction.lastError) && server.race.phase === "racing") {
          errors.push(prediction.lastError);
        }
        snapshot.cars.forEach((c, k) => {
          if (k > 0) browser.vehicles[k]!.correct(c, prediction.rtt);
        });
      }
    }
    const far = server.race.racers[0]!.distanceRaced;
    server.free();
    browser.free();
    // The player's car raced (more than a kilometre along the line on the server).
    expect(far).toBeGreaterThan(1000);
    // The round trip is the two delays.
    expect(prediction.rtt).toBeCloseTo(2 * DELAY * STEP, 1);
    // The two copies agree closely: mostly small blends, almost no snaps once racing.
    errors.sort((a, b) => a - b);
    expect(errors[Math.floor(errors.length / 2)]!).toBeLessThan(0.3);
    expect(errors[Math.floor(errors.length * 0.95)]!).toBeLessThan(1.5);
    expect(corrections.blend).toBeGreaterThan(corrections.snap);
  }, 120_000);

  it("keeps the human seats first", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const track = {
      layout: layout("t01"),
      route: "short",
      road: [glbTriangles(readFileSync(ROAD))],
      scenery: [],
    };
    const options = {
      laps: 1,
      carClass: 1,
      ai: aiSettings(),
      random: seededRandom(1),
      seed: 1,
    } as const;
    expect(
      () => new RaceSim(rapier, track, [{ settings, bot: true }, { settings }], options),
    ).toThrow();
  });
});

describe.skipIf(!hasData || !existsSync(ROAD))("AI opponents", () => {
  it("race four AI cars on Thunderhead: all finish, none stands still, places change", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    const ai = aiSettings();
    const world = createTrackWorld(rapier, [glbTriangles(readFileSync(ROAD))], trackScenery("t01"));
    const guide = TrackGuide.fromLayout(layout("t01"), "short", profiles());
    const count = 4;
    const cars = Array.from({ length: count }, (_, i) => {
      const { piece, t, lateral } = gridSlot(guide, i, count);
      return new Vehicle(rapier, world, settings, guide, {
        startPiece: { piece, t },
        startLateral: lateral,
      });
    });
    const sim = new Simulation(world, cars);
    // Forms as at a season's start.
    const forms = seasonForms(count, ai, seededRandom(1));
    const pilots = new Map(
      cars.map((c, k) => [c, new VehicleAi(c, ai, { seed: k + 1, form: forms[k]! })]),
    );
    const race = new Race(guide, cars, { laps: 1, humans: count, timeLimit: Infinity });
    const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
    const still = cars.map(() => 0);
    const longest = cars.map(() => 0);
    let order = "";
    let changes = 0;
    // The sounds' triggers (car-sounds.ts), as if every car had a human's skid and scrape.
    const impacts = new ImpactSounds(seededRandom(2));
    const surfaces = cars.map(() => new SurfaceSounds());
    const heard = { impacts: 0, cars: 0, edge: 0, skids: 0, scrapes: 0 };
    for (let i = 0; i < 60 * 240 && race.phase !== "over"; i++) {
      sim.step((car) => (race.canDrive(car) ? pilots.get(car)!.controls(STEP, race) : idle));
      race.step(STEP);
      heard.impacts += impacts.step(
        STEP,
        cars.map((c) => ({ state: c.state, edgeImpactMin: c.settings.edgeImpactMinImpactVel })),
      ).length;
      cars.forEach((c, k) => {
        if (c.state.carContact) heard.cars++;
        if (c.state.edgeImpact > c.settings.edgeImpactMinImpactVel) heard.edge++;
        const { skid, scrape } = surfaces[k]!.tick(c.state);
        if (skid === "start") heard.skids++;
        if (scrape === "start") heard.scrapes++;
      });
      if (race.phase !== "racing") continue;
      race.racers.forEach((r, k) => {
        const stopped = r.state === "racing" && r.vehicle.state.velocity.length() < 1;
        still[k] = stopped ? still[k]! + STEP : 0;
        longest[k] = Math.max(longest[k]!, still[k]!);
      });
      // Changes of the standings once the race start is over.
      const now = race.racers.map((r) => r.place).join();
      if (race.clock > ai.globals.raceStartControlTimer && order && now !== order) changes++;
      order = now;
    }
    world.free();
    expect(race.phase).toBe("over");
    for (const r of race.racers) expect(r.lapTimes).toHaveLength(1);
    // Nobody stands still past the stuck time and a margin (ours: 2 s).
    for (const t of longest) expect(t).toBeLessThan(ai.driveForwards.stuckTime + 2);
    // Not a train: the places change.
    expect(changes).toBeGreaterThan(0);
    // Close racing: cars touch, slide and grind, and the shared wait spaces the impacts out
    // (at most one per 0.16 s from contacts, edge impacts aside).
    expect(heard.cars).toBeGreaterThan(0);
    expect(heard.impacts).toBeGreaterThan(0);
    expect(heard.impacts - heard.edge).toBeLessThanOrEqual(race.clock / 0.16 + 1);
    expect(heard.skids).toBeGreaterThan(0);
    expect(heard.scrapes).toBeGreaterThan(0);
  }, 120_000);
});
