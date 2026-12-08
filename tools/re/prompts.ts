// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Prompts for the local model, one per stage, and the checks on its replies.
 *
 *   annotate: one decompiled function in, a structured note in our own words out
 *   page:     the notes of a subsystem in (never the decompiled code), a docs page draft out
 *
 * The notes and drafts are written in re-workspace/ and reviewed before anything enters git.
 */

import { checkText } from "../re-guard.ts";

const CONTEXT = `You help rebuild the gameplay of Speed Racer: The Videogame (2008, PS2) in a new TypeScript web engine.
The original executable is stripped MIPS R5900 C++ (no symbols). Its own code uses classes named SR* (game) and Mab* (framework);
it links ODE (physics, QuickStep solver), Lua 5.0, FMOD, libpng and Gamebryo (NIF scene graph). Settings come from flat XML files whose element names are setting keys.`;

const OWN_WORDS = `Copyright rule, strictly: describe behaviour in your own words. Never reproduce the decompiled code.
Do not use the decompiler's placeholder names (numbered params/locals/temporaries, undefinedN types, CONCAT/SUB/ZEXT/SEXT helpers),
C syntax, pointer casts or assembly. Invent meaningful names. Simple maths formulas are fine.
Refer to arguments by position ("arg 1", "arg 2") or by a name you invent, never by the decompiler's parameter names.
Cite addresses (e.g. 0x00123450) and struct offsets (e.g. this+0x40) as facts.`;

export const ANNOTATE_SYSTEM = `${CONTEXT}

You read the Ghidra decompiler output of ONE function and write a note about it.
The function was reached while studying a subsystem, but many such functions are generic helpers (strings, containers,
maths, memory, the framework). Name and describe the function for what IT does; only use the subsystem's name in "name"
when the code clearly belongs to it.
${OWN_WORDS}
If something is unclear, say so in "questions" instead of guessing; mark guesses with confidence "low".
Decompiler idioms on this MIPS target: "(int)a * (uint)(cond) | (int)b * (uint)(!cond)" (also with 0x3f800000 for 1.0)
is a branchless select of float BITS, i.e. "cond ? a : b" on floats, not a conversion to integer. So
"(int)x * (uint)(0.0 < x)" is max(x, 0), and a pair of them is a clamp.

Reply with ONLY one JSON object, no markdown fences, with exactly these keys:
{"name": string,            // a descriptive name you propose, e.g. "VehicleCamera_updateLag"
 "summary": string,         // 1-3 sentences: what it does and why
 "role": "game"|"framework"|"library"|"unknown",
 "inputs": [string], "outputs": [string],
 "fields": [{"offset": string, "type": string, "meaning": string}],   // struct members read or written; type in plain
                            // C terms (int32, uint8, float, bool, pointer), never Ghidra's placeholder types (the word undefined followed by a byte count)
 "constants": [{"value": string, "meaning": string}],
 "settings": [string],      // setting keys it reads, if any
 "calls": [{"addr": string, "purpose": string}],
 "steps": [string],         // what it does, in order, in plain English (formulas allowed)
 "confidence": "high"|"medium"|"low",
 "questions": [string]}`;

export interface CalleeNote {
  addr: string;
  name: string;
  summary: string;
}

export function annotatePrompt(args: {
  addr: string;
  name: string;
  subsystem: string;
  strings: string[];
  callers: string[];
  callees: CalleeNote[];
  /** Settings fields of the object the code touches, from the settings loader. */
  fields?: string[];
  /** Where the function sits in virtual-method tables, and the other methods there. */
  vtables?: string[];
  /**
   * False when nothing ties the function to the subsystem (no game class name, settings field or
   * table): it was reached only as a callee, so it is likely a generic helper.
   */
  linked?: boolean;
  /** The strings at addresses the code uses that the export doesn't list (see image.ts). */
  addressText?: string[];
  code: string;
}): string {
  const callees = args.callees.length
    ? args.callees.map((c) => `- ${c.addr} ${c.name}: ${c.summary}`).join("\n")
    : "(none annotated yet)";
  const fields = args.fields?.length
    ? `\nFields of the object that hold settings (struct offset = setting key, read from the settings loader). These names are facts: use them to understand and name what the function does:\n${args.fields.map((f) => `- ${f}`).join("\n")}\n`
    : "";
  const vtables = args.vtables?.length
    ? `\nVirtual-method tables (facts from the executable's data; methods of one table belong to one class):\n${args.vtables.join("\n")}\n`
    : "";
  const reach =
    args.linked === false
      ? `\nNothing ties this function to the ${args.subsystem} subsystem: it uses no game class name, settings field or virtual-method table, and was reached only because studied code calls it. It is most likely a generic helper (events, containers, memory, maths, the framework). Name and describe it for what its code does; do not use the subsystem's name or invent ${args.subsystem} objects for it.\n`
      : "";
  return `Subsystem being studied: ${args.subsystem}${reach}
Function: ${args.addr} (current label ${args.name})
Strings it references: ${args.strings.length ? JSON.stringify(args.strings) : "none"}
${args.addressText?.length ? `Text at addresses the code uses (facts from the executable; they often say what an object or value is):\n${args.addressText.map((t) => `- ${t}`).join("\n")}\n` : ""}Called from: ${args.callers.slice(0, 20).join(", ") || "unknown"}${args.callers.length > 20 ? ` and ${args.callers.length - 20} more` : ""}
What its callees do (from earlier notes):
${callees}
${fields}${vtables}
Decompiled code (reference only, do not copy):
<<<
${args.code}
>>>`;
}

