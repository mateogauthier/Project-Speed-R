// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { spawn, spawnSync } from "node:child_process";
import type { SoundEncoder } from "./audio.ts";

/** Whether an `ffmpeg` with the libopus encoder is on the PATH. */
export function hasFfmpegOpus(command = "ffmpeg"): boolean {
  const r = spawnSync(command, ["-hide_banner", "-encoders"], { encoding: "utf8" });
  return r.status === 0 && /\blibopus\b/.test(r.stdout);
}

/** A sound encoder that pipes each WAV through ffmpeg into Ogg Opus. */
export function ffmpegOpusEncoder(command = "ffmpeg"): SoundEncoder {
  return (wav, info) =>
    new Promise((resolve, reject) => {
      const p = spawn(
        command,
        ["-hide_banner", "-loglevel", "error", "-f", "wav", "-i", "pipe:0"]
          .concat(["-c:a", "libopus", "-b:a", String(info.bitrate), "-vbr", "on"])
          .concat(info.bank === "speech" ? ["-application", "voip"] : [])
          .concat(["-f", "ogg", "pipe:1"]),
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      p.stdout.on("data", (b: Buffer) => out.push(b));
      p.stderr.on("data", (b: Buffer) => err.push(b));
      p.on("error", reject);
      p.on("close", (code) => {
        if (code === 0) resolve({ ext: "opus", data: new Uint8Array(Buffer.concat(out)) });
        else reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(err).toString().trim()}`));
      });
      p.stdin.on("error", () => {}); // ffmpeg may close its input early on failure; reported above
      p.stdin.end(wav);
    });
}
