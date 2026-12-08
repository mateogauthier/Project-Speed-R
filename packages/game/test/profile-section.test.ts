// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The road's cross-section from the profiles (profile-section.ts) and the original's road edge in
 * the Rapier world, on a straight road along −Z with a made-up profile: a flat top from x = −10
 * to 10 with sides down to a flat underside.
 */

import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildTrackProfile,
  splineCursor,
  type NurbsSpline,
  type TrackProfile,
  type TrackProfileKey,
  type Vec2,
  type Vec3,
} from "@speed-r/formats";
import {
  createTrackWorld,
  enclosedAt,
  loadRapier,
  profileSection,
  profileU,
  roadSurface,
  Simulation,
  slotFrame,
  TrackGuide,
  Vehicle,
  type CollisionMesh,
  type Rapier,
} from "../src/index.ts";
import { inventedSettings as settings } from "./invented-settings.ts";

const HALF_WIDTH = 10;

/** Flat road strips (x from `x0` to `x1`) along −Z from z = 200 to −2000, as triangle meshes. */
function strip(x0: number, x1: number, z0 = 200, z1 = -2000): CollisionMesh {
  return {
    positions: Float32Array.from([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1]),
    indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
  };
}

/**
 * A made-up closed 35-point profile like the game's: from the underside's centre round the −x
 * side, the top's edge at x = −10 (point 3), across the flat top to its centre (point 17) and back
 * round the other side.
 */
function testProfile(): TrackProfile {
  const half: Vec2[] = [
    [0, -2],
    [-6, -2],
    [-HALF_WIDTH, -1],
  ];
  for (let i = 3; i <= 17; i++) half.push([-HALF_WIDTH + ((i - 3) * HALF_WIDTH) / 14, 0]);
  const points = [...half];
  for (let i = 16; i >= 0; i--) points.push([-half[i]![0], half[i]![1]]);
  const spline: NurbsSpline = {
    name: "TEST",
    degree: 1,
    length: 0,
    points,
    weights: points.map(() => 1),
    knots: [],
    end: 1,
  };
  return buildTrackProfile(spline, 1);
}

const key = (t: number, roof: string | null = null): TrackProfileKey => ({
  branch: 0,
  t,
  profile: "TEST",
  roof,
  roll: 0,
  frame: null,
});

/**
 * A straight driving line along −Z from z = 100 (piece 0, with profile keys; sample 10 at the
 * origin), closed by a far loop without keys. `forward` false: piece 0's spline runs the other
 * way. `roofs`: piece 0 is a tube from t = 0.5 on.
 */
function straightGuide(options: { forward?: boolean; roofs?: boolean } = {}): TrackGuide {
  const forward = options.forward ?? true;
  const points: { position: Vec3; up: Vec3; piece: number }[] = [];
  for (let z = 100; z >= -1900; z -= 10)
    points.push({ position: [0, 0, z], up: [0, 1, 0], piece: 0 });
  // Piece 0 reaches the loop's first point: its spline ends there.
  points.push({ position: [0, 0, -1910], up: [0, 1, 0], piece: 1 });
  for (let z = -1900; z <= 0; z += 100)
    points.push({ position: [-500, 0, z], up: [0, 1, 0], piece: 1 });
  for (let z = 100; z > 0; z -= 100)
    points.push({ position: [-250, 0, z + 50], up: [0, 1, 0], piece: 1 });
  const [a, b]: [Vec3, Vec3] = forward
    ? [
        [0, 0, 100],
        [0, 0, -1910],
      ]
    : [
        [0, 0, -1910],
        [0, 0, 100],
      ];
  const tangent: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const spline = [
    { t: 0, position: a, tangent, up: [0, 1, 0] as Vec3 },
    { t: 1, position: b, tangent, up: [0, 1, 0] as Vec3 },
  ];
  const keys = options.roofs
    ? [key(0), key(0.5, "ROOF"), key(1, "ROOF")]
    : [key(0), key(0.5), key(1)];
  return TrackGuide.fromPoints(
    points,
    [
      {
        name: "straight",
        jump: false,
        spline,
        forward,
        frame: { type: "none", branch: 0, keys, cursor: splineCursor(spline) },
      },
      { name: "loop", jump: false, spline: [], forward: true },
    ],
    new Map([["TEST", testProfile()]]),
  );
}

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

