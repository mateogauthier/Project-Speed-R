// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Our menu screens, in place of the original's (front-menu.ts draws those from their 640 × 480
 * screen definitions, whose art is too small and broken once extracted). Ours, made for wide
 * screens: the layout, the shapes, the icons and the options screen's contents. Kept from the
 * original: the items and their texts (the language's string table), and the colours of its menu
 * sections (the selection box colours of ui/menus: red for the main and pause menus, blue for the
 * player menus, orange for the options, green for the speed class). The fonts stand in for the
 * original's Bullet and Chalet Book Bold, which ship only as bitmap atlases: Saira Condensed and
 * Archivo (both OFL).
 *
 * `ListScreen` is a list of items with a card for the focused one, `SettingsScreen` a list of
 * values changed with left and right; the home and options screens are made from them, and the
 * single player screens (single-player.ts) too.
 */

import { menuText } from "@speed-r/formats";
import {
  ANISOTROPY_LEVELS,
  FILTERS,
  SAMPLE_COUNTS,
  SCALES,
  type Graphics,
  type ScreenFilter,
} from "./graphics.ts";
import { VOLUME_STEPS, type SoundSettings } from "./sound-settings.ts";
import {
  LANGUAGES,
  addMenuScreen,
  currentLanguage,
  registerHelpGlyph,
  setLanguage,
  setMenuFamily,
  type Language,
  type MenuCommand,
  type MenuScreen,
} from "./front-menu.ts";

/** The original's section colours (its selection boxes' `colour`). */
export const SECTION_COLOURS = {
  main: "rgb(245 28 28)",
  player: "rgb(47 188 242)",
  options: "rgb(255 102 0)",
  speed: "rgb(155 195 2)",
} as const;

export type Section = keyof typeof SECTION_COLOURS;
export type Strings = Record<string, string>;

/**
 * Ours: texts the original doesn't have (the cards' descriptions, notes and prompts). English,
 * and Spanish for the Spanish languages; the others use the English.
 */
const OUR_TEXT = {
  en: {
    SinglePlayer: "Race the AI on any track: a single race or a time trial.",
    MultiPlayer: "Race your friends.",
    Options: "Language, graphics and controls.",
    Replay: "Watch your saved races.",
    Language: "The language of the menus, the race and the rivals' lines.",
    Controls: "Choose the keys and buttons for each move, on the keyboard and on a gamepad.",
    Championship: "A season of races, with allies and rivals.",
    SingleRace: "Pick a car and a track and race up to 19 rivals.",
    TimeTrial: "Race alone against the clock.",
    SpeedClass1: "The gentlest speeds: good for learning the tracks.",
    SpeedClass2: "Faster cars, closer racing.",
    SpeedClass3: "Fast and fierce.",
    SpeedClass4: "The fastest class.",
    track: "Pick where to race.",
    length: "Lap length",
    start: "Start race",
    soon: "Coming soon",
    move: "Move",
    change: "Change",
    loading: "Loading…",
    nowPlaying: "Now playing",
    nextSong: "Next song",
    mute: "Mute",
    unmute: "Unmute",
    paused: "Paused",
    ResumeGame: "Back to the race, where you left it.",
    Restart: "Start this race again from the grid.",
    QuitGame: "Leave the race for the main menu.",
    graphics: "Graphics",
    Graphics:
      "Resolution, texture filtering, antialiasing and the tracks' screen filter. Changes apply at once and are saved.",
    resolution: "Resolution",
    anisotropy: "Anisotropic",
    antialiasing: "Antialiasing",
    screenFilter: "Screen filter",
    off: "Off",
    filterFull: "Full",
    filterPs2: "PS2",
    filterWii: "Wii",
    reloadNote: "Without the screen filter, antialiasing changes apply after a reload.",
    github: "GitHub",
    issues: "Report an issue",
    createMatch: "Create match",
    CreateMatch: "Host a match: choose its rules, then start it when everyone is ready.",
    matchName: "Match name",
    password: "Password",
    noPassword: "None",
    bots: "Bots",
    on: "On",
    create: "Create",
    MatchSettings:
      "The rules of the match you'll host. The players vote for the track in the match.",
    MatchNameHint: "Shown in the match table.",
    PasswordHint: "Leave empty for an open match.",
    colMatch: "Match",
    colTrack: "Track",
    colPlayers: "Players",
    colStatus: "Status",
    waiting: "Waiting",
    lap: "Lap",
    server: "Server",
    load: "load",
    hostLabel: "Host",
    inProgress: "In progress: you'll watch it, then race in the next one.",
    locked: "Needs a password.",
    noMatches: "No matches yet: create one!",
    yourName: "Your name",
    YourName: "Shown to the other players. You can change it in Options.",
    onlineName: "Online name",
    OnlineName: "Your name in online matches.",
    EnterPassword: "This match needs a password.",
    botsFill: "+ {n} bots in the empty seats",
    taken: "Taken",
    course: "Track vote",
    random: "Random",
    voting: "Voting",
    votes: "Votes",
    noVotes: "none yet",
    matchRules: "Rules",
    car: "Car",
    trackLabel: "Track",
    route: "Route",
    speedClass: "Speed class",
    ready: "Ready",
    notReady: "Not ready",
    players: "Players",
    host: "host",
    you: "you",
    waitingHost: "Waiting for the host to start.",
    hostHint: "Start the race when everyone is ready.",
    connecting: "Connecting to the race server…",
    Sound: "The volume of the music, the sound effects and the rivals' lines.",
    loadingGame: "Loading the game…",
    loadingTrack: "Loading {track}…",
    buildingTrack: "Building the track…",
    waitingPlayers: "Waiting for the other players…",
    loadFailed: "Couldn't load: {error}",
    retry: "Try again",
    noServer: "Can't reach the race server",
    NoServer:
      "Is the server running? The host starts it with pnpm server; add #server=<host:port> to the address for another one.",
  },
  es: {
    SinglePlayer: "Corre contra la IA en cualquier pista: una carrera o contrarreloj.",
    MultiPlayer: "Corre contra tus amigos.",
    Options: "Idioma, gráficos y controles.",
    Replay: "Mira tus carreras guardadas.",
    Language: "El idioma de los menús, la carrera y las frases de los rivales.",
    Controls: "Elige las teclas y botones de cada movimiento, en el teclado y en un control.",
    Championship: "Una temporada de carreras, con aliados y rivales.",
    SingleRace: "Elige un auto y una pista y corre contra hasta 19 rivales.",
    TimeTrial: "Corre solo contra el reloj.",
    SpeedClass1: "Las velocidades más suaves: ideal para aprender las pistas.",
    SpeedClass2: "Autos más rápidos, carreras más reñidas.",
    SpeedClass3: "Rápida y feroz.",
    SpeedClass4: "La clase más rápida.",
    track: "Elige dónde correr.",
    length: "Largo de la vuelta",
    start: "Iniciar carrera",
    soon: "Próximamente",
    move: "Mover",
    change: "Cambiar",
    loading: "Cargando…",
    nowPlaying: "Sonando",
    nextSong: "Siguiente canción",
    mute: "Silenciar",
    unmute: "Activar sonido",
    paused: "Pausa",
    ResumeGame: "Vuelve a la carrera, donde la dejaste.",
    Restart: "Empieza esta carrera de nuevo desde la parrilla.",
    QuitGame: "Deja la carrera y vuelve al menú principal.",
    graphics: "Gráficos",
    Graphics:
      "Resolución, filtrado de texturas, antialiasing y el filtro de pantalla de las pistas. Los cambios se aplican al momento y se guardan.",
    resolution: "Resolución",
    anisotropy: "Anisotrópico",
    antialiasing: "Antialiasing",
    screenFilter: "Filtro de pantalla",
    off: "No",
    filterFull: "Completo",
    filterPs2: "PS2",
    filterWii: "Wii",
    reloadNote: "Sin el filtro de pantalla, los cambios de antialiasing se aplican al recargar.",
    github: "GitHub",
    issues: "Reportar un problema",
    createMatch: "Crear partida",
    CreateMatch: "Organiza una partida: elige las reglas y empiézala cuando todos estén listos.",
    matchName: "Nombre",
    password: "Contraseña",
    noPassword: "Ninguna",
    bots: "Bots",
    on: "Sí",
    create: "Crear",
    MatchSettings:
      "Las reglas de la partida que organizarás. Los jugadores votan la pista en la partida.",
    MatchNameHint: "Se muestra en la tabla de partidas.",
    PasswordHint: "Déjala vacía para una partida abierta.",
    colMatch: "Partida",
    colTrack: "Pista",
    colPlayers: "Jugadores",
    colStatus: "Estado",
    waiting: "Esperando",
    lap: "Vuelta",
    server: "Servidor",
    load: "carga",
    hostLabel: "Anfitrión",
    inProgress: "En curso: la verás y correrás en la siguiente.",
    locked: "Necesita contraseña.",
    noMatches: "Aún no hay partidas: ¡crea una!",
    yourName: "Tu nombre",
    YourName: "Lo ven los demás jugadores. Puedes cambiarlo en Opciones.",
    onlineName: "Nombre en línea",
    OnlineName: "Tu nombre en las partidas en línea.",
    EnterPassword: "Esta partida necesita contraseña.",
    botsFill: "+ {n} bots en los lugares vacíos",
    taken: "Ocupado",
    course: "Voto de pista",
    random: "Al azar",
    voting: "Votando",
    votes: "Votos",
    noVotes: "ninguno aún",
    matchRules: "Reglas",
    car: "Auto",
    trackLabel: "Pista",
    route: "Recorrido",
    speedClass: "Clase de velocidad",
    ready: "Listo",
    notReady: "No listo",
    players: "Jugadores",
    host: "anfitrión",
    you: "tú",
    waitingHost: "Esperando a que el anfitrión empiece.",
    hostHint: "Empieza la carrera cuando todos estén listos.",
    connecting: "Conectando con el servidor de carreras…",
    Sound: "El volumen de la música, los efectos y las voces de los rivales.",
    loadingGame: "Cargando el juego…",
    loadingTrack: "Cargando {track}…",
    buildingTrack: "Preparando la pista…",
    waitingPlayers: "Esperando a los demás jugadores…",
    loadFailed: "No se pudo cargar: {error}",
    retry: "Reintentar",
    noServer: "No se puede conectar al servidor de carreras",
    NoServer:
      "¿Está funcionando el servidor? El anfitrión lo inicia con pnpm server; agrega #server=<host:port> a la dirección para usar otro.",
  },
};

export type OurText = (typeof OUR_TEXT)["en"];

export function ourText(): OurText {
  return currentLanguage().startsWith("spanish") ? OUR_TEXT.es : OUR_TEXT.en;
}

/**
 * Our icons, on a 24 × 24 grid, drawn as 2-unit round-jointed strokes, with solid details
 * (the flags' checks).
 */
const ICONS: Record<string, string> = {
  flag: '<g transform="translate(4.5 21.5)"><path d="M0 -19L0.94 -18.58L1.88 -18.22L2.81 -17.98L3.75 -17.9L3.75 -14.23L2.81 -14.32L1.88 -14.56L0.94 -14.91L0 -15.33ZM7.5 -19L8.44 -19.42L9.38 -19.78L10.31 -20.02L11.25 -20.1L11.25 -16.43L10.31 -16.35L9.38 -16.11L8.44 -15.75L7.5 -15.33ZM3.75 -14.23L4.69 -14.32L5.62 -14.56L6.56 -14.91L7.5 -15.33L7.5 -11.67L6.56 -11.25L5.62 -10.89L4.69 -10.65L3.75 -10.57ZM11.25 -16.43L12.19 -16.35L13.12 -16.11L14.06 -15.75L15 -15.33L15 -11.67L14.06 -12.09L13.12 -12.44L12.19 -12.68L11.25 -12.77ZM0 -11.67L0.94 -11.25L1.88 -10.89L2.81 -10.65L3.75 -10.57L3.75 -6.9L2.81 -6.98L1.88 -7.22L0.94 -7.58L0 -8ZM7.5 -11.67L8.44 -12.09L9.38 -12.44L10.31 -12.68L11.25 -12.77L11.25 -9.1L10.31 -9.02L9.38 -8.78L8.44 -8.42L7.5 -8Z" fill="currentColor" stroke="none"/><path d="M0 -19L3.75 -17.9L7.5 -19L11.25 -20.1L15 -19L15 -8L11.25 -9.1L7.5 -8L3.75 -6.9L0 -8Z" stroke-width="1.5"/><path d="M0 1V-20"/></g>',
  flags:
    '<g transform="translate(6.5 21.5) rotate(28)"><path d="M0 -17.5L0.57 -17.23L1.15 -17.01L1.72 -16.85L2.3 -16.8L2.3 -14.47L1.72 -14.52L1.15 -14.67L0.57 -14.9L0 -15.17ZM4.6 -17.5L5.17 -17.77L5.75 -17.99L6.32 -18.15L6.9 -18.2L6.9 -15.87L6.32 -15.81L5.75 -15.66L5.17 -15.43L4.6 -15.17ZM2.3 -14.47L2.88 -14.52L3.45 -14.67L4.02 -14.9L4.6 -15.17L4.6 -12.83L4.02 -12.57L3.45 -12.34L2.88 -12.19L2.3 -12.13ZM6.9 -15.87L7.47 -15.81L8.05 -15.66L8.62 -15.43L9.2 -15.17L9.2 -12.83L8.62 -13.1L8.05 -13.33L7.47 -13.48L6.9 -13.53ZM0 -12.83L0.57 -12.57L1.15 -12.34L1.72 -12.19L2.3 -12.13L2.3 -9.8L1.72 -9.85L1.15 -10.01L0.57 -10.23L0 -10.5ZM4.6 -12.83L5.17 -13.1L5.75 -13.33L6.32 -13.48L6.9 -13.53L6.9 -11.2L6.32 -11.15L5.75 -10.99L5.17 -10.77L4.6 -10.5Z" fill="currentColor" stroke="none"/><path d="M0 -17.5L2.3 -16.8L4.6 -17.5L6.9 -18.2L9.2 -17.5L9.2 -10.5L6.9 -11.2L4.6 -10.5L2.3 -9.8L0 -10.5Z" stroke-width="1.5"/><path d="M0 1V-18.5"/></g><g transform="translate(17.5 21.5) rotate(-28) scale(-1 1)"><path d="M0 -17.5L0.57 -17.23L1.15 -17.01L1.72 -16.85L2.3 -16.8L2.3 -14.47L1.72 -14.52L1.15 -14.67L0.57 -14.9L0 -15.17ZM4.6 -17.5L5.17 -17.77L5.75 -17.99L6.32 -18.15L6.9 -18.2L6.9 -15.87L6.32 -15.81L5.75 -15.66L5.17 -15.43L4.6 -15.17ZM2.3 -14.47L2.88 -14.52L3.45 -14.67L4.02 -14.9L4.6 -15.17L4.6 -12.83L4.02 -12.57L3.45 -12.34L2.88 -12.19L2.3 -12.13ZM6.9 -15.87L7.47 -15.81L8.05 -15.66L8.62 -15.43L9.2 -15.17L9.2 -12.83L8.62 -13.1L8.05 -13.33L7.47 -13.48L6.9 -13.53ZM0 -12.83L0.57 -12.57L1.15 -12.34L1.72 -12.19L2.3 -12.13L2.3 -9.8L1.72 -9.85L1.15 -10.01L0.57 -10.23L0 -10.5ZM4.6 -12.83L5.17 -13.1L5.75 -13.33L6.32 -13.48L6.9 -13.53L6.9 -11.2L6.32 -11.15L5.75 -10.99L5.17 -10.77L4.6 -10.5Z" fill="currentColor" stroke="none"/><path d="M0 -17.5L2.3 -16.8L4.6 -17.5L6.9 -18.2L9.2 -17.5L9.2 -10.5L6.9 -11.2L4.6 -10.5L2.3 -9.8L0 -10.5Z" stroke-width="1.5"/><path d="M0 1V-18.5"/></g>',
  road: '<path d="M9.5 3 5 21M14.5 3 19 21"/><path d="M12 4v2.5M12 10v3M12 16.5v4" stroke-width="2.2"/>',
  trophy:
    '<path d="M7 3.5h10V9a5 5 0 0 1-10 0z"/><path d="M7 5.5H5a2.5 2.5 0 0 0 0 5h2.3M17 5.5h2a2.5 2.5 0 0 1 0 5h-2.3M12 14v3.5M8 20.5h8v-1a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2z"/>',
  stopwatch:
    '<circle cx="12" cy="13.5" r="7.5"/><path d="M9.5 2.5h5M12 2.5V6M12 13.5V9.5M18.2 7.3l1.6-1.6"/>',
  speedo:
    '<path d="M4.64 18.75A8.5 8.5 0 1 1 19.36 18.75"/><path d="M6.1 14.5L7.1 14.5" stroke-width="1.6"/><path d="M7.83 10.33L8.54 11.04" stroke-width="1.6"/><path d="M12 8.6L12 9.6" stroke-width="1.6"/><path d="M16.17 10.33L15.46 11.04" stroke-width="1.6"/><path d="M17.9 14.5L16.9 14.5" stroke-width="1.6"/><path d="M12 14.5L15.86 9.9"/><circle cx="12" cy="14.5" r="1.6" fill="currentColor" stroke="none"/>',
  gear: '<path d="M19.25 14.29 L21.88 13.56 L21.88 10.44 L19.25 9.71 L18.74 8.49 L20.09 6.12 L17.88 3.91 L15.51 5.26 L14.29 4.75 L13.56 2.12 L10.44 2.12 L9.71 4.75 L8.49 5.26 L6.12 3.91 L3.91 6.12 L5.26 8.49 L4.75 9.71 L2.12 10.44 L2.12 13.56 L4.75 14.29 L5.26 15.51 L3.91 17.88 L6.12 20.09 L8.49 18.74 L9.71 19.25 L10.44 21.88 L13.56 21.88 L14.29 19.25 L15.51 18.74 L17.88 20.09 L20.09 17.88 L18.74 15.51Z"/><circle cx="12" cy="12" r="3"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="3.8" ry="9"/><path d="M3 12h18M4.2 7.5h15.6M4.2 16.5h15.6"/>',
  keyboard:
    '<rect x="2" y="6" width="20" height="12" rx="2.5"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6" stroke-width="2.2"/>',
  gamepad:
    '<path d="M6.5 7h11a4.5 4.5 0 0 1 4.4 5.4l-1 4.7a2.3 2.3 0 0 1-4 1L15 16H9l-1.9 2.1a2.3 2.3 0 0 1-4-1l-1-4.7A4.5 4.5 0 0 1 6.5 7z"/><path d="M7.5 10v3.5M5.75 11.75h3.5M15.5 11h.01M18 12.5h.01"/>',
  replay:
    '<path d="M5.87 7.36A8 8 0 1 1 5.45 17.09"/><path d="M3.69 9.96L3.8 5.62L7.94 9.09Z" fill="currentColor"/><path d="M10.5 9.7v5.6l4.6-2.8z" fill="currentColor"/>',
  chevron:
    '<path d="M8 4l8 8-8 8" stroke-width="3.2" stroke-linecap="butt" stroke-linejoin="miter"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.2v7.6l6-3.8z" fill="currentColor"/>',
  restart:
    '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 3.5v4.5h4.5"/><path d="M9.5 9.5v5h1.6M9.5 9.5h5v5h-5" stroke-width="1.6"/>',
  display:
    '<rect x="2.5" y="4" width="19" height="13" rx="1.8"/><path d="M9 20.5h6M12 17v3.5"/><path d="M6 13.5l3.5-4 2.5 2.5 2-2 3.5 3.5" stroke-width="1.6"/>',
  // GitHub's mark (Octicons' mark-github, MIT), scaled from its 16 × 16 grid; it links to GitHub.
  github:
    '<path transform="scale(1.5)" fill="currentColor" stroke="none" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>',
  issue:
    '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><circle cx="12" cy="16.5" r="1.2" fill="currentColor" stroke="none"/>',
  exit: '<path d="M14 4.5h4.5a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H14"/><path d="M4 12h10.5M10 7.5 14.5 12 10 16.5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><path d="M12 15v2"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  sound:
    '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
};

export const icon = (name: string, cls = "") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;

const KEYS: Record<string, MenuCommand> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Enter: "accept",
  " ": "accept",
  Escape: "back",
};

