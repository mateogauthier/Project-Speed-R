# Menu music

The menus play the songs listed in `music/playlist.json`, from this folder. The songs and the playlist are the server operator's own and are never committed (`.gitignore` keeps only this notice). Use music you're allowed to play to your players.

```json
{
  "songs": [{ "file": "some-song.mp3", "title": "Song title", "artist": "Who made it" }]
}
```

`file` is relative to this folder. Any format the browser plays works (MP3, Ogg, Opus, M4A). Without a playlist the menus are silent. The development server (`pnpm web`) serves this folder at `/music/`.
