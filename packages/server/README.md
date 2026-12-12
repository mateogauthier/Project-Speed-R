# @speed-r/server

Run by the operator, who supplies the game dumps.

- **Now:** the race server (`pnpm server`; see [docs/gameplay/online.md](../../docs/gameplay/online.md)). One room on a WebSocket: it runs races with `RaceSim` from the extraction on disk, the players who joined in the first seats and bots in the rest, takes the players' controls and sends the cars to every browser (`#play=<host:port>&car=<id>` or `#watch=<host:port>` in the web app).
- **Planned:** serving the web app, and the `extracted/` assets to **invited players only** (invite code / password). Never expose assets on a public, unauthenticated URL.
- **Planned:** lobbies, the player's own car predicted ahead, server-authoritative race state, lap and checkpoint validation.
