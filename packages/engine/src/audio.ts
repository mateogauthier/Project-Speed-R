// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type { FevCategory, FevSoundDefTemplate } from "@speed-r/formats";
import type { AssetSource } from "./assets.ts";
import {
  categoryVolume,
  eventLayers,
  findEvent,
  layerVolume,
  nextWave,
  normalizedParameter,
  soundGain,
  soundRate,
  type SoundEvent,
} from "./fmod-event.ts";

/** The extracted event file (`sounds/sraudio.json`), as far as playback reads it. */
export interface SoundProject {
  category: FevCategory;
  groups: SoundGroup[];
  events: SoundEvent[];
  templates: FevSoundDefTemplate[];
  soundDefs: {
    name: string;
    template: number;
    waves: ({ kind: "sample"; asset?: string } | { kind: "programmer" })[];
  }[];
}

export interface SoundGroup {
  name: string;
  properties: Record<string, number | string>;
  groups: SoundGroup[];
  /** The group's events, by path. */
  events: string[];
}

export const SOUND_PROJECT = "sounds/sraudio.json";

/** FMOD's mode bit for a 3D event. */
const MODE_3D = 0x10;
/** Seconds a parameter change takes to settle (ours: hides steps between frames). */
const SMOOTHING = 0.03;

/**
 * The game's sound: the original's FMOD Designer events played with WebAudio. One `AudioContext`,
 * a master gain, the listener, and the decoded samples (each asset decoded once).
 */
export class GameAudio {
  readonly context: AudioContext;
  readonly master: GainNode;
  private readonly buffers = new Map<string, Promise<AudioBuffer>>();
  private readonly categoryVolumes = new Map<string, number>();
  /** Per sound definition, the wave played last. */
  private readonly lastWave = new Map<number, number>();
  /** Per event path, how many one-shots are playing. */
  private readonly playing = new Map<string, number>();

  private constructor(
    private readonly assets: AssetSource,
    readonly project: SoundProject,
  ) {
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.master.connect(this.context.destination);
  }

  /** Loads the event file; null when the assets have no sounds (extracted without them). */
  static async load(assets: AssetSource): Promise<GameAudio | null> {
    let project: SoundProject;
    try {
      project = JSON.parse(new TextDecoder().decode(await assets.read(SOUND_PROJECT)));
    } catch {
      return null;
    }
    return new GameAudio(assets, project);
  }

  /** Browsers start audio suspended until the page is used; call from a key or pointer event. */
  resume(): void {
    if (this.context.state === "suspended") void this.context.resume();
  }

  suspend(): void {
    if (this.context.state === "running") void this.context.suspend();
  }

  /** A group by its path below the project (`SR/Music`). */
  group(path: string): SoundGroup | undefined {
    let groups = this.project.groups;
    let found: SoundGroup | undefined;
    for (const name of path.split("/")) {
      found = groups.find((g) => g.name === name);
      if (!found) return undefined;
      groups = found.groups;
    }
    return found;
  }

  /**
   * Overrides a category's volume (FMOD's `EventCategory::setVolume`), for every voice started
   * after it.
   */
  setCategoryVolume(path: string, volume: number): void {
    this.categoryVolumes.set(path, volume);
  }

  /** A category's volume: its own (or the override) times its parents'. */
  categoryVolume(path: string): number {
    return categoryVolume(this.project.category, path, this.categoryVolumes);
  }

  /**
   * Streams a simple or complex event's first sample through a media element (music: decoding
   * whole tracks would take tens of MB each). Plays once; `onEnded` runs at its end.
   */
  async playStream(name: string, onEnded?: () => void): Promise<StreamVoice | null> {
    const event = this.event(name);
    if (!event) return null;
    const soundDef =
      event.kind === "simple" ? event.soundDef : event.layers[0]?.sounds[0]?.soundDef;
    const wave = soundDef === undefined ? undefined : this.project.soundDefs[soundDef]?.waves[0];
    const asset = wave && "asset" in wave ? wave.asset : undefined;
    if (!asset) return null;
    const bytes = await this.assets.read(asset);
    return new StreamVoice(this, event, new Blob([bytes], { type: "audio/ogg" }), onEnded);
  }

  /**
   * The event by its full path (`SR/Sounds/Game/Impact`), by the path the game's code uses,
   * relative to `SR/Sounds` (`Game/Impact`), or by its name (`Car_Engine_002`).
   */
  event(name: string): SoundEvent | undefined {
    return findEvent(this.project.events, name);
  }

