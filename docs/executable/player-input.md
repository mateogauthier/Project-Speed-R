# Player input

How the original turns the PS2 pad into the driver's inputs: the pad layer (dead zones and scale), the action map (which button does what) and the human driver's per-tick update (`SRHumanDriver`, `0x0042cf40`), which writes the same driver fields the AI's arbitrator writes ([ai.md](ai.md#controls)) and the handling reads ([vehicle-handling.md](vehicle-handling.md#conventions)). Implemented in `packages/engine/src/input.ts` (devices, bindings, dead zones) and `packages/game/src/player.ts` (the driver update); see [Implementation](#implementation).

Read statically on 2026-12-07. **Nothing here is confirmed in PCSX2.** Statements are marked **read** (seen in the code or data cited) or **deduced**.

Objects: `driver = car+0x750` (the per-car race object, as in [race-rules.md](race-rules.md)); the human driver object is a separate `SRHumanDriver` that points at it (`+0x08`) and holds its controller number (`+0x18`).

## The pad layer

Read (`0x00157340`, the PS2 controller's per-frame read; set-up `0x00155f90`, `0x003d61d0`).

- Every input of a controller is a record of three numbers: the **value** now, the value on the previous frame, and a **threshold**. Each frame the previous value is copied first, then the new values are written.
- A PS2 controller has 20 inputs, numbered as libpad numbers the buttons: 0 select, 1 L3, 2 R3, 3 start, 4 up, 5 right, 6 down, 7 left, 8 L2, 9 R2, 10 L1, 11 R1, 12 triangle, 13 circle, 14 cross, 15 square, then the sticks 16 right X, 17 right Y, 18 left X, 19 left Y (read: the enum's strings `MAB_PS2_*` are in this order, and the table at `0x00585290` maps libpad's 32 bits onto these inputs).
- The **full scale** is 4000 (the controller manager's `+0x20`, set from a configuration block in `0x003d61d0`; the manager's own default is 1000).
- A **button** reads 4000 when down and 0 when up.
- A **stick axis** reads 4000 · (raw / 255) · 2 − 4000, so −4000 to about +4000 with up and left negative. A value smaller in size than the input's threshold becomes 0. Above it the value is kept as it is: **the dead zone isn't rescaled**, so a stick jumps from 0 to the threshold's value.
- The pressure bits (libpad bits 20–31) map onto the same button inputs (right, left, up, down, triangle, circle, cross, square, L1, R1, L2, R2), so when the pad reports pressures a button's value is its pressure on the 0–4000 scale (read: the table; deduced: whether pressure mode is switched on isn't traced, `0x00510980`).
- **Thresholds**: every input starts with the manager's default threshold, 1000 (`+0x24`, from the same configuration block). Then, for each controller, the 16 buttons are set to 1 and the right stick's two axes to 2000 (`0x003d61d0`, through the controller's method at vtable `+0x80`, which stores the threshold; read from the instructions at `0x001543a0`). So:

| Input              | Threshold | As a fraction of full travel |
| ------------------ | --------- | ---------------------------- |
| Buttons            | 1         | any press or pressure        |
| Left stick X and Y | 1000      | 1/4                          |
| Right stick X, Y   | 2000      | 1/2                          |

- Two tests are used on these records (read, in `0x0042cf40`): **held** = |value| > threshold (the sign is ignored), and **pressed** = held now and |previous| ≤ threshold. A third reading takes two inputs, divides each by the full scale and keeps the larger in size (`0x00430690`), with its sign.

Two controllers are created (the configuration block's first word, 2). The game's options don't change the thresholds (no other caller of the `+0x80` method was found; deduced).

## The action map

Read. The game reads inputs by **action**, not by button: `0x001537d0` takes a controller number and an action number and returns that action's input record, or a shared empty record when the action is unbound. The actions are numbered in the order of the name table at `0x00577950` (66 names, ending with `SR_ACTIONS_MAX`); the ones the driver uses:

| #      | Action                         | PS2 default   |
| ------ | ------------------------------ | ------------- |
| 0, 1   | `SR_ACCEL`, `SR_ACCEL_ALT`     | R2            |
| 2, 3   | `SR_JACKDIR_FWD` (and `_ALT`)  | right stick Y |
| 4, 5   | `SR_JACKDIR_BCK`               | right stick Y |
| 6, 7   | `SR_JACKDIR_LFT`               | right stick X |
| 8, 9   | `SR_JACKDIR_RGT`               | right stick X |
| 10, 11 | `SR_BRAKE`, `SR_BRAKE_ALT`     | R1            |
| 12, 13 | `SR_STEER_ANALOG` (and `_ALT`) | left stick X  |
| 14     | `SR_STEER_LEFT_DIG`            | d-pad left    |
| 15     | `SR_STEER_RIGHT_DIG`           | d-pad right   |
| 16     | `SR_STRAFE_LEFT`               | square        |
| 17     | `SR_STRAFE_RIGHT`              | circle        |
| 18     | `SR_SPIN`                      | cross         |
| 19, 20 | `SR_HAND_BRAKE` (and `_ALT`)   | triangle      |
| 21, 22 | `SR_BOOST` (and `_ALT`)        | L2            |
| 23     | `SR_SLIDE`                     | (unbound)     |
| 24     | `SR_LIFESUPPORT`               | L1            |
| 25     | `SR_ROLLVEHICLE`               | left stick X  |
| 26, 27 | `SR_JUMP_JACK` (and `_ALT`)    | R3            |

The bindings come from `resourcesets/sr_default_action_map_ps2.xds` (read: an XDS list of actions, each with a list of bindings naming a controller class and an input name; `_ALT` actions have no PS2 binding). Elsewhere in it: select changes the camera, start pauses, and the d-pad, cross, triangle and circle drive the menus. The disc also has a Wii map and two PC maps (a DirectInput pad, and a keyboard for menus only); none binds keyboard keys to driving.

`SR_SLIDE` isn't read by the human driver (read): the PS2 player has no slide button; slides come from the handling ([vehicle-handling.md](vehicle-handling.md)).

## The human driver's update (`0x0042cf40`)

Read. Once per tick, for the player's car:

1. Nothing happens without a driver or with the human driver's enabled byte (`+0x14`) clear. The car-fu mercy timer ticks ([ai.md](ai.md#the-update)), and `0x004b8bb0` clears the driver's input block (`+0x440`…`+0x450`, `+0x49c`…`+0x4ac`, bits `0x08`–`0x80` of `+0x4b1`).
2. Everything below except the last two flags needs the driver's **controls bit** (`+0x4b0` bit `0x80`). `0x004b9630` sets it on entering driver states 1 (held before the start) and 2 (racing), and clears it on entering states 0 (wreck), 4, 5 (intro), 7, 9, 10, 11 and 12, and on entering 6 (finished) inside a condition not followed; states 3 and 8 leave it as it is. Without it all the inputs stay 0.
3. **Jack jump** (`+0x450`), the first match in this order:
   - the forward direction's reading (actions 2, 3) is negative, which on the PS2 is the right stick pushed up: **2**;
   - the back direction's reading (4, 5) is positive (stick down): **1**;
   - the right direction's reading (8, 9) is positive: **3**, or 4 on a mirrored track;
   - the left direction's reading (6, 7) is negative: **4**, or 3 mirrored;
   - the jump jack (26 or 27) is pressed: **5**;
   - otherwise 0.

   The AI's debug strings name these 1 front, 2 back, 3 left, 4 right, 5 all ([ai.md](ai.md#controls)): pushing the stick up gives "back", and right gives "left". The name is the end or side of the car whose wheels are kicked up (read in `0x004de370`, [boost-and-car-fu.md](boost-and-car-fu.md#jack-jump-0x004de370)): the left jump lifts the left wheels and throws the car to the right. These readings test only the sign, but the right stick's values are already 0 inside its half-travel dead zone.

4. **Only when the jack jump is 0**:
   - **throttle** `+0x440` = +1 if accelerate (0 or 1) is held, else −1 if brake (10 or 11) is held, else 0. All or nothing: the trigger's pressure doesn't matter;
   - **steering** `+0x444` = −(the steering reading, 12 and 13), clamped to ±1. Positive turns left. Nothing filters or ramps it, and with the left stick's dead zone it is 0 or at least 1/4 in size;
   - **strafe** `+0x448` = +1 if the digital steer left (14) is held, −1 more if the digital steer right (15) is held. So on the PS2 **the d-pad strafes**; it doesn't steer.
5. Whatever the jack jump:
   - the strafe also gets +1 if a left jack direction (6, 7) is held and −1 if a right one (8, 9) is. The held test ignores the sign, and on the PS2 both read the right stick's X, so pushing the right stick sideways adds +1 and −1: **the right stick doesn't strafe** (deduced from the bindings; with separate buttons, as on the PC pad map, it would);
   - **shunt** `+0x49c` = +1 on the press of strafe left (16), −1 on the press of strafe right (17); the AI's debug string calls this field the shunt (a side bash);
   - **hand brake** `+0x44c` = its reading (19) divided by the full scale (triangle's pressure), or 1 while the alternative (20) is held. No reader of the driver's `+0x44c` was found;
   - **spin**: the side is +1 when the steering reading is negative (stick left), else −1. `+0x4a4` (the AI's "180 spin") gets the side on the tick the spin button (18) is pressed, `+0x4a8` the side while it is held. Read in `0x004d8300`: a quick spin starts when `+0x4a8` is non-zero, the car is above a minimum speed and fewer than two spins have been started, and turns towards `+0x4a4`;
   - the **360 spin** `+0x4ac` and the **hyperspin** `+0x4a0` stay 0: the human driver never asks for them (the 360's field is written with a negative zero on mirrored tracks, which is still zero);
   - **boost** bit `0x08` = boost (21 or 22) pressed, in any driver state but 1 (so no boost before the start); bit `0x40` = boost pressed, in any state. Bit `0x40` is what starts a **torpedo** (`0x004d8000`: no wheel or body on the ground, spinning about the car's forward axis faster than 6 (angular velocity `+0x1b0` · forward `+0x190`), the flag `+0x491` set, and enough bar), so the same button boosts on the ground and torpedoes during an airborne roll (deduced from the two readers).
6. **Mirror** (a global flag, `0x005ed460` → `+0x30` → `+0x148`; deduced: mirrored tracks): the steering, the strafe, the shunt and both spin fields change sign, and left and right jack jumps swap. The throttle doesn't change.
7. The human driver's own byte `+0x1c` (who sets it isn't traced) forces the throttle to 1 and the hand brake to 0.
8. Two flags are written even without the controls bit: **life support** bit `0x10` = life support (24) pressed, but only in driver state 4 (destroyed: out of health, about to be wrecked, [boost-and-car-fu.md](boost-and-car-fu.md#setting-the-fill-and-the-health)) or with the controls bit; and **roll** bit `0x20` = roll (25) held. The roll action is the left stick's X on the PS2, so steering past the dead zone also sets it; while it is set, the roll spring in `0x004dd3e0` (a critically damped torque about the car's forward axis; deduced: towards the track's up) has a stiffness of 1500 instead of 500, and a timer in `0x004da120` counts in real time instead of a hundred times faster (both read, not followed further).

The human driver never sets the **forced slide** bit `0x80`; only the AI's arbitrator does.

### What this means for play (deduced)

- On a pad, steering is the left stick only and the d-pad is a sideways shift that acts while the car slides ([strafe](vehicle-handling.md#strafe-0x004e0cf0); not while it is held at the road edge).
- The right stick is car-fu: each direction past half travel selects a jack jump, and **while it is held the throttle and the steering are 0**. The "turning while grinding" remembered from the original is most likely the jack jumps (they kick the car up at its wheels, and at the road's edge all four wheels count as usable; [boost-and-car-fu.md](boost-and-car-fu.md#jack-jump-0x004de370)) or the spins; neither is the steering.
- Accelerate and brake are on/off: a light touch of R2 is full throttle.

## Implementation

`packages/engine/src/input.ts` reads the devices. Its actions are the ones above, named in our words (`accelerate`, `brake`, `steerLeft`/`steerRight`, `strafeLeft`/`strafeRight` for the digital steer, `shuntLeft`/`shuntRight` for the original's strafe buttons, `spin`, `handBrake`, `boost`, `jackForward`/`jackBack`/`jackLeft`/`jackRight`, `jumpJack`, `lifeSupport`, plus `camera`, `reset` and `pause`). The gamepad defaults are the PS2 map on the browser's standard mapping (cross = button 0, R2 = 7, left stick X = axis 0, right stick = axes 2 and 3). Dead zones are the original's (1/4 on the left stick, 1/2 on the right, not rescaled).

The keyboard defaults are ours (the original has no keyboard map), laid out like the pad: the left hand drives as the left stick does, and the right hand's arrows are the jack jumps, as the right stick is. Every action has a key, and none uses Ctrl (Ctrl+W, with W held, closes the browser's tab).

| Keys        | Actions                                             |
| ----------- | --------------------------------------------------- |
| W / S       | accelerate / brake                                  |
| A / D       | steer left / right                                  |
| Q / E       | strafe left / right (the pad's d-pad)               |
| Space       | boost                                               |
| Z / X       | shunt left / right (square / circle)                |
| F           | spin (cross)                                        |
| Left Shift  | life support (L1)                                   |
| Arrows      | jack jumps forward, back, left, right (right stick) |
| Right Shift | jump jack, all four wheels (R3)                     |
| /           | hand brake (triangle; no reader)                    |
| C / R / Esc | camera / reset / pause                              | An action is held above a tenth of its travel (ours, see the table below). |

`packages/game/src/player.ts` is `0x0042cf40`: `humanDriverInputs` maps one tick's actions to all the driver fields above, and `humanDriverControls` passes throttle, steering, strafe and boost to the handling through the same `DriverControls` the AI uses. `playerActions` turns an input frame into the actions (held or pressed, as the original tests each one), and `HumanDriver` gives each press to exactly one physics tick, since the browser polls once per frame and the simulation may take several ticks per frame. `apps/web` feeds it every tick.

Ours, not the original's:

| What                              | Ours                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keyboard                          | The PS2 has none. W/S or ↑/↓ accelerate and brake, A/D or ←/→ steer (±1), Q/E strafe, Space boost, C camera, R reset, Esc pause; the car-fu actions have no key yet.                                                                                                                                                                                                                                                              |
| Reset                             | The original respawns by itself; we keep a reset action (keyboard R, d-pad down).                                                                                                                                                                                                                                                                                                                                                 |
| The jack directions' strafe       | Not added (they cancel on the PS2 pad, see step 5).                                                                                                                                                                                                                                                                                                                                                                               |
| Before the start                  | Our race gives the player no input until green; the original's state 1 allows everything but the boost.                                                                                                                                                                                                                                                                                                                           |
| Mirror, force-throttle, state 4   | Supported by `humanDriverInputs`. The web app passes state 4 (`Vehicle.state.destroyed`); mirror and force-throttle are never set: we have no mirrored tracks, and their writers aren't traced.                                                                                                                                                                                                                                   |
| Held threshold                    | A tenth of the travel, not the original's 1/4000: its buttons read 0 or 4000 unless pressure mode is on (not traced), and a browser's analog triggers can drift a little above 0, which would hold the throttle or press boost.                                                                                                                                                                                                   |
| Pads without the standard mapping | On a wheel or an unmapped pad the default bindings on axes other than 0 are skipped unless the player rebinds the action: those axes are often pedals or triggers resting at ±1, which would hold a jack jump and so zero the throttle and steering.                                                                                                                                                                              |
| Which pad                         | The pad the player last used (a button pressed or an axis moved from where it rested) drives; before any input, the first with the standard mapping, else the first listed. Other devices can register as gamepads (an LED controller, say) and are never used unless they move.                                                                                                                                                  |
| Pads a browser maps wrongly       | `pad-repair.ts` (engine) fixes pads reported as standard with controls out of place. Firefox on Linux, Xbox Series controller over Bluetooth (`045e-0b13`, the kernel's `hid_microsoft`): the right stick arrives as buttons 6 and 7 (0 to 1, resting at 0.5) and the triggers as axes 6 (RT) and 7 (LT), reading 0 until first touched; the repair moves them back. Logged from a real pad; its face buttons aren't checked yet. |
| Pressure                          | The browser reports trigger pressure on R2/L2 only, and none on face buttons; only the hand brake would use it.                                                                                                                                                                                                                                                                                                                   |

`humanDriverControls` also passes the car-fu fields (jack jump, shunt, the spin's press and hold, the torpedo bit, life support and roll) as `DriverControls.carfu`, which the handling reads as the original does ([boost-and-car-fu.md](boost-and-car-fu.md)). The hand brake has no reader, in the original or here. Holding the right stick cuts the throttle and steering as in the original.

## Open questions

- Whether pressure mode is switched on (`0x00510980`, `0x001571c0`), and so whether R2 and triangle report pressure or just 0/4000.
- Who sets the human driver's force-throttle byte `+0x1c` and enabled byte `+0x14`.
- The car-fu moves the fields ask for are read in [boost-and-car-fu.md](boost-and-car-fu.md).
- The Wii's map (`sr_default_action_map_wii.xds`): the Wii was the version the original was designed around (two controllers), and its bindings may explain the actions' names.
- All of it in PCSX2: a memory watch on the driver's `+0x440`…`+0x4b1` while pressing each button.
