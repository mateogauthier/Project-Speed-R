# @speed-r/extractor

Turns disc images into normalized assets (glTF meshes, PNG/KTX2 textures, JSON tuning data, Opus/OGG audio), using the parsers in `@speed-r/formats`.

- **Now:** a Node CLI that the server operator runs: `dumps/` → `extracted/` (gitignored), plus an asset manifest.
- **Later, only if the project goes public:** the same code runs in each player's browser and stores results in OPFS. Keep the core free of Node-only APIs so this stays possible.
