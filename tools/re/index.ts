// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Reads the Ghidra export (tools/ghidra/export.sh) and answers the loop's questions: which
 * functions are library code, which are a subsystem's entry points, and which functions to
 * study for it, leaves first.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GENERIC_KEYS, type Subsystem } from "./subsystems.ts";

export interface ExportedFunction {
  addr: string;
  name: string;
  size: number;
  thunk: boolean;
  callers: string[];
  callees: string[];
  strings: string[];
  decomp: string | null;
  lines: number;
}

export interface ExportedString {
  addr: string;
  value: string;
  fns: string[];
}

/** A virtual-method table found by tools/ghidra/FindVtables.java. */
export interface Vtable {
  addr: string;
  /** Method addresses in slot order; "0" is an empty (pure) slot. */
  methods: string[];
  /** Functions that reference the table: its class's constructors and destructors. */
  users: string[];
}

export interface ExportIndex {
  dir: string;
  functions: Map<string, ExportedFunction>;
  strings: ExportedString[];
  /** Empty when the export has no vtables.jsonl. */
  vtables: Vtable[];
}

function readJsonl<T>(path: string): T[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as T);
}

export function loadExport(dir: string): ExportIndex {
  if (!existsSync(join(dir, "functions.jsonl"))) {
    throw new Error(`no export in ${dir}; run tools/ghidra/export.sh export first`);
  }
  const functions = new Map<string, ExportedFunction>();
  for (const f of readJsonl<ExportedFunction>(join(dir, "functions.jsonl")))
    functions.set(f.addr, f);
  const vtablesPath = join(dir, "vtables.jsonl");
  return {
    dir,
    functions,
    strings: readJsonl<ExportedString>(join(dir, "strings.jsonl")),
    vtables: existsSync(vtablesPath) ? readJsonl<Vtable>(vtablesPath) : [],
  };
}

export function decompiled(index: ExportIndex, f: ExportedFunction): string | null {
  return f.decomp ? readFileSync(join(index.dir, f.decomp), "utf8") : null;
}

/**
 * Library code the game links in (ODE, Lua, FMOD, libpng, Gamebryo, the C/C++ runtime), judged by
 * the strings a function uses. Game code that merely mentions a library class keeps its SR/Mab
 * strings, so a function using any SR or Mab name is never library.
 */
const LIBRARY_STRING =
  /ODE INTERNAL|ODE Message|collision_\w+\.cpp|\bd(World|Body|Geom|Joint|Space)\w*|\blua[L_]?\w*|LUA_|\bFMOD\b|fmod|libpng|\bpng_\w+|IHDR|Gamebryo|\bNi[A-Z]\w+|\bmalloc\b|\bstrtod\b|__cxa|std::/;
const GAME_STRING = /\b(SR|Mab)[A-Z]\w+/;

export function isLibrary(f: ExportedFunction): boolean {
  if (f.strings.some((s) => GAME_STRING.test(s))) return false;
  return f.strings.some((s) => LIBRARY_STRING.test(s));
}

/** Element names of a flat settings XML. */
export function settingKeys(xml: string): string[] {
  return [...new Set([...xml.matchAll(/<([a-z][a-z0-9_]*)>/g)].map((m) => m[1]!))];
}

export interface EntryPoints {
  /** Strings that matched, with the functions that use them. */
  matches: { value: string; fns: string[] }[];
  functions: string[];
  /** For subsystems with `fieldEntries`: the loaded settings by struct offset. */
  fields?: Map<number, string>;
  /** The settings loaders those fields come from (mapped mechanically, not worth annotating). */
  loaders?: string[];
}

