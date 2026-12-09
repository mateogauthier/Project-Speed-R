# @speed-r/engine

Engine code that isn't specific to Speed Racer.

- `AssetSource`, the only way the game and tools load extracted assets. `HttpAssetSource` reads them from the operator's server. A `LocalAssetSource` (browser storage) can be added if the project goes public.
- `InputManager`: keyboard and gamepads (standard mapping) mapped to actions, with held sets, press edges, controller-family detection and rebinding. The actions and the gamepad defaults are the original's PS2 action map, with its stick dead zones (a quarter of the travel on the left stick, half on the right, not rescaled). An action is held above a tenth of its travel, and on pads without the standard mapping (wheels) the default bindings use only axis 0 (both ours); see [docs/executable/player-input.md](../../docs/executable/player-input.md). Bindings are plain JSON, so they can be saved; `mergeBindings` lays saved ones over the defaults.
- `glyphLabel` and `pairLabel`: button prompts in each controller family's conventions (text for now; CC0 icons later).
- `ChaseCamera`: follow camera driven by a `cameras.xml` entry.
- `applyMaterialExtras`: applies material features glTF can't express, recorded by the extractor in material extras: additive glows, decal depth offset and sphere-mapped reflections (optionally masked by a gloss map).
- `GameAudio`: the original's FMOD Designer events (`sounds/sraudio.json`) played with WebAudio: looping complex events (`playLoop`, an `EventVoice` per event, with its parameters and 3D position), one-shots (`playOnce`, the next wave by the template's play mode), streamed events for music (`playStream`, a `StreamVoice` through a media element), the events' fade times, category volumes and the listener. `fmod-event.ts` holds the pure math: a layer's volume envelopes, a sound's region and crossfades, and autopitch at a parameter value; see [docs/executable/audio.md](../../docs/executable/audio.md#playing-an-event).
- **Planned:** speech; renderer helpers.
