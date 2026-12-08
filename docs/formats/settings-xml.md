# Settings XML (`game/*.xml`)

The game's tuning lives in small XML files: `vehicle_settings_<car>.xml` (one per car), `world_settings.xml`, `cameras.xml`, `ai_settings_*.xml`, `roadbuilder_settings.xml` and others. They're plain, attribute-free XML. Values sit inside elements, often with surrounding whitespace and line breaks.

Parsers: `parseXml`, `parseGameSettings` and `parseVehicleCameras` in [`settings-xml.ts`](../../packages/formats/src/settings-xml.ts). They don't need a DOM, so they run in Node and the browser.

**Status:** all 25 PS2 vehicle settings files and `cameras.xml` parse (checked by a data test). `ai_settings_*.xml` and `roadbuilder_settings.xml` aren't read yet.

## `SRGameSettings` files

`vehicle_settings_*.xml` and `world_settings.xml` share one shape: an `SRGameSettings` root with bookkeeping elements (`env_interfaces`, `object_id`) and a `<settings>` element holding a flat list of named values. `parseGameSettings` returns them as a `name → number | string` map.

`vehicles.json` (from `vehicle_registry.xds`) names a settings file per car, but that field is truncated in the registry (see [xds.md](xds.md)). The files on disc follow `vehicle_settings_<vehicle id>.xml`, which is what the game client uses.

Vehicle settings fall into groups by key prefix:

| Prefix / keys                                                                  | Purpose (from the names; formulas unknown)                                                                                         |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `boostbar_*`, `healthbar_*`, `powerbar_*`, `boost_*`, `zone_*`                 | Boost, health and power meters                                                                                                     |
| `vehicle_mass`, `wheel_*`, `suspension_*`                                      | Chassis and ray-cast wheels                                                                                                        |
| `standard_gravity`, `fake_gravity`, `downforce_*`, `cushion*`, `airguidance_*` | Gravity on and off the road, landing help                                                                                          |
| `physics_shape_*`                                                              | Collision shape (a box, plus a sphere radius and offset)                                                                           |
| `steering_*`, `strafe_*`, `friction_*`                                         | Steering, side-stepping, grip                                                                                                      |
| `slide_*`, `sliding_*`, `drift_*`, `grind*`, `edge_impact_*`                   | Sliding, drifting, grinding along the road edge (grinding: see [../vehicle-physics.md](../gameplay/vehicle-physics.md#road-edges)) |
| `trackalign_*`, `fix_my_steering_*`, `autodrive_*`                             | Assists that align the car with the track                                                                                          |
| `carfu_*`, `hyperspin_*`, `torpedo_*`, `quickspin_*`, `jumps_*`                | Car-fu moves                                                                                                                       |
| `max_speed_1`–`_4`, `boost_max_speed_<class>_<n>`                              | Top speed per car class (1–4), and while boosting                                                                                  |
| `engine_*` (torque per class, rpm range, 6 gear ratios, shift points)          | Engine model                                                                                                                       |
| `debugdraw_*`                                                                  | Debug drawing switches                                                                                                             |

`world_settings.xml` holds the physics world settings: `gravity`, `global_erp`, `global_cfm`, `quickstep_iterations` and `quickstep_over_relaxation`. Those are ODE (Open Dynamics Engine) parameters, so the original game uses ODE.

## `cameras.xml`

An `SRVehicleCameraUpdater` root with a `camera_configs` list. Each `SRVehicleCameraUpdaterConfig` wraps a `camera_config` with:

| Element                                           | Meaning                                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `name`                                            | e.g. `External`, `ExternalMedium`                                                                                |
| `eye_offset`, `foc_offset`                        | Ideal eye in the car's frame (the car faces −Z); look-at offset in the view frame                                |
| `lagr_mul`                                        | Follow rates per second: x direction, y up vector, z distance                                                    |
| `fov_deg`, `near_clip`, `far_clip`                | Projection (`fov_deg` is vertical)                                                                               |
| `fov_boost_modifier`                              | Degrees added per unit of boost                                                                                  |
| `fov_slope`, `fov_offset`, `fov_base`, `fov_exp`  | Speed widening and its blend; formulas in [camera.md](../executable/camera.md#field-of-view-0x004c48a0)          |
| `selectable`, `mode`, `camera_size`, `time_scale` | Pickable with "change camera"; `mode` 1 = rigid; minimum eye height above the ground plane; `time_scale` unknown |

The −Z facing follows from the offsets: the eye sits at positive Z, behind the focus point.

## Open questions

- The formulas behind almost every vehicle key. These are in the executable; see [vehicle-physics.md](../gameplay/vehicle-physics.md) for what the prototype assumes.
- Units: speeds look like metres per second (the Mach 6's class top speeds of about 79–110 would be 280–400 km/h), but that's unconfirmed.
