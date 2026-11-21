# FM-1 Controller

An instrument plugin (VST3 and CLAP, macOS and Windows) that plays and programs the **M-VAVE FM-1** hardware synth from a DAW. Notes and parameter changes go straight to the FM-1's MIDI port, and the voice is saved in the project and sent again when the project loads.

**It also works without the unit.** A software FM-1 is built in: when no FM-1 is connected, and for every offline render, the plugin makes the sound itself from the same messages. See [Built-in synth](#built-in-synth).

Status: first working version. Verified against the hardware outside a DAW on macOS and on Windows 11 (see [Verified on Windows](#verified-on-windows)) and inside FL Studio on macOS (26.1.5, see [Verified in FL Studio](#verified-in-fl-studio)) and on Windows (26.1.6, see [In FL Studio on Windows](#in-fl-studio-on-windows)); the built-in synth is verified in a VST3 host on both systems and against the hardware, but not yet inside FL Studio.

## What it does

- **Notes** from the host go to the FM-1 with their timing inside the audio block kept (CoreMIDI timestamps). Sustain pedal (CC 64) is forwarded.
- **All 145 DX7 voice parameters** are host parameters (`OP1 Level`, `Algorithm`, ...), so they can be automated and are stored with the project. Only parameters that differ from what the unit holds are sent.
- **Effects**: the FM-1's 24 effect controllers (filter, reverb, delay, distortion, chorus, phaser) are parameters too. They are sent only while **Control Effects** is on; it is off by default, so the plugin leaves the unit's own effect settings alone until you ask.
- **Panic** sends a note-off for every key. **Resend Voice** sends the whole voice again, for when the unit was edited on its own knobs. Each fires once when switched on; switch it off to arm it again.
- **Note Channel** / **Effect Channel** default to 1 and 2, the FM-1's defaults.
- **Sound** (Auto / FM-1 only / Built-in synth / Both): what makes the sound; see [Built-in synth](#built-in-synth).
- **FM-1+VA Firmware** (off by default): switch it on if the unit runs Baud Girl's FM-1+VA firmware. The voice's LFO speed and delay then also go out as CC 76 and 78, which is the only way they reach that firmware's LFO, and **Volume** (CC 7) becomes a master volume. Stock M-VAVE firmware ignores all three. Volume needs the note and effect channels to differ, because on a shared channel CC 7 is the reverb mix.

It talks to the FM-1 directly and finds it by name (a MIDI output containing `FM-1`), so the host's own MIDI routing and port numbers do not matter. Set `FM1_MIDI_OUT` to a fragment of another output's name to send somewhere else, for example a virtual port when testing.

### Editor window

The editor brings over the FM-1 workbench app's features that make sense inside a DAW. Everything it changes goes through the host's parameters, so edits are automatable, undoable in the host and saved with the project.

- **Library** (left): the voice library you built from your own DX7 banks (see "Voices" in the top-level README; none ship with the project). Search by name or bank, filter by category, click a voice to load it. "Play on load" plays a short note so you hear it.
- **Voice**: the algorithm (with which operators are heard and what modulates what), all six operators side by side, and the voice-wide parameters. Drag a value, or double-click to type.
- **Generate**: Randomize in a style (any, keys, bass, pad, bell, pluck), Mutate by an amount, and Morph between two captured voices. Undo is in the top bar.
- **Effects**: the six effects, and "use distortion as output trim", the only volume control the FM-1 accepts over MIDI.
- **Drum kit**: see below.
- **Speech**: see below.
- **Beat**: duck, gate, filter pump, synced delay and LFO, in time with the host; see below.
- Top bar: what is playing (the FM-1, the built-in synth, or both) and the **Sound** menu, voice name, Init, Undo, Play, Resend, Panic.

The library is `app/library/index.json` in the workbench folder, which the plugin looks for in this order:

1. the folder named by the `FM1_WORKBENCH` environment variable;
2. the folder named in `workbench-path.txt` in the plugin's support folder (one line; `~/` is understood). The support folder is `~/Library/Application Support/FM-1 Controller/` on macOS and `%APPDATA%\FM-1 Controller\` on Windows. Use this for a DAW started from the Finder or the Start menu, which never sees shell environment variables;
3. a `library` folder inside the support folder;
4. `fm1-workbench`, then `fm1-workbench-main`, in your home folder.

Without a library the editor still works, with a message in place of the list. The workbench's sequencer and MIDI file player are not ported: the host's Piano roll and playlist do those jobs.

### Built-in synth

The plugin contains a software FM-1: a six-operator DX7-compatible engine with the unit's six effects. It is fed exactly the messages the plugin sends to the hardware (single-parameter changes, notes, controllers), so the voice editor, the library, generators, kits, effects and speech all work on it unchanged.

The **Sound** parameter chooses what plays:

| Sound | With the FM-1 connected | Without it | Offline render |
|---|---|---|---|
| **Auto** (default) | the FM-1; the plugin's own output is silent | the built-in synth | the built-in synth |
| **FM-1 only** | the FM-1 | nothing | nothing |
| **Built-in synth** | the built-in synth; the unit is left alone | the built-in synth | the built-in synth |
| **Both** | both, from the same messages | the built-in synth | the built-in synth |

So a project made with the unit can be bounced offline, or opened on a machine that has no FM-1, and still sounds. When the unit appears or disappears in Auto, held notes are released where they were started and the whole voice is sent to whichever takes over.

It is a port of the workbench's Software FM-1 (`app/fm1-synth.js`), which the workbench fitted to measurements of the unit: 0.75 dB per output-level step, feedback strength, velocity response, pitch-envelope speed, LFO depths, the output's treble roll-off (see `FINDINGS.md`). `cargo test` renders 15 sets of messages through this port and through the workbench's synth in Node and requires the whole output, high-pass included, to agree; it does to within 0.00000003 of full scale. Two things found by measuring the unit for this plugin, and the workbench's synth and its Android port have both since 2026-10-15:

- **A 20 Hz high-pass on the output**, as the unit has. Without it some voices carry a slowly wandering offset (up to −5 dB of the signal on a library lead) that the unit does not.
- **The sustain pedal holds notes.** A pedalled note used to fade as if released.

One differs on purpose: the **level**, matched to the FM-1's own USB audio at the unit's full volume (the workbench's default is 4.9 dB louder).

Details that follow the hardware:

- **Firmware**: the synth behaves as the firmware the **FM-1+VA Firmware** switch names. Stock: LFO fixed at 5.8 Hz, detune 2.8 cents per step, no volume control. FM-1+VA: the LFO follows the voice at the unit's measured speeds (Dexed's table, 0.065 to 50.9 Hz), detune 0.9 cents per step, **Volume** works.
- **Velocity** is the unit's: scaled to 0-99, then Dexed's table, so 127 plays the stored level. Measured on the unit at 43 velocities, within 0.2 dB.
- **Effects** are heard only while **Control Effects** is on, since only then are the effect values sent. They are standard designs with ranges chosen to feel like the unit's, not copies: the unit's own algorithms are unpublished.
- A parameter change affects the next note, not notes already sounding, as on the unit.
- **Kit Lookahead** is not applied when only the synth plays: it takes in a voice change at once, so kit hits are not delayed and no latency is reported.
- Sixteen voices; a seventeenth note takes a released voice, or else the oldest. Mono, on both output channels.

Not emulated: the unit's stored presets, pitch bend and the mod wheel (the plugin sends none of them).

`examples/render.rs` renders a voice on the synth to a WAV file with no host: `cargo run --release --example render -- out.wav [library index] [note] [seconds] [va]`. One voice renders about a thousand times faster than real time on an Apple M4.

### Drum kit mode

With **Kit Mode** on, each key plays its own track's voice instead of the voice parameters: the plugin sends the differences between voices just before each hit, and a ringing hit keeps the sound it started with. Kits come from `app/library/kits.json`, which the workbench's `build_kits.py` makes from your library by measuring drum voices on the unit, with tracks on consecutive keys from MIDI note 36 (C3 in FL Studio). Each track has a key, a pitch, a voice and the workbench's drum macros (level, decay, release, tone, punch, grit). Select a track and click a library voice to replace its sound. The kit is saved with the project. Keys without a track are silent.

**Kit Lookahead** (default 20 ms): the unit needs up to about 14 ms to take in a voice change, and a note sent straight after it waits behind it. So the change is sent when the hit arrives and the note this much later; every hit is late by the same amount, which the plugin reports to the host as latency so it can line the hits up with other tracks. Set it to 0 for the least delay when playing live.

### Speech

Type a phrase in the **Speech** tab and the FM-1 speaks it: one DX7 voice per 20 ms, about fifty notes a second. **Speak** plays it; with **Speech Mode** on, a MIDI note starts the phrase at that note's pitch (keys 36 to 60, the workbench's Pitch range; notes outside it use the nearest), so phrases can be placed and pitched in the Piano roll. A new note restarts it. The tab has the workbench's controls: character (feminine, child, robot, whisper, singer, old radio, ...), intonation, smoothness, diphthongs, voice design, pitch, speed, accent and brightness, and it shows how the text was read (numbers, abbreviations, guessed pronunciations). The phrase and its settings are saved with the project.

**The speech engine is the workbench's own `app/speech.js`, run unmodified** in an embedded JavaScript engine (QuickJS) on its own thread. Nothing is ported, so the plugin speaks exactly as the workbench does and picks up changes to that code the next time it loads. `src/speech_glue.js` mirrors what the workbench's Speech tab does to build a phrase. It needs `speech.js`, `dx7.js` and `speech/{units.json,cmudict.txt,pos.json}` in the workbench's `app/` folder (found as above; no voice library is needed for speech); without them the tab says speech is unavailable and everything else works. The engine starts only when a phrase is first needed, and each phrase is compiled for all 25 pitches (about 20 ms each), the chosen one first.

With Speech Mode on but no phrase compiled (nothing typed yet, or the engine unavailable), notes play the voice as usual and the top bar says so; the plugin never goes mute. Some hosts keep the typing keyboard for themselves, so the tab also has **Paste**, which takes the text from the clipboard.

While it speaks the FM-1 can do nothing else: host notes are ignored, and the phrase overwrites the unit's voice, which the plugin sends again afterwards. The engine schedules the first note about 50 ms after the trigger, to get the first voice into the unit; the Speak button adds 60 ms, as the workbench does. This has not been measured on the unit. Speaking from a recording, which the workbench also offers, is not included.

### Beat-linked effects

The **Beat** tab gives the FM-1 effects that move in time with the host. While the host plays, the plugin follows its beat position; while it is stopped, the plugin counts the beat itself from the tempo, so a part played by hand still moves in time. All nine controls are host parameters, so they can be automated.

| Effect | What it does | Needs |
|---|---|---|
| **Duck** (Every, Depth, Release) | The volume dips on every note length chosen and comes back over Release: the pumping of a sidechain compressor, with no sidechain | FM-1+VA firmware switch on, or the stock-firmware trim (below) |
| **Gate** (Pattern, Depth) | Chops the volume in a pattern of sixteenths: Eighths, Off-beats, Sixteenths, Trance, Gallop, Tresillo | the same |
| **Filter pump** (Every, Depth) | Closes the filter cutoff on the beat by Depth steps and opens it again over the duck's Release | Control Effects and the Filter on |
| **Delay sync** (Echo) | Sets the delay time to a note length at the host's tempo, and follows tempo changes | Control Effects and the Delay on |
| **LFO sync** (Cycle) | Sets the voice's LFO speed to the one nearest to one cycle per note length | FM-1+VA firmware switch on |

Note lengths: 1/1, 1/2, 1/4, 1/8, 1/16, dotted 1/4 and 1/8, and 1/4 and 1/8 triplets.

**How it reaches the unit.** The FM-1 has no tempo, but some of its controls can be moved under a sounding note (measured on FM-1+VA 093, `test_beat_controls.py` in the workbench):

- **Master volume** (CC 7, FM-1+VA only): the level is linear in the value (64 is -6.0 dB, 32 is -12.0 dB) and there is no zipper noise. The unit does not jump to a new value: nothing happens for about 40 ms, then the level moves in a straight line, the full range in about 125 ms.
- **Distortion Level** (CC 15 with the distortion on at gain 0, either firmware): 0 to -20.7 dB, starting within 5 ms and crossing its range in about 100 ms. On stock firmware, which has no master volume, the duck and the gate move this instead when Control Effects is on and the distortion is on as an output trim ("Use distortion as output trim" in the Effects tab). Having the distortion on adds some harmonics.
- **Filter cutoff** (CC 2): a sweep is followed under a held note. About an octave per 12 steps low down (110 Hz at 12, 880 Hz at 48), faster above.
- **Delay time**: 801 ms at rate 0, 7.01 ms shorter per step, with a floor of 100 ms. A note length outside 100 to 801 ms is halved or doubled into it, which stays in rhythm. At 120 BPM a quarter note is rate 43 (500 ms).

That slow volume is what the timing is built around. The fall of a duck is sent early by the 40 ms plus the time the unit needs to get down (125 ms for a full duck), so that it is at the bottom on the beat; a gate's edges are sent early by the 40 ms plus half the 125 ms, so that their mid-points sit on the grid. Moves are sent every 5 ms within an audio block. The built-in synth follows the same controllers at once, with no lead.

Measured on the unit (`python vst/beat_check.py`, which runs `examples/beat_play` and records the FM-1; 2026-10-01, FM-1+VA 093, Windows):

| One held note | Sent as if the unit answered at once | Sent as the plugin sends it |
|---|---|---|
| Duck every quarter note, full depth, 120 BPM | 5.7 dB deep, lowest point 116 ms after the beat | 28.4 dB deep, lowest point 14 ms after the beat |
| The same at 90 BPM | | 30.1 dB deep, 10 ms after the beat |
| Gate, Eighths, 120 BPM | 12.8 dB deep, openings 60 ms late | 71.9 dB deep, openings 7 ms early |
| Duck through the stock-firmware trim, 120 BPM | | 22.6 dB deep (the trim's whole range), 6 ms after the beat |

And inside FL Studio 26.1.6 on Windows, through the FL-MCP bridge at FL's 130 BPM (`examples/fm1_beat_in_fl.py` there): a duck every quarter note was 25 to 28 dB deep with dips 452 to 460 ms apart (a beat is 462 ms), with the transport stopped and playing; the Eighths gate 61 dB deep with dips 228 ms apart (an eighth is 231 ms); and with both off again the note was steady to 1.2 dB. FL lists the nine parameters as automatable.

Limits: the unit's volume cannot move faster than it does, so a gate faster than eighth notes at 120 BPM no longer gets back to full level between steps (Eighths at 120 BPM peaks 2.5 dB under full), and a duck shorter than about a sixteenth is shallow. The LFO's phase is the unit's own: only its speed is synced. The built-in synth's delay does not use the unit's measured time table, so a synced delay on the synth is not the same length as on the unit. The filter pump and the delay and LFO sync were checked as the messages they send (unit tests), not yet by ear or by measurement on the unit. Speech and kit mode are not ducked separately: the volume moves under whatever is playing.

### FM-1 behaviour it works around

These come from measurements in the FM-1 workbench (`FINDINGS.md`):

| The FM-1... | So the plugin... |
|---|---|
| stalls for up to 450 ms on a full voice dump | sends single-parameter SysEx, differences only |
| hangs a held note if its transpose changes | keeps the device transpose fixed and shifts note numbers; **Transpose** is that shift |
| keeps sounding a note ended by note-on velocity 0 | always ends notes with a real note-off |
| ignores "all notes off" (CC 120/123) | releases its own notes when playback stops or the plugin is removed, and offers Panic |
| cannot report its current voice | assumes nothing: everything is sent when the unit connects or reconnects |
| (FM-1+VA) overwrites the selected stored preset when it receives a voice dump | never sends dumps |
| (FM-1+VA) ignores a CC 76 that carries the LFO speed the voice was just given by SysEx | sends the controller value of the next speed first, then the real one (see FINDINGS.md) |

### Looking inside a running plugin

Create an empty file named `debug` in the plugin's support folder (above). While it exists, every loaded plugin rewrites `status.json` beside it once a second: whether the unit is connected, messages sent and dropped, the modes, the speech engine's state and phrase, and counters showing that the host is calling the audio callback and delivering notes. Delete `debug` to stop.

Two environment variables help outside a host: `FM1_MIDI_OUT` (above; naming an output that does not exist makes Auto play the built-in synth) and `FM1_SPEAK="some text"`, which makes the standalone build speak once at start-up through its audio callback.

## Limits

- **macOS is where it has been tested most.** The Windows build has been run against the unit, in a VST3 host and in FL Studio with its editor open (see [Verified on Windows](#verified-on-windows)). Known differences there:
  - Windows lets only one program open a MIDI output. Switch the FM-1's output off in the DAW's own MIDI settings, or the plugin cannot open it and shows "FM-1 not found".
  - WinMM has no timestamps, so the plugin times messages itself, to about a millisecond; on macOS CoreMIDI schedules them.
  - The support folder is `%APPDATA%\FM-1 Controller\`, and the workbench is looked for in your user folder (`fm1-workbench`).
- **Linux**: it builds, but there is no MIDI output yet.
- **One voice at a time, or one kit**: the FM-1 holds a single edit buffer. Kit mode switches it per hit; playing different voices on different MIDI channels is not implemented.
- **Kit voice changes are not automatable**: a kit is saved state, not host parameters.
- **The FM-1's audio does not come back through the plugin.** Record or monitor its USB audio input in the DAW. The plugin's own output carries only the built-in synth.
- **The built-in synth is a model, not the unit.** Level and spectrum are close (see [Check the built-in synth](#check-the-built-in-synth)); the effects are approximations, and voices that lean on the free-running LFO differ from take to take on the unit itself.
- **Both** plays the two from the same messages but not in sample-accurate step: the unit is 3 ms behind plus its own latency, and with the unit playing, speech reaches the synth with the audio callback's timing jitter.
- **Speech is English text only**, and only partly intelligible: the workbench measures roughly 60 of 95 words recognised from the FM-1. The plugin cannot score that; it checks that phrases play as the engine planned.
- **Offline rendering never uses the hardware**, which cannot play faster than real time: the built-in synth renders instead (nothing, with Sound on FM-1 only).
- **One controller at a time.** The plugin, the workbench app and the MCP servers each keep their own idea of what the unit holds; using two at once will leave one of them wrong. Use Resend Voice after the other has been used. (FM-1+VA can be read back, and the MCP server does so; the plugin has no MIDI input and does not.)
- **Pitch bend, the mod wheel and aftertouch are not forwarded**, though the unit follows all three (FINDINGS.md), and the built-in synth has none of them.
- Every message is scheduled 3 ms ahead, so the FM-1 plays 3 ms after the host's timeline, plus the unit's own latency.

## Download

Tagged releases have ready-made builds for Windows (x64) and macOS (universal), made by the workflow in `.github/workflows/plugin.yml`.

- **Windows**: copy `FM-1 Controller.vst3` to `C:\Program Files\Common Files\VST3\`.
- **macOS**: copy `FM-1 Controller.vst3` to `~/Library/Audio/Plug-Ins/VST3/`. The build is not notarised, so clear the quarantine flag once: `xattr -dr com.apple.quarantine ~/Library/Audio/Plug-Ins/VST3/"FM-1 Controller.vst3"`.

## Build

Needs Rust, and on macOS Apple's command line tools (no Xcode); on Windows the Visual Studio build tools.

```sh
cd vst
cargo test                               # 87 unit tests, no hardware; writes target/gui/*.svg
cargo xtask bundle fm1_vst --release     # target/bundled/FM-1 Controller.{vst3,clap,app}
```

Install by copying the bundle into the user plugin folder, then rescan plugins in the host:

```sh
mkdir -p ~/Library/Audio/Plug-Ins/VST3
cp -R "target/bundled/FM-1 Controller.vst3" ~/Library/Audio/Plug-Ins/VST3/
```

## Check the built-in synth

**In a real VST3 host**, with no hardware involved (needs `pip install pedalboard mido numpy`):

```sh
cargo xtask bundle fm1_vst --release --manifest-path vst/Cargo.toml    # or: cd vst && cargo xtask bundle fm1_vst --release
python vst/host_check.py
```

It loads the built bundle in pedalboard (a JUCE-based host), points the plugin at a MIDI output that does not exist, plays notes into it and measures the audio it returns. Last run (2026-10-01, macOS): all ten checks passed.

| Check | Result |
|---|---|
| Auto, no unit: a note sounds | A4 at 440.0 Hz, exact silence before the note and after its release |
| Timing | a note at 0.5 s first sounds at 500.1 ms |
| Sound on FM-1 only | exact silence |
| 48 kHz | A3 at 220.0 Hz |
| `OP2 Level` raised through the host | 2nd harmonic from −74 dB to −5 dB |
| Three notes at once | all three pitches present |
| Reverb switched on through the host | a tail after the note |

**Against the unit** (needs the FM-1, a built library and the packages in `requirements.txt`):

```sh
cargo build --release --examples --manifest-path vst/Cargo.toml
python vst/synth_check.py --va    # leave out --va on stock firmware
```

It plays library voices on the unit and renders them on the synth, then plays the init voice on low notes on both. Last run (2026-10-01, FM-1+VA 093, unit volume at full):

| Voice (ROM1A, note 60) | Unit | Synth | Spectrum alike |
|---|---|---|---|
| BRASS 1 | −20.0 dBFS | −19.2 dBFS | 0.973 |
| E.PIANO 1 | −22.1 | −22.9 | 0.977 |
| SYN-LEAD 1 | −25.1 | −25.2 | 1.000 |
| MARIMBA | −28.3 | −28.4 | 1.000 |
| STEEL DRUM | −26.1 | −25.9 | 1.000 |
| BASS 2 | −31.5 | −31.8 | 0.999 |
| STRINGS 3 | −24.4 | −25.0 | 0.978 |
| FLUTE 1 | −26.6 | −26.8 | 0.998 |

Level: the synth is within −0.8 to +0.8 dB of the unit, median −0.2 dB. "Spectrum alike" is the cosine similarity of the energy in sixth-octave bands from 60 Hz to 15 kHz over the first 0.6 s; 1.0 is identical. E.PIANO 1 varies between takes on the unit itself (0.6 dB and 0.04 in likeness between runs here). Low notes of the init voice, relative to note 60, unit and synth: −0.4 and −0.4 dB at 65 Hz, −1.4 and −1.3 at 33 Hz, −3.9 and −3.9 at 16 Hz, −8.4 and −8.4 at 8 Hz.

`cargo test` covers the rest without hardware or a host: the plugin's audio callback is driven as a host drives it, with the MIDI output replaced by a recorder. Checked there: Auto with and without the unit, each Sound setting, an offline render with the unit connected, the hand-over when the unit appears and disappears, voice parameters and transpose, kit mode per key, reset and Panic, and a phrase spoken through the synth on the sample clock.

Not checked: the built-in synth inside FL Studio or any DAW other than the pedalboard host, the Windows build's sound, how the effects compare with the unit's, and CPU use with all sixteen voices in a host.

## Check against the hardware

With the FM-1 connected and nothing else driving it, from the repository root (needs the packages in `requirements.txt`):

```sh
cargo build --release --examples --manifest-path vst/Cargo.toml
python vst/hw_check.py            # add --va if the unit runs the FM-1+VA firmware
```

It silences the unit, starts the plugin's standalone build, plays eight notes into it through a virtual MIDI port and records the FM-1's USB audio. It passes only if the plugin reprogrammed the voice, every note sounded on time, nothing was left hanging, a held note stopped when the output shut down, every hit of a library drum kit sounded with a voice switch on each, a spoken phrase lasted as long as the engine planned, left nothing sounding and stopped when cut short, and the standalone plugin spoke the phrase from its own audio callback and played its own voice again afterwards. With `--va` it also requires the master volume and the LFO speed to take effect, the latter also at a speed whose neighbouring controller value is the same speed. Last run (2026-10-01, FM-1+VA 093, with the built-in synth in the build): all sixteen checks passed.

| Check | Result |
|---|---|
| Note spacing, eight notes 250 ms apart | worst error 0.98 ms and 2.4 ms in two runs |
| Kit, a voice switch on every hit | 20 of 20 hits, no MIDI dropped |
| Volume 100 to 32 | 9.9 dB quieter (the workbench measured 9.7) |
| LFO speed 31 and 62 | vibrato at 4.8 and 10.2 Hz (the workbench measured 5.0 and 10.4 for those controller values) |
| LFO speed 19 straight after 62 | vibrato at 3.2 Hz. Before the fix it stayed at 10.2: for 16 of the 100 speeds the controller value sent first was the same speed, which the unit ignores |
| "Hello there. Can you hear me?" spoken | 2.22 s of sound for a 2.3 s phrase, no MIDI dropped, silent afterwards |
| The same phrase stopped at 0.7 s | 0.6 s of sound, then silence |
| The same phrase from the standalone plugin's audio callback | 2.12 s of sound; a note afterwards played the plugin's own voice (440 Hz) |

**Speech reaches the unit as the engine planned.** A 6.8-second sentence spoken through the plugin's runner (`examples/speak.rs`, 4,114 messages, none dropped) was compared with the workbench's Software FM-1 rendering of the same phrase: sounding for 6.70 s against 6.72 s, and the loudness contours correlate at 0.77 with no lag. `cargo test` also checks that the embedded engine produces the same events as Node does from the same files, for four phrases across characters, smoothness modes, diphthong modes and voice designs (skipped if Node or the workbench is absent).

**A voice sent in one burst arrives intact.** The plugin sends all 156 parameters without gaps and a note may follow at once. Eight library voices sent that way (`examples/play_voice.rs`) were compared with the same voices loaded slowly, one parameter every 2 ms: spectral similarity 1.000 and level within 0.1 dB for seven of them. The eighth (TAKE OFF) scored 0.97 to 0.98, but two slow loads of it only agree to 0.985 with each other: its sound depends on the free-running LFO.

Kit hit *timing* is not scored. Across four kits, 82 of 82 hits sounded with no MIDI dropped, and with the 20 ms lookahead most repeats of a voice landed within 1 to 2 ms of that voice's first hit; but some voices showed deviations of 5 to 20 ms that appeared with and without lookahead and that I could not attribute to the plugin or to the measurement (drum voices differ too much in attack for one onset detector).

The editor is tested without a window: `cargo test` lays every tab out, checks its controls are present, clicks them (load a library voice, randomize, load a kit, assign a voice to a kit track) and checks what the editor asks the host to do. It also writes each tab as an SVG to `target/gui/`, a rough picture of the layout for checking without a window.

## Verified on Windows

2026-10-01, Windows 11, FM-1+VA 093, Rust 1.90. Both the released v0.1.0 Windows build and a build of this tree.

| Check | Result |
|---|---|
| `cargo test` with the workbench present (`FM1_WORKBENCH`) | 71 of 71, including the sample-for-sample comparison with the workbench's synth in Node and the speech engine against Node |
| `host_check.py`, released v0.1.0 `.vst3` and local build | all ten checks pass, with the macOS figures: A4 at 440.0 Hz, 2nd harmonic −74 to −5 dB, first sound at 500.1 ms |
| `synth_check.py --va` | synth within −0.5 to +1.3 dB of the unit (median +0.4), spectra alike 0.973 to 1.000: the macOS table again |
| `hw_check.py --va`, three runs | all pass: a held note stops when the output shuts down, 20 of 20 kit hits with no MIDI dropped, the phrase spoken for 2.21 s of 2.3 s and stopped when cut short, the standalone build speaks it from its audio callback (2.21 s), volume 100 to 32 is 9.9 to 10.0 dB, LFO at 4.8 and 10.2 Hz, speed 19 after 62 at 3.2 Hz |
| Sender speed (`examples/send_rate`) | 156 parameter messages in 20 ms, 95 in 18 ms (0.13 to 0.19 ms each) through WinMM |

What Windows needed:

- **A phrase asked for just before the unit connected was never spoken.** On Windows the MIDI port opens after the first audio blocks, so the plugin starts on the built-in synth and hands over a moment later; the hand-over cancelled a phrase that was still waiting to start. It now carries the request across (and `FM1_SPEAK` waits one second, so the phrase does not start behind the first voice load). This was a fault in the plugin, not only in the test. The released v0.1.0 has it.
- **The checks**: they point the examples at this checkout (`FM1_WORKBENCH`), never hold the FM-1's MIDI output while the plugin needs it (Windows gives it to one program at a time), read the examples' output as UTF-8, and find the kit's hits by the best-fitting grid.
- **The standalone build** must be given the output device's own rate and period (`--backend wasapi --sample-rate 48000 --period-size 1056` on the test machine). With any other it falls back to a dummy backend that does not run in real time. `hw_check.py` finds the values by trying.
- **pedalboard** cannot scan the bundle folder on Windows but loads the module inside it; `host_check.py` does that. Loading takes about a minute.
- **A `package.json` with `"type": "module"` in a folder above the workbench** made the synth comparison fail in Node with a broken pipe. The test now runs the script as a browser does instead of `require`-ing it.

Not checked on Windows: notes played into the standalone build, and the plugin's own voice returning after speech (both need a virtual MIDI port, which Windows lacks; install loopMIDI and name a port `FM1 VST Test` to run them), and CLAP. FL Studio and the editor window are covered in the next section.

### In FL Studio on Windows

2026-10-01, FL Studio 26.1.6 on Windows 11, the plugin copied to `C:\Program Files\Common Files\VST3\`, found by FL's fast scan (Browser > Plugin database > Installed, right-click, "Refresh plugin list") and dragged onto the Channel rack. Driven through the FL-MCP bridge's file transport (`examples/fm1_controller_in_fl.py` there) while recording the FM-1's USB audio, with the unit's effects off:

| Check | Result |
|---|---|
| The editor opens | "FM-1 connected", the voice editor drawn, the library loaded (34,764 voices) |
| FL lists the plugin's parameters | 175 named, automatable ones: the 145 voice parameters, the 24 effects, Control Effects, Panic, Resend Voice, Kit Mode, Volume, Speech Mode. The channels, Kit Lookahead, FM-1+VA Firmware and Sound are not automatable and are set in the editor |
| A note played through FL reaches the FM-1 | -26.1 to -26.7 dBFS at 440.5 Hz; -99.7 dBFS (the input's floor) after note-off |
| `OP1 Level` to 0, then back to 99 | silent, then -26.3 dBFS |
| `OP2 Level` raised | 2nd harmonic from -96 dB to +7 dB relative to the fundamental |
| `Transpose` +12 | 880.5 Hz |
| `Transpose` moved back while a note was held | the note still ended: -99.7 dBFS afterwards |
| `Panic` during a 4-second note | -26.3 dBFS held, -99.7 dBFS after |
| A voice clicked in the editor's library reaches the host parameters | all 145 parameters read back from FL equal the library's "BASS 2" (ROM1A #16); it then played at -34.8 dBFS |
| **Init** in the editor | the six checks above passed again on the init voice |

Two things to know on Windows:

- **The workbench is found through your home folder or the path file, and a path file written from a packaged app is not seen.** Windows gives a Store/MSIX-packaged program (and the shells it starts) a private copy of `%APPDATA%`, so a `workbench-path.txt` or `debug` file created from such a shell lands in `%LOCALAPPDATA%\Packages\<app>\LocalCache\Roaming\FM-1 Controller\` and the plugin inside a normally started DAW never sees it. Create the file from Explorer or a normal terminal, or put the workbench (or a junction to it: `mklink /J %USERPROFILE%\fm1-workbench C:\path\to\workbench`) in your home folder.
- **FL Studio's own ASIO driver cannot read the FM-1's audio input.** The unit offers one capture format, 24-bit at 44.1 kHz (Windows shows its Default Format locked). Through "FL Studio ASIO" (v1.05) a mixer track fed from it shows a full-scale square wave for any signal that is not silence: the same at unit volume 93 and at 6, silent only at 0, while Windows' own capture of the same note read -40 dBFS and clean. No level or filter setting helps. With **ASIO4ALL** 2.22 (enable "FM-1 Audio" and its In pin, and the output device, in its panel) the same input arrives as the sine it is. FL then reports input 209 + output 161 samples at a 64-sample buffer (about 8 ms through FL, no underruns in a 12 s tone), against 2,790 samples of input latency before. ASIO4ALL takes its devices exclusively: other programs cannot use them while FL has it open.
- **A unit effect left on makes notes ring on.** With the unit's reverb or delay still switched on from an earlier session, a 0.8 s note sounded for 1.7 s and Panic appeared not to silence it. The plugin leaves the unit's effects alone unless **Control Effects** is on.

FL's display text for a parameter set through its scripting API is the previous value until the next read, as on macOS. Not yet checked in FL on Windows: kit mode, speech, the FM-1+VA switch and Volume, saving and reopening a project, notes from a pattern, automation clips, and the built-in synth's sound.

Seen but not explained: in the "Acoustic" kit the 30 Hz kick and the hat are 4 to 18 dB quieter the first time round than on later rounds, at any lookahead from 0 to 60 ms, while the other three tracks repeat within 0.4 dB. The unit's low end also reads lower through the Windows audio input than on macOS (−12 dB at 33 Hz against −1.4), so `synth_check.py`'s low-note table is not comparable there.

## Verified in FL Studio

2026-10-01, FL Studio 26.1.5 on macOS, plugin on a Channel Rack channel, driven through a scripting bridge into FL (the separate FL-MCP project) while recording the FM-1's USB audio:

| Check | Result |
|---|---|
| FL lists the plugin's parameters | 172 automatable parameters with the expected names and values |
| A note played through FL reaches the FM-1 | −26.1 dBFS at 440.0 Hz; −240 dBFS after note-off |
| `OP1 Level` to 0, then back to 99 | silent (−240 dBFS), then −25.8 dBFS |
| `OP2 Level` raised | 2nd harmonic went from −72 dB to −12 dB relative to the fundamental |
| `Transpose` +12 | 440.0 Hz became 879.9 Hz |
| `Transpose` moved back while a note was held | note still ended; −240 dBFS afterwards |
| `Panic` during a 4-second note | −25.8 dBFS held, −240 dBFS after |

Later the same day, with the editor build, after restarting FL:

| Check | Result |
|---|---|
| A voice clicked in the editor's library reaches the host parameters | All 145 parameters read back from FL equal the library's "BASS 2" (ROM1A #16) |
| A kit loaded in the editor plays per key | Keys 36 to 41 sound, each with its own voice; other keys are silent |
| Each key keeps its voice across repeats, a voice switch on every hit | Same key, two passes: spectral similarity 0.999 to 1.0, peak level within 0.6 dB. Different keys: similarity as low as 0.01 |
| Resend Voice while in kit mode | The next hits sounded correctly after the unit had been reprogrammed behind the plugin's back |

Speech in FL (same day, after one failed attempt): the status file showed the unit connected, the phrase "Speech synthesis is fun and easy" compiled at all 25 pitches (135 notes, 2.8 s) and Speech Mode on, with no MIDI dropped.

| Check | Result |
|---|---|
| A note on the plugin's channel speaks the phrase | 2.71 to 2.74 s of sound for the 2.8 s phrase, at three triggers; silent afterwards |
| A second note one second in restarts it | 3.90 s of sound in total, then silence |
| The plugin reports itself speaking | true mid-phrase, false afterwards |

That the phrase follows the note's pitch is checked at the message level by the unit tests (a key 12 higher gives notes 12 higher). Measured from the FL recordings it was only roughly visible (harmonic spacing 65 Hz at key 45 against 108 Hz at key 57, and 75 Hz at key 40 against 118 Hz at key 52): speech alternates between two keys an octave apart and moves with intonation, so that is not a clean pitch measurement.

The first attempt produced no sound from the plugin at all. The likeliest cause was Speech Mode on with no phrase compiled, which at that point swallowed every note; the fallback, the Paste button and the status file were added in response. Whether typing reaches the text box in FL was not established.

Not yet checked in FL: the FM-1+VA firmware switch and Volume, the sound of a library voice outside kit mode, the voice coming back after saving and reopening a project, notes played from a pattern rather than through the bridge, automation clips, and removing the plugin while a note sounds.

FL did not list the new **Kit Mode** parameter for the plugin instance that was already in the project (it showed the 172 parameters of the previous build), so Kit Mode could not be read or automated from FL there; the editor's own checkbox works. A rescan of plugins, or a fresh instance, may be needed after the parameter list changes; this was not tried.

When a parameter is set through FL's scripting API, the value reads back correctly at once but the display text FL returns is the previous one; it catches up on the next read.

## Licence

GNU General Public License, version 3: see `LICENSE` and `NOTICE.md` at the top of the repository. The VST3 bindings the plugin is built with are GPLv3, so a distributed VST3 build must be too.

## Layout

| File | Role |
|---|---|
| `src/dx7.rs` | DX7 parameter table, init voice, packed-voice unpacking, parameter-change SysEx |
| `src/engine.rs` | What to send: voice and effect differences, note shifting, releases. No I/O |
| `src/midi_out.rs` | Lock-free queue from the audio thread to the MIDI sender thread (CoreMIDI on macOS, WinMM on Windows) |
| `src/params.rs` | Host parameters and saved state. Parameter ids are part of saved projects |
| `src/algo.rs` | The 32 algorithms: modulation routes, carriers, feedback operator |
| `src/library.rs` | Finds the workbench folder; loads the locally built `index.json` and `kits.json`; search |
| `src/voicegen.rs` | Randomize, mutate, morph (ported from the workbench's `app.js`) |
| `src/kit.rs` | Drum kits, drum macros, the per-key table the audio thread plays |
| `src/beat.rs` | Beat-linked effects: the beat clock, duck, gate, filter pump, and delay and LFO sync |
| `src/speech.rs` | Speech: the embedded engine and its thread, phrases, and the audio thread's runner |
| `src/speech_glue.js` | Builds a phrase with the workbench's `speech.js`, as its Speech tab does |
| `src/platform.rs` | Home and support folders and the clipboard, per operating system |
| `src/synth.rs` | The built-in synth: a port of the workbench's Software FM-1 and its effects |
| `src/status.rs` | The opt-in status file |
| `src/editor.rs` | The editor window, and its headless tests |
| `src/lib.rs` | The plugin: the audio callback, where messages go, and its end-to-end tests |
| `examples/hold_and_drop.rs` | Hardware check for the shutdown path |
| `examples/kit_play.rs` | Hardware check for kit playback |
| `examples/va_check.rs` | Hardware check for the FM-1+VA controllers |
| `examples/play_voice.rs` | Sends a library voice in one burst and plays it |
| `examples/speak.rs` | Speaks a phrase on the unit through the plugin's runner |
| `examples/render.rs` | Renders a voice on the built-in synth to a WAV file |
| `examples/send_rate.rs` | Times the MIDI sender on a burst of parameter messages |
| `examples/beat_play.rs` | Holds a note and ducks or gates it as the plugin does, for `beat_check.py` |
| `hw_check.py` | Runs the hardware checks and scores the recordings |
| `host_check.py` | Loads the built plugin in a VST3 host and measures the built-in synth |
| `synth_check.py` | Compares the built-in synth with the unit: level, spectrum, low end |
| `beat_check.py` | Records the unit while `beat_play` runs: how deep the dips are and where they fall |