export interface Note {
  name: string;
  summary: string;
  role: string;
  inputs: string[];
  outputs: string[];
  fields: { offset: string; type: string; meaning: string }[];
  constants: { value: string; meaning: string }[];
  settings: string[];
  calls: { addr: string; purpose: string }[];
  steps: string[];
  confidence: string;
  questions: string[];
}

const NOTE_ARRAYS = [
  "inputs",
  "outputs",
  "fields",
  "constants",
  "settings",
  "calls",
  "steps",
  "questions",
] as const;

/** Parses and checks a note. Returns the note, or the problems to send back to the model. */
export function parseNote(reply: string): { note?: Note; problems: string[] } {
  const text = reply
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { problems: ["the reply contains no JSON object"] };
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch (e) {
    return { problems: [`the JSON does not parse: ${(e as Error).message}`] };
  }
  const problems: string[] = [];
  for (const k of ["name", "summary", "role", "confidence"]) {
    if (typeof data[k] !== "string" || !(data[k] as string).trim())
      problems.push(`"${k}" must be a non-empty string`);
  }
  for (const k of NOTE_ARRAYS)
    if (!Array.isArray(data[k])) problems.push(`"${k}" must be an array`);
  if (problems.length) return { problems };
  const note = data as unknown as Note;
  problems.push(...ownWordsProblems(JSON.stringify(note, null, 1)));
  return problems.length ? { problems } : { note, problems };
}

/** Lines that look like decompiler output, as the commit guard would see them. */
export function ownWordsProblems(text: string): string[] {
  return checkText("model-output", text).map(
    (f) => `${f.reason} in: ${f.excerpt} (rewrite it in your own words)`,
  );
}

export const PAGE_SYSTEM = `${CONTEXT}

You write one page of the project's documentation about a gameplay subsystem, from notes other analysts wrote about its functions.
You never see the original code, only the notes. ${OWN_WORDS}

The page is Markdown and follows this outline:
# <Subsystem>  (one-paragraph overview)
## Status   (what is read from the executable, what is still unknown; nothing here is confirmed in the emulator yet)
## Data     (the settings keys and struct fields involved, as tables: name/offset, type, meaning, source address)
## Behaviour (the algorithm per update step, as numbered steps and formulas, in our own words and structure)
## Functions (table: address, our name, purpose)
## Open questions
Write for the engineers who will implement it in TypeScript. Prefer precise formulas and units over prose.
Reply with the Markdown only.`;

/** A game function's note without the parts the page doesn't need. */
export function compactNote(addr: string, note: Note): string {
  const { role: _role, calls: _calls, inputs: _inputs, outputs: _outputs, ...rest } = note;
  return `### ${addr} ${note.name}\n${JSON.stringify(rest)}`;
}

export const SECTION_SYSTEM = `${CONTEXT}

You condense notes that other analysts wrote about a group of related functions into one section of working notes.
You never see the original code, only the notes. ${OWN_WORDS}
Keep every concrete fact: struct offsets and their meaning, constants, setting keys, formulas, the order of operations,
function addresses. Drop repetition. Group by object or task. Mark what the notes say is uncertain.
Reply with Markdown only: a "## <topic>" heading, then bullet lists and small tables.`;

export function sectionPrompt(title: string, part: number, parts: number, notes: string[]): string {
  return `Subsystem: ${title} — group ${part} of ${parts} (functions in address order, so neighbours tend to belong to the same class)\n\n${notes.join("\n\n")}`;
}

/**
 * The page is written from the condensed sections, plus one line per helper (framework,
 * library or unknown role) so the model knows what the game code relies on.
 */
export function pagePrompt(
  title: string,
  sections: string[],
  helpers: { addr: string; note: Note }[],
): string {
  const brief = helpers
    .map(({ addr, note }) => `- ${addr} ${note.name}: ${note.summary}`)
    .join("\n");
  return `Subsystem: ${title}

Condensed notes on its game functions:

${sections.join("\n\n")}

Helpers they call (framework and utilities; mention only where they matter):
${brief}`;
}
