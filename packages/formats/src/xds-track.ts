// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Track layout files (`tracks/tNN/tNN.xds`): the track as a graph of spline pieces connected by
 * joins, the short/medium/long layouts as loops of joins, and the trackside scenery. See
 * docs/formats/track-layout.md.
 */

import type { XdsFile, XdsMember, XdsObject } from "./xds.ts";

export type Vec3 = [number, number, number];

export interface SplinePoint {
  /** Curve parameter, 0..1 over the spline. */
  t: number;
  position: Vec3;
  /** Hermite tangent, dPosition/dt (world units per unit t). */
  tangent: Vec3;
  /** Road "up" direction (unit length); encodes banking and loops. */
  up: Vec3;
}

/**
 * A road cross-section profile key along a piece (104 bytes; docs/formats/track-profiles.md).
 * Every piece has keys at its start (t = 0) and end (t = 1; split and join pieces have one per
 * branch at their forked end), and some have keys in between. Between two keys the track frame
 * turns by the blended `roll` (docs/executable/track-frame.md).
 */
export interface TrackProfileKey {
  /** Spline (branch) of the piece the key belongs to; 0 on single-spline pieces. */
  branch: number;
  /** Position along the piece, 0..1 (a fraction of the spline's arc length). */
  t: number;
  /** Road cross-section profile, e.g. "P20F1" (`game/profile_dictionary.xds`). */
  profile: string;
  /** Second profile name (a tube's roof, by its name), or null when empty. Its use isn't traced. */
  roof: string | null;
  /** Roll of the track frame about the track direction, in half-turns (angle = π · roll). */
  roll: number;
  /**
   * The frame stored at the piece's ends: Euler angles (radians; matrix Rx · Ry · Rz, row
   * vectors) and position. Null on the keys in between (flag byte 76 clear).
   */
  frame: { rotation: Vec3; position: Vec3 } | null;
}

export interface TrackSample {
  position: Vec3;
  /** Purpose unclear. */
  vector: Vec3;
}

export interface TrackPiece {
  name: string;
  /** "none": one spline; "split": one input, two outputs; "join": two inputs, one output. */
  type: "none" | "split" | "join" | string;
  /** One spline per branch. */
  splines: SplinePoint[][];
  profiles: TrackProfileKey[];
  samples: TrackSample[];
  /**
   * A jump: the piece spans a gap and its spline is the path of the original's guided jump (byte
   * 81, read by the track loader `0x004fb150` and kept by `0x00465b80`). Always a `none` piece.
   */
  jump: boolean;
}

/** A connection between two pieces. */
export interface TrackJoin {
  name: string;
  /** `connector` is a small integer whose meaning isn't established (not a branch index). */
  from: { piece: string; connector: number };
  to: { piece: string; connector: number };
}

export interface TrackLayoutVariant {
  /** "short", "medium" or "long". */
  name: string;
  /**
   * The layout's joins, not necessarily in driving order; together they form a closed loop.
   * `forward` is false when the layout drives the join backwards (from its `to` piece to its
   * `from` piece).
   */
  joins: { join: string; forward: boolean }[];
}

export interface TrackScenery {
  name: string;
  /** Piece the item is placed along. */
  piece: string;
  branch: number;
  /** Position along the piece's spline (0..1). */
  t: number;
  /** "SPEEDUP", "OBSTACLE", "ADVERTISING" or "STREETLIGHT". */
  type: string;
  /** Lateral placement, e.g. "centre", "midinnerleft", "lowerright". */
  placement: string;
  /** Usually zero; meaning not established. */
  offset: Vec3;
  /** Usually zero; one component is set on some items (apparently a rotation). */
  rotation: Vec3;
  /** Apparently a scale factor (1 on most items). */
  scale: number;
  /** World-space points along the item (e.g. the strip of a speed-up pad). */
  path: Vec3[];
}

export interface TrackLayout {
  /** Source file name recorded in the data, e.g. "t01.xml". */
  source: string;
  pieces: TrackPiece[];
  joins: TrackJoin[];
  layouts: TrackLayoutVariant[];
  scenery: TrackScenery[];
}

const latin1 = new TextDecoder("latin1");

