# Stadium screens (`jumbotrn`)

How the original fills the big screens in the track scenery (for example the screens hanging in Aurora's dome). Read statically from the PS2 executable (not yet confirmed in PCSX2). Implemented in `packages/engine/src/jumbotron.ts` (`Jumbotron`), used by the web app.

**In short:** the screens show a live, low-resolution piece of the game's own screen. The scenery file gives them a plain white texture named `jumbotrn`, and the game swaps it for a small texture that it refills with a rectangle copied from the frame every frame. The rectangle moves to a random place every 2 to 6 seconds.

## The texture in the data

The scenery's screen meshes use a texture whose file name is `jumbotrn` (in Aurora's `t04gaur.nif`: one solid white 256 × 256 image). Drawn as stored, the screens are white boxes.

## Functions

| Address      | What it does                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------- |
| `0x004ff740` | Level load. After the files and the scene are set up, it creates the screen object (below) and keeps it on the level |
| `0x00430960` | Screen object: makes a 64 × 32 texture that can be drawn into, and swaps it into the scene                           |
| `0x00430b20` | Walks the scene; on every texturing property whose base texture's file name is `jumbotrn` puts the new texture       |
| `0x00430810` | Per-frame update: the hold timer and the place on the screen                                                         |
| `0x004306f0` | Render callback: copies the rectangle of the frame into the texture                                                  |
| `0x00430930` | Registers the render callback with the renderer at the race's start (`0x004fec60`)                                   |
| `0x00430900` | The same registration at the level's teardown (`0x004fea90`)                                                         |
| `0x00430800` | A second per-frame call from the level's update; empty in the PS2 build                                              |

## Size

The level load passes a half-size of **256 × 128** screen pixels, or **128 × 64** when the game has two or more viewports (split screen). The texture itself is always **64 × 32**.

## The name match (`0x00430b20`)

For each object of the scene (recursively), the texturing property's base texture is taken if it's a source texture with a file name. The name is cut to what lies between the last folder separator and the first dot, and compared with `jumbotrn`. On a match, the property's base texture becomes the screen texture.

Ours matches the glTF texture's name the same way, case ignored.

## The place (`0x00430810`)

The object keeps a hold timer (starting at 0) and a place (x, y) on the screen. Each frame the timer goes down by the frame's time. When it reaches 0 or less:

- the timer restarts at a random value from **2 to 6 s** (2 + 4 · a random fraction);
- x becomes a random whole number below the frame buffer's width, and y one below its height.

## The copy (`0x004306f0`)

When the renderer runs the callback, it copies a rectangle of the current frame buffer into the texture:

- size: twice the half-size, so 512 × 256 (256 × 128 in split screen);
- origin: the place, clamped so the rectangle stays on the screen: x between 0 and width − 512, y between 0 and (height rounded down to even) − 256;
- the copy scales the rectangle down to the texture's 64 × 32.

## Ours

- The rectangle is measured on the PS2's screen, so ours scales it by the canvas height over 448 (the PS2's usual frame height; ours, not read).
- The web app copies after drawing each frame, so the screens show the previous frame's picture. The original's callback order against the scene's drawing isn't read.
- The copy goes through a full-size grab and is then drawn into a 64 × 32 target, which gives the same blur.
