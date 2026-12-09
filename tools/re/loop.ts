// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The reverse-engineering loop: the local model studies the executable one function at a time,
 * then writes a subsystem page from its notes. Everything it produces stays in re-workspace/loop/
 * until a reviewer moves it into the repository.
 *
 *   pnpm re survey <subsystem>                     entry points and study size, no model calls
 *   pnpm re annotate <subsystem> [--max N] [--depth D] [--redo] [--only a,b] [--tokens N]
 *   pnpm re page <subsystem>                       draft docs page from the notes
 *   pnpm re status
 *
 * The model's endpoint and name come from RE_MODEL_URL and RE_MODEL (qwen.ts). RE_EFFORT sets the
 * reasoning effort of a function's first look (low, medium or high; default medium); a second
 * look goes one level higher. Models that reason at length (Qwen4 35B-A3B in LM Studio ran out of
 * tokens on half the functions at medium, 2026-12-08) need low.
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
import {
  decompiled,
  entryPoints,
  loadExport,
  studyOrder,
  tablesOf,
  type ExportIndex,
  type ExportedFunction,
  type Vtable,
} from "./index.ts";
import {
  ANNOTATE_SYSTEM,
  PAGE_SYSTEM,
  SECTION_SYSTEM,
  annotatePrompt,
  compactNote,
  ownWordsProblems,
  pagePrompt,
  parseNote,
  sectionPrompt,
  type CalleeNote,
  type Note,
} from "./prompts.ts";
import { ElfImage, referencedText, stringGlobals } from "./image.ts";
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
const MAX_SECTION_INPUT_TOKENS = 25_000;
const SECTION_MAX_TOKENS = 16_000;

const model: ModelConfig = { ...DEFAULT_MODEL, logDir: LOOP_DIR };

type Effort = "low" | "medium" | "high";
const EFFORTS: Effort[] = ["low", "medium", "high"];
const FIRST_EFFORT = (process.env.RE_EFFORT ?? "medium") as Effort;
if (!EFFORTS.includes(FIRST_EFFORT))
  throw new Error(`RE_EFFORT must be one of ${EFFORTS.join(", ")}`);
/** The effort of a second look: one level above the first. */
const RETRY_EFFORT = EFFORTS[Math.min(EFFORTS.indexOf(FIRST_EFFORT) + 1, EFFORTS.length - 1)]!;

/** The executable, for the text at addresses (see image.ts); loaded on first use. */
const IMAGE_PATH = join(ROOT, "extracted/ps2-raw/SLUS_218.12");
let imageFacts: { image: ElfImage; globals: Map<number, string> } | null | undefined;
function addressText(index: ExportIndex, f: ExportedFunction, code: string): string[] {
  if (imageFacts === undefined) {
    imageFacts = existsSync(IMAGE_PATH)
      ? (() => {
          const image = ElfImage.load(IMAGE_PATH);
          return { image, globals: stringGlobals(index, image) };
        })()
      : null;
  }
  return imageFacts ? referencedText(index, f, code, imageFacts.image, imageFacts.globals) : [];
}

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

/** The loaded settings fields a function's code touches, as "+0x728 = drift_to_slide_rate". */
function settingFields(code: string, fields?: Map<number, string>): string[] {
  if (!fields?.size) return [];
  const used = new Set([...code.matchAll(/\+ (0x[0-9a-f]+|\d+)\)/g)].map((m) => Number(m[1])));
  return [...fields]
    .filter(([off]) => used.has(off))
    .sort((a, b) => a[0] - b[0])
    .map(([off, key]) => `+0x${off.toString(16)} = ${key}`);
}

/** A game or framework class name among a function's strings. */
const GAME_CLASS = /^(SR|Mab)[A-Z]\w+/;

/** Most sibling methods listed per table. */
const MAX_SIBLINGS = 24;