describe("the cross-section from the profiles", () => {
  it("is the original's frame with points 1 and 7 as the edges, edge 1 on the right", () => {
    const section = profileSection(straightGuide(), 103)!;
    expect(section.origin.z).toBeCloseTo(-3);
    expect(section.x.x).toBeCloseTo(-1); // row 0: the track's left
    expect(section.y.y).toBeCloseTo(1);
    expect(section.z.z).toBeCloseTo(-1);
    expect(section.edge1!.x).toBeCloseTo(-HALF_WIDTH);
    expect(section.edge7!.x).toBeCloseTo(HALF_WIDTH);
    // u: 1 in the middle, below 1 towards point 1 (the right), linear across the flat top.
    const u = (x: number) => section.u!(new THREE.Vector3(x, 0, -3))!;
    expect(u(0)).toBeCloseTo(1);
    expect(u(HALF_WIDTH)).toBeCloseTo(0.1875, 3);
    expect(u(-HALF_WIDTH)).toBeCloseTo(2 - 0.1875, 3);
    expect(u(5)).toBeCloseTo(1 - 0.8125 / 2, 3);
  });

  it("meets a wheel ray with the profile extruded along the track (0x004725b0)", () => {
    const section = profileSection(straightGuide(), 103)!;
    const down = new THREE.Vector3(0, -1, 0);
    // Straight down onto the flat top: 2 m below, the road's up, u 1 in the middle.
    const hit = section.ray!(new THREE.Vector3(0, 2, -3), down, 3)!;
    expect(hit.distance).toBeCloseTo(2);
    expect(hit.normal.y).toBeCloseTo(1);
    expect(hit.u).toBeCloseTo(1);
    // A ray slanted along the track meets the same extruded surface: the distance grows with it.
    const slanted = new THREE.Vector3(0, -1, -1).normalize();
    expect(section.ray!(new THREE.Vector3(0, 2, -3), slanted, 4)!.distance).toBeCloseTo(
      2 * Math.SQRT2,
    );
    // Too short, or pointing away: no hit.
    expect(section.ray!(new THREE.Vector3(0, 2, -3), down, 1)).toBeNull();
    expect(section.ray!(new THREE.Vector3(0, 2, -3), new THREE.Vector3(0, 1, 0), 3)).toBeNull();
  });

  it("keeps edge 1 on the right on a piece driven backwards, with u turned round", () => {
    const section = profileSection(straightGuide({ forward: false }), 103)!;
    expect(section.x.x).toBeCloseTo(-1);
    expect(section.edge1!.x).toBeCloseTo(-HALF_WIDTH);
    expect(section.edge7!.x).toBeCloseTo(HALF_WIDTH);
    // The profile's own u: its point 1 side now lies on the left.
    expect(section.u!(new THREE.Vector3(-HALF_WIDTH, 0, -3))!).toBeCloseTo(0.1875, 3);
  });

  it("finds the profile's points for the respawn slots", () => {
    const guide = straightGuide();
    const centre = slotFrame(guide, 103, 4)!;
    expect(centre.position[0]).toBeCloseTo(0);
    expect(centre.up[1]).toBeCloseTo(1);
    expect(centre.forward[2]).toBeCloseTo(-1);
    // Point 3 at 0.35 of the half-width on point 1's side (the right), point 6 at 0.7 on the left.
    expect(slotFrame(guide, 103, 3)!.position[0]).toBeCloseTo(0.35 * HALF_WIDTH);
    expect(slotFrame(guide, 103, 6)!.position[0]).toBeCloseTo(-0.7 * HALF_WIDTH);
  });

  it("keeps each respawn slot's side on a piece driven backwards", () => {
    // `0x00461900` composes the point with the driving frame (row 0 already turned round) and
    // doesn't negate its x: point 3 stays on the right of the driving direction.
    const guide = straightGuide({ forward: false });
    expect(slotFrame(guide, 103, 3)!.position[0]).toBeCloseTo(0.35 * HALF_WIDTH);
    expect(slotFrame(guide, 103, 6)!.position[0]).toBeCloseTo(-0.7 * HALF_WIDTH);
  });

  it("marks a place as enclosed when both keys around it have a roof", () => {
    const guide = straightGuide({ roofs: true });
    expect(enclosedAt(guide, 500)).toBe(false);
    expect(enclosedAt(guide, 1500)).toBe(true);
    expect(enclosedAt(straightGuide(), 1500)).toBe(false);
  });

  it("has no section without profiles", () => {
    const guide = TrackGuide.fromPoints(straightGuide().samples);
    expect(profileSection(guide, 103)).toBeNull();
  });

  it("reads the road texture's U, mirrored, with the export's scale undone (road-u.ts)", () => {
    // Texture U as exported: 0.095 at the left edge, 0.905 at the right (profile u 1.81, 0.19).
    const road: CollisionMesh = {
      ...strip(-HALF_WIDTH, HALF_WIDTH),
      textureU: Float32Array.from([0.095, 0.905, 0.905, 0.095]),
    };
    expect(profileU(0.5)).toBe(1);
    const world = createTrackWorld(rapier, [road]);
    const surface = roadSurface(world)!;
    expect(surface.at(new THREE.Vector3(HALF_WIDTH - 1e-3, 0, -50))).toBeCloseTo(0.19, 3);
    expect(surface.at(new THREE.Vector3(0, 0, -50))).toBeCloseTo(1, 3);
    expect(surface.at(new THREE.Vector3(5, 0, -50))).toBeCloseTo(1 - 0.81 / 2, 3);
    // Off the road surface: none.
    expect(surface.at(new THREE.Vector3(5, 1, -50))).toBeNull();
    expect(roadSurface(createTrackWorld(rapier, [strip(-1, 1)]))).toBeUndefined();
    world.free();
  });
});