/**
 * The frame our screens share: the background, the band in the section's colour, the title, the
 * list on the left, the card on the right and the prompts. Each prompt is also a button.
 */
export abstract class SectionScreen implements MenuScreen {
  readonly element: HTMLDivElement;
  protected readonly list: HTMLElement;
  protected readonly card: HTMLElement;
  protected readonly help: HTMLElement;
  private readonly titleEl: HTMLElement;

  constructor(title: string, brand: boolean) {
    this.element = document.createElement("div");
    this.element.className = "home";
    this.element.hidden = true;
    this.element.innerHTML = `
      <div class="home-bg"><div class="home-rays"></div><div class="home-streaks"></div></div>
      <div class="home-band"><div class="home-rays"></div></div>
      ${brand ? '<header class="home-brand" aria-label="Project Speed-R"><div class="home-pre">Project</div><div class="home-logo">Speed<span>R</span></div></header>' : ""}
      <h1 class="home-title"></h1>
      <nav class="home-list"><div class="home-rows"></div></nav>
      <div class="home-card"></div>
      <footer class="home-help"></footer>`;
    this.element.classList.toggle("no-brand", !brand);
    this.titleEl = this.element.querySelector(".home-title")!;
    this.titleEl.textContent = title;
    this.list = this.element.querySelector(".home-rows")!;
    this.card = this.element.querySelector(".home-card")!;
    this.help = this.element.querySelector(".home-help")!;
    window.addEventListener(
      "keydown",
      (e) => {
        if (this.element.hidden || e.defaultPrevented) return;
        // Typing in a text field: only Enter and Escape are the menu's.
        if (e.target instanceof HTMLInputElement && e.key !== "Enter" && e.key !== "Escape") return;
        const command = KEYS[e.key];
        if (!command) return;
        setMenuFamily("keyboard");
        if (this.command(command)) e.preventDefault();
      },
      // Capture: before the driving controls, which mark the keys they're bound to as used.
      true,
    );
    addMenuScreen(this);
  }

