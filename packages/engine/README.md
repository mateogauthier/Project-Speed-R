# @speed-r/engine

Engine code that isn't specific to Speed Racer.

- `AssetSource`, the only way the game and tools load extracted assets. `HttpAssetSource` reads them from the operator's server. A `LocalAssetSource` (browser storage) can be added if the project goes public.
- `InputManager`: keyboard and gamepads (standard mapping) mapped to actions, with press edges, controller-family detection and rebinding. Bindings are plain JSON, so they can be saved.
- `glyphLabel`: button prompts in each controller family's conventions (text for now; CC0 icons later).
- `ChaseCamera`: follow camera driven by a `cameras.xml` entry.
- `applyBlendModes`: applies blend modes glTF can't express (additive glows), recorded by the extractor in material extras.
- **Planned:** audio (WebAudio) and renderer helpers.
