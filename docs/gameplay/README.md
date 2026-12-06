# Gameplay (current implementation)

How the prototype's gameplay works today: what it reads from the game data, and which parts are our own approximation. Each page names its code and tests.

| Page                                     | Covers                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [vehicle-physics.md](vehicle-physics.md) | Handling: suspension, gravity, driving, steering, air control, road edges and grinding, respawns |
| [race-flow.md](race-flow.md)             | Grid, countdown, laps and timing, wrong way, finish                                              |

The camera is described in [../formats/settings-xml.md](../formats/settings-xml.md) (`cameras.xml`) and implemented in `packages/engine/src/chase-camera.ts`.

Most of the formulas here are guesses built on the names of the game's settings, and they don't feel like the original yet. They're being replaced one subsystem at a time with the original's logic, read from the executable ([../executable/](../executable/README.md)); update these pages as that happens.
