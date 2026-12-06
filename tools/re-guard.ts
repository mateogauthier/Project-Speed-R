// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Keeps game data and reverse-engineering output out of git.
 *
 *   pnpm guard            check every tracked file (CI)
 *   pnpm guard --staged   check what is about to be committed (pre-commit hook)
 *
 * Three kinds of problem are reported:
 *   - paths: disc images, raw game assets, Ghidra projects, anything under re-workspace/;
 *   - decompiler output: the placeholder names Ghidra's decompiler invents (typed `undefined`
 *     with a size, numbered parameters and locals, numbered temporaries, its CONCAT/SUB/ZEXT/SEXT
 *     helpers) and its pointer-arithmetic casts. Our own code and prose never need them;
 *   - disassembly: three or more lines that look like a MIPS listing (mnemonic plus registers).
 *
 * Function and data addresses (FUN_xxxxxxxx, DAT_xxxxxxxx) are allowed: the docs cite them.
 * See docs/executable/README.md#rules.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export interface Finding {
  path: string;
  /** 1-based line number, or 0 for a finding about the path itself. */
  line: number;
  reason: string;
  excerpt: string;
}

/** Files that must mention the forbidden patterns to define or test them. */
const ALLOWED_PATHS = new Set(["tools/re-guard.ts", "tools/test/re-guard.test.ts"]);

const BLOCKED_PATHS: [RegExp, string][] = [
  [/(^|\/)re-workspace(\/|$)/, "reverse-engineering workspace"],
  [/(^|\/)extracted(\/|$)/, "extracted game data"],
  [/\.(gpr|gzf)$|\.rep(\/|$)/i, "Ghidra project file"],
  [/\.(iso|rvz|wbfs|wia|gcz|ciso)$/i, "disc image"],
  [/\.(nif|kf|trk|xds|fsb|fev|bik|rpl|luc|glb)$/i, "game asset"],
];

/** Placeholder names produced by Ghidra's decompiler. */
const DECOMPILER_NAMES =
  /\b(?:undefined[1-8]|param_\d+|local_[0-9a-f]+|(?:u|i|f|p|b|c|s|l|d|pu|pi|pc|pf|pp|pb|ps|au|ab|af|ai)Var\d+|in_stack_[0-9a-f]+|extraout_\w+|unaff_\w+|CONCAT\d{2}|SUB\d{2}|ZEXT\d{2,3}|SEXT\d{2,3})\b/;

/** The decompiler's typed pointer arithmetic, e.g. a cast to an int pointer then dereferenced. */
const POINTER_CAST =
  /\*\s*\(\s*(?:u?int|u?short|u?char|u?long|float|double|byte|bool|longlong|ulonglong|code)\s*\*+\s*\)\s*\(/;

/** A MIPS / Emotion Engine instruction followed by a register operand. */
const DISASSEMBLY_LINE =
  /\b(?:addiu|addu|daddiu|daddu|subu|lui|ori|andi|sll|srl|sra|lw|sw|lh|sh|lb|sb|lbu|lhu|ld|sd|lq|sq|lwc1|swc1|mtc1|mfc1|lqc2|sqc2|jal|jalr|jr|beq|bne|beqz|bnez|blez|bgtz|bltz|bgez|mul\.s|add\.s|sub\.s|div\.s|mov\.s|vmul\w*|vadd\w*|vsub\w*)\s+\$?(?:zero|at|v[01]|a[0-3]|t\d|s[0-8]|k[01]|gp|sp|fp|ra|f\d{1,2}|vf\d{1,2}|vi\d{1,2})\b/;

const MAX_DISASSEMBLY_LINES = 2;

export function checkPath(path: string): Finding[] {
  const findings: Finding[] = [];
  for (const [pattern, reason] of BLOCKED_PATHS) {
    if (pattern.test(path)) findings.push({ path, line: 0, reason, excerpt: path });
  }
  return findings;
}

export function checkText(path: string, text: string): Finding[] {
  if (ALLOWED_PATHS.has(path) || text.includes("\0")) return [];
  const findings: Finding[] = [];
  const disassembly: Finding[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((content, index) => {
    const line = index + 1;
    const excerpt = content.trim().slice(0, 120);
    const name = DECOMPILER_NAMES.exec(content);
    if (name) {
      findings.push({ path, line, reason: `decompiler name "${name[0]}"`, excerpt });
    } else if (POINTER_CAST.test(content)) {
      findings.push({ path, line, reason: "decompiler pointer cast", excerpt });
    }
    if (DISASSEMBLY_LINE.test(content)) {
      disassembly.push({ path, line, reason: "disassembly listing", excerpt });
    }
  });
  if (disassembly.length > MAX_DISASSEMBLY_LINES) findings.push(...disassembly);
  return findings;
}

function git(args: string[]): Buffer {
  return execFileSync("git", args, { maxBuffer: 1 << 30 });
}

function splitNul(buffer: Buffer): string[] {
  return buffer.toString("utf8").split("\0").filter(Boolean);
}

export function run(staged: boolean): Finding[] {
  const findings: Finding[] = [];
  const paths = staged
    ? splitNul(git(["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"]))
    : splitNul(git(["ls-files", "-z"]));
  for (const path of paths) {
    findings.push(...checkPath(path));
    let text: string;
    try {
      text = staged ? git(["show", `:${path}`]).toString("utf8") : readFileSync(path, "utf8");
    } catch {
      continue; // deleted in the working tree, or a submodule
    }
    findings.push(...checkText(path, text));
  }
  return findings;
}

function main(): void {
  const staged = process.argv.includes("--staged");
  const findings = run(staged);
  if (findings.length === 0) return;
  for (const f of findings) {
    const where = f.line ? `${f.path}:${f.line}` : f.path;
    console.error(`${where}: ${f.reason}\n    ${f.excerpt}`);
  }
  console.error(
    `\n${findings.length} problem(s). Game data and decompiler output never go into git; ` +
      "describe the behaviour in your own words instead (docs/executable/README.md#rules).",
  );
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
