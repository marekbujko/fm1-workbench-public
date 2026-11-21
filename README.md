# FM-1 Workbench

Tools for the **M-VAVE FM-1** pocket FM synth (DX7-compatible, USB MIDI + USB audio).

## Get it

Everything here also works **without the hardware**: each part falls back to a software FM-1 fitted to measurements
of the unit.

| | Where | Needs |
|---|---|---|
| **Web workbench** | https://fm1-workbench.web.app | Chrome or Edge for the FM-1 (Web MIDI); any browser for the software FM-1. Nothing to install |
| **FM-1 Controller plugin** (VST3, CLAP) | [Latest release](https://github.com/thegiantsnail/fm1-workbench-public/releases/latest): Windows x64 and macOS universal | A DAW. Install notes are on the release page and in [`vst/README.md`](vst/README.md) |
| **Android app** | Build from source: `cd android && ./gradlew assembleDebug` | Android Studio or the Android SDK |
| **MCP server** (lets Claude play and listen to the FM-1) | This repository: see `mcp_server/` below | Python 3, the unit |
| **Source, issues, pull requests** | [thegiantsnail/fm1-workbench-public](https://github.com/thegiantsnail/fm1-workbench-public) | |

First steps with the unit: plug it in by USB, open the web workbench in Chrome or Edge, click **Connect** and allow
MIDI. With no unit, pick **Software FM-1** as the output, or just start playing: it is chosen automatically. No DX7
voices ship with the project; see [Voices](#voices) for where to find banks and how to build the library.

What was measured on the unit, and how well each part was checked, is written down rather than assumed:
[`FINDINGS.md`](FINDINGS.md) for the hardware, [`vst/README.md`](vst/README.md) for the plugin (macOS, Windows, FL Studio).

## What is in the repository

- **`app/`** — browser app (Chrome/Edge, Web MIDI + SysEx): DX7 voice library (bring your own banks), full voice editor with
  randomize/mutate/morph, multi-voice **drum sequencer** (kits, pads, drum macros, ratchets, swing, p-locks),
  a **MIDI file player** with per-channel voices, and a **Speech** tab (type text, or record/open audio, and the FM-1
  speaks it: one formant voice per 20 ms note, grammar-driven intonation, text lint). On the FM-1 itself, **Voices a
  note** strikes every note of the speech again a few milliseconds later and **Sub octave** adds the key an octave
  below (one unit can do both: a key holds several voices). A speech recogniser followed either clearly better than
  the plain speech: 73 of 95 words against 61 (`speech/eval_hw.py`, FINDINGS.md; events: `node app/test_speech.cjs`).
  **Soft tone** and **Nasal** are layers with a sound of their own, on any output: a mellow tone at the voice's pitch
  under the voiced sounds, and a nasal murmur on m, n and ng or under the whole voice. The speech engine switches
  the FM-1's voice to the layer's just before its note and back before the next speech note, the way the sequencer
  plays a kit on one FM-1. They change the sound; the recogniser's score stays where it was.
  - **Tuning** tab: microtonal scales for an instrument that has no tuning table. Pick one of 20 built-in tunings (just
    intonation, Pythagorean, meantone, harmonic series, equal divisions from 5 to 53, Bohlen-Pierce, Carlos Alpha), make
    any equal division of any interval, type or edit a scale as ratios or cents, or load a Scala `.scl` (with its `.kbm`
    mapping) or an AnaMark `.tun` file; move the 1/1 to any key and frequency; export `.scl`. The keyboard and the MIDI
    player's melodic channels then play in it, chords included: each note is sent as the nearest key with its pitch
    envelope moved in 37.5-cent steps and its operators' detune moved a few cents, just before its note-on, and a note
    keeps what it started with. A table shows every note of the scale, how far it is from the 12 equal notes, and
    exactly what the FM-1 is sent, with what is left over (at most 6.25 cents without the detune). Tests:
    `node app/test_tuning.cjs`; the sizes of the steps on the unit are measured by `python test_microtuning.py`.
  - **Play aids** (`app/play.js`), above the keyboard: what the on-screen and computer keys play. **Keys** locks them
    to a scale (16 scales, on any note): every key moved to the scale's nearest note, the white keys as the scale's
    notes in turn, or the white keys as a kalimba's tines (the lowest note in the middle, the scale going up by turns to
    its left and its right), each showing the note it plays. **Chord** makes one key a chord (triad, seventh, ninth, sixth, sus 2,
    sus 4, add 9, power), built from the scale when it has seven notes, so each key gets the chord that belongs on it;
    **Strum** spreads its notes in time. **Arp** is an arpeggiator with the seven modes of the one in FM-1+VA (up, down,
    inclusive, exclusive, random, order, repeat), 1 to 4 octaves, rate, gate, swing and **Latch**; it runs at the Drums
    tab's tempo and starts on the drums' beat while they play. Four more modes are **mbira patterns**: twelve pulses,
    three to a beat, of a bass line (the held chord's root and fifth, an octave down) and a treble line (thumbs,
    cascade, 3 over 2, interlock). All of it is notes worked out in the app, so it plays an FM-1 on any firmware as
    well as the Software FM-1. Tests: `node app/test_play.cjs` (the notes, the messages and their times, and an
    arpeggio as sound from the Software FM-1). On the unit (`python test_web_engine.py`, FM-1+VA): an arpeggio at 1/16
    and at 1/32 at 180 a minute (a note every 42 ms), the whole chord struck on every step and strummed seventh
    chords: every note sounds, each 8 to 12 ms after its message, and nothing hangs.
  - **Kalimba** (`app/kalimba.js`), among the Editor's tools: a kalimba for the FM-1's own engine, after the tine model
    of the [FiMba-1](https://github.com/jadamsowers/fm1-fimba) firmware, so it plays on any firmware. FiMba-1 builds a
    tine from resonators (a fundamental, a twin tuned slightly apart that beats against it, upper modes that die away
    faster); a struck resonator is a decaying sine, which is one DX7 carrier with an instant attack and a decay to
    nothing. Algorithm 31 holds it: four carriers are the tine, and a fifth, driven by the sixth, is the pluck.
    Settings: material (six; steel is a plain bar, the others are starting points, not measurements), hardness (a
    thumb's pad to a fingernail; a key played harder is plucked harder), decay, tone, beat, buzz (an mbira's buzzers)
    and whether a tine rings on or is damped when its key is let go. **Tine keys** lays the keys out as a kalimba's,
    and the arpeggiator's mbira patterns play it. Made from FiMba-1's description of its model: none of its code or
    data is used, and its pitch glide, worn tines, body and effects are not here. Tests: `node app/test_kalimba.cjs`
    (on the Software FM-1, both firmware profiles: the modes within 25 cents of where the material puts them, each a
    straight-line decay in dB, the beat, the pluck, and what every setting changes). The settings were set from those
    measurements, not by ear. On the unit (`python test_web_engine.py`, FM-1+VA) four of its voices sound as the
    Software FM-1 plays them: loudness contour within 2 dB, spectrum within 1 dB, level within 0.1 dB.
  - **Organ** (`app/organ.js`), among the Editor's tools: a drawbar organ. A tonewheel organ's note is one sine wave a
    drawbar, and algorithm 32 is six sine carriers, so an FM-1 is a six-drawbar organ on any firmware: nine drawbars
    (3 dB a step), six registrations to start from, percussion (the 2nd or 3rd harmonic, fast or slow, in place of the
    1' drawbar as on the organ) and vibrato. With more than six out, one FM-1 plays the six that are furthest out; with
    FMX as the output all nine sound, on two layered engines where the device fits two (FMX is set to that, and
    engine B gets the drawbars over six). The upper drawbars fade out up the keyboard before they would fold over.
    Tests: `node app/test_organ.cjs`
    (on the Software FM-1: a sine at each drawbar's multiple of the note, 3 dB a step, held and released with the key,
    the split over two engines, the percussion, the vibrato). On the unit (`python test_web_engine.py`, FM-1+VA) five
    registrations sound as the Software FM-1 plays them (loudness contour and spectrum within 1.5 dB, level within
    0.2 dB), and the vibrato turns at the rate the voice asks for, 6.98 Hz.
  - **Track tools** (`app/patgen.js`), in the Drums tab, on the active track: **Acid line** rolls a bass line into it
    (notes of a scale above the track's note, accents, slides, coming home to the track's note), **Dice** makes a
    variation of what is there, **Reverse** and **Shift** turn it round and move it a step, and **Undo** takes the
    last one back. Tests: `node app/test_patgen.cjs`.
  - **MIDI clock** (`app/clock.js`), Clock in the Drums tab. **Send while playing** / **Send always**: 24 pulses a
    beat, with Start and Stop, go to the FM-1, so that its own arpeggiator and sequencer (Sync on) keep time with the
    drums here. **Follow the In port**: the drums and the arpeggiator here take their tempo, their beat and Start and
    Stop from a clock that comes in (an FM-1 on FM-1+VA 97 or later with Clock Out on): each step is put on its pulse
    of that clock, foretold from a line through the last beat and a half of pulses, so a pulse that arrives a few ms
    early or late hardly moves it. Tests: `node app/test_clock.cjs`; in the page, with a clock of 100 a minute fed in,
    every step's first hit was within 0.3 ms of its pulse. On the unit (`python test_web_engine.py`, FM-1+VA 093 and 97): with
    the pulses, Start and Stop under them, notes start within 2 ms of where they do without and the unit plays nothing
    of its own. **Not tried**: its arpeggiator and sequencer keeping time to the pulses (Sync is switched on at the
    unit), and how steady the pulses are that it sends.
  - **FM-1+VA knobs**, under Play (Firmware: FM-1+VA): its knob controllers as sliders, each doing what it was measured
    to do on the unit (`python test_knob_ccs.py`, `FINDINGS.md`); the Software FM-1 does the same.
    **Brightness** (CC 74) moves the algorithm's modulators together until the mean of their levels is the value shown
    (each stops at 0 and 99), **Feedback** (71) is the voice's feedback, both on the notes that are sounding too;
    **Algorithm** (58) is for the notes that follow. The unit writes all three into the voice it holds, so the editor's
    voice follows them, and the sliders follow the voice. **Attack, Decay, Sustain, Release** (73, 75, 70, 72) are not
    the voice's: they switch on an envelope of FM-1+VA's own, a gain over the whole voice with one for every note
    (attack 8 ms a step, decay 100 ms + 8 ms a step, sustain 10 % + 0.7 % a step, release 100 ms + 19 ms a step, all
    in straight lines). It stays on, for every voice sent, until a preset is selected on the unit, and while it is on
    a held note settles at 80 % at most and a voice's own longer release is cut to this one's. **Envelope off** selects
    the preset in the Program box again and sends the voice and the effects after it. Tests: `node app/test_knobs.cjs`.
  - **The unit's engine**, under Play (Firmware: FM-1+VA, Version 96 or later; `app/unit.js`): FM-1+VA has two more
    engines, and a preset is on one of them. **Virtual Analog** and **8-Bit** make the unit's working preset a plain
    one on that engine, by pressing its own buttons from here (their controllers: FX, EDIT, down to Erase Preset, the
    question, the engine; about 1.3 seconds). Nothing is stored on the unit, since its SAVE button has no controller:
    **FM** selects the preset in the Program box again, which is the stored one, and sends the voice and the effects
    after it. While the unit is on another engine no FM voice is sent, and keys go out untransposed and untuned.
    - **Virtual Analog** shows its sixteen settings (waveform, the supersaw's Super and Detune, Drift, Sub, Noise,
      PWM, the filter's type, cutoff in Hz, resonance and envelope, key tracking, LFO to cutoff) and the LFO's three,
      each on the controller the unit has for it and heard at once; the Attack, Decay, Sustain and Release of the
      knob row are its envelope too.
    - **8-Bit** is a console's kit on fixed keys: twelve drums, twelve sound effects, a bass and a lead (pulse waves
      of four widths, a triangle, noise, the Game Boy's wave channel; the tone is set on the unit). Four buttons put
      the keys on a part, and **8-Bit kit** in the Drums tab makes twelve tracks on the drums' keys.
    To the unit only: the Software FM-1 has the FM engine. Tests: `node app/test_unit.cjs`; on the unit,
    `python test_engines.py` (the presses, every Virtual Analog setting as the unit then holds it, its waves and its
    filter, the 8-Bit keys and a bar of its drums, and that nothing was stored).
  - **M-VAVE V16** (Firmware: M-VAVE V16; `FM1Core.V16` in `app/fm1-synth.js`), from M-VAVE's release notes for V16
    (2026-10-20), not measured: the effects move to CC 70-93 on the FX channel (four a effect, in the old order; the
    panel, the sequencer's FX lane and the Speech tab send those), and Volume sends CC 7 on any key channel. The
    Software FM-1 plays V16's **eight Voices** (a panel under Play): each has its own voice, MIDI channel, level, pan
    and fine tune (±100 cents), Voices on one channel play together as a layer, a voice the editor sends goes to the
    Voices on the key channel (its SysEx carries that channel), and all of them share 20 notes. It plays in stereo
    (FMX: each engine mono, without the pan). CC 11 is a Voice's expression and CC 121 puts it back; notes 0-26 on
    the FX channel light the unit's keys and make no sound. Guessed where the notes say nothing: which CC of a group
    is which, the units of level and pan, Voice N on channel N. The unit's own Voices are set on its panel (MIDI does
    not reach them). Not in the Android app or the plugin yet. Tests: `node app/test_v16.cjs`.
  - **Melodee FM6** (Firmware: Melodee FM6, and its renderer beside it; `FM1Core.FM6` in `app/fm1-synth.js`): the
    Software FM-1 plays as the six-operator FM6 engine of the Melodee firmware (github.com/keremimo/melodee, GPL-3.0,
    after MSFA/Dexed), read from its source, not measured. Its three renderers play the same voice three ways:
    **MARK I** (Melodee's default) a DX7-like chip, log-sine and exponent ROMs with the gain in 1/1024 octave and
    feedback loops on algorithms 4 and 6; **OPL** a Yamaha OPL-like chip, coarser, the gain in steps of 0.19 dB that
    are heard on slow fades; **MODERN** floating point. FM6 also differs from the FM-1 as measured: Dexed's feedback
    (4 times as strong), MSFA's detune (about 2 cents a step at C2, 1 at A4, 0.5 at A6; the microtuning follows it),
    the LFO of the patch, the DX7's vibrato depth, velocity table and pitch EG rate. Not modelled: Melodee's macros,
    portamento, bend and wheel, its own effects. To a unit the Workbench sends as to M-VAVE V15. Tests:
    `node app/test_fm6.cjs`.
  - **fm1-cz** and **CAS I/O TONE** (Firmware: fm1-cz (CZ), CAS I/O TONE): two other firmwares for the FM-1, played
    by their own engines, ported to JavaScript integer for integer (`app/cz.js`, `app/cas.js`, GPL-3.0 as theirs): the
    same 32-bit wrap-around, truncating divisions and tables (copied by `tools/fw_tables.py` from their headers).
    `node app/test_cz.cjs` and `node app/test_cas.cjs` hold the ports to the firmwares' own renders: the SHA-256 of 50
    renders of fm1-cz's `tests/cz_host.c` (its 10 tones, 5 scripts) and 35 of CAS's `tests/cas_host.c` (7 presets,
    5 scripts: 8 voices, controllers and NRPN, QUAD OUT, hold, the arpeggio, PHASE RESET), all equal byte for byte;
    `tools/fw_goldens.cjs` writes them in. The engines run at their 44.1 kHz and the Software FM-1 resamples them
    (exact at 44.1 kHz; at 48 kHz A4 is 440.00 Hz). Each takes MIDI as its firmware does: fm1-cz its tones by program
    change (10 and EDIT), a CZ-101 / CZ-1000 tone by SysEx (**Load CZ tone** under Play), CC 1 vibrato, CC 64, bend;
    CAS its presets by program change and every parameter by CC or NRPN (a row under Play: preset, a b c d, feedback,
    bits, 8 voices, hold, the arpeggio; Volume is its VOL). They have no DX7 voice: the editor, the FM-1's effects (not
    sent on these two) and the tuning do not reach them. Not here: CAS's effects, recorder and scopes; fm1-cz has never
    run on a unit, CAS 0.1 has.
  - **Additive** (`app/additive.js`), among the Editor's tools: a sound as sine partials on algorithm 32, six to a
    voice, each with its own level and envelope. From a wave's recipe (a saw, a square, a pulse of 25 or 12.5 %: a
    console's duty cycles on any firmware) or from a recording of one note, whose strongest partials are found and
    followed through the note. With two to four voices, every note is struck once for each (the FM-1 gives each
    note-on of a key a voice of its own: `Engine.layers`), so a note is 12, 18 or 24 partials and a half, a third or
    a quarter as many notes at once. Tests: `node app/test_additive.cjs` (the analysis on made-up tones and bells, the
    envelopes, a bell there and back through the Software FM-1); on the unit (`python test_web_engine.py`) a saw of
    12 partials and a 25 % pulse of 18 are within 0.4 and 0.7 dB of their recipes, the last voice 2.5 and 5 ms after
    the first. It finds partials, not noise or breath, and a wave's spectrum is right while its shape is not.
  - **Grains**, a row of the play aids (`app/grains.js`): the keys held become a cloud of very short notes, so many
    a second and so long each, scattered in time, in pitch and by octaves, each with its tone turned down by another
    amount (Timbre) and a swell and fade of its own (Soften). Granular synthesis with the voice's own notes for
    grains: the FM-1 has no memory for a recording. A grain is one note: of an Additive stack a cloud plays the
    editor's voice, which is its first (struck once for each voice, a cloud would undo each grain's own voice and
    send the stack's changes with every grain). Tests: `node app/test_grains.cjs`; on the unit a cloud of 30
    grains a second, 24 ms each, goes with the Software FM-1's, 5 ms by 5 ms (correlation 0.96), and ends with its keys.
  - **Software FM-1** (`app/fm1-synth.js`): a DX7-compatible engine calibrated on the unit, offered as an output
    ("Software FM-1 (no hardware)") and picked automatically when no FM-1 is connected — every tab works without the
    hardware, in any browser with Web Audio. The Effects panel drives its filter, reverb, delay, distortion, chorus and
    phaser (same CC map on the FX channel as the unit).
  - **FMX** (`app/fmx.js`): another output, "FMX: Software FM-1s in stereo". Several engines, spread from left to
    right, played as one instrument in four ways: **Unison** (the editor's voice on every engine, tuned apart: a wide
    unison), **Layer** (every engine on every note, each with its own voice), **Split** (each engine its own range of
    keys and its own voice) and **Rotate** (notes go to the engines in turn, each with its own place in the stereo
    picture). How many engines is up to the device: the first time FMX is chosen it times the engine rendering in the
    browser (about 50 ms) and offers as many engines as half the audio thread can render with two notes sounding on
    each; **Auto** takes as many as fit with a four-note chord on each, up to 8. All the engines together share a budget of notes from the same measurement, so
    a big chord in a wide unison drops its oldest notes rather than crackling (counted before each block with the
    notes that start in it, so the attack of a burst stays within it too). Engines with nothing to play are not
    rendered, and the output sleeps while another one is chosen. Under Play: mode, engines, spread, detune, and per
    engine its octave, level, lowest key (Split) and "= editor voice", which gives that engine its own sound while the
    editor goes on working on engine A. A microtuning (Tuning tab) reaches engines with their own voice too. On a
    device too slow for two engines (or once Clean and the room's paths take the rest), FMX plays one and says so
    under Play: every mode then sounds as one Software FM-1, where two would not be rendered in time.
    **Stage: Room** stands the engines in a room instead (`FMXRoom` in `app/fm1-synth.js`), shown from above: drag
    them and the microphones about, or arrange them (Arc, Line, Circle, Stack, Scatter). Each engine is heard along its
    direct path and off the walls (image sources, 0-3 bounces), each path late by its length at 343 m/s and quieter by
    1/distance, the walls' reflectivity and damping, and the microphones' pick-up (ORTF, AB, XY or mono). The same note
    from engines at different distances cancels at some frequencies: the curve under the plan is that comb filtering,
    worked out from the paths the audio renders, and the line under it says where the engine picked and engine A would
    cancel. Moves glide at most 12 m/s, so they are heard with their Doppler shift and never click; **Spin** turns the
    arrangement about its centre (up to 60 turns a minute), like a rotating speaker. **March** walks the arrangement
    down a street past the microphones (past either way, or up and down; 0.5-40 m/s; 10-80 m each way; **Band** lines
    the engines up in ranks): the room opens at both ends and its depth becomes the street, echoing off the house fronts.
    A moving FM-1 is heard from where it was when it played (each path's delay solved for that moment), which gives the
    moving source's exact Doppler shift, f/(1 - v/c): about 5 cents for every 1 m/s, so a band at 1.5 m/s drops
    15 cents as it passes and a car at 34 m/s more than three semitones. Its level is 1/distance times (1 - v/c)^-2,
    louder coming than going, and the air takes the treble off far paths. The plan shows the picked engine's shift live,
    and the line under the curve its speed, pitch and level. `node app/test_fmx.cjs` measures the pitch and level of a
    pass against the theory. The room's paths are timed with the engine and counted in what the device can run.
    More of the room's controls (web): **Doppler** and **Distance** depth, 0 to 200 % (how far a path's delay follows
    the motion, so 0 is no shift and 200 twice the shift; and the power of 1/distance, so 0 is as loud anywhere and 200
    a quarter as loud at twice the distance); **Beam** and **Aim**, how each engine sends its sound about (all round,
    wide like a speaker, narrow like a horn's bell, or front and back; aimed forward the way the band faces, at the
    microphones, outwards or backwards; what goes at a wall comes back off it); the spin's **About** (the band's
    centre, the microphones, or each engine on the spot, where only its aim turns: a rotary speaker), its **Inertia**
    (seconds to reach a new rate), and **Auto** (a sway back and forth, or a wheel of so many degrees every so many
    beats, on the Player's beat). The line under the curve gives the picked engine's shift and level with all of it.
    **Clean** (x2 or x4, in any mode): each engine becomes that many FM-1 cores on sample clocks staggered by a half
    or a quarter of a sample. Together their samples are the same sound at two or four times the rate, and a low-pass
    at the engine's own half sample rate brings them back to one stream: the stray, out-of-tune tones a single core
    folds back on bright voices and high notes (aliasing) come out of the cores with opposite signs and cancel, while
    the note adds up. Measured on a bright voice at C7: stray tones as loud as the note with one core, 44 dB under it
    with two (67 dB under 12 kHz, 80 dB with four), the note itself within 0.3 dB. It costs that many times the notes,
    which the device's plan counts. **Lag** (Unison): each layer up to so many milliseconds later than the first,
    scattered, so a unison's layers are copies in time as well as in tune (Detune) and in place (Spread). It is the
    one FMX setting that made the Speech tab easier for a speech recogniser to follow: four engines with 20 to 30 ms
    of Lag, 74 of 95 words against 62 for one FM-1 (`speech/eval_fmx.py`; FINDINGS.md has every mode's score).
    **Stack** (Unison): each engine a partial of the note instead of a copy of it (the octave below, its octaves, its
    harmonics, the odd ones, or an organ's stops), tuned to the exact ratio, the note itself on engine A in the middle; **Tilt** sets how
    much quieter each partial is the further it is from the note (100 %: a harmonic h at 1/h). Together the engines are
    one richer tone, as drawbars are. A partial that would be above 10 kHz plays an octave lower.
    Tests: `node app/test_fmx.cjs`.
    **Marching band** (the Player tab; `app/band.js`): a piece's parts each on their own engine, with their own voice,
    lined up as a band in the room and marching (FMX's fifth mode, **Parts**: the MIDI channel says which engine).
    Tick "Marching band" on any MIDI file, or pick one of the marches arranged for it in `band.js` (traditional tunes
    set for piccolo, clarinet, two trumpets, horns, trombone, tuba, snare, cymbals and bass drum). Each part is given
    a band instrument (its General MIDI program, its name, or how high it plays: anything else is arranged for band)
    and that instrument's voice from your library, the original voices first and never one voice for two parts;
    channel 10's drums are a part each, from the measured drum kit. The channel list shows who plays what on which
    engine, and takes another voice for a part as before (+ in the library). Engine A is the front rank; the piece
    starts with the band 12 m up the street. Tests: `node app/test_band.cjs` (the tunes, ranges, harmony, casting, and
    a march played through the parts mode into the mix). **Mutate the band**: every part's voice changed by an amount
    (the editor's Mutate, from what it is now, and again every so many bars while the piece plays if you like),
    **Recast** (another voice of each part's own instrument), **Swap seats** (who stands where) and **Reset**. Web only
    so far.
    The Android app has the same FMX as an output in its settings menu (`core/Fmx.kt`, same test cases, measured on the
    phone at start-up; one engine on a phone too slow for two), with the same Room and March (`core/FmxRoom.kt`,
    `FmxRoomTest` with the web cases and the Doppler pass): Stage: Room, then "Open the room…" shows it full screen.
    "Hear FM-1 here" is web-only.
  - **Hear FM-1 here** (`app/monitor.js`), next to Out while the output is a hardware FM-1: the unit's audio reaches
    the computer as a USB input that nothing plays back unless a DAW monitors it, so with the FM-1 plugged in the app
    plays it and the computer stays silent. This plays that input through the browser (about 20-60 ms late); the
    browser asks once to use audio input. Off: listen on the unit's own output, or choose a Software FM-1 / FMX as Out
    ("Play through FMX" under Play).
  - **Live:** https://fm1-workbench.web.app (Firebase Hosting, Google Cloud project `fm1-workbench`).
    Plug in the FM-1, open it in Chrome/Edge, click Connect and allow MIDI — or just play the Software FM-1.
  - **Local:** `start-workbench.cmd` (Windows) or `./start-workbench.sh` (macOS/Linux) → http://localhost:8731.
  - **Deploy changes:** `python deploy_hosting.py` (uses your `gcloud` login; uploads only changed files; sends
    CSP and other security headers). Project and account come from `.deploy.local.json` (git-ignored:
    `{"project": "...", "account": "..."}`) or `FM1_FIREBASE_PROJECT` / `FM1_GCLOUD_ACCOUNT`.
    Smoke test the public site without hardware or private banks: `python test_live_site.py` (Node + Playwright).
    Pass a local URL to check a development server with the production CSP injected. The USB MIDI/audio check is
    explicit: `python test_live_site.py --hardware` (Python Playwright and the FM-1).
- **`android/`** — native Kotlin app (Compose, USB MIDI): drum sequencer, loopers, editor, MIDI player, library, and
  the same **Speech** tab and **Software FM-1** as the web app (Kotlin ports kept identical by parity tests generated
  from the JS: `android/tools/make_synth_vectors.cjs`, `make_speech_vectors.cjs`). ⚙ menu: output (Auto / FM-1 /
  Software FM-1 / FMX, with FMX's stage and the room), firmware (M-VAVE / FM-1+VA) and CC 7 volume. The Editor's
  keyboard has the web app's **play aids** under it (scale-locked and tine keys, chords, strum, the arpeggiator with
  latch and the mbira patterns: `core/Play.kt`) and the **Kalimba** voice maker (`core/Kalimba.kt`), both checked
  against the web app's by vectors from `android/tools/make_play_vectors.cjs`; the looper records the notes the play
  aids play. The **Organ** maker, the Drums screen's **track tools** and **MIDI clock** (to the FM-1, or following it)
  and FM-1+VA's **knobs** (⚙ menu: brightness, feedback, the envelope and "Envelope off", which selects preset 1 on
  the unit) are there too (`core/Organ.kt`, `PatGen.kt`, `Clock.kt`, same vectors). So are **the unit's engine**
  (a card in the Editor with FM-1+VA as the firmware: Virtual Analog with its panel, 8-Bit with its parts on the keys,
  and **8-Bit kit** among the Drums screen's tools; FM selects preset 1 on the unit again), **Additive** (a card in
  the Editor: a wave's recipe, a WAV file or a note from the microphone; a stack is struck once for each voice) and
  **Grains** (a switch under the play aids): `core/UnitEngine.kt`, `Additive.kt`, `Grains.kt`, checked against the web
  app's by vectors from `android/tools/make_expansion_vectors.cjs` (the presses, every Virtual Analog value, the
  recipes, the analysis of five tones, 140 stacks, grains and their voices), with the Engine's stacked notes and the
  engine switch on simulated time. They have not been played on the unit from a phone: what they send is what the
  web app sends, which was (`test_engines.py`, `test_web_engine.py`).
  Build/test: `cd android && gradlew testDebugUnitTest assembleDebug`.
  A fresh build runs without the optional voice library or measured kits: it starts with an empty library, the init
  voice and the built-in starter drum kit. Missing or malformed optional assets do not prevent startup.
- **`vst/`** — **FM-1 Controller**, an instrument plugin (VST3/CLAP, Rust; macOS and Windows) that plays and programs the FM-1
  from a DAW, and plays a built-in software FM-1 (a Rust port of `app/fm1-synth.js`, level-matched to the unit) when
  no FM-1 is connected and for offline renders: notes with sample-accurate timestamps, all 145 voice parameters and the effects as automatable host
  parameters saved with the project, and an editor with your voice library, the voice editor, randomize/mutate/morph, a
  drum-kit mode that switches voice per hit, **beat-linked effects** (a duck, a gate, a filter pump, and delay
  and LFO synced to the host's tempo, timed around the unit's measured response), and **Speech**: it runs `app/speech.js` unmodified in an embedded
  JavaScript engine, so a typed phrase can be spoken from a button or from a MIDI note at that note's pitch. It talks
  to the unit directly, so the DAW's MIDI routing does not matter.
  Verified against the unit on macOS and Windows, and inside FL Studio; see `vst/README.md`. Build: `cd vst && cargo xtask bundle fm1_vst --release`.
- **`mcp_server/`** — MCP server so Claude can play, program and *listen to* the FM-1 (22 tools). It asks the unit
  which firmware it runs, and on FM-1+VA reads back the voice the unit holds (`fm1_readback.py`).
  Registered in `.mcp.json`; needs `.venv` (`python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`;
  Windows: `.venv\Scripts\pip`). On macOS the paths in `.mcp.json` work as-is; Windows needs `.venv/Scripts/python.exe`.
  The speech tools that use Windows SAPI phoneme timings (`speech/sapi.py`) are Windows-only; `speech/resynth.py` falls back to `say`.
- **`flkey.py`** — plays the FM-1 from a Novation FLkey (or another MIDI keyboard) plugged into the same computer:
  keys, pads, wheels and pedal, and the eight knobs as brightness, feedback, envelope and LFO (FM-1+VA) or as the
  effects (`--knobs fx`). Nothing else the keyboard sends is passed on: FM-1+VA reads other controllers as its own
  buttons. `python flkey.py`, until Ctrl-C; `--monitor` prints what the keyboard sends. Check: `python test_flkey.py --hw`.
  With `--speech` the pads speak: each says a phrase from a bank in `speech_banks.json` (three banks of sixteen to
  start with; a bank or a phrase can name a character, a pitch and a speed), and the FLkey's buttons that send CC 106
  and 107 on channel 16 step through the banks (`bank_buttons` in the file names others). The phrases are compiled by
  the Speech tab's engine, which needs Node. The first run asks which pad sends what and keeps the answer in
  `.flkey.local.json` (git-ignored; `--learn-pads` asks again).
- **`FINDINGS.md`** — what the hardware actually does, measured by recording its USB audio
  (voice switching via parameter diffs, timing, stuck-note and volume gotchas).
- `build_library.py` / `build_kits.py` — build `app/library/index.json` from your patch banks, and the measured drum kits.
- `test_*.py` — hardware measurements and end-to-end tests (Playwright drives the app against the real unit).

## Voices

No DX7 patches ship with this project. Most collections in circulation have no clear redistribution terms, and factory
voices belong to their manufacturers, so the library is something you build from banks you have.

Everything works without one: the editor starts from the init voice, Randomize makes new voices, and the web app
imports any `.syx` file you drop on it. To get the searchable library and the drum kits:

1. Put DX7 `.syx` banks (32-voice banks or single voices, in any subfolders) in `sysexFinal/`, or any folder.
2. `python build_library.py [folder]` writes `app/library/index.json`: deduplicated voices with bank, slot and category
   tags guessed from their names.
3. Optional, with the FM-1 connected: `python build_kits.py` picks drum voices, measures each on the unit and writes
   `app/library/kits.json`.

Both files are git-ignored. The web app ("Load built library"), the Android app, the MCP server and the plugin read them
from `app/library/`.

Places to find patches. Check each source's own terms before using or sharing what you download:

- **[Dexed](https://asb2m10.github.io/dexed/)**, the free DX7 software synth, links a large cartridge compilation
  (`Dexed_cart_1.0.zip`) assembled by a KVR Audio user. Dexed itself is also a good way to audition a bank.
- **[Bobby Blues' DX7 page](https://bobbyblues.recup.ch/yamaha_dx7/dx7_patches.html)**: several hundred banks collected
  from the internet and from 1980s magazine listings, offered as free material, with a standing offer to remove anything
  a rights holder objects to.
- **[This DX7 Cartridge Does Not Exist](https://www.thisdx7cartdoesnotexist.com/)** generates new 32-voice cartridges
  with a machine-learning model, so no existing patch is copied. The site states no licence for its output.
- **Your own**: the DX7 and its relatives send their voices as SysEx, so a bank dumped from an instrument you own, or
  voices you make in the editor here and export, are the cleanest source of all.

Some hardware measurement scripts (`test_diffswap.py`, `test_voice_identity.py`, `test_soft_parity.py`) expect the DX7's
ROM1A bank at `sysexFinal/0_Original_Yamaha/0_DX7/ROM1A.syx` or a built library, and will not run without them.

## Development and releases

FM-1 Workbench is developed in a private repository and published to
[thegiantsnail/fm1-workbench-public](https://github.com/thegiantsnail/fm1-workbench-public) as scrubbed snapshots, one
commit per release, so the public history is short by design. Issues and pull requests are welcome there; accepted
changes are applied in the development repository and appear with the next release.

The public version has three parts, released separately:

- **The repository**: the source at each release.
- **Plugin builds**: a release tagged `v*` carries FM-1 Controller for Windows and macOS, built by
  `.github/workflows/plugin.yml` from that tag.
- **The live site**: https://fm1-workbench.web.app, the `app/` folder as deployed. It can be ahead of the latest
  tagged release.

## Licence

Copyright (C) 2026 thegiantsnail. Released under the [GNU General Public License, version 3](LICENSE).

[NOTICE.md](NOTICE.md) has the notices for the data in `app/speech/` (CMU Pronouncing Dictionary, Brown Corpus
statistics, measurements of a Microsoft voice) and for the libraries the plugin is built with.

This is an independent project, not affiliated with or endorsed by M-VAVE, Yamaha, Image-Line, Microsoft, Steinberg,
Baud Girl or the FiMba-1 project. Product names are trademarks of their owners and are used only to say what the
software works with.
