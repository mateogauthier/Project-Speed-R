// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Checks the loop makes before every model call, so it can run unattended:
 *   - <loop>/STOP ends the loop; <loop>/PAUSE holds it until the file is removed;
 *   - GPU temperature (nvidia-smi): hold at PAUSE_AT_C until it falls to RESUME_AT_C, stop at
 *     STOP_AT_C;
 *   - any new NVIDIA Xid error in the kernel log since the loop started stops it;
 *   - a machine-wide thermal guard's level file (see guardStatePath) pauses or stops it.
 * Machines without nvidia-smi or journalctl skip those checks.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { localConfig } from "./local-config.ts";

export const PAUSE_AT_C = 83;
export const RESUME_AT_C = 75;
export const STOP_AT_C = 88;

export class StopLoop extends Error {}

/**
 * A machine-wide thermal guard can publish its level in a file ("ok", "pause" or "stop", or
 * words the local config maps to them): RE_THERMAL_STATE, else the local config's
 * `thermalState` (local-config.ts). Such a guard can watch more than this loop does (CPU, disks),
 * so the loop obeys it too. Without one, only the GPU checks below run.
 */
export function guardStatePath(): string | null {
  return process.env.RE_THERMAL_STATE ?? localConfig().thermalState ?? null;
}

export function guardLevel(
  path: string | null,
  words: Record<string, "pause" | "stop"> = localConfig().thermalLevels ?? {},
): "ok" | "pause" | "stop" {
  if (!path || !existsSync(path)) return "ok";
  const level = readFileSync(path, "utf8").trim().toLowerCase();
  if (level === "stop" || words[level] === "stop") return "stop";
  if (level === "pause" || words[level] === "pause") return "pause";
  return "ok";
}

function maxGpuTemperature(): number | null {
  try {
    const out = execFileSync(
      "nvidia-smi",
      ["--query-gpu=temperature.gpu", "--format=csv,noheader,nounits"],
      { encoding: "utf8", timeout: 10_000 },
    );
    const temps = out.split("\n").map(Number).filter(Number.isFinite);
    return temps.length ? Math.max(...temps) : null;
  } catch {
    return null;
  }
}

function xidCountSince(since: Date): number {
  try {
    const out = execFileSync(
      "journalctl",
      [
        "-k",
        "-q",
        "--no-pager",
        "--since",
        since.toISOString().slice(0, 19).replace("T", " "),
        "-g",
        "NVRM: Xid",
      ],
      { encoding: "utf8", timeout: 20_000, env: { ...process.env, TZ: "UTC" } },
    );
    return out.split("\n").filter((l) => l.includes("Xid")).length;
  } catch {
    return 0; // journalctl exits 1 when nothing matches; a machine without it skips the check
  }
}

export interface SafetyLog {
  (message: string): void;
}

/** Waits while paused or hot; throws StopLoop when the loop must end. */
export async function checkpoint(loopDir: string, startedAt: Date, log: SafetyLog): Promise<void> {
  for (;;) {
    if (existsSync(join(loopDir, "STOP"))) throw new StopLoop("STOP file present");
    const xid = xidCountSince(startedAt);
    if (xid > 0) throw new StopLoop(`${xid} NVIDIA Xid error(s) since the loop started`);
    const guard = guardStatePath();
    if (guardLevel(guard) === "stop") throw new StopLoop(`thermal guard says stop (${guard})`);
    const temp = maxGpuTemperature();
    if (temp !== null && temp >= STOP_AT_C) throw new StopLoop(`GPU at ${temp} °C`);
    const paused = existsSync(join(loopDir, "PAUSE"));
    const hot = temp !== null && temp >= PAUSE_AT_C;
    const guardPause = guardLevel(guard) === "pause";
    if (!paused && !hot && !guardPause) return;
    log(
      paused
        ? "paused (PAUSE file)"
        : guardPause
          ? `thermal guard says pause (${guard}), waiting for ok`
          : `GPU at ${temp} °C, waiting for ${RESUME_AT_C} °C`,
    );
    do {
      await sleep(30_000);
      if (existsSync(join(loopDir, "STOP"))) throw new StopLoop("STOP file present");
      const level = guardLevel(guard);
      if (level === "stop") throw new StopLoop(`thermal guard says stop (${guard})`);
      const t = maxGpuTemperature();
      if (t !== null && t >= STOP_AT_C) throw new StopLoop(`GPU at ${t} °C`);
      const cool = t === null || t <= RESUME_AT_C;
      if (!existsSync(join(loopDir, "PAUSE")) && cool && level === "ok") break;
    } while (true);
  }
}