/** "slot 3 of table 0x005ea2e0 (built by 0x004d05a0); other methods: …", with names from notes. */
function vtableLines(
  addr: string,
  tables: Map<string, { table: Vtable; slot: number }[]>,
): string[] {
  return (tables.get(addr) ?? []).slice(0, 3).map(({ table, slot }) => {
    const role = slot >= 0 ? `slot ${slot} of` : "constructor or destructor of";
    const siblings = table.methods
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => m !== "0" && m !== addr)
      .slice(0, MAX_SIBLINGS)
      .map(({ m, i }) => {
        const n = readNote(m);
        return `  [${i}] ${m}${n?.note ? ` ${n.note.name}: ${n.note.summary.slice(0, 120)}` : ""}`;
      });
    return `- ${role} table 0x${table.addr} (built by ${table.users.join(", ") || "?"}); other methods:\n${siblings.join("\n")}`;
  });
}

async function annotateOne(
  index: ExportIndex,
  subsystem: Subsystem,
  addr: string,
  fields?: Map<number, string>,
  tables?: Map<string, { table: Vtable; slot: number }[]>,
  retryTokens = ANNOTATE_RETRY_MAX_TOKENS,
): Promise<StoredNote> {
  const f = index.functions.get(addr)!;
  const code = decompiled(index, f) ?? "";
  const prompt = annotatePrompt({
    addr,
    name: f.name,
    subsystem: subsystem.title,
    strings: f.strings,
    callers: f.callers,
    callees: calleeNotes(index, addr),
    fields: settingFields(code, fields),
    vtables: tables ? vtableLines(addr, tables) : [],
    linked:
      settingFields(code, fields).length > 0 ||
      (tables?.has(addr) ?? false) ||
      f.strings.some((s) => GAME_CLASS.test(s)),
    addressText: addressText(index, f, code),
    code: truncateCode(code),
  });
  const stored: StoredNote = {
    addr,
    subsystem: subsystem.id,
    status: "rejected",
    callIds: [],
    tokens: { prompt: 0, completion: 0 },
  };
  // RE_EFFORT reasoning first. A low-confidence note or a reply cut short gets one more look a level
  // higher; a reply rejected for its wording is retried at the same level with the problems listed.
  let user = prompt;
  let maxTokens = ANNOTATE_MAX_TOKENS;
  let effort: Effort = FIRST_EFFORT;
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
      maxTokens = retryTokens;
      effort = RETRY_EFFORT;
      continue;
    }
    const { note, problems } = parseNote(reply.content);
    if (note) {
      const firstLowGuess = note.confidence === "low" && attempt === 1;
      stored.status = "ok";
      stored.note = note;
      delete stored.problems;
      if (!firstLowGuess) break;
      maxTokens = retryTokens;
      effort = RETRY_EFFORT;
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
  // --tokens N: the token limit of the second look (for functions that ran out at the default).
  const retryTokens = flag(args, "--tokens", ANNOTATE_RETRY_MAX_TOKENS);
  // --redo-fields: annotate again the functions that use settings fields (notes made before the
  // field names were given to the model).
  const redoFields = args.includes("--redo-fields");
  const usesFields = (a: string) => {
    const f = index.functions.get(a);
    const code = f ? decompiled(index, f) : null;
    return !!code && settingFields(code, entries.fields).length > 0;
  };
  // --only a,b: just these functions. The settings loaders are skipped: their field map is read
  // mechanically, and they are too long to annotate.
  const only = args.includes("--only")
    ? new Set(args[args.indexOf("--only") + 1]!.split(","))
    : null;
  const loaders = new Set(entries.loaders ?? []);
  const todo = order.filter(
    (a) =>
      !loaders.has(a) &&
      (!only || only.has(a)) &&
      (redo || only || readNote(a)?.status !== "ok" || (redoFields && usesFields(a))),
  );
  log(
    `annotate ${subsystem.id}: ${order.length} functions in scope, ${todo.length} to do, max ${max}`,
  );
  const tables = tablesOf(index);
  const startedAt = new Date();
  let done = 0;
  try {
    for (const addr of todo) {
      if (done >= max) break;
      await checkpoint(LOOP_DIR, startedAt, log);
      const t0 = Date.now();
      const r = await annotateOne(index, subsystem, addr, entries.fields, tables, retryTokens);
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
    .filter((x) => x.stored?.status === "ok" && x.stored.note)
    .map((x) => ({ addr: x.addr, note: x.stored!.note! }));
  const game = notes
    .filter((n) => n.note.role === "game")
    .sort((a, b) => parseInt(a.addr, 16) - parseInt(b.addr, 16));
  const helpers = notes.filter((n) => n.note.role !== "game" && n.note.role !== "library");
  const startedAt = new Date();
  mkdirSync(DRAFTS_DIR, { recursive: true });

  // 1. Condense the game notes in address-ordered groups that fit one prompt each.
  const groups: string[][] = [[]];
  let size = 0;
  for (const { addr, note } of game) {
    const text = compactNote(addr, note);
    if (size + estimateTokens(text) > MAX_SECTION_INPUT_TOKENS && groups.at(-1)!.length) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push(text);
    size += estimateTokens(text);
  }
  log(
    `page ${subsystem.id}: ${game.length} game notes in ${groups.length} group(s), ${helpers.length} helpers`,
  );
  const sections: string[] = [];
  for (const [i, group] of groups.entries()) {
    await checkpoint(LOOP_DIR, startedAt, log);
    const text = await writeChecked(
      `section-${subsystem.id}-${i + 1}`,
      SECTION_SYSTEM,
      sectionPrompt(subsystem.title, i + 1, groups.length, group),
      SECTION_MAX_TOKENS,
    );
    writeFileSync(join(DRAFTS_DIR, `${subsystem.id}-section-${i + 1}.md`), text);
    sections.push(text);
  }

  // 2. If the sections don't fit one page prompt, merge consecutive ones (as many as fit one
  // prompt) into one each, until they fit; stop if a round doesn't shrink them.
  let prompt = pagePrompt(subsystem.title, sections, helpers);
  for (let round = 1; estimateTokens(prompt) > MAX_PAGE_INPUT_TOKENS; round++) {
    const before = estimateTokens(prompt);
    const batches: string[][] = [[]];
    let batchSize = 0;
    for (const text of sections) {
      if (batchSize + estimateTokens(text) > MAX_SECTION_INPUT_TOKENS && batches.at(-1)!.length) {
        batches.push([]);
        batchSize = 0;
      }
      batches.at(-1)!.push(text);
      batchSize += estimateTokens(text);
    }
    if (batches.length === sections.length) {
      throw new Error(`sections too long for one page prompt (${before} tokens), and none merge`);
    }
    const merged: string[] = [];
    for (const [i, batch] of batches.entries()) {
      await checkpoint(LOOP_DIR, startedAt, log);
      const text =
        batch.length === 1
          ? batch[0]!
          : await writeChecked(
              `merge-${subsystem.id}-${round}-${i + 1}`,
              SECTION_SYSTEM,
              `These are consecutive draft sections of the page "${subsystem.title}". Merge them into ` +
                `one shorter section. Keep every address, constant, setting name and stated fact; ` +
                `drop repetition.\n\n${batch.join("\n\n---\n\n")}`,
              SECTION_MAX_TOKENS,
            );
      writeFileSync(join(DRAFTS_DIR, `${subsystem.id}-merged-${round}-${i + 1}.md`), text);
      merged.push(text);
    }
    sections.splice(0, sections.length, ...merged);
    prompt = pagePrompt(subsystem.title, sections, helpers);
    log(
      `page ${subsystem.id}: merge round ${round}, ${before} -> ${estimateTokens(prompt)} tokens`,
    );
    if (estimateTokens(prompt) >= before) {
      throw new Error(`merging didn't shrink the page prompt (${before} tokens)`);
    }
  }
  await checkpoint(LOOP_DIR, startedAt, log);
  const pageText = await writeChecked(`page-${subsystem.id}`, PAGE_SYSTEM, prompt, PAGE_MAX_TOKENS);
  const out = join(DRAFTS_DIR, `${subsystem.id}.md`);
  writeFileSync(out, pageText);
  log(`page ${subsystem.id}: draft at ${out}`);
}

/** One model call for prose, retried once with the problems if it carries decompiler output. */
async function writeChecked(
  label: string,
  system: string,
  prompt: string,
  maxTokens: number,
): Promise<string> {
  let reply = await ask(model, label, system, prompt, maxTokens);
  let problems = ownWordsProblems(reply.content);
  if (problems.length || reply.finish === "length") {
    const why = reply.finish === "length" ? ["the reply was cut off; be more concise"] : problems;
    const retry = `${prompt}\n\nYour previous reply had these problems; write it again without them:\n- ${why.join("\n- ")}`;
    reply = await ask(model, `${label}-retry`, system, retry, maxTokens);
    problems = ownWordsProblems(reply.content);
  }
  log(
    `${label}: ${reply.promptTokens}+${reply.completionTokens} tok, ${(reply.ms / 1000).toFixed(0)} s, ${reply.finish}, problems ${problems.length}`,
  );
  if (problems.length)
    throw new Error(`${label} still carries decompiler output: ${problems.slice(0, 3).join("; ")}`);
  return reply.content;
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
  if (entries.fields) {
    console.log(
      `  ${entries.fields.size} settings fields mapped; entry functions include their readers`,
    );
  }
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

/** Instructions for a targeted question about a few functions (`ask`). */
const ASK_SYSTEM =
  "You study decompiled functions of a PS2 racing game to answer one precise question for the " +
  "people rebuilding it. Answer in English, in your own words: prose, formulas and tables that " +
  "cite function addresses, struct offsets and constants. Never quote the decompiled code or its " +
  "variable names. Say for each claim whether you read it in the code or deduce it, and say " +
  "plainly what the given functions don't show.";

/**
 * `ask <label> <addr,addr,...> <question file>`: has the model read those functions (with their
 * notes) and answer the question in the file; the answer goes to drafts/ask-<label>.md.
 */
async function askAbout(label: string, args: string[]): Promise<void> {
  const [addrs, questionFile] = args;
  if (!label || !addrs || !questionFile)
    throw new Error("usage: ask <label> <addr,...> <question file>");
  const index = loadExport(EXPORT_DIR);
  const parts = addrs.split(",").map((addr) => {
    const f = index.functions.get(addr);
    if (!f) throw new Error(`no function ${addr} in the export`);
    const note = readNote(addr)?.note;
    return (
      `### Function ${addr}${note ? ` (notes: ${note.name})` : ""}\n` +
      (note ? `Earlier notes, unverified: ${JSON.stringify(note)}\n` : "") +
      "```c\n" +
      truncateCode(decompiled(index, f) ?? "") +
      "\n```"
    );
  });
  const prompt = `${parts.join("\n\n")}\n\n## Question\n${readFileSync(questionFile, "utf8")}`;
  await checkpoint(LOOP_DIR, new Date(), log);
  // --internal: an answer only for us (e.g. comparing our code with the original), kept without the
  // decompiler-output check and marked so it is never copied into the repo.
  const internal = args.includes("--internal");
  const text = internal
    ? "<!-- INTERNAL: may quote decompiled code; never copy into the repo -->\n" +
      (await ask(model, `ask-${label}`, ASK_SYSTEM, prompt, SECTION_MAX_TOKENS)).content
    : await writeChecked(`ask-${label}`, ASK_SYSTEM, prompt, SECTION_MAX_TOKENS);
  mkdirSync(DRAFTS_DIR, { recursive: true });
  const out = join(DRAFTS_DIR, `ask-${label}${internal ? ".internal" : ""}.md`);
  writeFileSync(out, text);
  log(`ask ${label}: answer at ${out}`);
}

async function main(): Promise<void> {
  const [command, subsystem, ...rest] = process.argv.slice(2);
  switch (command) {
    case "ask":
      return askAbout(subsystem!, rest);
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