export function entryPoints(
  index: ExportIndex,
  subsystem: Subsystem,
  dataRoot: string,
): EntryPoints {
  const keys = new Set<string>();
  for (const file of subsystem.settingsFiles) {
    const path = join(dataRoot, file);
    if (!existsSync(path)) throw new Error(`settings file not found: ${path}`);
    for (const k of settingKeys(readFileSync(path, "utf8"))) keys.add(k);
  }
  for (const k of [...GENERIC_KEYS, ...(subsystem.ignoreKeys ?? [])]) keys.delete(k);
  if (subsystem.keyPatterns) {
    for (const k of keys) if (!subsystem.keyPatterns.some((p) => p.test(k))) keys.delete(k);
  }
  const classes = new Set(subsystem.classes);
  const wanted = (v: string) =>
    keys.has(v) ||
    classes.has(v) ||
    (subsystem.classPatterns ?? []).some((p) => p.test(v)) ||
    [...classes].some((c) => v.startsWith(`${c}::`));

  const matches = index.strings
    .filter((s) => s.fns.length > 0 && wanted(s.value))
    .map((s) => ({ value: s.value, fns: s.fns }));
  const direct = [...new Set(matches.flatMap((m) => m.fns))].filter((a) => {
    const f = index.functions.get(a);
    return f && !isLibrary(f);
  });
  const methods = index.vtables.length
    ? classMethods(index, direct)
    : virtualNeighbours(index, direct);
  const functions = new Set([...direct, ...methods]);
  let fields: Map<number, string> | undefined;
  let loaders: string[] | undefined;
  if (subsystem.fieldEntries) {
    const found = fieldReaders(index, direct, keys);
    fields = found.fields;
    loaders = found.loaders;
    for (const a of found.readers) functions.add(a);
  }
  return { matches, functions: [...functions].sort(), fields, loaders };
}

/** A settings loader is an entry function that reads at least this many of the subsystem's keys. */
const LOADER_MIN_KEYS = 8;
/** Functions using the loaded fields must lie this close to a loader (same or nearby classes). */
const FIELD_WINDOW = 0x20000;
/** A function reading at least this many distinct loaded fields becomes an entry point. */
const FIELD_MIN_READS = 2;
/** Offsets below this are shared by too many classes to identify a reader. */
const FIELD_MIN_OFFSET = 0x100;

const ADDRESS = /0x([0-9a-f]{5,8})\b/g;
const FIELD_STORE = /\+ (0x[0-9a-f]+|\d+)\) = /;
const FIELD_ACCESS = /\+ (0x[0-9a-f]+|\d+)\)/g;

/**
 * The struct offsets a loader stores each setting at. A loader reads one key at a time (a call
 * naming the key's string) and stores the value into the object right after, so each key is paired
 * with the next field store.
 */
export function loaderFields(code: string, keyAt: Map<string, string>): Map<number, string> {
  const fields = new Map<number, string>();
  let pending: string | undefined;
  for (const line of code.split("\n")) {
    for (const m of line.matchAll(ADDRESS)) {
      const key = keyAt.get(m[1]!.padStart(8, "0"));
      if (key) pending = key;
    }
    const store = FIELD_STORE.exec(line);
    if (store && pending) {
      fields.set(Number(store[1]), pending);
      pending = undefined;
    }
  }
  return fields;
}

/**
 * Settings are read once into the object and then used through its fields, so the code that
 * applies them uses no string. Finds the loaders among the entry functions, maps their fields,
 * and returns the nearby functions that read several of those fields.
 */
export function fieldReaders(
  index: ExportIndex,
  entries: string[],
  keys: Set<string>,
): { fields: Map<number, string>; readers: string[]; loaders: string[] } {
  const keyAt = new Map(
    index.strings.filter((s) => keys.has(s.value)).map((s) => [s.addr, s.value]),
  );
  const fields = new Map<number, string>();
  const loaders = new Map<number, Map<number, string>>();
  for (const a of entries) {
    const f = index.functions.get(a);
    if (!f || f.strings.filter((s) => keys.has(s)).length < LOADER_MIN_KEYS) continue;
    const code = decompiled(index, f);
    if (!code) continue;
    const own = new Map([...loaderFields(code, keyAt)].filter(([off]) => off >= FIELD_MIN_OFFSET));
    if (!own.size) continue;
    loaders.set(parseInt(a, 16), own);
    for (const [off, key] of own) fields.set(off, key);
  }
  const readers: string[] = [];
  for (const f of index.functions.values()) {
    const at = parseInt(f.addr, 16);
    if (f.thunk || isLibrary(f) || loaders.has(at)) continue;
    const near = [...loaders].filter(([l]) => Math.abs(at - l) <= FIELD_WINDOW);
    if (!near.length) continue;
    const code = decompiled(index, f);
    if (!code) continue;
    const offsets = new Set([...code.matchAll(FIELD_ACCESS)].map((m) => Number(m[1])));
    if (
      near.some(
        ([, own]) => [...own.keys()].filter((o) => offsets.has(o)).length >= FIELD_MIN_READS,
      )
    )
      readers.push(f.addr);
  }
  const loaderAddrs = [...loaders.keys()].map((l) => l.toString(16).padStart(8, "0"));
  return { fields, readers, loaders: loaderAddrs };
}

