# Gameplay (current implementation)

How the prototype's gameplay works today: what it reads from the game data, and which parts are our own approximation. Each page names its code and tests.

| Page                                     | Covers                                                                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [vehicle-physics.md](vehicle-physics.md) | The car: how the original's handling is fitted to our physics, and what is still ours (the stand-ins for the road profiles, respawn details) |
| [race-flow.md](race-flow.md)             | Grid, countdown, laps and timing, wrong way, finish                                                                                          |

The camera is rebuilt from the executable: [../executable/camera.md](../executable/camera.md), implemented in `packages/engine/src/chase-camera.ts`. So is the handling: [../executable/vehicle-handling.md](../executable/vehicle-handling.md), implemented in `packages/game/src/handling/`, with the road edge ([../executable/road-edges.md](../executable/road-edges.md), `handling/edge.ts`) on the road profiles and the track frame ([../executable/track-frame.md](../executable/track-frame.md)).

The rest of the formulas here (race flow) are guesses built on the names of the game's settings, and they don't feel like the original yet. They're being replaced one subsystem at a time with the original's logic, read from the executable ([../executable/](../executable/README.md)); update these pages as that happens.
