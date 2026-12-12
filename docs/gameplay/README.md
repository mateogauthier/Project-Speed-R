# Gameplay (current implementation)

How the prototype's gameplay works today: what it reads from the game data, and which parts are our own approximation. Each page names its code and tests.

| Page                                     | Covers                                                                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [vehicle-physics.md](vehicle-physics.md) | The car: how the original's handling is fitted to our physics, and what is still ours (the stand-ins for the road profiles, respawn details) |
| [race-flow.md](race-flow.md)             | Grid, start lights, laps and timing, standings, wrong way, the end (the original's rules, and what is ours)                                  |
| [ai.md](ai.md)                           | AI opponents: the original's AI on our track sense, what is ours, how it races against the old line follower                                 |
| [menus.md](menus.md)                     | The front end: our home, options and single player screens, and what they keep from the original                                             |
| [hud.md](hud.md)                         | Our race HUD, pause menu and end-of-race screens, and what they keep from the original                                                       |
| [online.md](online.md)                   | Online races: the race server, watching its races, the messages, and what is still missing                                                   |

The camera is rebuilt from the executable: [../executable/camera.md](../executable/camera.md), implemented in `packages/engine/src/chase-camera.ts`. So is the handling: [../executable/vehicle-handling.md](../executable/vehicle-handling.md), implemented in `packages/game/src/handling/`, with the road edge ([../executable/road-edges.md](../executable/road-edges.md), `handling/edge.ts`) on the road profiles and the track frame ([../executable/track-frame.md](../executable/track-frame.md)). So are the race rules: [../executable/race-rules.md](../executable/race-rules.md), implemented in `packages/game/src/circuit.ts` and `race.ts`, and the AI: [../executable/ai.md](../executable/ai.md), implemented in `packages/game/src/ai/`.

The pages here say what is still ours around those rebuilds. Car-fu, boost and health are next ([../executable/](../executable/README.md)); update these pages as the rest is replaced.
