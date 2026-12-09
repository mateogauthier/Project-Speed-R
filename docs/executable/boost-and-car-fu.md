# Boost, health and car-fu

How the original keeps the boost bar and the health, how each car-fu move works in the handling (the shunt, the jack jump, the 180 and 360 spins, the hyperspin, the torpedo), and what happens when a move hits another car. Settings: the bar keys of `vehicle_settings_<car>.xml` (read by `0x004e5210`) and the car-fu keys of the same file (read by `0x004d4a10`, offsets in [vehicle-handling.md](vehicle-handling.md#settings-in-the-car-object)). The inputs that ask for the moves are in [player-input.md](player-input.md) and [ai.md](ai.md#controls). Implemented in `packages/game/src/handling/bars.ts`, `handling/carfu.ts` and `carfu-hits.ts`; see [Implementation](#implementation).

Read statically on 2026-12-07. **Nothing here is confirmed in PCSX2.** Statements are marked **read** (seen in the code or data cited) or **deduced**. Offsets are the car object's (`car`) unless another object is named; `driver = car+0x750`, and the bars are the object at `driver+0x1a4`.

## The bars

### Settings and fields

Read (`0x004e5210`, called by the vehicle settings loader `0x004ba1d0`, so per car). The keys and where they go in the bar object:

| Offset  | Setting                          | Use                                                           |
| ------- | -------------------------------- | ------------------------------------------------------------- |
| `+0x34` | `boostbar_start_level`           | the fill at the start (and after operation 11)                |
| `+0x38` | `boostbar_new_lap_level`         | operation 3 (no caller found)                                 |
| `+0x3c` | `boostbar_max_level`             | the fill's upper limit; the HUD divides by it                 |
| `+0x40` | `boostbar_speed_threshold`       | none found                                                    |
| `+0x44` | `boostbar_speed_increase_effect` | none found (the car's own copy, `car+0x744`, is the used one) |
| `+0x48` | `boostbar_increase`              | none found                                                    |
| `+0x4c` | `boostbar_max_boosts`            | the most boosts in hand (a float)                             |
| `+0x5c` | `boostbar_starting_num_boosts`   | boosts at the start (an integer)                              |
| `+0x50` | `boosts_required_for_hyper_spin` | boosts a hyperspin needs in hand                              |
| `+0x54` | `boosts_required_for_torpedo`    | boosts a torpedo needs in hand                                |
| `+0x68` | `healthbar_start_level`          | the health at the start and after a respawn                   |
| `+0x6c` | `healthbar_new_lap_level`        | operation 3 (no caller found)                                 |
| `+0x70` | `healthbar_max_level`            | the health's upper limit; the HUD divides by it               |
| `+0x74` | `healthbar_increase`             | none found                                                    |
| `+0x78` | `healthbar_boost_to_health`      | life support: health per full bar                             |
| `+0x80` | `strength_damage_multiply`       | every loss of health is multiplied by it                      |
| `+0x84` | `healthbar_respawn_damage`       | operation 0 (no caller found)                                 |
| `+0x88` | `boostbar_max_grinding_damage`   | the bar's cost of grinding (operation 4)                      |
| `+0x8c` | `healthbar_max_obstacle_damage`  | operation 2, the track's obstacles                            |

"None found": no reader of the field turned up in a search of the decompiled code for the bar object's offsets (deduced: unused). The file's `powerbar_*`, `boost_min_power_needed` and `boost_level` keys have no string in the executable: they aren't read. `strength_damage_multiply` is the only bar key whose value differs between cars (deduced from the files: the cars' toughness).

The state: fill `+0x30`, boosts in hand `+0x58`, health `+0x64`, the "bar became a boost" flag `+0x60` (the HUD flashes on it), the low-health flag `+0x61` (the HUD and the car's smoke, `0x004ba7d0`), the infinite-boost cheat flag `+0x90`, the driver `+0x94`. At load: fill, boosts and health take their start values, and the loader runs operation 11.

### Setting the fill and the health

Read.

- **Fill** (`0x004e5130`): kept between 0 and `boostbar_max_level`. The player's `cheat_infinite_boost` keeps it full.
- **Adding to the fill** (`0x004e4e50`): the amount is added (and kept in range); if the fill is now at least 1 and there are fewer boosts than `boostbar_max_boosts`, the boosts go up by one, the fill goes back to 0, `+0x60` is set, and the player racing hears `Game/BoostFull`. A negative amount takes fill away; a boost is never taken back.
- **Health** (`0x004e4f10`): the player's `cheat_unlimited_hp` or `cheat_granite_car` keep it at the maximum. Otherwise the low flag is set below 0.301 (`0x005ebf6c`) and cleared at or above it, then:
  - below −0.3 of the maximum (`0x005eca6c`), the driver's wreck countdown (`driver+0x470`) is set to 0.5 s, the driver gets event 0 (the destruction, below), and the health is 0;
  - otherwise it is kept between 0 and the maximum, and below 0.001 (`0x005ebf1c`) a driver in state 2 (racing) or 3 gets event 0. A driver in state 4 with health left is put back in state 2 (racing).
- **Destruction** (event 0: `0x004b8db0`, jump table `0x005bfc20`, case `0x004b8e14`; read in the disassembly). It puts the driver in **state 4** (`0x004b9630`), which sets `driver+0x46c` to half the wreck's countdown (`+0x470` · 0.5) and clears the controls bit ([player-input.md](player-input.md): only life support is still read). The driver tick (`0x004bce70`) counts `+0x46c` down in state 4 and, when it runs out, sends event 1 (case `0x004b8e64`), which is the wreck itself, state 0 ([jumps-and-respawn.md](jumps-and-respawn.md#wrecks)), whose countdown is a copy of `+0x470`. So a driver out of health waits 0.9 s, then is wrecked for 1.8 s; after a crushing hit, 0.25 s and 0.5 s. Health got back in the meantime (life support; the regain needs state 2) puts it back in state 2, as above. `+0x470` is set back to its default (`+0x474`, 1.8 s from the constructor) only by the race-start reset `0x004be770`: after a crushing hit, every later wreck of that driver in the race, whatever its cause, lasts 0.5 s. The fallout test doesn't run in state 4 (states 2 and 6 only); the off-edge wreck (`0x004da120`, any state but 10 and 11) does.
- **Changing the health** (`0x004e4df0`): nothing in driver states 10 and 11; a loss (negative amount) is multiplied by `strength_damage_multiply`, then the health is set.

### The operations (`0x004e4a50`)

Read. A table of twelve operations (`0x005c2330`); after any of them, the infinite-boost cheat fills the bar and the boosts again.

| #   | Operation                                                                                                                                                                                                                                                                                                               | Caller                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 0   | respawn damage: health − `healthbar_respawn_damage` (× strength), not in states 10 and 11                                                                                                                                                                                                                               | none found                                                                                |
| 1   | health set to 0                                                                                                                                                                                                                                                                                                         | none found                                                                                |
| 2   | obstacle damage: health − `healthbar_max_obstacle_damage` × the argument (× strength)                                                                                                                                                                                                                                   | `0x0045d480` (track obstacles)                                                            |
| 3   | new lap: a fill below `boostbar_new_lap_level` is raised to it, a health below `healthbar_new_lap_level` too                                                                                                                                                                                                            | none found                                                                                |
| 4   | grinding: in state 2, fill − argument × `boostbar_max_grinding_damage`; otherwise nothing (returns 0)                                                                                                                                                                                                                   | `0x004e1350` ([road-edges.md](road-edges.md))                                             |
| 5   | spend a boost: none in hand returns 0, else one less                                                                                                                                                                                                                                                                    | boost, hyperspin and torpedo starts                                                       |
| 6   | spend `boosts_required_for_hyper_spin` boosts, if that many are in hand                                                                                                                                                                                                                                                 | none found                                                                                |
| 7   | spend `boosts_required_for_torpedo` boosts, likewise                                                                                                                                                                                                                                                                    | none found                                                                                |
| 8   | nothing                                                                                                                                                                                                                                                                                                                 |                                                                                           |
| 9   | **life support**: only below the maximum health less 0.01. With a fill above 0.1 (`0x005ebe3c`): health + `healthbar_boost_to_health` × fill, and the fill is emptied. Else with a boost in hand: health + `healthbar_boost_to_health`, one boost less. Else: health + `healthbar_boost_to_health` × fill, fill emptied | `0x004da120` (the life-support press)                                                     |
| 10  | health back to `healthbar_start_level`, low flag cleared                                                                                                                                                                                                                                                                | `0x004bdd00` (the respawn), `0x004b9080`                                                  |
| 11  | reset: health to the argument (or to `healthbar_start_level` when it is 0), fill to `boostbar_start_level`, boosts to `boostbar_starting_num_boosts`                                                                                                                                                                    | the loader, race and mode set-up (`0x004be770`, `0x00475b90`, `0x00478ee0`, `0x004790d0`) |

So the hyperspin and the torpedo **test** their own counts but **spend one boost** (operation 5), and nothing spends a whole count (read: both starts call operation 5).

### What fills and drains them

Read, each in the function cited.

| Source                                                                               | Effect                                                                                                                | Where        |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------ |
| Speed: grounded, not edge-locked, faster than 55, and no cooldown `+0x564`           | fill + `boostbar_speed_increase_effect` (the car's) · dt · min(speed − 55, 10)                                        | `0x004da120` |
| A shunt                                                                              | fill + 0.1                                                                                                            | `0x004ddab0` |
| Landing after a jack jump (not the all-wheels one)                                   | fill + 0.1                                                                                                            | `0x004da120` |
| A car-fu hit given                                                                   | fill + 0.001 · score (twice when driving against the track)                                                           | `0x003e6e70` |
| Hitting an ally (team modes)                                                         | fill − half the fill                                                                                                  | `0x003e6e70` |
| Grinding                                                                             | operation 4                                                                                                           | `0x004e1350` |
| Mode scripts and set pieces (`0x00475820`, `0x00477450`, `0x00479fe0`, `0x0047b640`) | fill + an amount of theirs                                                                                            | not followed |
| Racing (state 2)                                                                     | health + 0.005 per second (`0x005ebfb4`)                                                                              | `0x004da120` |
| An edge lock                                                                         | health − 0.02 per second ([road-edges.md](road-edges.md#while-locked))                                                | `0x004e23f0` |
| Scenery of the "concrete" kind (`0x20000000`)                                        | health − 0.3 · clamp(0.01 · impact speed, 0.1, 1), at most once a tick (it sets `+0x4ab`, which the next tick clears) | `0x00439c10` |
| A car-fu hit taken                                                                   | health − 0.002 · score                                                                                                | `0x003e6e70` |
| Touching another car without a hit                                                   | the car that closed less: health − 0.0005 · closing speed                                                             | `0x004d8410` |
| The respawn                                                                          | operation 10: back to the start level                                                                                 | `0x004bdd00` |

(All losses × `strength_damage_multiply`.) The respawn **restores** the health; the fill and the boosts are kept.

**Life support** (read, `0x004da120`): on the driver's life-support bit (`+0x4b1` bit `0x10`, the L1 press; [player-input.md](player-input.md)), operation 9 runs. For the player, with health below 0.99 (`0x005ebfa4`) and a boost or a fill above 0.01, `Game/HealthRefill` is heard first.

## The car-fu moves

Fields (read): car-fu state `+0x490`, airborne after a jack jump `+0x491`, no landing reward `+0x4ae`, seconds since the last jack jump `+0x4dc`; shunt time `+0x538`, shunt cooldown `+0x53c`, shunt side `+0x49a`; spin `+0x4a4` with its angle `+0x45c`, side `+0x464`, turned angle `+0x460`, time `+0x468` and count `+0x4d8`; hyperspin `+0x4a1` with its time `+0x4d0` and side `+0x4d4`; torpedo `+0x4a3` with its time `+0x44c`, roll side `+0x684`, locked car `+0x448` and last distance `+0x450`; righting `+0x4a6`; seconds since the last car-fu hit `+0x4cc`. Grounded is the usual test ([vehicle-handling.md](vehicle-handling.md#conventions)).

### Where they run

Read (`0x004e23f0`, `0x004da120`). In the handling update ([vehicle-handling.md](vehicle-handling.md#the-handling-update-0x004e23f0)):

1. A car with the righting flag gets the roll spring (below), before anything else.
2. After curvature following: in a torpedo, only the torpedo's forces (no gravity, nothing else).
3. Otherwise the spin's torque, gravity, the jack jump, and the backslide roll.
4. Then, **unless the car-fu state is on**, the driving forces (step 9 of the update). Inside them, in the slide branch, a hyperspin replaces the three slide yaw torques with its own, and a spin skips them; the shunt (and the side kick after it, [road-edges.md](road-edges.md#side-kick-0x004ddab0)) is skipped during a spin.

In the state update, in order: after the guided-jump start, the landing check and the car-fu state's end; after the hit state, the roof timer and the righting's end; then, near the end, the hyperspin start (`0x004d7f20`), the torpedo start (`0x004d8000`), the spin start (`0x004d8390`), and only then the boost requests (`0x004d9ed0`), which are skipped during a torpedo, a spin or a hyperspin.

### Car-fu state and landing

Read (`0x004da120`).

- A jack jump sets the car-fu state and zeroes `+0x4dc`. While it is on, the airborne flag is set; it switches off once `+0x4dc` passes 0.1 s (`0x005ebe3c`). So **for 0.1 s after a jack jump the car has no driving forces**: no suspension, traction, friction, boost thrust.
- With the airborne flag and the car-fu state off: if the car is grounded, or has contacts this tick, or is in a torpedo, the flag is cleared and, unless the jump was the all-wheels one, the bar gets 0.1.
- The car-fu state and the torpedo also end an edge lock ([road-edges.md](road-edges.md#release)).

### Shunt (`0x004ddab0`)

Read. On the normal driving path, not during a spin.

- **Start**: outside the car-fu state, grounded, the driver's shunt `+0x49c` ≠ 0, faster than 10, cooldown run out. The bar gets 0.1; the cooldown is `carfu_shunt_duration` + 0.5; the push lasts `carfu_shunt_duration`; the side is left when the request is +1. A roll torque of ±33 · roll inertia about the car's length starts it (towards the side); `Game/Shunt_001` is played at the car.
- **Push**, while its time runs: a force of `carfu_strafe_force` · m (the setting is scaled by `magical_scale`) along normalise(car up × track direction), the track's left, negated for a right shunt; applied only when grounded. Every tick of it ends an edge lock.
- The cooldown counts down every tick.

Deduced: a sideways dash of `carfu_strafe_force` · `carfu_shunt_duration` in speed, less what the side friction takes back. A shunt alone does no damage: the damage comes from the hit it scores if the cars touch while its cooldown runs ([Hits](#hits)).

### Jack jump (`0x004de370`)

Read. Runs every tick after gravity; the command is the driver's `+0x450` (1 front, 2 back, 3 left, 4 right, 5 all).

1. **Usable wheels**: at the road's edge (in the strip or locked) with the car's up within 0.9 (cos, `0x005ebf94`) of the track's, all four; otherwise a wheel on the ground whose road normal is within 0.8 (`0x005ebf60`) of the car's up.
2. Nothing happens during a shunt's push, within 1 s of the last jack jump, or without a command. Outside the strip, the car must be grounded on this tick and the last.
3. The kick `A` = `carfu_jumpjack_acc`, then by command (each needs all its wheels usable):
   - **all** (wheels 0–3): `A` halved, and its landing earns nothing;
   - **front** (wheels 0, 1): with a car at the near sensor (`+0x908`, a sphere sensor of category `0x40`; its place on the car isn't read) that isn't in the zone, a **tail toss** hit on it (score 200, [Hits](#hits)), and `A` × 0.2 (`0x005ebe90`). Otherwise, while sliding with the velocity within 0.8 of straight backwards (velocity · forward / speed < −0.8, `0x005ebfbc`), `A` × 1.5, the backslide roll for 1 s (`+0x56c`: a roll torque of −`carfu_jackjump_backslide_roll` · roll inertia about the car's length each tick), and the first wheel's kick is multiplied by 0 (only the front-right wheel kicks). Otherwise the car ahead (`+0x43c`) within √50 becomes a homing target (below);
   - **back** (wheels 2, 3): the same homing target test;
   - **left** (wheels 0, 2): also a force of 380 · m along the car's right; homing target: the nearest car on the right (`+0x440`);
   - **right** (wheels 1, 3): 380 · m along the car's left; homing target: the nearest car on the left (`+0x444`).
4. With any wheel kicked: the car-fu state, `+0x4dc` = 0, `Game/JumpJack_001`; each kicked wheel gets a force of m · `A` / dt along the car's up, at (x · 0.75, −`wheel_offset_h`, z · 0.85) in the car's axes, with x = ±`wheel_offset_w` and z = ±`wheel_offset_l` (each times `magical_scale` again; `0x005ebfc0` is the 0.85).

Deduced: one tick of m · A / dt is a speed change of A per wheel kicked, so two wheels lift the car by about 2A and turn it about the axis between them; the side jumps also throw it sideways. The "turning while grinding" remembered from the original fits the side and end jumps at the edge, where all four wheels count as usable.

**Homing** (read in part): the target (`+0x438`) with flag `+0x4a2` and two values of 100 (`+0x454`, `+0x458`). `0x004dd630` pushes the car at 100 · m towards the target's position led by its velocity, while the closing speed is under 100 and the target within 100, but it runs only in a hyperspin (inside the slide branch). `0x004dcab0` acts in the air after a jack jump when the car is 1 or more above the track and the target is grounded: within 10 across, a force towards it (its arguments are in vector registers the decompiler loses; not worked out).

### Spins: 180 and 360 (`0x004d8390`, `0x004d8300`, `0x004df140`)

Read.

- **Start** (`0x004d8390`, every tick in the state update): no spin running, speed at least `slide_min_speed`. The driver's 360 field `+0x4ac` ≠ 0 gives a turn of 2π (`0x005ebf8c`) to its side; else the 180 field `+0x4a4` ≠ 0 gives π (`0x005ebf50`). The car slides, any shunt push stops, the count is 1.
- **Turn** (`0x004df140`, every tick): the time and the turned angle (dt · yaw rate) grow. While |yaw rate| < `quickspin_max_speed` · (angle / 2π), a yaw torque of `quickspin_acc` · side · yaw inertia.
- **End**: after 0.2 s once turned through the angle, or after 1 s anyway. Then, with the spin button held (`+0x4a8`), above `slide_min_speed` and fewer than two spins, another 180 spin starts (`0x004d8300`) whose side is the **press** field `+0x4a4`, which is 0 unless the button was pressed again on that tick (so a held chain turns only by what it already has, deduced). Otherwise the count is cleared and the yaw rate is cut: a torque of −`quickspin_damping` · yaw rate / dt · yaw inertia (a share `quickspin_damping` of it in one tick).

The human player asks only for the 180 spin ([player-input.md](player-input.md)); the 360 is the AI's.

### Hyperspin (`0x004d7f20`, `0x004e0910`)

Read.

- **Start**: the driver's hyperspin field `+0x4a0` ≠ 0 (the AI), or a spin running and the boost bit (`+0x4b1` bit `0x08`, the boost press) set; and at least `boosts_required_for_hyper_spin` boosts in hand. One boost is spent (operation 5). The spin ends (count 0), the hyperspin starts with 3 s, the car slides, its side is the AI's value or the spin's side, the driver's strafe is zeroed, and the boost is restarted at the same level: the level is lowered by one and the boost start (`0x004d85a0`) raises it again, which gives the 0.2 s opening kick of 20 · m and the second body's heavier mass, then the boost's time is set to 3 s. In the zone (level 4) too: the start's zone branch (zone count, `+0x4b0`/`+0x4b4`, no kick) needs the hyperspin flag `+0x4a1` clear, and it is already set here, so the level comes back to 4 through the other branch, with the kick.
- **Each tick**, in the slide branch (the state update keeps the car sliding while it lasts): the time runs down, and at 0 the hyperspin (and the homing flag) ends. In its last `hyperspin_slow_down_time` seconds, when grounded, a yaw torque of `hyperspin_damping` · yaw rate · yaw inertia (the setting is negative: a brake). Before that, while |yaw rate| < `hyperspin_max_speed`, `hyperspin_acceleration` · side · yaw inertia.

So for the player a hyperspin is a spin with a boost press: it costs a boost, spins the car for 3 s, and renews the boost's kick.

### Torpedo (`0x004d8000`, `0x004dcd20`, `0x004e0860`)

Read.

- **Start** (state update): no torpedo yet, the driver's bit `0x40` of `+0x4b1` (the player's boost press in any state; for the AI its channel 5, [ai.md](ai.md#controls)), not grounded, rolling faster than 6 rad/s about the car's forward axis (angular velocity · forward), the airborne-after-a-jack-jump flag, and at least `boosts_required_for_torpedo` boosts. Then: the car ahead (`+0x43c`) becomes the locked target if closer than 50 (`car+0x688`, set to 50 by the settings loader), the last distance is set to the largest float, one boost is spent (operation 5), the roll side is the sign of the roll, the **vertical speed is zeroed** (the world's y), and a push of 10 · m along the nose is added.
- **Flight** (`0x004dcd20`), instead of every other force (step 2 above):
  - after 2 s it ends and the car gets the righting flag;
  - without a locked car, a car ahead within 50 is locked now;
  - the aim: towards the locked car, or along the track's direction when there is none or it is further than 50 (then the distance is the last one);
  - if the distance has grown and is under 10 (it has passed its target), it ends with the righting flag;
  - otherwise the car is **turned to point along the aim** (its up kept as close to the old one as possible), its angular velocity is cut to the part along the aim (the roll), and the distance is stored;
  - while more than 0.5 s from the aim (distance / speed along it > 0.5): a height spring of m · ((4 − height) − 0.4 · climb) · 2 / 0.16 along the track's up (height above the track point, climb = velocity · track up; `0x005ebf18`, `0x005ebfb8`);
  - the speed across the track is removed in one tick (along track up × aim, not normalised);
  - along the aim: faster than the boost's speed limit + 10, a force that sets the speed to 120 along the aim in one tick; otherwise 100 · m.
- **Roll** (`0x004e0860`): after 1.5 s the roll spring (below) rights it; before, while the roll rate is under `torpedo_spin_max_speed`, a roll torque of `torpedo_spin_acc` · roll inertia in the roll's own direction.
- Any car-fu hit involving the car ends the torpedo, with the righting flag.

Deduced: the torpedo is the move after a side jack jump: the jump throws the car into a roll, and a boost press in the air turns the roll into a straight, rolling flight 4 above the track that homes on the car ahead and hits it. It costs a boost.

### Righting and the roll spring (`0x004dd3e0`)

Read.

- The righting flag is set by the end of a torpedo, by a hit ending one, and by lying on the roof: the roof contact flag (`+0x4a7`, [road-edges.md](road-edges.md)) runs a timer (`+0x47c`) by dt while the driver holds the roll (`+0x4b1` bit `0x20`), else by 100 · dt; past 0.5 s the flag is set. It is cleared once the car's up is within 0.95 (`0x005ebfa0`) of the track's.
- While it is set the suspension is skipped, and the roll spring runs: k = 1500 with the roll held, else 500; the angle a = asin(left · track up), or π · sign(a) − a when the car is upside down; a roll torque about the car's length of a · k − 2 · √(k / roll inertia) · (angular velocity · forward). The damping term has the sign of a push, not of a brake, because the roll rate is measured about the forward axis and the torque given about the backward one (read; deduced that it is a slip, it only adds a little roll).
- The cheats `cheat_microcars` and `cheat_upsize` turn the spring off.

### Driving backwards (`+0x4ad`)

Read (`0x004da120`). Grounded, no spin and no shunt cooldown: set when forward · track direction < −0.95, cleared otherwise. A hit given while it is set scores double.

## Hits

### The contact (`0x00439d80`)

Read. For each contact between two cars' shapes (from the contact callback, [vehicle-handling.md](vehicle-handling.md#contacts-0x0043ae70)), with n the contact normal and the drivers' velocities (`driver+0x6c`; deduced: the cars' velocities at the tick's start):

1. vA = velocity A · n, vB = −velocity B · n; closing = vA + vB; the shares sA = clamp(vA / closing, 0, 1) and sB = clamp(vB / closing, 0, 1).
2. The hit chooser (`0x003e6200`) with |closing| and sA. If it finds no hit, the car with the smaller share is **knocked** (`0x004d8410`): health − 0.0005 · |closing| (`0x005ebf90`), and for the player, above a closing speed of 1, two effects (`0x004c3800`, `0x0044a8b0`; deduced: camera shake and rumble).
3. Sparks for both; for two racing drivers who aren't allies, the attacker (the larger share) with its "last contact" timer (`+0x920`) at 0.5 s or more gets points: min(3 · share · closing, 150), ×3 in the zone, rounded down to a multiple of 50. The points go to the race stats (`+0x30`).
4. Both cars keep the contact (`+0x90c`…`+0x920`).

### The chooser (`0x003e6200`)

Read. Two passes: A as the attacker of B with share sA, then B of A with 1 − sA. A pass runs only when the victim's driver is in state 2 or 4 and the victim isn't in the zone (boost level 4: **a car in the zone can't be hit**). It asks each of eight scorers (table `0x00577af0`) for a score and keeps the highest (the first on a tie). Every scorer needs both cars **ready**: more than 0.5 s since their last hit (`+0x4cc`) and racing (`0x004d3c00`).

| Scorer       | Move (debug name) | Condition on the attacker                                                           | Score            |
| ------------ | ----------------- | ----------------------------------------------------------------------------------- | ---------------- |
| `0x003e76a0` | Torpedo (7)       | in a torpedo                                                                        | 250              |
| `0x003e7490` | HyperSpinned (3)  | in a hyperspin                                                                      | 250              |
| `0x003e73f0` | Shunted (0)       | shunt cooldown running                                                              | 150              |
| `0x003e7200` | BoostBashed (4)   | share > 0.5, closing > 10, boosting, less than 1 s since the boost began (`+0x534`) | 2 · closing + 50 |
| `0x003e75e0` | RoundHouse (5)    | spinning, angle > π (the 360)                                                       | 200              |
| `0x003e7520` | SpinAttack (6)    | spinning, angle < 2π (the 180)                                                      | 200              |
| `0x003e7300` | SmackedDown (1)   | airborne after a jack jump and not grounded                                         | 250              |
| `0x003e7730` | HardHit (9)       | closing > 50, and faster than the victim (`driver+0x78`)                            | 2 · closing + 50 |

The two passes' best scores are compared: the higher one is the hit; on a tie, none. An attacker in the zone scores three times as much. The tail toss (2, TailTossed, score 200) isn't scored: the front jack jump makes it directly.

### The hit (`0x003e6e70` and the move's method)

Read. Every hit:

- the victim's health − 0.002 · score (`0x005ebf88`); with the player's `cheat_overkill`, − 3 more (a sure wreck);
- between non-allies: the attacker's fill + 0.001 · score, the score doubled first if the attacker is driving backwards (or the pair are rivals); the score goes to the attacker's points. Between allies: the attacker loses half its fill and up to 500 points;
- both cars (`0x004d8d90`): the "since last hit" timer to 0, the homing flag cleared, a torpedo ended (righting); the attacker's and the victim's flags `+0x484`/`+0x485` (the AI's mercy timer, [ai.md](ai.md)); camera shake and rumble for a player victim; and, in a one-player race, the slow motion for a player's first hit (`+0x49f`, `slowmo_duration`).

Then the victim's reaction, by move:

| Move                                                      | Stun (`0x004d8930`) | Spin kick (`0x004dca10`) | Throw (`0x004d7eb0`) |
| --------------------------------------------------------- | ------------------- | ------------------------ | -------------------- |
| Shunt, hard hit                                           | yes                 |                          |                      |
| Smack down, boost bash, round house, spin attack, torpedo | yes                 | yes                      |                      |
| Hyperspin                                                 |                     | yes                      | yes                  |
| Tail toss                                                 |                     |                          | yes                  |

- **Stun** (`0x004d8930`): the hit state (`+0x486`, [road-edges.md](road-edges.md#flags)) for 1 s (the player) or 3 s (others), during which the car is braked by min(speed, 20) · m and has no other driving forces; the boost level drops to 0; the speed-up records are cleared; a car in the strip or locked is unlocked and its edges disarmed.
- **Spin kick** (`0x004dca10`): the victim slides, with a yaw torque of 25 · yaw inertia in the direction it already turns.
- **Throw** (`0x004d7eb0`): an edge lock ends with its cooldown, and a force of 800 · m · `magical_scale` along the car's up at half the box length behind the centre: the tail is thrown up.
- The hyperspin's hit also clears the attacker's homing flag.

A car wrecked within 5 s of being hit (`0x004d3cf0`) gives its attacker 500 points (1000 for a rival): a takedown.

## Implementation

`packages/game/src/handling/bars.ts` is the bar object's operations on the handling's state (`boostFill`, `boosts`, `health`, `lowHealth`): `fillBoostBar`, `spendBoost`, `setHealth`, `changeHealth`, `lifeSupport`, `resetHealth`. `handling/carfu.ts` is the moves: `carfuStateUpdate`, `carfuStarts` (hyperspin, torpedo, spins), `quickspin`, `hyperspinForces`, `shunt`, `jackJump`, `backslideRoll`, `rollSpring` and `torpedoForces`, called from `Handling` where the original calls them. The inputs come in `HandlingInput.carfu` (`player.ts` for the player, `ai/sense.ts` from the AI's channels), and the cars the moves aim at in `Handling.targets` (set by `Vehicle`). `carfu-hits.ts` is the contact, the chooser and the hits (`carContact`, `applyHit`, `tailToss`); `Vehicle` finds the car-to-car contacts after each step, applies the victims' pushes, and wrecks a driver whose health runs out (`Recovery` cause `"health"`, 0.5 s when crushed). `apps/web` shows the bar's fill and the health as two bars.

Ours, not the original's:

| What                                                            | Ours                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Roof righting                                                   | Off (`ROOF_RIGHTING`). Our contacts above the capsules also come from walls and ceilings beside an upright car (on all four wheels near 12.3 km of t03's long layout), and righting turns the suspension off: with it on, cars were left stuck in two of the 18 two-car races, which finish without it. The recovery's roof rule still puts a car on its roof back. |
| The righting's up                                               | The road normal under the wheels (`+0x280`, kept in the air) instead of the track's up: between 8.1 and 8.6 km of t05's medium layout the two differ by 41° to 90° (measured), and the spring rolled cars onto their sides.                                                                                                                                         |
| The car ahead (`+0x43c`)                                        | The nearest car ahead by lap distance, not the one a place ahead in the standings; the near sensor (`+0x908`) is the nearest car within a car's length.                                                                                                                                                                                                             |
| Landing                                                         | The airborne flag ends when grounded (our road contacts count as grounded) or in a torpedo; contacts with other things don't end it.                                                                                                                                                                                                                                |
| Resting contacts                                                | A contact with no closing speed scores nothing (the original divides by it).                                                                                                                                                                                                                                                                                        |
| Pushes on a victim                                              | Applied as impulses after the physics step, so they act on the next one (the original adds them during the collision, before its step).                                                                                                                                                                                                                             |
| Destroyed driver (state 4)                                      | Built as read (`Recovery.destroy`, `revive`), with three choices of ours: the AI's controls are cut too, as the human's; a wrecked driver isn't destroyed again (our wrecked cars take no hits, so its health doesn't change); the respawn keeps a crushing hit's 0.5 s and only the grid placement restores 1.8 s.                                                 |
| Points, sounds, rumble, camera shake, slow motion, mode scripts | Not modelled. Driver states 3, 10 and 11, allies and rivals, and the cheats aren't modelled either.                                                                                                                                                                                                                                                                 |
| Homing                                                          | Not implemented (half of it isn't worked out).                                                                                                                                                                                                                                                                                                                      |
| Speed-up pads, obstacles, concrete scenery                      | Not implemented: operation 2 has no caller here, and touching concrete scenery costs no health.                                                                                                                                                                                                                                                                     |

The AI's car-fu channels are passed to the handling, and the alliance behaviour asks for car-fu with a human near ([ai.md](ai.md#alliance-allies-rivals-car-fu-player-attraction)). Tests: `packages/game/test/carfu.test.ts` (the bars, the moves and the hits on the handling alone) and `vehicle.test.ts` (two cars meeting in the Rapier world: a knock, and a hard hit).

## Review notes

The local model's draft for this subsystem (`carfu.md` in the loop) described mostly other code: the speed-up squares, a track-attached object's look-ahead and the component framework. Its table of the bar settings had the right offsets for most keys, but the health is at `+0x64` (not `+0x100`), `boostbar_max_grinding_damage` is the bar's cost of grinding (not health damage), `healthbar_boost_to_health` is life support's rate (not an overflow share), and "operation 11" is the reset. It took the road-edge grinding for car-fu.

## Open questions

- All of it in PCSX2: a memory watch on the bar object and the car-fu fields while pressing each button.
- The near sensor's place on the car (`0x004d44e0`, category `0x40`), and the homing force of `0x004dcab0`.
- The callers of operations 0, 1, 3, 6 and 7 (maybe through the Lua bindings), and the mode scripts that fill the bar.
- Whether the AI's controls are cut in driver state 4 as the human's are (the AI's own reader of the controls bit isn't traced).
- The jack jump's wheel positions use `magical_scale` twice, as read; check the kick's arm in the emulator.
- Concrete scenery's damage (`0x00439c10`) sets the car's `+0x4ab`, the same flag the off-road wreck timer of `0x004da120` counts; whether scraping a concrete wall for 0.4 s wrecks the car in the original, and so whether to build the damage together with that flag, is unchecked.

## Slow motion

Read (`0x004d8d40`, `0x004d8d90`, `0x004d89c0`). A car-fu hit on the player's car (the driver's human bit, `+0x4b0`, in one game mode: `+0x3c` of the mode object = 1) sets a countdown (`+0x568`) to `slowmo_duration` (2.5 s on the Mach 6) and a flag (`+0x49f`). While it runs, the game's time scale (`0x00142bb0`) is 1 − r · 0.25 in the last second (r the seconds left), 1 − ((duration − r) / ramp) · 0.25 just after the start, and 0.25 between; at 0 it is set back to 1. The ramp-in's length is a global constant not in the export. The cheats `cheat_slowmo` and `cheat_faster` halve or raise it by half.

In the port: `packages/game/src/slowmo.ts` (ramp-in 1 s, ours) and the web loop, which scales the simulation's time while the countdown runs on real time.