  /** A link in the prompts' place: an icon, opening in a new tab. */
  protected link(label: string, href: string, art: string): void {
    const el = document.createElement("a");
    el.className = "home-prompt home-link";
    el.href = href;
    el.target = "_blank";
    el.rel = "noopener noreferrer";
    // The icon alone; the name is its tooltip and what screen readers say.
    el.title = label;
    el.setAttribute("aria-label", label);
    el.innerHTML = icon(art);
    this.help.append(el);
  }

  /** A prompt: the device's glyph for accept or back, or fixed keys, and the action's name. */
  protected prompt(label: string, command: MenuCommand, keys?: string): void {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "home-prompt";
    const glyph = document.createElement("span");
    if (keys) {
      glyph.className = "glyph keyboard";
      glyph.textContent = keys;
    } else registerHelpGlyph(glyph, command === "back" ? "back" : "accept");
    const text = document.createElement("span");
    text.textContent = label;
    el.append(glyph, text);
    if (!keys) el.addEventListener("click", () => this.command(command));
    this.help.append(el);
  }

  setTitle(title: string): void {
    this.titleEl.textContent = title;
  }

  protected setAccent(section: Section): void {
    this.element.style.setProperty("--accent", SECTION_COLOURS[section]);
  }

  abstract command(command: MenuCommand): boolean;

