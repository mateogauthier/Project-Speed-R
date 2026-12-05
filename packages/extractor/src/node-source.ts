// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { open, type FileHandle } from "node:fs/promises";
import type { ByteSource } from "@speed-r/formats";

/** A `ByteSource` over a file on disk. Call `close()` when done. */
export async function fileSource(path: string): Promise<ByteSource & { close(): Promise<void> }> {
  const handle: FileHandle = await open(path, "r");
  const { size } = await handle.stat();
  return {
    size,
    async read(offset, length) {
      const buffer = new Uint8Array(length);
      let done = 0;
      while (done < length) {
        const { bytesRead } = await handle.read(buffer, done, length - done, offset + done);
        if (bytesRead === 0) throw new RangeError(`unexpected end of ${path} at ${offset + done}`);
        done += bytesRead;
      }
      return buffer;
    },
    close: () => handle.close(),
  };
}
