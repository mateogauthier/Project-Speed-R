// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Client for the local model that does the bulk reverse-engineering work (an OpenAI-compatible
 * chat endpoint). Text in, text out: the model gets no tools and cannot touch the machine; the
 * loop decides what to do with each reply.
 *
 * `max_tokens` bounds reasoning plus answer, so it also stops runaway reasoning.
 * Every call is logged to <loop>/calls.jsonl, and its full prompt and reply to <loop>/calls/,
 * both inside the gitignored re-workspace/.
 */

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localConfig } from "./local-config.ts";

export interface ModelConfig {
  url: string;
  model: string;
  timeoutMs: number;
  /** Folder for the call log, inside re-workspace/. */
  logDir: string;
}

/** The model server: RE_MODEL_URL / RE_MODEL, else the local config (local-config.ts), else these. */
export const DEFAULT_MODEL: Omit<ModelConfig, "logDir"> = {
  url:
    process.env.RE_MODEL_URL ??
    localConfig().modelUrl ??
    "http://127.0.0.1:8080/v1/chat/completions",
  model: process.env.RE_MODEL ?? localConfig().model ?? "local-model",
  timeoutMs: 15 * 60_000,
};

export interface ModelReply {
  content: string;
  finish: string;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  ms: number;
  callId: string;
}

interface ChatResponse {
  choices?: { finish_reason?: string; message?: { content?: string | null } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
}

/** Rough token estimate for budgeting prompts (decompiled C and English prose ≈ 3.5 chars/token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

/** The file, in the log folder, that shows the current call's reasoning and answer as they stream. */
const LIVE_FILE = localConfig().liveFile ?? "live.txt";

/** One streamed event of the chat endpoint. */
interface StreamChunk {
  choices?: {
    finish_reason?: string | null;
    delta?: { content?: string | null; reasoning_content?: string | null };
  }[];
  usage?: ChatResponse["usage"];
}

export async function ask(
  config: ModelConfig,
  label: string,
  system: string,
  user: string,
  maxTokens: number,
  /** The server defaults to long reasoning; "medium" cut one test call from 11k to 1.4k tokens. */
  reasoningEffort: "low" | "medium" | "high" = "medium",
): Promise<ModelReply> {
  mkdirSync(join(config.logDir, "calls"), { recursive: true });
  const callId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${label.replace(/[^\w.-]/g, "_")}`;
  const started = Date.now();
  const body = {
    model: config.model,
    max_tokens: maxTokens,
    reasoning_effort: reasoningEffort,
    temperature: 0.2,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
  // Streamed, so the reasoning and the answer can be watched live in LIVE_FILE as they come.
  const live = join(config.logDir, LIVE_FILE);
  writeFileSync(live, `\n===== ${new Date().toLocaleTimeString()} ${label} =====\n[reasoning]\n`);
  const res = await fetch(config.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } }),
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if (!res.ok || !res.body) {
    throw new Error(`model HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  let content = "";
  let finish: string | undefined;
  let usage: ChatResponse["usage"];
  let answering = false;
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      const event = JSON.parse(payload) as StreamChunk;
      if (event.usage) usage = event.usage;
      const c = event.choices?.[0];
      if (!c) continue;
      if (c.finish_reason) finish = c.finish_reason;
      const thought = c.delta?.reasoning_content;
      if (thought) appendFileSync(live, thought);
      const said = c.delta?.content;
      if (said) {
        if (!answering) appendFileSync(live, "\n[answer]\n");
        answering = true;
        content += said;
        appendFileSync(live, said);
      }
    }
  }
  appendFileSync(live, `\n[end: ${finish ?? "?"}]\n`);
  const data: ChatResponse = {
    choices: [{ finish_reason: finish, message: { content } }],
    usage,
  };
  const choice = data.choices?.[0];
  const reply: ModelReply = {
    content: choice?.message?.content ?? "",
    finish: choice?.finish_reason ?? "unknown",
    promptTokens: data.usage?.prompt_tokens ?? 0,
    completionTokens: data.usage?.completion_tokens ?? 0,
    reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
    ms: Date.now() - started,
    callId,
  };
  writeFileSync(
    join(config.logDir, "calls", `${callId}.json`),
    JSON.stringify({ request: body, reply }, null, 1),
  );
  const { content: _content, ...meta } = reply;
  appendFileSync(
    join(config.logDir, "calls.jsonl"),
    JSON.stringify({ label, maxTokens, reasoningEffort, ...meta }) + "\n",
  );
  return reply;
}