  /** Places the listener (world position, forward and up). */
  setListener(
    position: readonly [number, number, number],
    forward: readonly [number, number, number],
    up: readonly [number, number, number],
  ): void {
    const l = this.context.listener;
    const t = this.context.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(position[0], t);
      l.positionY.setValueAtTime(position[1], t);
      l.positionZ.setValueAtTime(position[2], t);
      l.forwardX.setValueAtTime(forward[0], t);
      l.forwardY.setValueAtTime(forward[1], t);
      l.forwardZ.setValueAtTime(forward[2], t);
      l.upX.setValueAtTime(up[0], t);
      l.upY.setValueAtTime(up[1], t);
      l.upZ.setValueAtTime(up[2], t);
    } else {
      l.setPosition(...position);
      l.setOrientation(...forward, ...up);
    }
  }

  /** The decoded sample of a sound definition's wave (its first by default). */
  private sample(soundDef: number, index = 0): Promise<AudioBuffer> | undefined {
    const wave = this.project.soundDefs[soundDef]?.waves[index];
    const asset = wave && "asset" in wave ? wave.asset : undefined;
    return asset ? this.decoded(asset) : undefined;
  }

  /** An extracted sample, decoded once. */
  private decoded(asset: string): Promise<AudioBuffer> {
    let buffer = this.buffers.get(asset);
    if (!buffer) {
      buffer = this.assets.read(asset).then((bytes) => this.context.decodeAudioData(bytes));
      this.buffers.set(asset, buffer);
    }
    return buffer;
  }

  /** Decodes an event's samples ahead of time, so its first playback isn't late. */
  preload(name: string): void {
    const event = this.event(name);
    if (!event) return;
    for (const layer of eventLayers(event)) {
      for (const s of layer.sounds) {
        const waves = this.project.soundDefs[s.soundDef]?.waves.length ?? 0;
        for (let i = 0; i < waves; i++) void this.sample(s.soundDef, i)?.catch(() => {});
      }
    }
  }

  /**
   * Plays a simple event once at a position: the next wave of its sound definition by the
   * template's play mode. Nothing plays when the event already has its most playbacks (ours:
   * FMOD's behaviour 3 isn't decoded).
   */
  async playOnce(name: string, position?: readonly [number, number, number]): Promise<void> {
    const event = this.event(name);
    if (!event || event.kind !== "simple" || event.soundDef === undefined) return;
    const count = this.playing.get(event.path) ?? 0;
    if (count >= Math.max(1, event.maxPlaybacks)) return;
    const def = this.project.soundDefs[event.soundDef];
    if (!def) return;
    const template = this.project.templates[def.template];
    const index = nextWave(
      def.waves.length,
      template?.playMode ?? 0,
      this.lastWave.get(event.soundDef) ?? -1,
    );
    this.lastWave.set(event.soundDef, index);
    this.playing.set(event.path, count + 1);
    try {
      const buffer = await this.sample(event.soundDef, index);
      if (!buffer) return;
      const voice = new EventVoice(this, event, template?.volume ?? 1);
      if (position) voice.setPosition(...position, true);
      await voice.playOnce(buffer);
    } finally {
      this.playing.set(event.path, (this.playing.get(event.path) ?? 1) - 1);
    }
  }

  /**
   * Plays an event whose sound the game picks when it plays it (a programmer sound: FMOD asks the
   * game for the sample, as for `Speech/Speech`), once, with the extracted sample `asset`. Nothing
   * plays when the event already has its most playbacks. Resolves with the sample's length (s),
   * or 0 when nothing played, as soon as it starts.
   */
  async playProgrammer(name: string, asset: string): Promise<number> {
    const event = this.event(name);
    if (!event) return 0;
    const count = this.playing.get(event.path) ?? 0;
    if (count >= Math.max(1, event.maxPlaybacks)) return 0;
    this.playing.set(event.path, count + 1);
    let buffer: AudioBuffer;
    try {
      buffer = await this.decoded(asset);
    } catch {
      this.playing.set(event.path, (this.playing.get(event.path) ?? 1) - 1);
      return 0;
    }
    const def = event.kind === "simple" ? this.project.soundDefs[event.soundDef ?? -1] : undefined;
    const template = def ? this.project.templates[def.template] : undefined;
    void new EventVoice(this, event, template?.volume ?? 1)
      .playOnce(buffer)
      .finally(() => this.playing.set(event.path, (this.playing.get(event.path) ?? 1) - 1));
    return buffer.duration;
  }

  /**
   * Starts an event's looping layers (a simple event loops its sound), fading in over the
   * event's fade-in time. Sounds with more than one wave play their first (ours: enough for the
   * events played so far, whose looping sounds have one each).
   */
  async playLoop(name: string, options: { volume?: number } = {}): Promise<EventVoice | null> {
    const event = this.event(name);
    if (!event) return null;
    const voice = new EventVoice(this, event, options.volume ?? 1);
    const layers = await Promise.all(
      eventLayers(event).map((layer) =>
        Promise.all(layer.sounds.map((s) => this.sample(s.soundDef) ?? Promise.resolve(null))),
      ),
    );
    voice.start(layers);
    return voice;
  }
}