  show(): void {
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}

/** A card on the band: a big icon (or any element), a title and a line of text. */
export function makeCard(art: string | HTMLElement, title: string, text: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "home-card-item";
  el.innerHTML = `<div class="home-card-art"></div><div class="home-card-title"></div><div class="home-card-text"></div>`;
  const holder = el.querySelector(".home-card-art")!;
  if (typeof art === "string") holder.innerHTML = icon(art, "home-icon");
  else holder.append(art);
  el.querySelector(".home-card-title")!.textContent = title;
  el.querySelector(".home-card-text")!.textContent = text;
  return el;
}

export interface ListItem {
  /** What the caller knows the item by. */
  name: string;
  label: string;
  /** A short mark before the label (the home screen's numbers). */
  num?: string;
  /** Small text at the row's end (a car's driver). */
  detail?: string;
  /** A colour chip before the label (a car's colour). */
  swatch?: string;
  /** Shown, but not there yet: tagged, and it shakes when chosen. */
  locked?: boolean;
  /** A locked item's tag (else "Coming soon"). */
  tag?: string;
  /** The section the item leads to: the row's and the band's colour. */
  section?: Section;
  /** The item's own card (else the screen's `focus` fills a shared one). */
  card?: HTMLElement;
  /** A table's cells after the label, under the screen's `header`. */
  columns?: string[];
  /** A small icon after the label (a match's lock). */
  mark?: string;
}

export interface ListOptions {
  title: string;
  /** The screen's colour, unless the focused item has its own. */
  section: Section;
  items: ListItem[];
  /** The home screen's brand. */
  brand?: boolean;
  /** At most this many rows show; the list scrolls through the rest. */
  rows?: number;
  accept: (item: ListItem, index: number) => void;
  back?: () => void;
  /** Links shown in the prompts' place (the home screen's). */
  links?: { label: string; href: string; icon: string }[];
  /** The back prompt's name (else the original's "Back"). */
  backLabel?: string;
  /** Called when an item takes the focus (to fill a shared card). */
  focus?: (item: ListItem, index: number) => void;
  /** A card shown for every item, filled by `focus`. */
  card?: HTMLElement;
  /** A table: the columns' names over the rows (the label's first), and the items' `columns`. */
  header?: string[];
  strings: Strings;
}

/** The distance between two rows, in units (the row's 3.9 and the gap's 0.6, style.css). */
const ROW_PITCH = 4.5;

/** A list of items, a card for the focused one, and move, confirm and back prompts. */
export class ListScreen extends SectionScreen {
  protected readonly rowEls: HTMLButtonElement[] = [];
  protected focus = 0;
  private top = 0;
  private readonly rows: number;
  private readonly statusEl: HTMLElement;

