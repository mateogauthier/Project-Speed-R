// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Reverse-engineering helper for XDS files. Run with `pnpm tool:xds <command> ...`.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { guessFields, parseXds, type XdsObject } from "../packages/formats/src/index.ts";

// Exit quietly when the output is piped into something like `head` that closes early.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
});

const USAGE = `XDS inspector

  survey <dir>            Parse every .xds below <dir>; report failures and slow files.
  tree <file.xds> [max]   Print the object tree with guessed fields (at most [max] array
                          elements per array, default 3).
`;

function* xdsFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* xdsFiles(path);
    else if (name.endsWith(".xds")) yield path;
  }
}

function survey(dir: string): void {
  let ok = 0;
  const failures: string[] = [];
  const slow: string[] = [];
  for (const path of xdsFiles(dir)) {
    const t = performance.now();
    try {
      parseXds(readFileSync(path));
      ok++;
    } catch (err) {
      failures.push(`${path}: ${(err as Error).message}`);
    }
    const ms = performance.now() - t;
    if (ms > 500) slow.push(`${Math.round(ms)} ms  ${path}`);
  }
  console.log(`${ok} parsed, ${failures.length} failed`);
  if (failures.length) console.log(failures.join("\n"));
  if (slow.length) console.log(`slow:\n${slow.join("\n")}`);
}

function tree(path: string, maxElements: number): void {
  const file = parseXds(readFileSync(path));
  const le = file.header.littleEndian;
  console.log(JSON.stringify(file.header));
  const object = (o: XdsObject, depth: number, label: string): void => {
    const pad = "  ".repeat(depth);
    const fields = guessFields(o.raw, le)
      .map((f) => {
        switch (f.type) {
          case "text":
            return `@${f.offset} "${f.value}"`;
          case "pointer":
            return `@${f.offset} ptr`;
          case "zero":
            return `@${f.offset} 0×${f.length}`;
          case "bytes":
            return `@${f.offset} ${f.hex}`;
          default:
            return `@${f.offset} ${f.type === "float" ? f.value.toPrecision(5) : f.value}`;
        }
      })
      .join("  ");
    console.log(`${pad}${label} [${o.raw.length} bytes] ${fields}`);
    for (const m of o.members) {
      if (m.kind === "string") console.log(`${pad}  string ${JSON.stringify(m.value)}`);
      else {
        console.log(`${pad}  array ×${m.elements.length} (element ${m.elementSize} bytes)`);
        m.elements.slice(0, maxElements).forEach((e, i) => object(e, depth + 2, `[${i}]`));
        if (m.elements.length > maxElements) console.log(`${pad}    …`);
      }
    }
  };
  file.sections.forEach((s, i) => {
    console.log(`section ${i}: class ${s.classId}, ${s.objects.length} × ${s.objectSize} bytes`);
    s.objects.slice(0, maxElements).forEach((o, k) => object(o, 1, `root[${k}]`));
  });
}

const [command, ...args] = process.argv.slice(2);
if (command === "survey" && args[0]) survey(args[0]);
else if (command === "tree" && args[0]) tree(args[0], Number(args[1] ?? 3));
else process.stdout.write(USAGE);
