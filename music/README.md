# Menu music

The menus play the songs listed in `playlist.json`, from this folder, with a "now playing" plate naming each song and its artist (`apps/web/src/menu-music.ts`). The development server (`pnpm web`) serves this folder at `/music/`.

## Songs

All from [Pixabay](https://pixabay.com/music/), under the [Pixabay Content License](https://pixabay.com/service/license-summary/): free to use in a project, with no attribution required (given here anyway). The licence doesn't allow distributing the files on their own, apart from a project like this one.

| Song                               | Artist        | Pixabay id | File                                                          |
| ---------------------------------- | ------------- | ---------- | ------------------------------------------------------------- |
| Extreme Racing                     | StudioKolomna | 636589     | `studiokolomna-extreme-racing-636589.mp3`                     |
| Speed Racing Music                 | IEPMusic      | 615206     | `iepmusic-speed-racing-music-615206.mp3`                      |
| Phonk                              | AudioGreen    | 167055     | `audiogreen-phonk-167055.mp3`                                 |
| Energetic Fast Violin Driven Music | AllWorldMusic | 260272     | `allworldmusic-energetic-fast-violin-driven-music-260272.mp3` |
| Speed Beats                        | JoyInSound    | 390227     | `joyinsound-speed-beats-390227.mp3`                           |

## Adding or changing songs

Only add music whose licence allows shipping it with the project, and credit it in the table above. Each song is one entry in `playlist.json`:

```json
{ "file": "some-song.mp3", "title": "Song title", "artist": "Who made it" }
```

`file` is relative to this folder. Any format the browser plays works (MP3, Ogg, Opus, M4A). Without a playlist the menus are silent.
