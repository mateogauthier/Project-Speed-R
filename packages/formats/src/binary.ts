// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/**
 * Random-access byte source. Implemented over a Node file handle in the CLI and over a
 * `Blob`/`File` in the browser, so multi-gigabyte disc images never have to fit in memory.
 */
export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** A `ByteSource` over bytes already in memory. */
export function memorySource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.byteLength,
    async read(offset, length) {
      if (offset < 0 || offset + length > bytes.byteLength) {
        throw new RangeError(`read ${offset}+${length} outside 0..${bytes.byteLength}`);
      }
      return bytes.subarray(offset, offset + length);
    },
  };
}

/** A `ByteSource` over a browser `Blob` (or `File`). */
export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    async read(offset, length) {
      return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
    },
  };
}

/** A view of a byte range inside another source (e.g. one file inside a disc image). */
export function sliceSource(source: ByteSource, start: number, size: number): ByteSource {
  if (start < 0 || start + size > source.size) {
    throw new RangeError(`slice ${start}+${size} outside 0..${source.size}`);
  }
  return {
    size,
    read(offset, length) {
      if (offset < 0 || offset + length > size) {
        throw new RangeError(`read ${offset}+${length} outside 0..${size}`);
      }
      return source.read(start + offset, length);
    },
  };
}

const latin1 = new TextDecoder("latin1");

/** Sequential reader over an in-memory buffer with switchable endianness. */
export class BinaryReader {
  readonly view: DataView;
  pos = 0;
  littleEndian: boolean;

  constructor(
    readonly bytes: Uint8Array,
    littleEndian = true,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.littleEndian = littleEndian;
  }

  get length(): number {
    return this.bytes.byteLength;
  }

  get remaining(): number {
    return this.bytes.byteLength - this.pos;
  }

  private take(n: number): number {
    const at = this.pos;
    if (at + n > this.bytes.byteLength) {
      throw new RangeError(`read of ${n} bytes at ${at} past end (${this.bytes.byteLength})`);
    }
    this.pos = at + n;
    return at;
  }

  skip(n: number): void {
    this.take(n);
  }

  u8(): number {
    return this.view.getUint8(this.take(1));
  }
  i8(): number {
    return this.view.getInt8(this.take(1));
  }
  u16(): number {
    return this.view.getUint16(this.take(2), this.littleEndian);
  }
  i16(): number {
    return this.view.getInt16(this.take(2), this.littleEndian);
  }
  u32(): number {
    return this.view.getUint32(this.take(4), this.littleEndian);
  }
  i32(): number {
    return this.view.getInt32(this.take(4), this.littleEndian);
  }
  f32(): number {
    return this.view.getFloat32(this.take(4), this.littleEndian);
  }

  /** Reads `n` bytes as a view (no copy). */
  bytesView(n: number): Uint8Array {
    const at = this.take(n);
    return this.bytes.subarray(at, at + n);
  }

  /** Reads `n` bytes as Latin-1 text. */
  fixedString(n: number): string {
    return latin1.decode(this.bytesView(n));
  }

  /** Reads Latin-1 text up to (not including) the next `terminator` byte, consuming it. */
  terminatedString(terminator = 0): string {
    const end = this.bytes.indexOf(terminator, this.pos);
    if (end < 0) throw new RangeError(`unterminated string at ${this.pos}`);
    const s = latin1.decode(this.bytes.subarray(this.pos, end));
    this.pos = end + 1;
    return s;
  }

  array<T>(count: number, read: (r: this) => T): T[] {
    const out: T[] = new Array(count);
    for (let i = 0; i < count; i++) out[i] = read(this);
    return out;
  }

  f32Array(count: number): Float32Array {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = this.f32();
    return out;
  }

  u16Array(count: number): Uint16Array {
    const out = new Uint16Array(count);
    for (let i = 0; i < count; i++) out[i] = this.u16();
    return out;
  }
}

/** Decompresses raw DEFLATE data (no zlib/gzip wrapper) using the platform's streams API. */
export async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Compresses data in zlib format (as used inside PNG `IDAT` chunks). */
export async function deflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