  constructor(protected readonly options: ListOptions) {
    super(options.title, Boolean(options.brand));
    const ours = ourText();
    this.rows = options.rows ?? options.items.length;
    const nav = this.list.parentElement!;
    // A list that may change (`setItems`) scrolls when it has more rows than `rows`.
    if (options.items.length > this.rows || options.rows !== undefined) {
      nav.classList.add("scroll");
      nav.style.setProperty("--rows", String(this.rows));
      nav.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          this.command(e.deltaY > 0 ? "down" : "up");
        },
        { passive: false },
      );
    }
    if (options.header) {
      nav.classList.add("table");
      const head = document.createElement("div");
      head.className = "home-table-head";
      options.header.forEach((name, k) => {
        const cell = document.createElement("span");
        cell.className = `home-col-${k}`;
        cell.textContent = name;
        head.append(cell);
      });
      nav.before(head);
    }
    this.statusEl = document.createElement("div");
    this.statusEl.className = "home-status";
    nav.before(this.statusEl);
    this.buildRows();
    if (options.card) {
      options.card.classList.add("shown");
      this.card.append(options.card);
    }
    if (options.links) {
      for (const l of options.links) this.link(l.label, l.href, l.icon);
      return;
    }
    if (options.items.length > 1 || options.rows !== undefined) this.prompt(ours.move, "up", "↑ ↓");
    this.prompt(options.strings.HELP_CONFIRM ?? "Confirm", "accept");
    if (options.back) this.prompt(options.backLabel ?? options.strings.HELP_BACK ?? "Back", "back");
  }

  /**
   * Replaces the items (a list that changes, like the lobby's rooms); the focus stays on the item
   * of the same name if there still is one.
   */
  setItems(items: ListItem[]): void {
    const focused = this.options.items[this.focus]?.name;
    for (const row of this.rowEls) row.remove();
    for (const item of this.options.items) item.card?.remove();
    this.rowEls.length = 0;
    this.options.items = items;
    this.buildRows();
    this.top = 0;
    this.focus = Math.max(
      0,
      items.findIndex((i) => i.name === focused),
    );
    if (items.length) this.setFocus(this.focus);
  }

  /** A line of small text over the list (the lobby's server and its ping); empty hides it. */
  setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  private buildRows(): void {
    const ours = ourText();
    this.options.items.forEach((item, k) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "home-item";
      if (item.section) row.style.setProperty("--accent", SECTION_COLOURS[item.section]);
      if (item.locked) row.classList.add("locked");
      row.innerHTML = `${icon("chevron", "home-chevron")}${item.num ? `<span class="home-num">${item.num}</span>` : ""}${item.swatch ? '<span class="home-swatch"></span>' : ""}<span class="home-label"></span>${item.detail ? '<span class="home-detail"></span>' : ""}${item.locked ? '<span class="home-tag"></span>' : ""}`;
      row.querySelector(".home-label")!.textContent = item.label;
      if (item.mark)
        row
          .querySelector(".home-label")!
          .insertAdjacentHTML("afterend", icon(item.mark, "home-mark"));
      item.columns?.forEach((text, k) => {
        const cell = document.createElement("span");
        cell.className = `home-col home-col-${k + 1}`;
        cell.textContent = text;
        row.append(cell);
      });
      const swatch = row.querySelector<HTMLElement>(".home-swatch");
      if (swatch) swatch.style.background = item.swatch!;
      const detail = row.querySelector(".home-detail");
      if (detail) detail.textContent = item.detail!;
      const tag = row.querySelector(".home-tag");
      if (tag) tag.textContent = item.tag ?? ours.soon;
      row.addEventListener("mouseenter", () => this.setFocus(k));
      row.addEventListener("click", () => {
        this.setFocus(k);
        this.activate();
      });
      this.list.append(row);
      this.rowEls.push(row);
      if (item.card) this.card.append(item.card);
    });
  }

  command(command: MenuCommand): boolean {
    const n = this.rowEls.length;
    if (!n) return command === "back" && this.options.back ? (this.options.back(), true) : false;
    if (command === "down") this.setFocus((this.focus + 1) % n);
    else if (command === "up") this.setFocus((this.focus - 1 + n) % n);
    else if (command === "accept") this.activate();
    else if (command === "back" && this.options.back) this.options.back();
    else return false;
    return true;
  }

  /** Focuses the item of that name, if there is one. */
  select(name: string): void {
    const k = this.options.items.findIndex((i) => i.name === name);
    if (k >= 0) this.setFocus(k);
  }

  /** Changes an item's small text at the row's end (it must have been given one). */
  protected setDetail(index: number, text: string): void {
    const detail = this.rowEls[index]?.querySelector(".home-detail");
    if (detail) detail.textContent = text;
  }

  protected setFocus(index: number): void {
    this.focus = index;
    const item = this.options.items[index]!;
    this.setAccent(item.section ?? this.options.section);
    if (index < this.top) this.top = index;
    if (index >= this.top + this.rows) this.top = index - this.rows + 1;
    this.list.style.translate = `0 calc(${-this.top * ROW_PITCH} * var(--u))`;
    const nav = this.list.parentElement!;
    nav.classList.toggle("more-up", this.top > 0);
    nav.classList.toggle("more-down", this.top + this.rows < this.rowEls.length);
    this.rowEls.forEach((row, k) => row.classList.toggle("focused", k === index));
    for (const it of this.options.items) it.card?.classList.toggle("shown", it === item);
    this.options.focus?.(item, index);
  }

  protected activate(): void {
    const item = this.options.items[this.focus]!;
    if (!item.locked) {
      this.options.accept(item, this.focus);
      return;
    }
    // A short shake on items the port doesn't have yet.
    const row = this.rowEls[this.focus]!;
    row.classList.remove("nope");
    void row.offsetWidth;
    row.classList.add("nope");
  }

  override show(): void {
    super.show();
    if (this.rowEls.length) this.setFocus(this.focus);
  }
}

