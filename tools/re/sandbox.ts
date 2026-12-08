// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Runs commands on model-written code inside a bubblewrap sandbox: no network, the system
 * read-only, the home folder hidden, and only a throwaway copy of the repository writable. The
 * extracted game data is visible read-only so data tests run. Linux only (bwrap).
 *
 * The copy lives in re-workspace/sandbox/<name>; reviewed changes are carried over by hand.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface SandboxResult {
  status: number;
  output: string;
  timedOut: boolean;
}

/** Makes (or remakes) a copy of the repository's tracked files and node_modules. */
export function makeScratch(root: string, workspace: string, name: string): string {
  const dir = join(workspace, "sandbox", name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // Tracked files only (no data, no workspace), then the installed dependencies.
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root })
    .toString("utf8")
    .split("\0")
    .filter(Boolean);
  const tar = spawnSync("sh", ["-c", `tar -cf - --null -T - | tar -xf - -C "${dir}"`], {
    cwd: root,
    input: files.join("\0") + "\0",
  });
  if (tar.status !== 0) throw new Error(`copying the repository failed: ${tar.stderr.toString()}`);
  for (const nm of execFileSync("find", [".", "-name", "node_modules", "-prune", "-type", "d"], {
    cwd: root,
  })
    .toString("utf8")
    .split("\n")
    .filter(Boolean)) {
    execFileSync("cp", ["-a", "--reflink=auto", join(root, nm), join(dir, nm, "..")]);
  }
  // Inside the sandbox only real paths exist (re-workspace may be a symlink into a hidden folder).
  return realpathSync(dir);
}

/** Runs a command in the sandbox with the scratch copy as the working directory. */
export function runInSandbox(
  scratch: string,
  dataDir: string,
  command: string[],
  timeoutMs = 300_000,
): SandboxResult {
  const home = homedir();
  const args = [
    "--ro-bind",
    "/",
    "/",
    "--tmpfs",
    home,
    "--bind",
    scratch,
    scratch,
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--setenv",
    "HOME",
    "/tmp",
    "--setenv",
    "CI",
    "1",
    "--chdir",
    scratch,
  ];
  if (existsSync(dataDir)) {
    const real = realpathSync(dataDir);
    args.push("--ro-bind", real, join(scratch, "extracted"));
  }
  const res = spawnSync("bwrap", [...args, ...command], {
    timeout: timeoutMs,
    encoding: "utf8",
    maxBuffer: 64 << 20,
  });
  return {
    status: res.status ?? -1,
    output: `${res.stdout ?? ""}${res.stderr ?? ""}`,
    timedOut:
      res.error?.name === "Error" && (res.error as NodeJS.ErrnoException).code === "ETIMEDOUT",
  };
}
