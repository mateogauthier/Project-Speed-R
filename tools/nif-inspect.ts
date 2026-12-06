// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Reverse-engineering helper for NIF files. Run with `pnpm tool:nif <command> ...`.
 * Output goes to the terminal or to a folder you choose; keep it out of the repository
 * (extracted/ is gitignored).
 */

import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { encodePng, nif } from "../packages/formats/src/index.ts";

// Exit quietly when the output is piped into something like `head` that closes early.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
});

const USAGE = `NIF inspector

  survey <dir>                 Parse every .nif/.trk below <dir>: block type counts, size
                               mismatches (field layout errors) and unparsed block types.
  tree <file.nif>              Print the scene graph with names, flags and properties.
  block <file.nif> <index>     Print one block: decoded fields, or a hex dump if unparsed.
  textures <file.nif> <outdir> Decode every embedded texture to PNG.
`;

function* nifFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* nifFiles(path);
    else if (/\.(nif|trk)$/i.test(name)) yield path;
  }
}

function hex(bytes: Uint8Array, max = 256): string {
  const lines: string[] = [];
  for (let o = 0; o < Math.min(bytes.length, max); o += 16) {
    const row = [...bytes.subarray(o, Math.min(o + 16, max))];
    lines.push(
      `${o.toString(16).padStart(6, "0")}  ${row.map((b) => b.toString(16).padStart(2, "0")).join(" ")}`,
    );
  }
  if (bytes.length > max) lines.push(`… ${bytes.length - max} more bytes`);
  return lines.join("\n");
}

function survey(dir: string): void {
  let files = 0;
  const types = new Map<string, number>();
  const unparsed = new Map<string, number>();
  const warnings: string[] = [];
  for (const path of nifFiles(dir)) {
    files++;
    const file = nif.parseNif(readFileSync(path));
    file.blocks.forEach((b) => {
      types.set(b.type, (types.get(b.type) ?? 0) + 1);
      if (nif.isUnknown(b)) unparsed.set(b.type, (unparsed.get(b.type) ?? 0) + 1);
    });
    warnings.push(...file.warnings.map((w) => `${path}: ${w}`));
  }
  const sorted = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]);
  console.log(`${files} files, ${[...types.values()].reduce((a, b) => a + b, 0)} blocks`);
  console.log(`\nwarnings (${warnings.length}):\n${warnings.slice(0, 30).join("\n")}`);
  console.log(
    `\nunparsed block types:\n${sorted(unparsed)
      .map(([t, n]) => `  ${n}\t${t}`)
      .join("\n")}`,
  );
}

function tree(path: string): void {
  const file = nif.parseNif(readFileSync(path));
  console.log(
    `${file.header.headerString}, platform ${file.platform}, ${file.blocks.length} blocks`,
  );
  const visit = (ref: number, depth: number): void => {
    const b = file.blocks[ref];
    if (!b) return;
    const a = b as {
      name?: string | null;
      flags?: number;
      properties?: number[];
      data?: number;
      children?: number[];
    };
    const parts = [`${"  ".repeat(depth)}#${ref} ${b.type}`];
    if (a.name) parts.push(JSON.stringify(a.name));
    if (a.flags !== undefined) parts.push(`flags=0x${a.flags.toString(16)}`);
    if (a.properties?.length) {
      parts.push(`props=[${a.properties.map((p) => `${p}:${file.blocks[p]?.type}`).join(", ")}]`);
    }
    if (a.data !== undefined) parts.push(`data=#${a.data}`);
    console.log(parts.join(" "));
    for (const c of a.children ?? []) visit(c, depth + 1);
  };
  for (const r of file.roots) visit(r, 0);
}

function block(path: string, index: number): void {
  const file = nif.parseNif(readFileSync(path));
  const b = file.blocks[index];
  if (!b) throw new Error(`no block ${index} (file has ${file.blocks.length})`);
  if (nif.isUnknown(b)) {
    console.log(`#${index} ${b.type} (unparsed, ${b.raw.length} bytes)\n${hex(b.raw)}`);
    return;
  }
  const replacer = (_: string, v: unknown) =>
    ArrayBuffer.isView(v) ? `<${v.constructor.name} ${(v as Uint8Array).length}>` : v;
  console.log(`#${index}`, JSON.stringify(b, replacer, 2));
}

async function textures(path: string, outDir: string): Promise<void> {
  const file = nif.parseNif(readFileSync(path));
  mkdirSync(outDir, { recursive: true });
  let k = 0;
  for (const b of file.blocks) {
    const pixelTypes = ["NiPixelData", "NiPersistentSrcTextureRendererData"];
    if (!pixelTypes.includes(b.type) || nif.isUnknown(b)) continue;
    const pixels = b as nif.NiPixelData;
    const name = `${basename(path).replace(/\.\w+$/, "")}_${k++}_${pixels.pixelFormat.toString(16)}.png`;
    try {
      const image = nif.decodePixelData(
        pixels,
        file.blocks[pixels.palette] as nif.NiPalette | undefined,
        { alphaRange: file.platform === "ps2" ? "ps2" : "full" },
      );
      writeFileSync(join(outDir, name), await encodePng(image));
      console.log(`${name}  ${image.width}×${image.height}`);
    } catch (err) {
      console.log(`${name}  ${(err as Error).message}`);
    }
  }
}

const [command, ...args] = process.argv.slice(2);
const need = (n: number) => {
  if (args.length < n) {
    process.stdout.write(USAGE);
    process.exit(1);
  }
};
switch (command) {
  case "survey":
    need(1);
    survey(args[0]!);
    break;
  case "tree":
    need(1);
    tree(args[0]!);
    break;
  case "block":
    need(2);
    block(args[0]!, Number(args[1]));
    break;
  case "textures":
    need(2);
    await textures(args[0]!, args[1]!);
    break;
  default:
    process.stdout.write(USAGE);
}
