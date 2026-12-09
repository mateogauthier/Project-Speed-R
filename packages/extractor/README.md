# @speed-r/extractor

Turns disc images into normalized assets (glTF meshes, PNG/KTX2 textures, JSON tuning data, Opus/OGG audio), using the parsers in `@speed-r/formats`.

- **Now:** a Node CLI that the server operator runs: `dumps/` → `extracted/` (gitignored), plus an asset manifest. If the Wii data archive is present (`extracted/wii-raw/DATA/files/wii_wiics.zip`, or `--wii <path>`), the Wii player car models and matching Wii textures replace the PS2 ones. The sound banks are decoded to `sounds/`, compressed to Opus when `ffmpeg` with libopus is installed (else WAV; `--wav` forces WAV).
- **Later, only if the project goes public:** the same code runs in each player's browser and stores results in OPFS. Keep the core free of Node-only APIs so this stays possible.
