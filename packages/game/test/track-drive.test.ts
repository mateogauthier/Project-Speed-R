// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodePhysics,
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
  loadRapier,
  measureRoadEdges,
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
        expect(maxTurn, `${track} ${variant}`).toBeLessThan(0.6);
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

describe.skipIf(!hasData || !existsSync(ROAD))("road edges from the baked road meshes", () => {
  it("finds the edges of the road along most of every layout", async () => {
    const rapier = await loadRapier();
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      for (const variant of ["short", "medium", "long"]) {
        const road = resolve(ROOT, `extracted/assets/tracks/${track}/geo/fwd_${variant}.glb`);
        const world = createTrackWorld(rapier, [glbTriangles(readFileSync(road))]);
        world.step();
        const guide = TrackGuide.fromLayout(layout(track), variant);
        const edges = measureRoadEdges(rapier, world, guide);
        const widths = guide.samples
          .map((_, i) => {
            const l = edges.left[i];
            const r = edges.right[i];
            return l && r ? l.point.distanceTo(r.point) : NaN;
          })
          .filter(Number.isFinite)
          .sort((a, b) => a - b);
        const label = `${track} ${variant}`;
        // Tubes, corkscrews and jumps have no edges; everything else should.
        expect(widths.length / guide.samples.length, label).toBeGreaterThan(0.75);
        // The standard road is 22.6 m wide (the start grid spans it exactly).
        expect(widths[widths.length >> 1], label).toBeCloseTo(22.6, 0);
        world.free();
      }
    }
  }, 120_000);
});

describe.skipIf(!hasData || !existsSync(ROAD))("racing", () => {
  /**
   * Layouts not expected to finish yet. Onuris medium: the track frame's up is the spline's, which
   * doesn't turn with the corkscrew, so cars fall off it, and one is put back into it again and
   * again (docs/gameplay/vehicle-physics.md, "Track up"). Grand Prix medium: a car thrown off the
   * crest of the drop lands facing back up it and the autopilot, which has no stuck recovery yet
   * (the original AI's is read: docs/executable/jumps-and-respawn.md), drives into the slope.
   */
  const KNOWN_UNFINISHED = new Set(["t02 medium", "t05 medium"]);

  it("races two cars from the grid to the finish on every layout", async () => {
    const rapier = await loadRapier();
    const settings = parseGameSettings(
      readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8"),
    );
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const scenery = trackScenery(track);
      for (const variant of ["short", "medium", "long"]) {
        const road = resolve(ROOT, `extracted/assets/tracks/${track}/geo/fwd_${variant}.glb`);
        const world = createTrackWorld(rapier, [glbTriangles(readFileSync(road))], scenery);
        const guide = TrackGuide.fromLayout(layout(track), variant);
        world.step(); // builds the query structures for measuring the edges
        const edges = measureRoadEdges(rapier, world, guide);
        const cars = [0, 1].map((slot) => {
          const { index, lateral } = gridSlot(guide, slot);
          return new Vehicle(rapier, world, settings, guide, {
            startIndex: index,
            startLateral: lateral,
            edges,
          });
        });
        const sim = new Simulation(world, cars);
        const race = new Race(guide, cars, { laps: 1 });
        const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
        for (let i = 0; i < 60 * 480 && race.phase !== "finished"; i++) {
          sim.step((car) =>
            race.canDrive(car)
              ? { throttle: 1, brake: 0, steer: autopilotSteer(car), boost: false }
              : idle,
          );
          race.step(STEP);
        }
        const label = `${track} ${variant}`;
        world.free();
        if (KNOWN_UNFINISHED.has(label)) continue;
        expect(race.phase, label).toBe("finished");
        // The simple line follower still loses the road now and then (mostly short jump
        // landings, where the road edges don't apply); each time it's put back.
        for (const car of cars) expect(car.state.respawns, label).toBeLessThan(12);
      }
    }
  }, 300_000);
});
