# @speed-r/server

Run by the operator, who supplies the game dumps.

- **Now:** the race server (`pnpm server`; see [docs/gameplay/online.md](../../docs/gameplay/online.md)). A lobby on a WebSocket (`lobby.ts`) where players create and join rooms; each room (`room.ts`) has a host who sets up and starts its races. It runs them with `RaceSim` from the extraction on disk, the room's players in the first seats and bots in the rest, takes the players' controls and sends the cars to every browser (the web app's Multiplayer menu).
- **Planned:** serving the web app, and the `extracted/` assets to **invited players only** (invite code / password). Never expose assets on a public, unauthenticated URL.
- **Planned:** lobbies, server-authoritative race state, lap and checkpoint validation.
