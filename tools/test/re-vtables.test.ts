// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

// Class membership from virtual-method tables. Synthetic data only.

import { describe, expect, it } from "vitest";
import {
  classMethods,
  tablesOf,
  type ExportIndex,
  type ExportedFunction,
  type Vtable,
} from "../re/index.ts";

function fn(addr: string): ExportedFunction {
  return {
    addr,
    name: `f_${addr}`,
    size: 16,
    thunk: false,
    callers: [],
    callees: [],
    strings: [],
    decomp: null,
    lines: 4,
  };
}

const BASE = "00100000"; // a base-class method shared by many tables
const own = (n: number) => `0020${n.toString().padStart(4, "0")}`;

function index(vtables: Vtable[]): ExportIndex {
  const addrs = new Set([BASE, ...vtables.flatMap((t) => [...t.methods, ...t.users])]);
  addrs.delete("0");
  return {
    dir: "",
    functions: new Map([...addrs].map((a) => [a, fn(a)])),
    strings: [],
    vtables,
  };
}

const lapCounter: Vtable = {
  addr: "005ea2e0",
  methods: [own(1), BASE, "0", own(2), own(3)],
  users: [own(9)],
};
const others: Vtable[] = [1, 2, 3, 4].map((i) => ({
  addr: `005f000${i}`,
  methods: [`0030000${i}`, BASE],
  users: [`0031000${i}`],
}));

describe("classMethods", () => {
  const idx = index([lapCounter, ...others]);

  it("takes every own method of the tables an entry belongs to", () => {
    expect(classMethods(idx, [own(9)])).toEqual([own(1), own(2), own(3)]);
    expect(classMethods(idx, [own(2)])).toEqual([own(1), own(2), own(3)]);
  });

  it("ignores entries and methods shared by many tables", () => {
    expect(classMethods(idx, [BASE])).toEqual([]);
  });

  it("records each function's slot and the constructors", () => {
    const t = tablesOf(idx);
    expect(t.get(own(2))).toEqual([{ table: lapCounter, slot: 3 }]);
    expect(t.get(own(9))).toEqual([{ table: lapCounter, slot: -1 }]);
    expect(t.get(BASE)).toHaveLength(5);
  });
});