export interface Setting {
  label: string;
  /** The values shown, in order. */
  values: string[];
  index: number;
  /** Left out of the screen (e.g. the opponents in a time trial). */
  hidden?: boolean;
  /** Its own card while it has the focus (else the screen's). */
  card?: HTMLElement;
  /** Drawn as a bar from the first value (empty) to the last (full); left and right stop at the ends. */
  slider?: boolean;
}

export interface SettingsOptions {
  title: string;
  section: Section;
  settings: Setting[];
  /** The card, refreshed by `change`. */
  card: HTMLElement;
  /**
   * Rows after the settings that do something when chosen (e.g. "Start race", or open another
   * screen), each with its own card if given. Confirm on a setting's row calls `accept`.
   */
  actions?: SettingsAction[];
  /** Confirm on a setting's row: that setting. */
  accept: (setting: Setting) => void;
  back: () => void;
  /** Called after a value changes, and when the screen shows. */
  change?: () => void;
  /** Shown under the rows (an online match's players). */
  below?: HTMLElement;
  strings: Strings;
}

export interface SettingsAction {
  label: string;
  run: () => void;
  card?: HTMLElement;
  /** Left out of the screen (e.g. the start, for a room's guests). */
  hidden?: boolean;
}

/** Settings changed with left and right, a card, and change, confirm and back prompts. */
export class SettingsScreen extends SectionScreen {
  private readonly rowEls: HTMLElement[] = [];
  private readonly valueEls: HTMLElement[] = [];
  private readonly actionLabels: HTMLElement[] = [];
  private focus = 0;

  constructor(private readonly options: SettingsOptions) {
    super(options.title, false);
    this.setAccent(options.section);
    // Many rows: the list starts higher.
    const rows = options.settings.length + (options.actions?.length ?? 0);
    this.element.classList.toggle("many", rows > 6);
    const ours = ourText();
    options.settings.forEach((setting, k) => {
      const row = document.createElement("div");
      row.className = "home-item home-setting";
      row.innerHTML = `${icon("chevron", "home-chevron")}<span class="home-label"></span><span class="home-value"><button type="button" class="home-step left" data-by="-1">${icon("chevron")}</button><span></span><button type="button" class="home-step" data-by="1">${icon("chevron")}</button></span>`;
      row.querySelector(".home-label")!.textContent = setting.label;
      for (const b of row.querySelectorAll<HTMLButtonElement>(".home-step")) {
        b.addEventListener("click", () => {
          this.setFocus(k);
          this.step(Number(b.dataset.by));
        });
      }
      row.addEventListener("mouseenter", () => this.setFocus(k));
      this.list.append(row);
      this.rowEls.push(row);
      this.valueEls.push(row.querySelector(".home-value > span")!);
    });
    for (const action of options.actions ?? []) {
      const k = this.rowEls.length;
      const row = document.createElement("button");
      row.type = "button";
      row.className = "home-item home-action";
      row.innerHTML = `${icon("chevron", "home-chevron")}<span class="home-label"></span>`;
      row.querySelector(".home-label")!.textContent = action.label;
      this.actionLabels.push(row.querySelector(".home-label")!);
      row.addEventListener("mouseenter", () => this.setFocus(k));
      row.addEventListener("click", () => action.run());
      this.list.append(row);
      this.rowEls.push(row);
      if (action.card) this.card.append(action.card);
    }
    for (const setting of options.settings) if (setting.card) this.card.append(setting.card);
    this.card.append(options.card);
    if (options.below) this.list.parentElement!.append(options.below);
    this.prompt(ours.change, "left", "← →");
    this.prompt(options.strings.HELP_CONFIRM ?? "Confirm", "accept");
    this.prompt(options.strings.HELP_BACK ?? "Back", "back");
  }

  command(command: MenuCommand): boolean {
    if (command === "left" || command === "right") this.step(command === "left" ? -1 : 1);
    else if (command === "up" || command === "down") this.move(command === "up" ? -1 : 1);
    else if (command === "accept") this.activate();
    else this.options.back();
    return true;
  }

  private activate(): void {
    const action = this.options.actions?.[this.focus - this.options.settings.length];
    if (action) action.run();
    else this.options.accept(this.options.settings[this.focus]!);
  }

  /** The focused row, skipping hidden settings. */
  private move(by: number): void {
    const n = this.rowEls.length;
    let k = this.focus;
    for (let i = 0; i < n; i++) {
      k = (k + by + n) % n;
      if (!this.rowEls[k]!.hidden) break;
    }
    this.setFocus(k);
  }

  private setFocus(index: number): void {
    this.focus = index;
    this.rowEls.forEach((row, k) => row.classList.toggle("focused", k === index));
    // The focused row's own card, else the screen's.
    const own =
      this.options.settings[index]?.card ??
      this.options.actions?.[index - this.options.settings.length]?.card;
    for (const a of this.options.actions ?? []) a.card?.classList.toggle("shown", a.card === own);
    for (const s of this.options.settings) s.card?.classList.toggle("shown", s.card === own);
    this.options.card.classList.toggle("shown", !own);
  }

  private step(by: number): void {
    const setting = this.options.settings[this.focus];
    if (!setting) return;
    const n = setting.values.length;
    setting.index = setting.slider
      ? Math.min(Math.max(setting.index + by, 0), n - 1)
      : (setting.index + by + n) % n;
    this.update();
    this.options.change?.();
  }

