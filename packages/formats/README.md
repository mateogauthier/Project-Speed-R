# @speed-r/formats

Pure parsers for the game's file formats. No DOM or Node APIs, so the same code runs in the browser and in Node.

Planned:

- **ISO9660** disc images (streaming reads, so a 3 GB file never has to fit in memory)
- **Zip** (`DATA/PS2.ZIP`)
- **NIF**: Gamebryo 20.3.0.9 models, textures and animations
- **XDS**: the game's own binary data format
- **TRK**: track piece data
- **FSB**: FMOD Ex sound banks

Format notes live in [docs/formats/](../../docs/formats/).
