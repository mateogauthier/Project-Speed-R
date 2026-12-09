# FSB sample banks and the FEV event file (FMOD Ex)

The game's audio is FMOD Ex with FMOD Designer. Sounds sit in loose files next to the data zip (`DATA/PS2_PS2/SOUNDS/` on the PS2, `files/wii_wiics/sounds/` on the Wii): sample banks (`.fsb`) hold the recorded audio, and one event file (`.fev`) describes the events the code plays (which samples, volume, pitch, 3D settings, parameters). Both are decoded (`packages/formats/src/fsb.ts`, `fev.ts`); the extractor writes the samples as audio files and the events as JSON.

## Banks

| Bank (PS2)     | Samples | Content                                                                                                                                      | Format (PS2)                  |
| -------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `MUSIC.FSB`    | 57      | Per track: race theme, `Ambient`, `Zone`, `RivalBattle`, `RaceLost`, `RewardPlace`, `RewardWin`; seven generic songs; the instrumental theme | stereo, 44.1 kHz, interleaved |
| `SPEECH.FSB`   | 1707    | Driver lines, named by character code and event (e.g. `SPAlliAccept1`)                                                                       | mono, 22.05 kHz               |
| `GAME.FSB`     | 31      | Engine loops (low, mid, high), boost layers, skid, scrape, crashes, explosion, car-fu, lap bell, applause, health alarm                      | mono, 22.05 / 44.1 kHz        |
| `MENU.FSB`     | 4       | Menu sounds                                                                                                                                  | mono                          |
| `MENU_MUS.FSB` | 1       | The menu's one-minute loop                                                                                                                   | stereo, 22.05 kHz             |

All PS2 samples are PS-ADPCM ("VAG"). The Wii has the same banks, with fewer music tracks (50) and more game sounds (38), in GameCube DSP-ADPCM at 48 kHz for music. Its speech is split into an FSB3 bank of low-quality lines (`character speech.fsb`) and `standalone.fsb`. The PS2 banks are the extractor's source; the Wii's aren't used.

## Layout

A bank is a header, one header per sample, then the samples' data back to back (no padding between them; each sample's size is in its header).

**Bank header.** FSB4: 48 bytes, starting `FSB4`, then the sample count, the size of the sample headers, the size of the data, the version (0x40000) and the bank flags, then a hash and a GUID we don't use. FSB3 (one Wii bank): 24 bytes, the same fields without the hash and GUID, version 0x30001.

**Sample header.** Starts with its own size (80 bytes, more when codec data follows), then:

| Offset     | Size   | Field                                                                                    |
| ---------- | ------ | ---------------------------------------------------------------------------------------- |
| 2          | 30     | Name: the original `.wav` file name, cut at 30 characters (not always terminated)        |
| 32         | 4      | Length in sample frames                                                                  |
| 36         | 4      | Size of the encoded data, bytes                                                          |
| 40, 44     | 4, 4   | Loop start and end, in frames                                                            |
| 48         | 4      | Mode flags (below)                                                                       |
| 52         | 4      | Default rate, Hz                                                                         |
| 56, 58, 60 | 2 each | Default volume (0–255), pan, priority                                                    |
| 62         | 2      | Channels                                                                                 |
| 64, 68     | 4, 4   | 3D minimum and maximum distance (floats)                                                 |
| 72–79      |        | Rate, volume and pan variation                                                           |
| 80         |        | DSP-ADPCM only: 46 bytes per channel, starting with 16 big-endian predictor coefficients |

Mode bits seen: 0x20 mono, 0x40 stereo, 0x1000 (on positional sounds), 0x80000, 0x800000 PS-ADPCM, 0x2000000 DSP-ADPCM. No sample has a loop bit; looping comes from the event file.

## Channels

Bank flag 0x10 means each channel's data is stored whole, one after the other. Without it the channels alternate in small blocks: whole 16-byte frames for PS-ADPCM, every 2 bytes for DSP-ADPCM. Found by decoding the same music from both discs: only these sizes give channels that match (correlation 0.4 on both; 0.89 for the flagged menu music) with the same roughness on both platforms. Every other block size gives uncorrelated channels.

Some PS-ADPCM samples carry one frame more than their length needs; it's padding.

## Codecs

