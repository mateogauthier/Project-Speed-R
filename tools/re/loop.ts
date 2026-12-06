// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The reverse-engineering loop: the local model studies the executable one function at a time,
 * then writes a subsystem page from its notes. Everything it produces stays in re-workspace/loop/
 * until a reviewer moves it into the repository.
 *
 *   pnpm re survey <subsystem>                     entry points and study size, no model calls
 *   pnpm re annotate <subsystem> [--max N] [--depth D] [--redo]
 *   pnpm re page <subsystem>                       draft docs page from the notes
 *   pnpm re status
 *
 * Stop with re-workspace/loop/STOP, hold with re-workspace/loop/PAUSE (see safety.ts).
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decompiled, entryPoints, loadExport, studyOrder, type ExportIndex } from "./index.ts";
import {
  ANNOTATE_SYSTEM,
  PAGE_SYSTEM,
  annotatePrompt,
  ownWordsProblems,
  pagePrompt,
  parseNote,
  type CalleeNote,
  type Note,
} from "./prompts.ts";
import { DEFAULT_MODEL, ask, estimateTokens, type ModelConfig } from "./qwen.ts";
import { StopLoop, checkpoint } from "./safety.ts";
import { findSubsystem, type Subsystem } from "./subsystems.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WS = join(ROOT, "re-workspace");
const EXPORT_DIR = join(WS, "export");
const LOOP_DIR = join(WS, "loop");
const NOTES_DIR = join(LOOP_DIR, "notes");
const DRAFTS_DIR = join(LOOP_DIR, "drafts");
const DATA_ROOT = join(ROOT, "extracted/ps2-raw/zip/ps2_ps2");

/** Input budget per call. The model has a 196k window, but long prompts are untested for quality. */
const MAX_CODE_TOKENS = 20_000;
const ANNOTATE_MAX_TOKENS = 8_000;
const ANNOTATE_RETRY_MAX_TOKENS = 16_000;
const PAGE_MAX_TOKENS = 24_000;
const MAX_PAGE_INPUT_TOKENS = 60_000;

const model: ModelConfig = { ...DEFAULT_MODEL, logDir: LOOP_DIR };

function log(message: string): void {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  mkdirSync(LOOP_DIR, { recursive: true });
  appendFileSync(join(LOOP_DIR, "loop.log"), line + "\n");
}

interface StoredNote {
  addr: string;
  subsystem: string;
  status: "ok" | "rejected";
  note?: Note;
  problems?: string[];
  callIds: string[];
  tokens: { prompt: number; completion: number };
}

function notePath(addr: string): string {
  return join(NOTES_DIR, `${addr}.json`);
}

function readNote(addr: string): StoredNote | null {
  return existsSync(notePath(addr))
    ? (JSON.parse(readFileSync(notePath(addr), "utf8")) as StoredNote)
    : null;
}

function calleeNotes(index: ExportIndex, addr: string): CalleeNote[] {
  const f = index.functions.get(addr)!;
  const out: CalleeNote[] = [];
  for (const c of f.callees) {
    const n = readNote(c);
    if (n?.status === "ok" && n.note)
      out.push({ addr: c, name: n.note.name, summary: n.note.summary });
  }
  return out;
}

function truncateCode(code: string): string {
  if (estimateTokens(code) <= MAX_CODE_TOKENS) return code;
  const keep = Math.floor(MAX_CODE_TOKENS * 3.5);
  return `${code.slice(0, keep)}\n/* … truncated: the function is longer than the prompt budget … */`;
}

async function annotateOne(
  index: ExportIndex,
  subsystem: Subsystem,
  addr: string,
): Promise<StoredNote> {
  const f = index.functions.get(addr)!;
  const prompt = annotatePrompt({
    addr,
    name: f.name,
    subsystem: subsystem.title,
    strings: f.strings,
    callers: f.callers,
    callees: calleeNotes(index, addr),
    code: truncateCode(decompiled(index, f) ?? ""),
  });
  const stored: StoredNote = {
    addr,
    subsystem: subsystem.id,
    status: "rejected",
    callIds: [],
    tokens: { prompt: 0, completion: 0 },
  };
  // Medium reasoning first. A low-confidence note or a reply cut short gets one more look at high;
  // a reply rejected for its wording is retried at medium with the problems listed.
  let user = prompt;
  let maxTokens = ANNOTATE_MAX_TOKENS;
  let effort: "medium" | "high" = "medium";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const reply = await ask(
      model,
      `annotate-${addr}-${attempt}`,
      ANNOTATE_SYSTEM,
      user,
      maxTokens,
      effort,
    );
    stored.callIds.push(reply.callId);
    stored.tokens.prompt += reply.promptTokens;
    stored.tokens.completion += reply.completionTokens;
    if (reply.finish === "length") {
      stored.problems = [`ran out of tokens (${maxTokens}) before answering`];
      maxTokens = ANNOTATE_RETRY_MAX_TOKENS;
      effort = "high";
      continue;
    }
    const { note, problems } = parseNote(reply.content);
    if (note) {
      const firstLowGuess = note.confidence === "low" && attempt === 1;
      stored.status = "ok";
      stored.note = note;
      delete stored.problems;
      if (!firstLowGuess) break;
      maxTokens = ANNOTATE_RETRY_MAX_TOKENS;
      effort = "high";
      continue;
    }
    stored.problems = problems;
    user = `${prompt}\n\nYour previous reply had these problems; fix them and reply with the JSON only:\n- ${problems.join("\n- ")}`;
  }
  mkdirSync(NOTES_DIR, { recursive: true });
  writeFileSync(notePath(addr), JSON.stringify(stored, null, 1));
  return stored;
}

