# @speed-r/server

Run by the operator, who supplies the game dumps.

- Serves the web app.
- Serves `extracted/` assets to **invited players only** (invite code / password). Never expose assets on a public, unauthenticated URL.
- Multiplayer: lobbies, server-authoritative race state, lap and checkpoint validation.