**PS-ADPCM** (16-byte frames of 28 samples): byte 0 holds a filter index (high nibble, 0–4) and a shift (low nibble), byte 1 flags, then 14 bytes of 4-bit values, low nibble first. Each value is placed in the top bits of a 16-bit number, shifted right by the shift, and added to a prediction from the two previous samples with the filter's pair of weights (in 64ths: 0/0, 60/0, 115/−52, 98/−55, 122/−60).

**DSP-ADPCM** (8-byte frames of 14 samples): byte 0 holds a coefficient pair index (high nibble) and a scale exponent (low nibble), then 7 bytes of 4-bit values, high nibble first. Each value is scaled by 2^exponent, and added to a prediction from the two previous samples with the pair of coefficients from the sample header (in 2048ths), rounded.

## Extractor output

One file per sample: `sounds/<bank>/<name>.opus` (Ogg Opus) when the CLI finds an `ffmpeg` with libopus, else `sounds/<bank>/<name>.wav` (16-bit PCM at the sample's own rate; `--wav` forces it). The encoder is passed in by the caller (`SoundEncoder`, `packages/extractor/src/ffmpeg.ts`), so the extractor's core stays browser-safe; a sound it fails on is kept as WAV with a warning. Bitrates (`SOUND_BITRATES`, ours): 128 kb/s for stereo, 32 kb/s for speech, 48 kb/s for the other mono sounds; the sources are 4-bit ADPCM, so more buys nothing. Opus always decodes at 48 kHz. Plus `sounds/<bank>.json` listing the samples in bank order with their header fields (rate, channels, length, loop points, mode, default volume and pan, 3D distances). Names are made file-safe; samples whose cut names collide get `_2`. `sounds/sraudio.fev` is copied as it is, and written as `sounds/sraudio.json` (below). The PS2 banks hold about 2.5 hours of audio (84 minutes of music, 63 of speech): about 100 MB as Opus (music 79 MB, speech 19 MB; about 50 s to encode), about 1 GB as WAV.

For the client: decoded WebAudio buffers are 32-bit floats, so all of the music decoded would take about 1.9 GB of memory. Play music through a media element (streamed, decoded as it plays), decode the game sounds at race start, and speech per line.

## The event file (`SRAUDIO.FEV`)

FMOD Designer's compiled project, `FEV1` version 0x350000 (36 KB). The code plays events by path (`Game/Car_Engine_002`, relative to `sraudio/SR/Sounds`); each event says what to play from the banks and how. Mapped from the file itself: every byte is accounted for, and every sample the events play points at the FSB sample of the same name. (An older FEV1 layout is partly described by the xoreos project's loader; this version's bank, event and sound records differ from it.)

Little-endian throughout. Strings are a 32-bit length (counting a trailing NUL) and the bytes. In file order:

1. **Header.** `FEV1`, the version, two words we don't use, the project name (`SRAudio`).
2. **Banks.** A count, then per bank: a load mode (0x200 loaded into memory, 0x80 streamed), the most streams or instances at once, the name. Six: `menu`, `game`, `music` (streamed), `Character Speech` (streamed; the PS2's `SPEECH.FSB`), `car`, `menu_mus`. The `car` bank isn't on the disc; only unused sounds point at it.
3. **Categories.** A tree: name, volume, pitch, two words, a child count, the children. `master` holds `music` (volume 0.485), `effects` (`game`, `menu`) and `speech`. The volumes multiply down the tree.
4. **Event groups.** A count, then per group: name, user properties, subgroup count, event count, the subgroups, the events. `SR/Music` (themes per situation: `Glory Theme`, `Race Lost`, `Reward Place`, `Reward Win`, `Rival Battle`, `Zone`, plus the race themes), `SR/Sounds/Game` (21 events), `SR/Sounds/Menu` (4), `SR/Sounds/Speech` (1), `Menu_Music`, `UI`. 85 events in all.
5. **Sound definition templates.** A count, then 60 bytes each: play mode (0 sequential, 1 random, 2 random without repeats, 3 sequential without repeats, 4 shuffle, 5 programmer-selected), spawn time min and max, most sounds spawned, volume, then fields we don't use.
6. **Sound definitions.** A count (112), then per definition: name, template index, wave count, the waves. A wave is a type and a weight, then for type 0 (a sample) the original file path, the bank name, the sample's index in the bank's FSB and its length in milliseconds; type 3 (a programmer sound, chosen by the code: the speech) has nothing more.
7. **Reverbs.** A count, then name and 132 bytes of settings each (`Tunnel Reverb`, `scarycave`, `waterroom`; not identified).
8. **Music.** FMOD's interactive-music data: here an empty `comp` chunk (8 bytes). The game's music is plain events.

User properties are a count, then per property: name, type (0 integer, 1 float, 2 string), value. The music events have one, `Theme` (1 on a track's theme, 0 on the generic songs), which the music code reads.

**Events.** A word giving the kind (0x10 simple, 0x08 complex), the name, then a 128-byte header shared by both:

| Offset | Field                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------------- |
| 0x00   | Volume                                                                                                            |
| 0x04   | Pitch (one event: −0.185)                                                                                         |
| 0x08   | Pitch randomisation                                                                                               |
| 0x0c   | Volume randomisation                                                                                              |
| 0x10   | Priority (0, 5, 10, 100, 128)                                                                                     |
| 0x14   | Most playbacks at once (1–7)                                                                                      |
| 0x18   | Mode: FMOD's flags, 0x8 2D or 0x10 3D, with 0x40000 head-relative or 0x80000 world-relative, 0x100000 log rolloff |
| 0x1c   | 3D minimum distance (1–50)                                                                                        |
| 0x20   | 3D maximum distance (7000–10000)                                                                                  |
| 0x48   | 3D cone angles (360)                                                                                              |
| 0x54   | What happens past the most playbacks (1, 3, 4)                                                                    |
| 0x68   | Fade-in, milliseconds                                                                                             |
| 0x6c   | Fade-out, milliseconds (2000 on the theme music)                                                                  |

The rest of the header (speaker levels, other flags) isn't identified; the parser keeps it.

A **simple** event follows with 62 bytes, the second word of which is the index of the one sound definition it plays. A **complex** event follows with its layers, its parameters and its user properties. Both end with a word (always 1) and the category's path (`effects/game`).

A **layer** is a 16-bit flag word, a priority, the index of the parameter that drives it (−1: none), a sound count and an envelope count, then the sounds and the envelopes. A **sound** in a layer (58 bytes) is a 16-bit sound definition index, its start and length on the parameter (0–1), two words, a loop count (−1: forever), whether its pitch follows the parameter, the parameter value where it plays at its own pitch, the pitch at the parameter's minimum, a float, its volume, the widths of the crossfades at its two ends (−1: none), and two words (curve shapes, 2 or 5). An **envelope** is three words, a kind (12 on volume curves; 20 and 21 on others, likely pitch), a point count, the points (position on the parameter, value, curve), and two words. A **parameter** is its name, a float, its minimum and maximum, flags, a float, the number of envelopes it drives, and a word.

**What the game's events are.** The race music is simple events that play one track each, with a 2-second fade-out (the zone and generic songs are complex events with a 1 s fade-in and 0.5 s fade-out). The effects are mostly simple events with 3D distances: skid, scrape (a complex event with one parameter), four boost bursts, explosion, impacts and the shunt (all `Impact`s pick one of seven crash samples at random), jack jump, lap bell, lap record, finish, health refill and warning, the speed-up square, boost full. `boost_loop` layers two samples on `boost_level` (1–4). The two engines, `Car_Engine_002` and `002b`, are complex events with parameters `rpm` and `load` (both 0–1): a layer crossfading the low, mid and high engine loops along `rpm` with pitch following it, then a grumble and a rocket-like loop (and on `002` a second engine loop), each with volume (and some kind-20) curves on `rpm`; `load` drives no envelope. How the code drives them: [../executable/audio.md](../executable/audio.md#engine-sound). Speech is one event whose sound is a programmer sound: the code picks the line.

**Extractor output.** `sounds/sraudio.json` (`fevJson`): the parsed file, events listed flat with their full path (`SR/Sounds/Game/Skid_001`), each bank with its PS2 file (`FEV_BANK_FILES`: `Character Speech` is `speech`), and each sample wave with the asset written for it (`asset`). Waves keep only their file's base name: the stored paths are the sound designer's own and aren't needed.

## Open

- The rest of the event header, the reverb settings, and the unnamed fields of layers, sounds and parameters.
- What mode bits 0x1000 and 0x80000 on samples mean.