class Raw {
  private readonly v: DataView;
  constructor(
    readonly bytes: Uint8Array,
    private readonly le: boolean,
  ) {
    this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  text(offset: number, length: number): string {
    const b = this.bytes.subarray(offset, offset + length);
    const end = b.indexOf(0);
    return latin1.decode(end < 0 ? b : b.subarray(0, end));
  }
  f32(offset: number): number {
    return this.v.getFloat32(offset, this.le);
  }
  u32(offset: number): number {
    return this.v.getUint32(offset, this.le);
  }
  vec3(offset: number): Vec3 {
    return [this.f32(offset), this.f32(offset + 4), this.f32(offset + 8)];
  }
}

function arrays(o: XdsObject): Extract<XdsMember, { kind: "array" }>[] {
  return o.members.filter((m): m is Extract<XdsMember, { kind: "array" }> => m.kind === "array");
}

function expectSize(o: XdsObject, size: number, what: string): void {
  if (o.raw.length !== size)
    throw new Error(`${what}: expected ${size} bytes, got ${o.raw.length}`);
}

/** Decodes a track layout file (`tracks/tNN/tNN.xds`). */
export function decodeTrackLayout(file: XdsFile): TrackLayout {
  const le = file.header.littleEndian;
  const root = file.sections[0]?.objects[0];
  if (!root) throw new Error("track layout: no root object");
  expectSize(root, 104, "track layout root");
  const [pieceList, joinList, layoutList, sceneryList] = arrays(root);
  if (!pieceList || !joinList || !layoutList || !sceneryList) {
    throw new Error("track layout: expected 4 arrays");
  }

  const pieces = pieceList.elements.map((p): TrackPiece => {
    expectSize(p, 100, "track piece");
    const r = new Raw(p.raw, le);
    const [splineList, profileList, sampleList] = arrays(p);
    return {
      name: r.text(0, 32),
      type: r.text(32, 16),
      splines: (splineList?.elements ?? []).map((s) =>
        (arrays(s)[0]?.elements ?? []).map((pt) => {
          expectSize(pt, 40, "spline point");
          const q = new Raw(pt.raw, le);
          return { t: q.f32(0), position: q.vec3(4), tangent: q.vec3(16), up: q.vec3(28) };
        }),
      ),
      profiles: (profileList?.elements ?? []).map((e) => {
        expectSize(e, 104, "profile key");
        const q = new Raw(e.raw, le);
        const roof = q.text(40, 32);
        return {
          branch: q.u32(0),
          t: q.f32(4),
          profile: q.text(8, 32),
          roof: roof || null,
          roll: q.f32(72),
          frame: e.raw[76] ? { rotation: q.vec3(80), position: q.vec3(92) } : null,
        };
      }),
      samples: (sampleList?.elements ?? []).map((s) => {
        expectSize(s, 32, "track sample");
        const q = new Raw(s.raw, le);
        return { position: q.vec3(0), vector: q.vec3(12) };
      }),
      jump: p.raw[81] !== 0,
    };
  });

  const joins = joinList.elements.map((j): TrackJoin => {
    expectSize(j, 104, "track join");
    const r = new Raw(j.raw, le);
    return {
      name: r.text(0, 32),
      from: { piece: r.text(32, 32), connector: r.u32(64) },
      to: { piece: r.text(68, 32), connector: r.u32(100) },
    };
  });

  const layouts = layoutList.elements.map((l): TrackLayoutVariant => {
    expectSize(l, 40, "track layout variant");
    const r = new Raw(l.raw, le);
    return {
      name: r.text(0, 32),
      joins: (arrays(l)[0]?.elements ?? []).map((e) => {
        expectSize(e, 33, "layout join");
        return { join: new Raw(e.raw, le).text(0, 32), forward: e.raw[32] !== 0 };
      }),
    };
  });

  const scenery = sceneryList.elements.map((s): TrackScenery => {
    expectSize(s, 204, "scenery item");
    const r = new Raw(s.raw, le);
    return {
      name: r.text(0, 32),
      piece: r.text(32, 32),
      branch: r.u32(64),
      t: r.f32(68),
      type: r.text(72, 64),
      placement: r.text(136, 32),
      offset: r.vec3(168),
      rotation: r.vec3(180),
      scale: r.f32(192),
      path: (arrays(s)[0]?.elements ?? []).map((pt) => {
        expectSize(pt, 12, "scenery path point");
        return new Raw(pt.raw, le).vec3(0);
      }),
    };
  });

  return { source: new Raw(root.raw, le).text(0, 64), pieces, joins, layouts, scenery };
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers

export interface LayoutStep {
  piece: string;
  /** Spline (branch) of the piece driven in this layout. */
  spline: number;
  /** False when the spline is driven from its end (t = 1) to its start (t = 0). */
  forward: boolean;
}

export interface LayoutPath {
  steps: LayoutStep[];
  /** Largest distance between one step's exit and the next step's entry (world units). */
  maxGap: number;
}

/**
 * The pieces driven in one layout variant, in driving order, starting after the layout's first
 * join.
 *
 * The order comes from the joins: the layout lists them as a set, each with a direction flag,
 * and oriented that way every piece in the loop has one join in and one out. Which spline of a
 * split/join piece is driven, and in which direction, comes from the geometry: consecutive
 * steps must meet end to end, so the combination with the smallest total gap around the loop
 * is chosen (the stored join connector numbers don't determine it).
 */
export function layoutPath(track: TrackLayout, variant: string): LayoutPath {
  const layout = track.layouts.find((l) => l.name === variant);
  if (!layout) throw new Error(`no layout "${variant}"`);
  const byName = new Map(track.joins.map((j) => [j.name, j]));
  const outgoing = new Map<string, string>();
  let start = "";
  for (const { join: name, forward } of layout.joins) {
    const join = byName.get(name);
    if (!join) throw new Error(`layout ${variant}: unknown join ${name}`);
    const [from, to] = forward
      ? [join.from.piece, join.to.piece]
      : [join.to.piece, join.from.piece];
    if (outgoing.has(from)) throw new Error(`layout ${variant}: two joins leave ${from}`);
    outgoing.set(from, to);
    start ||= to;
  }
  const order: TrackPiece[] = [];
  let name = start;
  for (let i = 0; i < outgoing.size; i++) {
    const piece = track.pieces.find((p) => p.name === name);
    if (!piece) throw new Error(`layout ${variant}: unknown piece ${name}`);
    order.push(piece);
    name = outgoing.get(name) ?? "";
  }
  if (name !== start) throw new Error(`layout ${variant}: the joins don't form a single loop`);

  // Candidate states per piece: (spline, direction) with entry and exit points.
  type State = { spline: number; forward: boolean; entry: Vec3; exit: Vec3 };
  const states: State[][] = order.map((p) =>
    p.splines.flatMap((pts, spline) => {
      const a = pts[0]?.position;
      const b = pts[pts.length - 1]?.position;
      if (!a || !b) return [];
      return [
        { spline, forward: true, entry: a, exit: b },
        { spline, forward: false, entry: b, exit: a },
      ];
    }),
  );
  const gap = (x: Vec3, y: Vec3) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);

  // Cyclic dynamic programming: fix the first piece's state, chain the rest, close the loop.
  let best: { cost: number; choice: number[] } | undefined;
  states[0]!.forEach((_, s0) => {
    let cost = states.map((st) => st.map(() => Infinity));
    const back = states.map((st) => st.map(() => -1));
    cost[0]![s0] = 0;
    for (let i = 1; i < states.length; i++) {
      states[i]!.forEach((cur, c) => {
        states[i - 1]!.forEach((prev, p) => {
          const total = cost[i - 1]![p]! + gap(prev.exit, cur.entry);
          if (total < cost[i]![c]!) {
            cost[i]![c] = total;
            back[i]![c] = p;
          }
        });
      });
    }
    const last = states.length - 1;
    states[last]!.forEach((end, e) => {
      const total = cost[last]![e]! + gap(end.exit, states[0]![s0]!.entry);
      if (!best || total < best.cost) {
        const choice = new Array<number>(states.length);
        choice[last] = e;
        for (let i = last; i > 0; i--) choice[i - 1] = back[i]![choice[i]!]!;
        best = { cost: total, choice };
      }
    });
    cost = [];
  });
  if (!best) throw new Error(`layout ${variant}: no splines`);
  const chosen = best.choice.map((c, i) => states[i]![c]!);
  const maxGap = Math.max(
    ...chosen.map((st, i) => gap(st.exit, chosen[(i + 1) % chosen.length]!.entry)),
  );
  return {
    steps: chosen.map((st, i) => ({
      piece: order[i]!.name,
      spline: st.spline,
      forward: st.forward,
    })),
    maxGap,
  };
}

/** Evaluates a Hermite spline at `t` (0..1). */
export function evaluateSpline(points: readonly SplinePoint[], t: number): Vec3 {
  if (points.length === 0) throw new Error("empty spline");
  let i = 0;
  while (i < points.length - 2 && points[i + 1]!.t < t) i++;
  const a = points[i]!;
  const b = points[Math.min(i + 1, points.length - 1)]!;
  const dt = b.t - a.t;
  if (dt <= 0) return [...a.position];
  const s = (t - a.t) / dt;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  return [0, 1, 2].map(
    (k) =>
      h00 * a.position[k]! +
      h10 * dt * a.tangent[k]! +
      h01 * b.position[k]! +
      h11 * dt * b.tangent[k]!,
  ) as Vec3;
}

/** Samples a spline into a polyline with `segments` steps per control interval. */
export function sampleSpline(points: readonly SplinePoint[], segments = 8): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const t0 = points[i]!.t;
    const t1 = points[i + 1]!.t;
    for (let s = 0; s < segments; s++)
      out.push(evaluateSpline(points, t0 + ((t1 - t0) * s) / segments));
  }
  const last = points[points.length - 1];
  if (last) out.push([...last.position]);
  return out;
}

/** Length of a polyline. */
export function polylineLength(points: readonly Vec3[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return length;
}
