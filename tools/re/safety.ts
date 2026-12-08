// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Checks the loop makes before every model call, so it can run unattended:
 *   - <loop>/STOP ends the loop; <loop>/PAUSE holds it until the file is removed;
 *   - GPU temperature (nvidia-smi, or the amdgpu "edge" sensor): hold at PAUSE_AT_C until it falls to RESUME_AT_C, stop at
 *     STOP_AT_C;
 *   - any new NVIDIA Xid error in the kernel log since the loop started stops it;
 *   - a machine-wide thermal guard's level file (see guardStatePath) pauses or stops it.
 * Machines without either GPU sensor, or without journalctl, skip those checks.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const PAUSE_AT_C = 83;
export const RESUME_AT_C = 75;
export const STOP_AT_C = 88;

export class StopLoop extends Error {}

/**
 * A machine-wide thermal guard can publish its level in a file ("ok", "pausa"/"pause",
 * "freno"/"stop"): RE_THERMAL_STATE, or by default the tower's guard at
 * $XDG_STATE_HOME/ia-local/termico/estado when that exists. It watches more than this loop does
 * (CPU, NVMe, the GPUs' T.Limit margin), so the loop obeys it too.
 */
export function guardStatePath(): string | null {
  if (process.env.RE_THERMAL_STATE) return process.env.RE_THERMAL_STATE;
  const state = process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state");
  const path = join(state, "ia-local", "termico", "estado");
  return existsSync(path) ? path : null;
}

export function guardLevel(path: string | null): "ok" | "pause" | "stop" {
  if (!path || !existsSync(path)) return "ok";
  const level = readFileSync(path, "utf8").trim().toLowerCase();
  if (level === "freno" || level === "stop") return "stop";
  if (level === "pausa" || level === "pause") return "pause";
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
    return amdGpuTemperature();
  }
}

/**
 * AMD cards (amdgpu): the "edge" sensor, the one comparable to nvidia-smi's GPU temperature (the
 * "junction" hotspot runs 10–20 °C higher and has its own, higher limit).
 */
function amdGpuTemperature(): number | null {
  const temps: number[] = [];
  try {
    for (const card of readdirSync("/sys/class/drm").filter((c) => /^card\d+$/.test(c))) {
      const hwmonDir = `/sys/class/drm/${card}/device/hwmon`;
      if (!existsSync(hwmonDir)) continue;
      for (const hwmon of readdirSync(hwmonDir)) {
        const dir = `${hwmonDir}/${hwmon}`;
        for (const label of readdirSync(dir).filter((f) => /^temp\d+_label$/.test(f))) {
          if (readFileSync(`${dir}/${label}`, "utf8").trim() !== "edge") continue;
          const milli = Number(readFileSync(`${dir}/${label.replace("_label", "_input")}`, "utf8"));
          if (Number.isFinite(milli)) temps.push(milli / 1000);
        }
      }
    }
  } catch {
    return null;
  }
  return temps.length ? Math.max(...temps) : null;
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