describe("the original's road edge in the Rapier world", () => {
  /** Invented edge settings (not the game's): a strip about 3 m wide inside each edge. */
  const edgeSettings = {
    ...settings,
    grind_u_min: 0.1,
    grind_u_max: 0.45,
    grind_min_speed: 8,
    grind_edgecatch_wall_strength: 1000,
    grind_edgecatch_damping: 1,
    grindlock_exit_grind_acc: 10,
    edge_impact_min_impact_vel: 8,
  };
  /** Each catch limit lies 2 · 0.35 inside its edge point, and so does the lock's line. */
  const INSET = 0.7;

  /**
   * A car on the line at `speed`, `degrees` to the right of straight ahead, `height` metres up
   * and `x` metres to the right, then `steps` ticks of `controls` (full throttle by default).
   */
  function launch(
    speed: number,
    degrees: number,
    options: {
      profiles?: boolean;
      height?: number;
      x?: number;
      steps?: number;
      controls?: (step: number) => { throttle: number; steer: number };
    },
  ) {
    const world = createTrackWorld(rapier, [strip(-HALF_WIDTH, HALF_WIDTH)]);
    const guide =
      options.profiles === false ? TrackGuide.fromPoints(straightGuide().samples) : straightGuide();
    const car = new Vehicle(rapier, world, edgeSettings, guide, { startIndex: 10 });
    const sim = new Simulation(world, [car]);
    const idle = { throttle: 0, brake: 0, steer: 0, boost: false };
    for (let i = 0; i < 30; i++) sim.step(() => idle); // settle on the springs
    const a = (degrees * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
    car.body.setRotation(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir),
      true,
    );
    car.body.setLinvel(dir.clone().multiplyScalar(speed), true);
    const p = car.body.translation();
    car.body.setTranslation(
      { x: p.x + (options.x ?? 0), y: p.y + (options.height ?? 0), z: p.z },
      true,
    );
    const log = {
      maxX: -Infinity,
      x: [] as number[],
      impacts: 0,
      locked: [] as boolean[],
      cooldown: [] as boolean[],
      grinding: 0,
      wrecked: false,
      finite: true,
    };
    for (let i = 0; i < (options.steps ?? 120); i++) {
      const c = options.controls?.(i) ?? { throttle: 1, steer: 0 };
      sim.step(() => ({ ...c, brake: 0, boost: false }));
      const x = car.body.translation().x;
      log.x.push(x);
      log.maxX = Math.max(log.maxX, x);
      log.locked.push(car.state.edgeLocked);
      log.cooldown.push(car.handling.state.lockCooldown);
      if (car.state.edgeImpact > 0) log.impacts++;
      if (car.state.grinding) log.grinding++;
      log.wrecked ||= car.state.wrecked;
      log.finite &&= [car.body.translation(), car.body.linvel(), car.body.angvel()].every((v) =>
        [v.x, v.y, v.z].every(Number.isFinite),
      );
    }
    world.free();
    return { ...log, car };
  }

  it("puts a car back in the first slot no car behind it is about to drive through", () => {
    const world = createTrackWorld(rapier, [strip(-HALF_WIDTH, HALF_WIDTH)]);
    const guide = straightGuide();
    // Samples 20 and 15: the second car 50 m behind the first, on the line.
    const [first, second] = [20, 15].map(
      (startIndex) => new Vehicle(rapier, world, settings, guide, { startIndex }),
    );
    const sim = new Simulation(world, [first!, second!]);
    sim.step(() => ({ throttle: 0, brake: 0, steer: 0, boost: false }));
    first!.respawn();
    // The centre (point 4) is taken: point 3, 0.35 of the half-width to the right.
    expect(first!.body.translation().x).toBeCloseTo(0.35 * HALF_WIDTH, 1);
    // The second car has nobody behind it: the centre.
    second!.respawn();
    expect(second!.body.translation().x).toBeCloseTo(0, 1);
    world.free();
  });

  it("lets the car run off the road without the profiles", () => {
    expect(launch(40, 20, { profiles: false }).maxX).toBeGreaterThan(HALF_WIDTH + 5);
  });

  it("bounces a car heading for the edge back onto the road (edge impact), without a lock", () => {
    const run = launch(40, 20, {});
    expect(run.impacts).toBeGreaterThan(0);
    expect(run.grinding).toBeGreaterThan(0);
    expect(run.maxX).toBeLessThan(HALF_WIDTH);
    expect(run.locked.some(Boolean)).toBe(false);
    expect(run.wrecked).toBe(false);
  });

  it("puts a centre past the catch's limit back on it (edge catch)", () => {
    // Past the edge, on the road: the catch holds the centre on its limit inside the edge.
    const run = launch(40, 0, { x: HALF_WIDTH + 0.5, steps: 10 });
    expect(run.x[0]).toBeCloseTo(HALF_WIDTH - INSET, 1);
    expect(run.maxX).toBeLessThan(HALF_WIDTH - INSET + 0.1);
  });

  it("locks a car that lands in the strip, holds it at the edge, and lets the throttle free it", () => {
    // Dropped next to the right edge, coasting, then throttle with the nose turned left.
    const run = launch(45, 0, {
      x: 8.5,
      height: 1.5,
      steps: 240,
      controls: (i) => (i < 90 ? { throttle: 0, steer: 0 } : { throttle: 1, steer: -1 }),
    });
    const first = run.locked.indexOf(true);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(60);
    // Held on the line 0.7 inside the edge while coasting, steady (ours: the spring is stable in
    // Rapier at 60 Hz).
    const held = run.x.slice(first + 30, 90);
    expect(held.length).toBeGreaterThan(10);
    for (const x of held) expect(Math.abs(x - (HALF_WIDTH - INSET))).toBeLessThan(0.5);
    expect(run.locked.slice(first, 90).every(Boolean)).toBe(true);
    // Freed by the throttle: only its release (and the one ahead, absent here) starts the
    // cooldown, so the tick the lock ends must start it. Then back on the road.
    const released = run.locked.indexOf(false, 90);
    expect(released).toBeGreaterThanOrEqual(90);
    expect(run.cooldown[released - 1]).toBe(false);
    expect(run.cooldown[released]).toBe(true);
    expect(run.locked.slice(150).some(Boolean)).toBe(false);
    expect(run.x[run.x.length - 1]).toBeLessThan(HALF_WIDTH);
    expect(run.wrecked).toBe(false);
    expect(run.finite).toBe(true);
  });
});
