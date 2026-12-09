// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The gameplay subsystems to rebuild, in the order of docs/executable/README.md. Each one is
 * found in the executable through the strings its code uses: class names (from the docs) and the
 * keys of its settings XML. The keys are read at run time from the operator's extracted data, so
 * no game file is copied here.
 */

export interface Subsystem {
  id: string;
  title: string;
  /** Exact class-name strings. */
  classes: string[];
  /** Class-name patterns, for families such as SRGameMode…. */
  classPatterns?: RegExp[];
  /** Settings files (relative to the PS2 data root) whose element names are setting keys. */
  settingsFiles: string[];
  /** Setting keys shared with other subsystems and too generic to be an entry point. */
  ignoreKeys?: string[];
  /** If given, only the settings keys matching one of these. */
  keyPatterns?: RegExp[];
  /**
   * Also take as entry points the functions that read the fields the settings loader fills
   * (see `fieldReaders`). Useful when settings are many and stored at distinctive offsets; not for
   * small offsets that every class uses.
   */
  fieldEntries?: boolean;
  /** The docs page the subsystem ends in. */
  page: string;
}

/**
 * Keys every settings file shares. They're read by the framework's serialisation code, so as
 * entry points they pull in framework functions instead of the subsystem's.
 */
export const GENERIC_KEYS = ["name", "object_id", "env_interfaces", "settings"];

export const SUBSYSTEMS: Subsystem[] = [
  {
    id: "camera",
    title: "Camera",
    classes: [
      "SRVehicleCameraUpdater",
      "SRVehicleCameraUpdaterConfig",
      "SRInGameCameraUpdater",
      "SRFreeFlyCameraUpdater",
      "MabCameraUpdater",
    ],
    settingsFiles: ["game/cameras.xml"],
    ignoreKeys: ["mode"],
    page: "docs/executable/camera.md",
  },
  {
    id: "handling",
    title: "Vehicle handling",
    classes: [],
    classPatterns: [/^SRVehicle(?!Camera|LapCounter|RaceStats)\w*$/],
    settingsFiles: ["game/vehicle_settings_mach_6.xml", "game/world_settings.xml"],
    fieldEntries: true,
    page: "docs/executable/vehicle-handling.md",
  },
  {
    id: "race",
    title: "Race rules",
    classes: [
      "SRVehicleLapCounter",
      "SRCircuitTracker",
      "SRTrackCircuit",
      "SRVehicleRaceStatsPool",
      "SRFastestTime",
    ],
    classPatterns: [/^SRGameMode\w*$/],
    settingsFiles: [],
    page: "docs/executable/race-rules.md",
  },
  {
    id: "ai",
    title: "AI drivers",
    classes: [
      "SRIDriver",
      "SRAIDriver",
      "SRFollowSplineBehaviour",
      "SRAvoidanceBehaviour",
      "SRAllianceBehaviour",
      "SRAllianceState",
      "SRDriveForwardsBehaviour",
      "SRIBehaviourModule",
      "SRIArbitrationModule",
      "SRWeightedAverageArbitrator",
    ],
    settingsFiles: ["game/ai_settings_class1_class1.xml"],
    page: "docs/executable/ai.md",
  },
  {
    id: "track",
    title: "Track pieces, splines and the track follower",
    classes: ["MabNURBSSpline"],
    classPatterns: [/^SRTrack\w*$/],
    settingsFiles: [],
    page: "docs/executable/track.md",
  },
  {
    id: "carfu",
    title: "Boost, health, speed-ups and car-fu",
    classes: [],
    classPatterns: [/^SR\w*(CarFu|Carfu|Boost|Health|Speedup|SpeedUp)\w*$/],
    settingsFiles: ["game/vehicle_settings_mach_6.xml"],
    keyPatterns: [
      /^(boostbar|healthbar|powerbar|boost|carfu|hyperspin|quickspin|speedup|torpedo|zone)_/,
    ],
    page: "docs/executable/boost-and-car-fu.md",
  },
  {
    id: "hud",
    title: "HUD",
    classes: [],
    classPatterns: [/^SRHUD\w*$/],
    settingsFiles: [],
    page: "docs/executable/hud.md",
  },
  {
    id: "player",
    title: "The human driver (player input to controls)",
    classes: ["SRHumanDriver"],
    settingsFiles: [],
    page: "docs/executable/player-input.md",
  },
  {
    id: "career",
    title: "Championships, unlocks and the player profile",
    classes: [
      "SRChampionshipStructure",
      "SRChampionshipVehicle",
      "SRActionUnlockStructure",
      "SRPlayerProfile",
      "SRGameSettings",
    ],
    classPatterns: [/^SRUnlockable\w*$/],
    settingsFiles: [],
    page: "docs/executable/career.md",
  },
  {
    id: "ui",
    title: "Menus and front-end UI",
    classes: [],
    classPatterns: [/^SRUI\w*$/, /^SRWindow\w*$/],
    settingsFiles: [],
    page: "docs/executable/menus.md",
  },
  {
    id: "resources",
    title: "Resources, geometry clumps and level of detail",
    classes: [
      "SRProxyResource",
      "SRResourceSetResource",
      "SRHandmadeLODResource",
      "SREnvironmentPhysicsResourceSet",
      "SREnvPhysicsObjectResource",
    ],
    classPatterns: [/^SRGb\w*$/],
    settingsFiles: [],
    page: "docs/executable/resources.md",
  },
  {
    id: "media",
    title: "Sound, video, text and messages",
    classes: [
      "SRGamebryoSoundSource",
      "SRVideoResource",
      "SRStringTableResource",
      "SRSubTitleResource",
      "SRMessageManager",
    ],
    settingsFiles: [],
    page: "docs/executable/media.md",
  },
  {
    id: "replay",
    title: "Replays and the space controller",
    classes: ["SRReplayInfo", "SRSpaceController", "SRPostSettingsProxy"],
    settingsFiles: [],
    page: "docs/executable/replay.md",
  },
  {
    id: "scenery",
    title: "Track scenery and the road loaded for a layout (placement, layers, end caps)",
    classes: [
      "level_scenery",
      "level_lights",
      "track_endcap",
      "track_tunnelcap",
      "sr_track_scenery",
    ],
    settingsFiles: [],
    page: "docs/executable/scenery.md",
  },
  {
    id: "edges",
    title: "Road edges and grinding",
    classes: [],
    settingsFiles: ["game/vehicle_settings_mach_6.xml"],
    keyPatterns: [/^grind/, /^edge_impact_/],
    page: "docs/executable/road-edges.md",
  },
];

export function findSubsystem(id: string): Subsystem {
  const s = SUBSYSTEMS.find((x) => x.id === id);
  if (!s)
    throw new Error(`unknown subsystem "${id}" (known: ${SUBSYSTEMS.map((x) => x.id).join(", ")})`);
  return s;
}