interface LayerNodes {
  parameter: number;
  gain: GainNode;
  sounds: { source: AudioBufferSourceNode; gain: GainNode; index: number }[];
}

/** One playing event: its layers' nodes, its parameters, its position. */
export class EventVoice {
  private readonly output: GainNode;
  /** The event's fade in and out. */
  private readonly fader: GainNode;
  private readonly panner: PannerNode | undefined;
  private readonly values: number[];
  private readonly eventLayers: SoundEvent["layers"];
  private layers: LayerNodes[] = [];
  private stopped = false;

  constructor(
    private readonly audio: GameAudio,
    readonly event: SoundEvent,
    volume: number,
  ) {
    const ctx = audio.context;
    this.output = ctx.createGain();
    this.output.gain.value = event.volume * volume * audio.categoryVolume(event.category);
    this.fader = ctx.createGain();
    this.fader.connect(this.output);
    this.eventLayers = eventLayers(event);
    if (event.mode & MODE_3D) {
      // FMOD's log rolloff: full volume to the minimum distance, then min / distance.
      this.panner = new PannerNode(ctx, {
        panningModel: "equalpower",
        distanceModel: "inverse",
        refDistance: event.minDistance,
        maxDistance: event.maxDistance,
        rolloffFactor: 1,
      });
      this.output.connect(this.panner).connect(audio.master);
    } else {
      this.output.connect(audio.master);
    }
    this.values = event.parameters.map((p) => p.min);
  }

