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
  Autopilot,
  autopilotSteer,
  stuckSettings,
  createTrackWorld,
  gridSlot,
  Race,
  loadRapier,
  profileSection,
  roadSurface,
  sceneryFromResources,
  Simulation,
  STEP,
  TrackGuide,
  Vehicle,
} from "../src/index.ts";
import { glbTriangles } from "./glb.ts";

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
    const frames = 60 * 20;
    for (let i = 0; i < frames; i++) {
      sim.step(() => ({ throttle: 1, brake: 0, steer: autopilotSteer(car), boost: false }));
      if (car.state.wheelsOnGround > 0) grounded++;
    }
    expect(car.state.respawns).toBe(0);
    expect(grounded / frames).toBeGreaterThan(0.95);
    expect(car.state.guide.distance + car.state.lap * guide.length).toBeGreaterThan(1100);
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
    let slowest = Infinity;
    for (let i = 0; i < 60 * 70 && car.state.lap < 1; i++) {
      sim.step(() => ({ throttle: 1, brake: 0, steer: autopilotSteer(car), boost: false }));
      if (i > 60 * 5) slowest = Math.min(slowest, car.state.speed);
    }
    expect(car.state.lap).toBe(1);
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
    it("puts the rolled up, the edges and u on the road of every layout", async () => {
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
          world.free();
        }
      }
    }, 120_000);
  },
);

describe.skipIf(!hasData || !existsSync(ROAD))("racing", () => {
  /**
   * Layouts not expected to finish yet: none since the original's road edge (2026-12-07). Onuris
   * medium used to fail when the track frame's up was the spline's, which doesn't turn with the
   * corkscrew; the original's rolled frame does (docs/executable/track-frame.md).
   */
  const KNOWN_UNFINISHED = new Set<string>();

  it("races two cars from the grid to the finish on every layout", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    // The original AI's stuck recovery, with the game's values.
    const stuck = stuckSettings(
      parseGameSettings(readFileSync(resolve(PS2, "game/ai_settings_class1_class1.xml"), "utf8")),
    );
    const byName = profiles();
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const scenery = trackScenery(track);
      for (const variant of ["short", "medium", "long"]) {
        const road = resolve(ROOT, `extracted/assets/tracks/${track}/geo/fwd_${variant}.glb`);
        const world = createTrackWorld(rapier, [glbTriangles(readFileSync(road))], scenery);
        const guide = TrackGuide.fromLayout(layout(track), variant, byName);
        const cars = [0, 1].map((slot) => {
          const { index, lateral } = gridSlot(guide, slot);
          return new Vehicle(rapier, world, settings, guide, {
            startIndex: index,
            startLateral: lateral,
          });
        });
        const sim = new Simulation(world, cars);
        const pilots = new Map(cars.map((c) => [c, new Autopilot(c, stuck)]));
        const race = new Race(guide, cars, { laps: 1 });
        const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
        for (let i = 0; i < 60 * 480 && race.phase !== "finished"; i++) {
          sim.step((car) => (race.canDrive(car) ? pilots.get(car)!.controls(STEP) : idle));
          race.step(STEP);
        }
        const label = `${track} ${variant}`;
        world.free();
        if (KNOWN_UNFINISHED.has(label)) continue;
        expect(race.phase, label).toBe("finished");
        // The simple line follower still loses the road now and then (mostly short jump
        // landings, where the road edges don't apply); each time it's put back.
        const most = 12;
        for (const car of cars) expect(car.state.respawns, label).toBeLessThan(most);
      }
    }
  }, 300_000);
});
