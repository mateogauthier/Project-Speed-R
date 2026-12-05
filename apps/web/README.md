# apps/web

The playable site. Players enter their invite and the game downloads the assets from the server. The browser caches them, so later visits load instantly.

Assets are loaded only through the engine's `AssetSource` interface (`HttpAssetSource` for now), never through hard-coded URLs.