  /** Called by `GameAudio.playOnce`: plays one sample through, then lets go of the nodes. */
  playOnce(buffer: AudioBuffer): Promise<void> {
    const source = this.audio.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.fader);
    return new Promise((done) => {
      source.onended = () => {
        this.stopped = true;
        this.output.disconnect();
        this.panner?.disconnect();
        done();
      };
      source.start();
    });
  }

  /** Called by `GameAudio.playLoop` with each layer's samples. */
  start(samples: (AudioBuffer | null)[][]): void {
    if (this.stopped) return;
    const ctx = this.audio.context;
    const fadeIn = Math.max(0, this.event.fadeIn) / 1000;
    if (fadeIn > 0) {
      this.fader.gain.setValueAtTime(0, ctx.currentTime);
      this.fader.gain.linearRampToValueAtTime(1, ctx.currentTime + fadeIn);
    }
    this.layers = this.eventLayers.map((layer, l) => {
      const gain = ctx.createGain();
      gain.connect(this.fader);
      const sounds = layer.sounds.flatMap((_, index) => {
        const buffer = samples[l]?.[index];
        if (!buffer) return [];
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const g = ctx.createGain();
        source.connect(g).connect(gain);
        // Each loop starts at a random point, so the layers don't all restart in step (ours).
        source.start(0, Math.random() * buffer.duration);
        return [{ source, gain: g, index }];
      });
      return { parameter: layer.parameter, gain, sounds };
    });
    this.apply(true);
  }

  /** Sets a parameter by name, in its own units (the event's range). */
  setParameter(name: string, value: number): void {
    const i = this.event.parameters.findIndex((p) => p.name === name);
    if (i < 0 || this.values[i] === value) return;
    this.values[i] = value;
    this.apply(false);
  }

  /** Moves the event (3D events only); `now` jumps there instead of gliding. */
  setPosition(x: number, y: number, z: number, now = false): void {
    if (!this.panner) return;
    const t = this.audio.context.currentTime;
    const p = this.panner;
    if (now) {
      p.positionX.setValueAtTime(x, t);
      p.positionY.setValueAtTime(y, t);
      p.positionZ.setValueAtTime(z, t);
      return;
    }
    p.positionX.setTargetAtTime(x, t, SMOOTHING);
    p.positionY.setTargetAtTime(y, t, SMOOTHING);
    p.positionZ.setTargetAtTime(z, t, SMOOTHING);
  }

  /**
   * Stops the event: over its fade-out time (FMOD's `stop`), or at once (`immediate`, FMOD's
   * `stop(true)`).
   */
  stop(immediate = true): void {
    if (this.stopped) return;
    this.stopped = true;
    const ctx = this.audio.context;
    const fadeOut = immediate ? 0 : Math.max(0, this.event.fadeOut) / 1000;
    if (fadeOut > 0) {
      this.fader.gain.cancelScheduledValues(ctx.currentTime);
      this.fader.gain.setValueAtTime(this.fader.gain.value, ctx.currentTime);
      this.fader.gain.linearRampToValueAtTime(0, ctx.currentTime + fadeOut);
    }
    const end = ctx.currentTime + fadeOut;
    for (const layer of this.layers) for (const s of layer.sounds) s.source.stop(end);
    setTimeout(
      () => {
        this.output.disconnect();
        this.panner?.disconnect();
      },
      fadeOut * 1000 + 50,
    );
  }

  private apply(now: boolean): void {
    const t = this.audio.context.currentTime;
    const set = (param: AudioParam, value: number) =>
      now ? param.setValueAtTime(value, t) : param.setTargetAtTime(value, t, SMOOTHING);
    this.eventLayers.forEach((layer, l) => {
      const nodes = this.layers[l];
      if (!nodes) return;
      const p = this.event.parameters[layer.parameter];
      const x = p ? normalizedParameter(p, this.values[layer.parameter]!) : 0;
      set(nodes.gain.gain, layerVolume(layer.envelopes, x));
      for (const s of nodes.sounds) {
        const sound = layer.sounds[s.index]!;
        set(s.gain.gain, soundGain(sound, x));
        // A rate of 0 would stall the loop; FMOD's lowest is far below hearing anyway (ours).
        set(s.source.playbackRate, Math.max(0.01, soundRate(sound, x)));
      }
    });
  }
}

/**
 * One streamed event (music): a media element through the event's and its category's volume.
 * Its own gain is the fade, which the caller drives (`fade`).
 */
export class StreamVoice {
  private readonly element: HTMLAudioElement;
  private readonly url: string;
  private readonly fader: GainNode;
  private readonly output: GainNode;
  private stopped = false;

  constructor(
    private readonly audio: GameAudio,
    readonly event: SoundEvent,
    blob: Blob,
    onEnded?: () => void,
  ) {
    const ctx = audio.context;
    this.url = URL.createObjectURL(blob);
    this.element = new Audio(this.url);
    this.element.addEventListener("ended", () => {
      if (!this.stopped) onEnded?.();
    });
    this.fader = ctx.createGain();
    this.output = ctx.createGain();
    this.output.gain.value = event.volume * audio.categoryVolume(event.category);
    ctx.createMediaElementSource(this.element).connect(this.fader).connect(this.output);
    this.output.connect(audio.master);
  }

  /** Starts (or resumes) playback. */
  play(): void {
    if (!this.stopped) void this.element.play().catch(() => {});
  }

  pause(): void {
    this.element.pause();
  }

  /** Sets the fade gain now. */
  fade(value: number): void {
    this.fader.gain.setValueAtTime(value, this.audio.context.currentTime);
  }

  /** Seconds played. */
  get time(): number {
    return this.element.currentTime;
  }

  /**
   * Stops it over the event's fade-out time (FMOD stops an event that way unless told not to),
   * or at once when `immediate`.
   */
  stop(immediate = false): void {
    if (this.stopped) return;
    this.stopped = true;
    const ctx = this.audio.context;
    const fadeOut = immediate ? 0 : Math.max(0, this.event.fadeOut) / 1000;
    this.fader.gain.setTargetAtTime(0, ctx.currentTime, fadeOut / 4 || 0.001);
    setTimeout(
      () => {
        this.element.pause();
        this.output.disconnect();
        URL.revokeObjectURL(this.url);
      },
      fadeOut * 1000 + 50,
    );
  }
}