function flag(args: string[], name: string, fallback: number): number {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
}

async function annotate(subsystemId: string, args: string[]): Promise<void> {
  const subsystem = findSubsystem(subsystemId);
  const index = loadExport(EXPORT_DIR);
  const entries = entryPoints(index, subsystem, DATA_ROOT);
  const order = studyOrder(index, entries.functions, flag(args, "--depth", 2));
  const max = flag(args, "--max", Infinity);
  const redo = args.includes("--redo");
  const todo = order.filter((a) => redo || readNote(a)?.status !== "ok");
  log(
    `annotate ${subsystem.id}: ${order.length} functions in scope, ${todo.length} to do, max ${max}`,
  );
  const startedAt = new Date();
  let done = 0;
  try {
    for (const addr of todo) {
      if (done >= max) break;
      await checkpoint(LOOP_DIR, startedAt, log);
      const t0 = Date.now();
      const r = await annotateOne(index, subsystem, addr);
      done++;
      log(
        `${addr} ${r.status}${r.note ? ` "${r.note.name}" (${r.note.confidence})` : `: ${r.problems?.join("; ")}`} ` +
          `${r.tokens.prompt}+${r.tokens.completion} tok, ${((Date.now() - t0) / 1000).toFixed(0)} s`,
      );
    }
  } catch (e) {
    if (e instanceof StopLoop) log(`stopped: ${e.message}`);
    else throw e;
  }
  log(`annotate ${subsystem.id}: ${done} done this run`);
}

async function page(subsystemId: string): Promise<void> {
  const subsystem = findSubsystem(subsystemId);
  const index = loadExport(EXPORT_DIR);
  const entries = entryPoints(index, subsystem, DATA_ROOT);
  const order = studyOrder(index, entries.functions, 2);
  const notes = order
    .map((addr) => ({ addr, stored: readNote(addr) }))
    .filter((x) => x.stored?.status === "ok" && x.stored.note && x.stored.note.role !== "library")
    .map((x) => ({ addr: x.addr, note: x.stored!.note! }));
  let prompt = pagePrompt(subsystem.title, notes);
  if (estimateTokens(prompt) > MAX_PAGE_INPUT_TOKENS) {
    throw new Error(
      `notes too long for one page prompt (${estimateTokens(prompt)} tokens); split the subsystem`,
    );
  }
  await checkpoint(LOOP_DIR, new Date(), log);
  log(`page ${subsystem.id}: ${notes.length} notes, ~${estimateTokens(prompt)} tokens`);
  let reply = await ask(model, `page-${subsystem.id}`, PAGE_SYSTEM, prompt, PAGE_MAX_TOKENS);
  let problems = ownWordsProblems(reply.content);
  if (problems.length) {
    prompt += `\n\nYour previous draft had these problems; rewrite the whole page without them:\n- ${problems.join("\n- ")}`;
    reply = await ask(model, `page-${subsystem.id}-retry`, PAGE_SYSTEM, prompt, PAGE_MAX_TOKENS);
    problems = ownWordsProblems(reply.content);
  }
  mkdirSync(DRAFTS_DIR, { recursive: true });
  const out = join(DRAFTS_DIR, `${subsystem.id}.md`);
  writeFileSync(out, reply.content);
  log(`page ${subsystem.id}: draft at ${out} (${reply.finish}, problems: ${problems.length})`);
}

function survey(subsystemId: string, args: string[]): void {
  const subsystem = findSubsystem(subsystemId);
  const index = loadExport(EXPORT_DIR);
  const entries = entryPoints(index, subsystem, DATA_ROOT);
  const order = studyOrder(index, entries.functions, flag(args, "--depth", 2));
  const lines = order.reduce((n, a) => n + (index.functions.get(a)?.lines ?? 0), 0);
  console.log(
    `${subsystem.title}: ${entries.matches.length} matching strings, ${entries.functions.length} entry functions`,
  );
  for (const m of entries.matches.slice(0, 40)) console.log(`  ${m.value} -> ${m.fns.join(" ")}`);
  console.log(
    `study set (depth ${flag(args, "--depth", 2)}): ${order.length} functions, ${lines} decompiled lines`,
  );
}

function status(): void {
  if (!existsSync(NOTES_DIR)) return console.log("no notes yet");
  const counts = new Map<string, { ok: number; rejected: number }>();
  for (const file of readdirSync(NOTES_DIR)) {
    const n = JSON.parse(readFileSync(join(NOTES_DIR, file), "utf8")) as StoredNote;
    const c = counts.get(n.subsystem) ?? { ok: 0, rejected: 0 };
    c[n.status]++;
    counts.set(n.subsystem, c);
  }
  for (const [s, c] of counts) console.log(`${s}: ${c.ok} ok, ${c.rejected} rejected`);
}

async function main(): Promise<void> {
  const [command, subsystem, ...rest] = process.argv.slice(2);
  switch (command) {
    case "survey":
      return survey(subsystem!, rest);
    case "annotate":
      return annotate(subsystem!, rest);
    case "page":
      return page(subsystem!);
    case "status":
      return status();
    default:
      console.log(
        readFileSync(fileURLToPath(import.meta.url), "utf8")
          .split("\n")
          .slice(4, 17)
          .join("\n"),
      );
      process.exitCode = command ? 1 : 0;
  }
}

await main();