  private update(): void {
    this.options.settings.forEach((s, k) => {
      this.rowEls[k]!.hidden = Boolean(s.hidden);
      const value = this.valueEls[k]!;
      if (s.slider) {
        const fill = s.values.length > 1 ? (100 * s.index) / (s.values.length - 1) : 100;
        value.className = "home-slider";
        value.innerHTML = `<span class="home-slider-track"><span class="home-slider-fill" style="width: ${fill}%"></span></span><span class="home-slider-text"></span>`;
        value.querySelector(".home-slider-text")!.textContent = s.values[s.index] ?? "";
      } else value.textContent = s.values[s.index] ?? "";
    });
    const first = this.options.settings.length;
    this.options.actions?.forEach((a, k) => {
      this.rowEls[first + k]!.hidden = Boolean(a.hidden);
      this.actionLabels[k]!.textContent = a.label;
    });
  }

  /**
   * Shows the settings' and actions' values, labels and hidden flags as they are now (changed by
   * the caller, e.g. from a server), and the card (`change`).
   */
  refresh(): void {
    this.update();
    if (this.rowEls[this.focus]?.hidden) this.move(1);
    else this.setFocus(this.focus);
    this.options.change?.();
  }

  override show(): void {
    this.update();
    if (this.rowEls[this.focus]!.hidden) this.move(1);
    else this.setFocus(this.focus);
    this.options.change?.();
    super.show();
  }
}

export interface TextOptions {
  title: string;
  section: Section;
  /** The field's name, on its row. */
  label: string;
  card: HTMLElement;
  maxLength: number;
  /** Shown as dots. */
  secret?: boolean;
  /** Confirm: the text as typed (trimmed). */
  accept: (value: string) => void;
  back: () => void;
  strings: Strings;
}

/** One line of text to type (a name, a password), a card, and confirm and back prompts. */
export class TextScreen extends SectionScreen {
  private readonly input: HTMLInputElement;

  constructor(private readonly options: TextOptions) {
    super(options.title, false);
    this.setAccent(options.section);
    const row = document.createElement("label");
    row.className = "home-item home-setting home-text focused";
    row.innerHTML = `${icon("chevron", "home-chevron")}<span class="home-label"></span><input class="home-input" spellcheck="false" autocomplete="off" />`;
    row.querySelector(".home-label")!.textContent = options.label;
    this.input = row.querySelector("input")!;
    this.input.maxLength = options.maxLength;
    if (options.secret) this.input.type = "password";
    this.list.append(row);
    options.card.classList.add("shown");
    this.card.append(options.card);
    this.prompt(options.strings.HELP_CONFIRM ?? "Confirm", "accept");
    this.prompt(options.strings.HELP_BACK ?? "Back", "back");
  }

  /** The text to start from; call before showing. */
  set value(text: string) {
    this.input.value = text;
  }

  command(command: MenuCommand): boolean {
    if (command === "accept") this.options.accept(this.input.value.trim());
    else if (command === "back") this.options.back();
    else return false;
    return true;
  }

  override show(): void {
    super.show();
    this.input.focus();
    this.input.select();
  }

  override hide(): void {
    this.input.blur();
    super.hide();
  }
}

/** The project's repository, linked from the home screen. */
const REPOSITORY = "https://github.com/mateogauthier/Project-Speed-R";

/** The home screen's items: the original's main menu without the ones the port won't have. */
type HomeItem = "SinglePlayer" | "MultiPlayer" | "Options" | "Replay";

export type HomeActions = Partial<Record<HomeItem, () => void>>;

/**
 * The home screen: the original's main menu items without the track editor and the tutorial
 * (not planned for the port) and the PC's quit (a page has nothing to quit to).
 */
export function homeScreen(strings: Strings, actions: HomeActions): ListScreen {
  const text = (id: string) => menuText(`[ID_${id}]`, strings);
  const ours = ourText();
  const items: [HomeItem, string, Section, string][] = [
    ["SinglePlayer", "SINGLE_PLAYER", "player", "flag"],
    ["MultiPlayer", "MULTI_PLAYER", "player", "flags"],
    ["Options", "MENU_OPTIONS", "options", "gear"],
    ["Replay", "MENU_REPLAY", "main", "replay"],
  ];
  return new ListScreen({
    title: text("MAIN_MENU"),
    section: "main",
    brand: true,
    strings,
    links: [
      { label: ours.github, href: REPOSITORY, icon: "github" },
      { label: ours.issues, href: `${REPOSITORY}/issues`, icon: "issue" },
    ],
    items: items.map(([name, id, section, art], k) => {
      const locked = !actions[name];
      return {
        name,
        label: text(id),
        num: `0${k + 1}`,
        section,
        locked,
        card: makeCard(art, text(id), locked ? `${ours.soon} · ${ours[name]}` : ours[name]),
      };
    }),
    accept: (item) => actions[item.name as HomeItem]?.(),
  });
}

/** Where the page reopens after a language change (its texts are read once, at the start). */
const REOPEN_KEY = "speed-r.reopen";

/** Whether the page was reloaded from the options screen; clears the note. */
export function reopenOptions(): boolean {
  const reopen = sessionStorage.getItem(REOPEN_KEY) === "options";
  sessionStorage.removeItem(REOPEN_KEY);
  return reopen;
}

/**
 * The options screen (ours; the original's options aren't used): the language and the controls.
 * Left and right choose the language, confirm applies it (the page reloads in the new language
 * and comes back here), back leaves without changing it. The controls row opens their screen.
 */