/** A function in more tables than this is a shared base-class method and says nothing about the class. */
const MAX_SHARED_TABLES = 3;

/** The tables each function appears in, as a method or as a constructor/destructor. */
export function tablesOf(index: ExportIndex): Map<string, { table: Vtable; slot: number }[]> {
  const out = new Map<string, { table: Vtable; slot: number }[]>();
  const add = (a: string, table: Vtable, slot: number) => {
    if (a === "0") return;
    const list = out.get(a) ?? [];
    if (!list.some((e) => e.table === table)) list.push({ table, slot });
    out.set(a, list);
  };
  for (const t of index.vtables) {
    t.methods.forEach((m, i) => add(m, t, i));
    for (const u of t.users) add(u, t, -1);
  }
  return out;
}

/**
 * The virtual methods of the entry functions' classes: every method of a table that an entry
 * function belongs to (as a method, constructor or destructor), skipping shared base-class
 * methods and library code.
 */
export function classMethods(index: ExportIndex, entries: string[]): string[] {
  const tables = tablesOf(index);
  const picked = new Set<Vtable>();
  for (const e of entries) {
    const of = tables.get(e) ?? [];
    if (of.length > MAX_SHARED_TABLES) continue;
    for (const { table } of of) picked.add(table);
  }
  const out = new Set<string>();
  for (const t of picked) {
    for (const m of t.methods) {
      const f = index.functions.get(m);
      if (m === "0" || !f || f.thunk || isLibrary(f)) continue;
      if ((tables.get(m)?.length ?? 0) > MAX_SHARED_TABLES) continue;
      out.add(m);
    }
  }
  return [...out].sort();
}

/** Entry functions closer than this belong to the same compilation unit. */
const SAME_UNIT_GAP = 0x4000;
/** How far past the last entry function a unit may still extend. */
const UNIT_TAIL = 0x800;

/**
 * Virtual methods are never called directly, so no string or call leads to them. The compiler
 * keeps a class's methods together, so the functions without callers inside the address span of a
 * group of entry functions are taken as that class's virtual methods. A heuristic, until vtables
 * are read.
 */
export function virtualNeighbours(index: ExportIndex, entries: string[]): string[] {
  const addrs = entries.map((a) => parseInt(a, 16)).sort((a, b) => a - b);
  const spans: [number, number][] = [];
  for (const a of addrs) {
    const last = spans.at(-1);
    if (last && a - last[1] <= SAME_UNIT_GAP) last[1] = a;
    else spans.push([a, a]);
  }
  const out: string[] = [];
  for (const f of index.functions.values()) {
    const a = parseInt(f.addr, 16);
    const inSpan = spans.some(([lo, hi]) => lo !== hi && a >= lo && a <= hi + UNIT_TAIL);
    if (inSpan && f.callers.length === 0 && !f.thunk && f.decomp && !isLibrary(f)) out.push(f.addr);
  }
  return out;
}

/** Functions called from so many places that they are generic helpers, studied once on their own. */
export const HELPER_CALLERS = 40;

/**
 * The functions to study for a set of entry points: the entries plus their callees down to
 * `depth` levels, skipping library code, thunks and generic helpers. Returned leaves first, so
 * each function is studied after the functions it calls.
 */
export function studyOrder(index: ExportIndex, entries: string[], depth: number): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (addr: string, level: number) => {
    if (seen.has(addr)) return;
    seen.add(addr);
    const f = index.functions.get(addr);
    if (!f || f.thunk || !f.decomp || isLibrary(f)) return;
    if (level > 0 && f.callers.length >= HELPER_CALLERS) return;
    if (level < depth) for (const c of f.callees) visit(c, level + 1);
    order.push(addr);
  };
  for (const e of entries) visit(e, 0);
  return order;
}
