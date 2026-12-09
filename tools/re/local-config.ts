// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Per-machine settings of the RE loop, kept out of git in re-workspace/re-config.json (the model
 * server, a machine-wide thermal guard's level file, where to stream the live log). Environment
 * variables override the file; without either, generic defaults apply. Example:
 *
 *   {
 *     "modelUrl": "http://127.0.0.1:8080/v1/chat/completions",
 *     "model": "my-local-model",
 *     "thermalState": "/path/to/guard/level-file",
 *     "thermalLevels": { "hot": "pause", "too-hot": "stop" },
 *     "liveFile": "live.txt"
 *   }
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface LocalConfig {
  modelUrl?: string;
  model?: string;
  /** A thermal guard's level file: "ok", "pause" or "stop" (or a word mapped by thermalLevels). */
  thermalState?: string;
  /** Extra level words of that guard, each meaning "pause" or "stop". */
  thermalLevels?: Record<string, "pause" | "stop">;
  /** File name, in the loop's log folder, of the live view of the current model call. */
  liveFile?: string;
}

const CONFIG = join(import.meta.dirname, "..", "..", "re-workspace", "re-config.json");

let cached: LocalConfig | undefined;

export function localConfig(): LocalConfig {
  if (cached) return cached;
  cached = existsSync(CONFIG) ? (JSON.parse(readFileSync(CONFIG, "utf8")) as LocalConfig) : {};
  return cached;
}