export function optionsScreen(
  strings: Strings,
  back: () => void,
  openControls: () => void,
  openGraphics: () => void,
  openName: () => void,
  openSound: () => void,
): SettingsScreen {
  const ours = ourText();
  const card = makeCard("globe", "", ours.Language);
  const title = card.querySelector(".home-card-title")!;
  const language: Setting = {
    label: strings.OPTIONS_LANGUAGE ?? "Language",
    values: LANGUAGES.map((l) => l.name),
    index: 0,
  };
  const current = () => LANGUAGES.findIndex((l) => l.file === currentLanguage());
  const screen = new SettingsScreen({
    title: menuText("[ID_MENU_OPTIONS]", strings),
    section: "options",
    settings: [language],
    card,
    actions: [
      {
        label: strings.OPTIONS_AUDIO ?? "Audio",
        run: openSound,
        card: makeCard("sound", strings.OPTIONS_AUDIO ?? "Audio", ours.Sound),
      },
      {
        label: ours.graphics,
        run: openGraphics,
        card: makeCard("display", ours.graphics, ours.Graphics),
      },
      {
        label: strings.OPTIONS_CONTROLS ?? "Controls",
        run: openControls,
        card: makeCard("gamepad", strings.OPTIONS_CONTROLS ?? "Controls", ours.Controls),
      },
      {
        label: ours.onlineName,
        run: openName,
        card: makeCard("flags", ours.onlineName, ours.OnlineName),
      },
    ],
    strings,
    change: () => (title.textContent = language.values[language.index]!),
    accept: () => {
      const choice: Language = LANGUAGES[language.index]!.file;
      if (choice === currentLanguage()) return;
      setLanguage(choice);
      sessionStorage.setItem(REOPEN_KEY, "options");
      location.reload();
    },
    back: () => {
      // A choice left without confirming is dropped.
      language.index = current();
      back();
    },
  });
  language.index = current();
  return screen;
}

/**
 * The graphics options (ours, graphics.ts): left and right change a value, which applies at once
 * (`change`); confirm and back leave. Anisotropy and antialiasing offer only the levels the GPU
 * has.
 */
export function graphicsScreen(
  strings: Strings,
  current: Graphics,
  limits: { maxAnisotropy: number; maxSamples: number },
  change: (next: Graphics) => void,
  back: () => void,
): SettingsScreen {
  const ours = ourText();
  const times = (n: number) => `${n}×`;
  const anisotropy = ANISOTROPY_LEVELS.filter((n) => n <= Math.max(1, limits.maxAnisotropy));
  const samples = SAMPLE_COUNTS.filter((n) => n <= limits.maxSamples);
  const filterNames: Record<ScreenFilter, string> = {
    full: ours.filterFull,
    ps2: ours.filterPs2,
    wii: ours.filterWii,
    off: ours.off,
  };
  const setting = <T>(label: string, all: readonly T[], value: T, name: (v: T) => string) => {
    // A saved value the GPU lacks shows as the nearest one below it.
    let index = all.indexOf(value);
    if (index < 0) index = all.length - 1;
    return { setting: { label, values: all.map(name), index } as Setting, all };
  };
  const rows = {
    scale: setting(ours.resolution, SCALES, current.scale, (n) => `${Math.round(n * 100)}%`),
    anisotropy: setting(ours.anisotropy, anisotropy, current.anisotropy, (n) =>
      n === 1 ? ours.off : times(n),
    ),
    samples: setting(ours.antialiasing, samples, current.samples, (n) =>
      n === 0 ? ours.off : `${times(n)} MSAA`,
    ),
    filter: setting(ours.screenFilter, FILTERS, current.filter, (f) => filterNames[f]),
  };
  const card = makeCard("display", ours.graphics, `${ours.Graphics} ${ours.reloadNote}`);
  return new SettingsScreen({
    title: ours.graphics,
    section: "options",
    settings: Object.values(rows).map((r) => r.setting),
    card,
    strings,
    change: () =>
      change({
        scale: rows.scale.all[rows.scale.setting.index]!,
        anisotropy: rows.anisotropy.all[rows.anisotropy.setting.index]!,
        samples: rows.samples.all[rows.samples.setting.index]!,
        filter: rows.filter.all[rows.filter.setting.index]!,
      }),
    accept: back,
    back,
  });
}

/**
 * The sound options: the original's three volumes (its option texts), as sliders in tenths. Each
 * change applies at once (`change`); confirm and back leave.
 */
export function soundScreen(
  strings: Strings,
  current: SoundSettings,
  change: (next: SoundSettings) => void,
  back: () => void,
): SettingsScreen {
  const ours = ourText();
  const steps = Array.from({ length: VOLUME_STEPS + 1 }, (_, k) => `${(100 * k) / VOLUME_STEPS}%`);
  const slider = (label: string, value: number): Setting => ({
    label,
    values: steps,
    index: Math.round(value * VOLUME_STEPS),
    slider: true,
  });
  const music = slider(strings.OPTIONS_MUSIC_VOLUME ?? "Music Volume", current.music);
  const sound = slider(strings.OPTIONS_SFX_VOLUME ?? "Sound FX Volume", current.sound);
  const speech = slider(strings.OPTIONS_SPEECH_VOLUME ?? "Speech Volume", current.speech);
  return new SettingsScreen({
    title: strings.OPTIONS_AUDIO_MENU ?? "Audio Options",
    section: "options",
    settings: [music, sound, speech],
    card: makeCard("sound", strings.OPTIONS_AUDIO ?? "Audio", ours.Sound),
    strings,
    change: () =>
      change({
        music: music.index / VOLUME_STEPS,
        sound: sound.index / VOLUME_STEPS,
        speech: speech.index / VOLUME_STEPS,
      }),
    accept: back,
    back,
  });
}

/** The pause menu's items: the original's, without the championship's and the editor's. */
type PauseItem = "ResumeGame" | "Restart" | "Controls" | "QuitGame";

/**
 * The pause menu (ours, in place of the original's `pause_menu`), over the race: the original's
 * items (resume, restart, quit) with their texts, and ours, the controls. Back resumes, as the
 * pause button does.
 */
export function pauseScreen(strings: Strings, actions: Record<PauseItem, () => void>): ListScreen {
  const ours = ourText();
  const items: [PauseItem, string, string][] = [
    ["ResumeGame", strings.RESUME_GAME ?? "Resume Game", "play"],
    ["Restart", strings.RESTART_RACE ?? "Restart Race", "restart"],
    ["Controls", strings.OPTIONS_CONTROLS ?? "Controls", "gamepad"],
    ["QuitGame", strings.QUIT_GAME ?? "Quit Game", "exit"],
  ];
  const screen = new ListScreen({
    title: ours.paused,
    section: "main",
    strings,
    items: items.map(([name, label, art]) => ({
      name,
      label,
      ...(name === "Controls" ? { section: "options" as const } : {}),
      card: makeCard(art, label, name === "Controls" ? ours.Controls : ours[name]),
    })),
    accept: (item) => actions[item.name as PauseItem](),
    back: actions.ResumeGame,
    backLabel: strings.HELP_RESUME ?? "Resume",
  });
  screen.element.classList.add("over-race");
  return screen;
}
