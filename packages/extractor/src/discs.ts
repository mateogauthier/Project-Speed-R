// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/**
 * Disc images the project is developed against. Hashes identify a dump without revealing any
 * content (like Redump's database); other revisions or bad dumps can fail in confusing ways.
 */
export interface KnownDisc {
  platform: "ps2" | "wii";
  title: string;
  serial: string;
  /** Hashes of the uncompressed image (for Wii: the ISO Dolphin reconstructs from RVZ). */
  size?: number;
  crc32: string;
  sha1: string;
}

export const KNOWN_DISCS: readonly KnownDisc[] = [
  {
    platform: "ps2",
    title: "Speed Racer (USA) (En,Fr,Es,Pt)",
    serial: "SLUS_218.12",
    size: 2_877_095_936,
    crc32: "738e48ca",
    sha1: "67b79c35e7419dd028527b4e355139ee93958fa0",
  },
  {
    platform: "wii",
    title: "Speed Racer - The Videogame (USA) (En,Fr,Es,Pt)",
    serial: "R3PEWR",
    crc32: "ef4fbaf0",
    sha1: "21e8c30201c222636478b72842359e6097d00685",
  },
];

/** The known PS2 disc, if `size` matches it. */
export function knownPs2DiscBySize(size: number): KnownDisc | undefined {
  return KNOWN_DISCS.find((d) => d.platform === "ps2" && d.size === size);
}
