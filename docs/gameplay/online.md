# Online races

The original has no online play; everything here is ours. The plan: the server runs every race and is its authority, players send only their controls, bots fill the empty seats, and each browser runs its own copy of the race that it corrects to the server's snapshots.

## Today

- **The race without a screen.** `RaceSim` (`packages/game/src/race-sim.ts`) is one race: the track's physics, the seats on the original's grid (humans first, at the back, as the original's pool), the bots' AI, the fixed 60 Hz steps and the race rules. The web app runs its single races through it, and the server runs the same code in Node.
- **The server** (`packages/server`, `pnpm server`, options `--port`, `--seats`, `--laps`, `--class`): one room on a WebSocket (port 5180 by default), reading the extraction on disk (`race-data.ts`). A browser either plays, in a car it chose, or watches.
  - Each race (`room.ts`) is on a random track and route. The players in the room take the first seats, in the order they came, in their own cars (the original's pool: humans first, at the back of the grid); bots in random cars fill the rest.
  - A player who comes during a race watches it and races in the next, unless only bots are racing: then a new race is set up at once.
  - The race starts when every player has loaded it, or after 30 s (a room of watchers: when the first has). The server sends the cars' bodies every third step (20 a second), and sets up the next race 8 s after each finish. With nobody connected the room stops.
  - Each player's controls queue up for their seat, one per step; when the next haven't come, the step reuses the last ones without their presses (`heldControls`). At most 6 wait; older ones are dropped. A player who leaves is driven to the finish by a bot (`RaceSim.takeOver`); the race still counts the seat as human.
- **Playing.** `pnpm web`, then open `http://localhost:5174/#play=localhost:5180&car=mach_6` (any car id). **Watching:** `#watch=localhost:5180`. The browser builds the race the server describes (`net-race.ts`), with its own seat listed first (the page knows the player as the first car; `RaceSim`'s `pool` keeps every car's grid slot and the race's humans). It runs the race itself and corrects it to each new snapshot. A player's browser sends its driver's controls for every step it runs, and drives its own car at once (below).
- **The player's own car** (`prediction.ts`, `OwnCarPrediction`): the browser runs it ahead of the server, since its controls reach the server a moment later. It records the car's body after every step, tagged like that step's controls; each snapshot says which tag the server used last for each human seat (`acks`), so the server's car is compared with the browser's record of the same step. A difference under 1 cm (and 1 cm/s) is left alone; up to 4 m, a quarter of it is closed at each snapshot; beyond, all of it at once. Either way the records after that step move by the same amount, so the next snapshot sees only what's left. Nothing is replayed. The round trip is measured from each tag's sending to the snapshot that used it. In the data test (a 100 ms delay each way, 40 s on Thunderhead), the two copies of the car stayed within 1 mm half the time and 0.73 m 95% of the time, with 2 snaps, both at the start.
- **The other cars** are put where the snapshot has them, carried on by the round trip (at most 0.3 s) at their velocity, so they line up with the player's car, which runs that far ahead. A watching browser has no car of its own: its step count starts at the first snapshot's, and it shows the race about the snapshots' travel time late. Pausing doesn't stop an online race, and the slow motion is off.
- **Messages** (`packages/game/src/net.ts`): JSON for control (`hello` with the protocol's version and, to play, the car; `welcome`; `race` with the setup and the browser's seat; `ready`; `error`) and binary messages:
  - snapshots: the step, then each car's position, rotation, linear and angular velocity as 32-bit floats; 52 bytes a car, about 21 KB/s for 20 cars;
  - controls: 20 bytes a step, about 1.2 KB/s, the step, throttle and steering as floats, the strafe as a byte, the presses and held buttons as bits and bytes. The server keeps them in the human driver's ranges.

## Measured

A 20-car race of bots takes about 2.3 ms a step in Node (Thunderhead short and t03 long, on a desktop CPU): about 14% of one core at 60 steps a second, and roughly 50–130 MB of memory per race.

## Not yet

- The handling's own state of the player's car (wheels, health, boost, respawns, car-fu) is never corrected, only its body; and nothing smooths what the other cars are drawn through between snapshots.
- The other players' controls: their cars coast between snapshots in each browser.
- The lobby: listing, creating and joining races, choosing a car in the menus, ready and start.
- The race state from the server: a browser that joins mid-race (or runs slow) keeps its own lap counts, places and clock, so only the cars' positions are the server's. The handling's own state (wheels, health, boost, respawns) isn't sent either.
- Smaller snapshots (quantized, only what changed), and testing on a real connection with jitter and loss.
- Invites or a password on the race socket, as on the assets; one worker thread per race.
