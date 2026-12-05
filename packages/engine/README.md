# @speed-r/engine

Engine code that isn't specific to Speed Racer.

- **Now:** `AssetSource`, the only way the game and tools load extracted assets. `HttpAssetSource` reads them from the operator's server. A `LocalAssetSource` (browser storage) can be added if the project goes public.
- **Planned:** renderer (Three.js), physics (Rapier), input (keyboard + Gamepad API, controller detection, button glyphs, rebinding) and audio (WebAudio).
