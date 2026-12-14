# Audio

How the original plays its sound through FMOD Ex: which events the car code starts and what it feeds them. The data side (the sample banks and the event file) is in [../formats/fsb.md](../formats/fsb.md).

**Status:** the engine sound and the race music are read and implemented (`packages/game/src/engine-sound.ts` and `music.ts` for the rules, `packages/engine/src/audio.ts` and `fmod-event.ts` to play them with WebAudio). The skid, scrape and impact sounds and the race and car sounds (boost, shunt, jack jump, speed-up, health refill, lap and finish) are read and implemented too (`packages/game/src/car-sounds.ts`). The zone song is read and implemented too ([Music](#music)). The music's slow-motion dip, the menu music and speech aren't read yet. Nothing here is checked in PCSX2 yet.

## FMOD calls

The game calls FMOD Ex's event API through small wrappers that look up the object's method table and record each result in a global (`0x005ee3f4`) passed to an error logger (`0x003da8c0`); a failure is logged and otherwise ignored. The wrappers used by the car's sounds, identified by their table slot and how they're used:

| Wrapper                                                           | Call                                       |
| ----------------------------------------------------------------- | ------------------------------------------ |
| `0x00549800`                                                      | `Event::start`                             |
| `0x005497b0`                                                      | `Event::stop(immediate)`                   |
| `0x00549750`                                                      | `Event::getParameter(name)`                |
| `0x005495c0`                                                      | `Event::setVolume`                         |
| `0x00549570`                                                      | `Event::getVolume`                         |
| `0x00561780`                                                      | `EventParameter::getRange(min, max)`       |
| `0x00561730`                                                      | `EventParameter::setValue`                 |
| method `+0x28` of the event system (global `0x005edd08`, `+0x34`) | `EventSystem::getEvent(path)`, with mode 2 |

## Engine sound

Read (`0x004bd820` sets it up, `0x004bd420` updates it).

**Setup** (`0x004bd820`, called when the car's sounds are created, from `0x004b8820` and `0x004bed10`):

- The event is `Game/Car_Engine_002b` for a car with a **human** driver and `Game/Car_Engine_002` otherwise. The choice is the bit `0x40` of the car's byte `+0x4b0`, set by `0x004b8d70` from the driver setup (`0x004d1e20`), which sets it only for an `SRHumanDriver`.
- For the AI's event only, the volume is read and written back multiplied by **0.7** (`0x005ebf40`). The human's keeps its designed volume.
- The event's parameters `load` and `rpm` are fetched. `load` is set **once to the top of its range** and never changed again, so it has no effect (in the event file it also drives no envelope). For `rpm`, only the top of its range is kept (car `+0x178`); its handle is at `+0x170`.

**Update** (`0x004bd420`, called every frame from the car's update `0x004bce70`):

    rpm parameter = clamp(0.8 × range top × engine rpm / engine_max_rpm, 0, 0.95)

The engine rpm and `engine_max_rpm` are the engine object's (`car+0x8b4`, `+0x0c` and `+0x38`; see [vehicle-handling.md](vehicle-handling.md#engine-and-gears)). Both events' `rpm` runs 0 to 1, so the sound reaches 0.8 at the engine's maximum and is capped at 0.95 (`0x005ebf60` = 0.8, `0x005ebfa0` = 0.95). Gear changes and the rev loss in neutral are heard because they move the engine rpm.

- A human's car writes `rpm` on every call.
- Any other car writes it only when a per-car flag is set (byte `+0x4b2`, bit 0) and a counter at `+0x15c` is a multiple of 4, so on one frame in four. What sets the flag isn't read; the impact sound and the skid and scrape sounds also need it. Ours takes it as set.
- The parameter is also set to 0 when the driver's state goes to 0 (`0x004b9630`), and on the reset paths `0x004bd9c0` and `0x004be770`.

**What the events hold** (from the event file): both crossfade three loops (`modengine_on_low`, `_mid`, `_high`) along `rpm`, each with autopitch, under one volume curve, then add layers of their own with their own volume curves over `rpm`: `002b` (human) adds `Grumble_001` and `Rocket2`; `002` (AI) adds `Engine Loop 1` as well. Both are 3D with a minimum distance of 30 and logarithmic rolloff, in the category `effects/game`, and have no fades.

## Skid and scrape sounds

Read (`0x004bd420`, after the engine) and implemented (`SurfaceSounds` in `car-sounds.ts`). Only for a human's car:

- **Skid** (`Game/Skid_001`, handle at `+0x164`): started while the car is sliding (`car+0x48e`) at a boost level other than 4 (`car+0x41c`), if the per-car flag above is set and it isn't already playing. When that ends it's stopped: with its fade if the car is grounded (body contact `+0x4aa`, edge lock `+0x48b` or a wheel on the ground `+0x7a4`…`+0x7a7`), at once if not.
- **Scrape** (`Game/Scrape_001`, handle at `+0x168`): started while the roof touches something (`car+0x4a7`) or the car is in the grind strip (`car+0x48a`), faster than 20, under the same flag. It's stopped the same way as the skid.
- Last, the function sets a global switch (`0x003d9bd0` on `0x005ed484`) from a lookup on the road at the car (`0x00465120`); what it switches isn't read.

In the event file the skid is a simple event (one sample, 3D, fading in over 250 ms and out over 500 ms) and the scrape a complex one with one loop and a parameter `param00` that the code never sets; both loop until stopped (deduced: the code starts each once and stops it later).

## Impact sounds

Read and implemented (`ImpactSounds` in `car-sounds.ts`). Three places play `Game/Impact`, which picks one of seven crash samples at random without repeating the last (its sound definition's play mode 2):

- **Concrete** (`0x00439c10`, from the contact callback `0x0043ae70` for scenery of the concrete kind, `0x20000000`): severity = clamp(0.01 × |car velocity · contact normal|, 0.1, 1) (`gp−0x7ec8` = 0.01, `gp−0x7f34` = 0.1). The same severity sets the concrete damage ([boost-and-car-fu.md](boost-and-car-fu.md)). The sound plays at the contact point if the per-car flag is set, the severity is above **0.2** (`gp−0x7ee0`), so faster than 20 into the wall, and the shared wait is above **0.15** (`gp−0x7dfc`).
- **Between cars** (`0x00439d80`, for each contact between two cars, after the car-fu hits): at the contact point if both cars have the per-car flag, neither has bit 1 of `+0x4b0` set (not read what it is), and the shared wait is above **0.2**. There's no threshold on the hit's strength.
- **Edge impact** (`0x004dd830`, [road-edges.md](road-edges.md#edge-impact-0x004dd830-and-the-speed-bleed)): when the sideways speed is above `edge_impact_min_impact_vel`, with the per-car flag and the driver faster than 20, at the car. It doesn't use the wait.

**The shared wait** is one global (`gp−0x61a4`) for every car: the contact step (`0x0043a390`) adds each step's time to it, and each concrete or car impact sound sets it to 0.04 − 0.08 × a random fraction (`gp−0x7df4`, `gp−0x7df8`). So impacts come at most about one every 0.11 to 0.24 s however many cars touch.

Ours: the car's position stands in for the concrete contact point, and halfway between the two cars for the car contact point; bit 1 of `+0x4b0` isn't checked; when the event already has its most playbacks (7) a new impact is dropped (FMOD's behaviour for that, 3, isn't decoded). The concrete damage itself isn't implemented yet.

## Race and car sounds

Read and implemented (`carEventSounds` and `RaceSounds` in `car-sounds.ts`; the handling marks the events in `HandlingState.sounds`). "At the car" means a 3D event at the car's position (`0x004541e0`); "2D" means started without a position (`0x00454290`), and those events are 2D in the event file.

| Event                  | When                                                                                                                                         | Cars                  | Where      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ---------- |
| `Game/Boost_001`…`004` | the boost level rises (`0x004d85a0`, the boost start; `0x004d82a0`, a raise); the number is the new level, at least 1 (`0x004b8cd0`)         | human, per-car flag   | at the car |
| `Game/BoostFull`       | the bar's fill becomes a boost (`0x004e4e50`)                                                                                                | human, driver state 2 | 2D         |
| `Game/Shunt_001`       | a shunt starts (`0x004ddab0`)                                                                                                                | any                   | at the car |
| `Game/JumpJack_001`    | a jack jump kicks the car (`0x004de370` → `0x004b8c70`)                                                                                      | any, per-car flag     | at the car |
| `Game/Speedup_Square`  | a source (a speed-up pad, or a whole turn in a jump) first gives the car its speed-up, moving with a speed² of at least 0.1 (`0x004d8710`)   | any, per-car flag     | at the car |
| `Game/Impact_Pillar`   | the car breaks a track obstacle (`0x0045d480`, [track-loading.md](track-loading.md#obstacles))                                               | any                   | at the car |
| `Game/HealthRefill`    | a life-support press with health below 0.99 (`0x005ebfa4`) and a boost in hand or a fill above 0.01 (`0x004da120`), tested before the refill | human                 | 2D         |
| `Game/LapRecord`       | a lap that's the driver's best in this race, the first counted lap included (`0x004e5ab0`)                                                   | human                 | 2D         |
| `Game/FinalLapBell`    | the crossing that starts the final lap (`0x004e5ab0`)                                                                                        | human                 | 2D         |
| `Game/FinishRace`      | the driver enters state 6, finished (`0x004b9630`)                                                                                           | human                 | 2D         |

`Game/Explosion_001` is played at a wrecked car when the world's explosion goes off (`0x004ca2a0`, at most one every 1.5 s; [car-effects.md](car-effects.md#the-explosion)). Not played by ours: `Game/boost_loop` and `Game/Health_Low_Warning` are named by no code or script, so the game doesn't use them.

Ours: a speed-up pad's sound plays when a touch starts (the original keeps a list of sources, each giving one speed-up at a time, which ours doesn't); the boost burst follows the level going up over a step, so a hyperspin's restart of the boost at the same level (lowered by one and raised again) plays nothing; the jump's speed-up isn't implemented.

## Music

Read (`SRMusic`, a single object at `0x005edb80`; `0x004376a0` builds its playlist, `0x004372c0` sets a theme, `0x00437ad0` plays the next track, `0x00438320` runs each frame, `0x00436fc0` sets the volume).

**The playlist** is the events of the event file's `Music` group, in the group's order, through the group's event count and its events by index (`0x004376a0`). On the disc that's 13: the seven generic tracks `Music_001 (generic 1)`…`Music_007 (generic 7)`, then the six track themes `Thunderhead`, `Onuris`, `Fuji`, `Grand Prix`, `Aurora`, `Skorost` (the `Zone` subgroup isn't in it). Each entry keeps its index, its name, an enabled flag, and whether the event's `Theme` user property is above 0 (read as event property `0x2b`, deduced to be the first user property). Once built, the theme is set to `Thunderhead`.

**A theme** (`0x004372c0`) disables every entry, then enables three by index, and then every theme entry whose name is the theme's:

| Theme         | Entries enabled |
| ------------- | --------------- |
| `Thunderhead` | 0, 1, 2         |
| `Onuris`      | 3, 4, 5         |
| `Fuji`        | 6, 2, 3         |
| `Aurora`      | 0, 6, 5         |
| `Grand Prix`  | 5, 1, 2         |
| `Skorost`     | 7, 4, 0         |
| anything else | 0               |

With the disc's order, entry 7 is the `Thunderhead` theme, so a Skorost race can also play Thunderhead's track. The race start (`0x0040bc90`) sets the theme to a name it looks up from the race's track (table `0x005edea0`); the same lookup builds `Glory Theme/%s` (`0x00432df0`), whose events are named after the tracks, so the theme is the **track's name** (deduced from that).

**Playing** (`0x00437ad0`, called at the start of the race from `0x0040b730`, `0x0040dc50` and `0x00414cd0`): the playlist position moves to the next enabled entry, wrapping around (at most one lap), and that event is fetched without blocking and started. A callback (`0x00438020`) marks the track as finished on FMOD's callback type 2, and the frame update then plays the next one the same way. The position belongs to the music object, so it carries over from race to race. Its starting value isn't read.

**Fade-in** (`0x00438320`): a new track's volume follows a smoothstep, 3x² − 2x³ with x = time / 2 s, from 0 (`0x005ec7e4`) to 1 (`0x005ec7e8`), and is set to exactly 1 from 2 s on. Its zone branch has a fade-out the other way (from `0x005ec7dc` = 1 to `0x005ec7e0` = 0), but its length is the constant 0 and it runs only while the timer is below 0, so it never does.

**The zone song** (`0x00438070`, `0x00438320`, read). When a human's boost starts the zone (`0x004d85a0`) in a race with one local player, and the music isn't held (`+0x4e`), the music manager is asked for it (`+0x49`), its state set to 1 and its timer (`+0x3c`) to 0. On its next update the race track is paused at once, and the `Zone` group's event with the index of the track playing (`+0x80`) is fetched; the `Zone` group lists the same 13 tracks in the same order, each a zone version (complex events with a 1 s fade-in and a 0.5 s fade-out). It starts once loaded. When it stops by itself, or 15 s after the request, it is stopped at once, the race track is unpaused and fades in again over 2 s from that moment. In the port: `ZoneMusic` and `zoneSongName` in `packages/game/src/music.ts`, played by `apps/web/src/main.ts` (each browser has one player, so online races count; the zone song's own fade-in is applied by us, as FMOD would).

**Volume** (`0x00436fc0`): the music option is clamped to 0–1 and the music category's volume set to **half** of it (it's saved to the profile as `Music_Volume`). The profile also keeps `Sound_Volume` and `Speech_Volume`, set through the Lua functions `AUSetSoundVolume` and `AUSetSpeechVolume`; which categories those two set isn't read. Ours: the `effects` and `speech` categories, overridden like the music's.

Ours: the position starts before the first entry, so a race's first track is its theme's first entry; the music option is ours from the audio options (`sound-settings.ts` in web, saved in the browser rather than a profile); tracks are streamed through a media element and fade out over the event's fade-out time (0.5 s) when the race ends.

## Speech

What's known from the data, not the executable: the project has one speech event, `Speech/Speech` (category `speech`, 2D, at most two playing), whose sound definition has a single programmer wave, so the game hands FMOD the sample when it plays it. Each line's text in `ui/language/speech_strings_*` and its recording in the speech bank share a name: the driver's code, the event and the number, with the text's underscores and zero padding and the sample's capitals left out (`SP_OTSPLAY_03`, `SPOTsPlay3.wav`). Every line of the events ours uses has its recording.

Ours (`packages/game/src/speech.ts`, `GameAudio.playProgrammer`): a line plays its recording through that event, and its text shows for as long as it's spoken. When the lines are said is ours too, apart from the overtaking lines' 20 s of race time ([race-rules.md](race-rules.md)); the speech manager isn't read.

## Not the engine's update

`0x003c07c0`, which a first automated summary took for the live engine update, belongs to the **replay** player: it drains a replay's queued car states (it logs `replay dead time`) and restarts the sounds when playback starts. The live path is `0x004bd420` above.

## Playing an event

How ours plays a complex event from the event file (`fmod-event.ts`). This is FMOD Designer's meaning of the stored fields as far as we know it, not read from the linked FMOD code:

- Each sound covers a region of its layer's parameter (`start`, `length`), outside of which it's silent, and ramps up and down linearly over its crossfade widths at the two ends. Its gain is its volume times that ramp.
- A layer's volume is its volume envelopes' value at the parameter, linear between points (the stored curve kinds aren't decoded).
- With autopitch, the playback rate is linear in the parameter: `autopitchAtMin` at its minimum, 1 at `autopitchReference`.
- The event's volume is its own volume times its category's and its parents' (`master` → `effects` → `game`).
- 3D events use WebAudio's inverse distance model from the event's minimum to its maximum distance, which matches FMOD's logarithmic rolloff (full volume up to the minimum, then minimum / distance).

Ours: the loops start at random points so the layers don't restart together, parameter changes settle over 30 ms, and envelopes of other kinds (20, which holds values near 0.5 on the engine's layers) aren't applied. Doppler isn't applied.

## Open questions

- What sets the per-car flag `+0x4b2` bit 0 (the AI's engine updates, impacts, skid and scrape all need it), and what bit 1 of `+0x4b0` is (it silences car-to-car impacts).
- The envelope kinds other than volume (20, 21) and the curve kinds; check against the linked FMOD code.
- The music playlist's starting position; the slow-motion dip in the music (`0x004d89c0`, unchecked: down to 0.25).
- The speech manager (which line, when, the allies' and rivals' lines) and the menu sounds: not read yet.
