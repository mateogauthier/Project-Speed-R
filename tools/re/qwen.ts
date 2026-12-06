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

export interface ModelConfig {
  url: string;
  model: string;
  timeoutMs: number;
  /** Folder for the call log, inside re-workspace/. */
  logDir: string;
}

export const DEFAULT_MODEL: Omit<ModelConfig, "logDir"> = {
  url: process.env.RE_MODEL_URL ?? "http://127.0.0.1:8080/v1/chat/completions",
  model: process.env.RE_MODEL ?? "qwen3.8-27b",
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
  const res = await fetch(config.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if (!res.ok) throw new Error(`model HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as ChatResponse;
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
