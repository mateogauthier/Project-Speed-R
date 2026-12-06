// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Road edges: in the original, a car reaching the edge of the road is caught there and grinds
 * along it instead of falling off, unless it hits steeply (an impact) or arrives in the air. The
 * vehicle settings name the parts (`grind_*`, `edge_impact_*`: an edge-catch wall with strength
 * and damping, a critical angle, friction, a minimum speed, turning towards the edge); how they
 * combine is our reading of those names until the executable is reverse engineered. See
 * docs/vehicle-physics.md, "Road edges".
 */

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { RoadEdge, RoadEdges } from "./road-edges.ts";
import type { GuideQuery } from "./track-guide.ts";
import type { GrindTuning } from "./tuning.ts";

/**
 * The edge only catches a car whose bottom is at most this high (m) above the road surface at
 * the edge: a car flying over the edge goes off.
 */
const EDGE_CATCH_HEIGHT = 1.5;
/** …and whose bottom hasn't dropped further than this (m) below it (it has already fallen off). */
const EDGE_CATCH_BELOW = 1.5;
/** …and that isn't further than this (m) past the edge (it has already gone over). */
const EDGE_CATCH_DEPTH = 3;
/**
 * A car within this distance (m) inside the edge still grinds (turning parallel to it and
 * slowing), though the edge only pushes once it reaches past it. Turning parallel pulls the
 * car's corner back from the edge; without the margin the turn would stop halfway.
 */
const GRIND_MARGIN = 1;

export interface EdgeResult {
  /** Grinding along an edge this step. */
  grinding: boolean;
  /** Outward speed (m/s) of an edge impact this step, or 0. */
  impact: number;
  /** Reaching past an edge this step. */
  contact: boolean;
}

export interface EdgeCar {
  body: RAPIER.RigidBody;
  /** Collision box (m) and the height of its bottom below the body origin. */
  box: { width: number; length: number };
  rideHeight: number;
}

const NONE: EdgeResult = { grinding: false, impact: 0, contact: false };

const point = new THREE.Vector3();
const outward = new THREE.Vector3();
const normal = new THREE.Vector3();
const along = new THREE.Vector3();
const tmp = new THREE.Vector3();

/** The edge at `guide` on one side, between two samples, or null where either has none. */
function edgeAt(edges: (RoadEdge | null)[], guide: GuideQuery): boolean {
  const a = edges[guide.index];
  const b = edges[(guide.index + 1) % edges.length];
  if (!a || !b) return false;
  const f = guide.fraction;
  point.lerpVectors(a.point, b.point, f);
  outward.lerpVectors(a.outward, b.outward, f).normalize();
  normal.lerpVectors(a.normal, b.normal, f).normalize();
  return true;
}

/**
 * Keeps the car inside the road edges and applies grinding, for one physics step. `wasInContact`
 * is the previous step's `contact`: only a fresh contact can be an impact.
 */
export function applyRoadEdges(
  car: EdgeCar,
  edges: RoadEdges,
  guide: GuideQuery,
  tuning: GrindTuning,
  dt: number,
  wasInContact: boolean,
): EdgeResult {
  const { body } = car;
  const pos = body.translation();
  const rot = body.rotation();
  const q = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const p = new THREE.Vector3(pos.x, pos.y, pos.z);
  const result: EdgeResult = { ...NONE };

  for (const side of [edges.left, edges.right]) {
    if (!edgeAt(side, guide)) continue;
    // How far the car's box reaches past the edge, and how high its bottom is above the road.
    const reach =
      (car.box.width / 2) * Math.abs(right.dot(outward)) +
      (car.box.length / 2) * Math.abs(forward.dot(outward));
    const fromEdge = tmp.copy(p).sub(point);
    const depth = fromEdge.dot(outward) + reach;
    const height = fromEdge.dot(normal) - car.rideHeight;
    if (depth <= -GRIND_MARGIN || depth > EDGE_CATCH_DEPTH) continue;
    if (height > EDGE_CATCH_HEIGHT || height < -EDGE_CATCH_BELOW) continue;
    const touching = depth > 0;
    if (touching) result.contact = true;

    const mass = body.mass();
    const vel = body.linvel();
    const v = new THREE.Vector3(vel.x, vel.y, vel.z);
    const vOut = v.dot(outward);
    // Direction along the edge, the way the car is moving.
    along.copy(v).addScaledVector(outward, -vOut).addScaledVector(normal, -v.dot(normal));
    const vAlong = along.length();
    if (vAlong > 1e-3) along.divideScalar(vAlong);
    else along.crossVectors(normal, outward);
    const angle = Math.atan2(Math.max(vOut, 0), vAlong);

    // Impact: a fresh, fast, steep hit stops the outward motion with a jolt.
    if (touching && !wasInContact && vOut > tuning.impactMinSpeed && angle > tuning.criticalAngle) {
      result.impact = vOut;
      v.addScaledVector(outward, -vOut);
      v.addScaledVector(along, -Math.min(vAlong, tuning.impactDeceleration * dt));
      body.setLinvel(v, true);
      continue;
    }

    // Edge catch: remove most of the outward speed, and a spring pushes the car back inside.
    const removed = touching && vOut > 0 ? vOut * Math.min(1, tuning.wallDamping) : 0;
    const push = (tuning.wallStrength / mass) * Math.max(0, depth) * dt;
    v.addScaledVector(outward, -(removed + push));

    if (vAlong > tuning.minSpeed) {
      result.grinding = true;
      // Friction against the edge, from the push it gives; more for steeper contact.
      const steep = Math.min(1, angle / Math.max(tuning.criticalAngle, 1e-3));
      const mu = tuning.friction[0] + (tuning.friction[1] - tuning.friction[0]) * steep;
      const slow = Math.min(vAlong, mu * (removed + push) + tuning.slowdown * vAlong * dt);
      v.addScaledVector(along, -slow);
      body.setLinvel(v, true);

      // Turn the nose parallel to the edge while it points into it: the heading closes on the
      // edge's direction at `rotationDamping` per second, with the yaw rate changing by at most
      // `rotationAcceleration` per second².
      const into = forward.dot(outward);
      if (forward.dot(along) > 0 && into > 0) {
        const spin = body.angvel();
        const w = new THREE.Vector3(spin.x, spin.y, spin.z);
        // Yawing about the road normal at +1 rad/s turns the nose outward at `turnOut` rad/s.
        const turnOut = Math.sign(tmp.crossVectors(normal, forward).dot(outward)) || 1;
        const yaw = w.dot(normal);
        const target = -turnOut * tuning.rotationDamping * Math.asin(Math.min(1, into));
        const maxChange = tuning.rotationAcceleration * dt;
        const change = Math.max(-maxChange, Math.min(maxChange, target - yaw));
        w.addScaledVector(normal, change);
        body.setAngvel(w, true);
      }
    } else {
      body.setLinvel(v, true);
    }
  }
  return result;
}
