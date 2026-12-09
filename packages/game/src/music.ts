// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * The original's race music (`SRMusic`): a playlist of the events in the event file's `Music`
 * group, of which a theme enables a few, played in turn. See docs/executable/audio.md#music.
 * No audio here: `packages/engine/src/audio.ts` plays the tracks.
 */

/** One entry of the playlist: an event of the `Music` group, in the group's order. */
export interface MusicTrack {
  /** The event's name (`Music_001 (generic 1)`, `Thunderhead`). */
  name: string;
  /** The event's `Theme` user property is above 0: a track's own theme. */
  theme: boolean;
}

/**
 * The entries each theme enables, by playlist index (`0x004372c0`); any other name enables entry
 * 0. On the disc, entries 0–6 are the seven generic tracks.
 */
export const THEME_ENTRIES: Readonly<Record<string, readonly number[]>> = {
  Thunderhead: [0, 1, 2],
  Onuris: [3, 4, 5],
  Fuji: [6, 2, 3],
  Aurora: [0, 6, 5],
  "Grand Prix": [5, 1, 2],
  Skorost: [7, 4, 0],
};

/** The theme set when the playlist is built (`0x004376a0`). */
export const DEFAULT_THEME = "Thunderhead";

/** The music category's volume is the music option times this (`0x00436fc0`). */
export const MUSIC_VOLUME_SCALE = 0.5;

/** Seconds a new track takes to fade in (`0x00438320`). */
export const MUSIC_FADE_IN = 2;

/** A new track's volume `t` seconds after it starts: a smoothstep from 0 to 1. */
export function musicFadeIn(t: number): number {
  const x = Math.min(1, Math.max(0, t / MUSIC_FADE_IN));
  return (3 - 2 * x) * x * x;
}

export class MusicPlaylist {
  private readonly enabled: boolean[];
  /**
   * The playlist position, kept from race to race. The original's starting value isn't read;
   * ours starts before the first entry.
   */
  private cursor = -1;

  constructor(readonly tracks: readonly MusicTrack[]) {
    this.enabled = tracks.map(() => true);
    this.setTheme(DEFAULT_THEME);
  }

  /**
   * Enables the theme's entries and its own track (an entry with the theme flag whose name is
   * the theme's), and disables the rest. The race sets the track's name as the theme.
   */
  setTheme(name: string): void {
    this.enabled.fill(false);
    for (const i of THEME_ENTRIES[name] ?? [0]) if (i < this.enabled.length) this.enabled[i] = true;
    this.tracks.forEach((t, i) => {
      if (t.theme && t.name === name) this.enabled[i] = true;
    });
  }

  isEnabled(index: number): boolean {
    return this.enabled[index] ?? false;
  }

  /**
   * The next enabled entry after the cursor, wrapping around (`0x00437ad0`), which becomes the
   * cursor; undefined when none is enabled. The race starts one, and each track's end the next.
   */
  next(): MusicTrack | undefined {
    const n = this.tracks.length;
    for (let k = 0; k < n; k++) {
      this.cursor = (this.cursor + 1) % n;
      if (this.enabled[this.cursor]) return this.tracks[this.cursor];
    }
    return undefined;
  }
}
