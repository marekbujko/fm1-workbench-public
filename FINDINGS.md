# M-VAVE FM-1 — verified MIDI behaviour (2026-09-27)

USB composite `VID_4C4A PID_C755`: class-compliant audio in/out + MIDI. Ports: MIDI in `FM-1 Audio 0`, out `FM-1 Audio 1`; audio capture `Microphone (FM-1 Audio)` (MME idx 1, 44.1 kHz).

## FM-1 → PC (listen.py)
- Notes only, channel 1, **fixed velocity 90** (keys, arp and sequencer all transmit).
- No CCs from knobs, no program change, no clock, no SysEx.
- Ignores Universal Identity request and DX7 dump requests (all channels) → **no patch readback by the standard
  messages**. The updater's own identity query is answered, and FM-1+VA can be read back: see "Reading the unit back".

## PC → FM-1 (measured by recording the USB audio)
| Message | Result |
|---|---|
| Note velocity | Works; depth depends on patch KVS (sine w/ KVS 7: 37 dB range) |
| DX7 VCED single voice (163 B) | Loads, **but stalls the unit 20–450 ms at random; notes after it are delayed/dropped** (test_busy.py) |
| DX7 param change `F0 43 1n gg pp dd F7` | **0 ms added latency**, applies to the next note; 5/5 reliable even with no gap |
| Program change (Midi Chn) | Works, PC 0 = preset 1; unit busy **~45 ms** (notes queue, not lost) |
| CC64 sustain (Midi Chn) | Works. **CC121 reset does NOT clear it** — send CC64=0 explicitly |
| CC120 / CC123 (all sound/notes off) | **Ignored.** Only explicit note-offs release voices (stuck voices seen) |
| CC 0–23 on Effect Chn (default ch 2) | Filter cutoff/type, reverb mix, delay mix verified |

Effect CC map (Effect Chn): 0-3 Filter on/type(0 LP,1 BP,2 HP)/cutoff(0-107)/Q(0-10) · 4-7 Reverb on/type/decay/mix ·
8-11 Delay on/decay/rate/mix · 12-15 Dist on/gain/tone/level · 16-19 Chorus on/freq/depth/mix · 20-23 Phaser on/freq/depth/mix.
Source: https://m-vave-fm1-midi-guide.up.railway.app/

## FM-1+VA Version 97 on the unit (installed 2026-10-10 from 093)
Installed from https://baudgirl.com/work/FM-1+VA/install in Chrome. Version 97 (posted 2026-10-09) adds MIDI clock
out, clock between two FM-1s over Bluetooth, and the Flow grid sequencer view; none of those is measured here.

- **Nothing stored changed.** All 128 presets read back before and after, the packed voice and the 59-byte record:
  128 of 128 identical. The selected preset (1) and the voice in the edit buffer are as they were.
- **The read-back addresses are the ones 093 has**: the edit buffer at `0x01C10070`, the selected preset's number at
  `0x01C0FEFA`, the envelope's five bytes at `0x01C10141` (the one stored voice found unpacked in a read of the whole
  RAM, then a parameter change, program changes and CC 73 followed at those places). `fm1_readback.py` lists 97.
- **Everything measured on 093 on 2026-10-10 is the same on 97**: `test_readback.py --search` passes, `test_knob_ccs.py`
  39 of 39 (the knob laws, the envelope and its curves against the Software FM-1), `test_web_engine.py` 15 of 15 (the
  LFO's speed with the neighbouring value first, and still ignored without it; the arpeggiator's notes 10 to 12 ms
  after their messages; a clock under notes; the nine kalimba and organ voices within 1.9 dB in contour).
- What can be told of the Global Settings from outside is unchanged: notes play on every channel, the effects listen
  on channel 2, CC 7 on the key channel is the volume, and a reference note is as loud as before (-30.9 against
  -30.8 dB). The installer warns that Global Settings may go back to factory values; the rest (tempo, Sync,
  Bluetooth, the controller mapping, glide, drive, theme) was not read before and cannot be read from here.
- **The installer needs its tab in view.** Started from a background tab, the unit went into its update mode (dark
  display, the MIDI port now named `USB-Midi`) and the transfer stood at 0.3 % for three minutes until the page said
  it had lost contact: Chrome slows the timers of a hidden tab. As its help says, the unit waits: the page reloaded,
  with its tab in front, offered "Finish installing Version 97" and was done in 30 seconds.
- Going back: the installer offers 96, 93, 92 and older by name, and M-VAVE's own file through "Install a file from my
  computer" (V15 is in the git-ignored `firmware/`).

## FM-1+VA's other engines from outside (2026-10-11, `test_engines.py`, FM-1+VA 097)
Since Version 96 a preset is on one of three engines: FM, Virtual Analog, 8-Bit (its manual). What follows was read
off the unit; `python test_engines.py` repeats it with the web app's own messages, 12 of 12.

- **The unit's buttons can be pressed by controller** (the manual's list: FX 102, SEL 103, ENV 104, LFO 105, EDIT 106,
  GLO 107, HOME 108, SELECT up 118 and down 119; 127 presses, 0 lets go). A press of 2 ms with 4 ms to the next is
  taken, eighteen in a row. **There is no controller for SAVE**, so nothing done this way is stored: Erase Preset
  works on the working copy, and selecting the preset again brings the stored one back (checked every time: the edit
  buffer, its record and the stored preset are as before).
- **FX then EDIT is the top of the preset's own list from any screen** (HOME, its own list on any row, inside a group,
  the effects list, GLOBE, the envelope and LFO lists, an open question, the knob banks menu). That list has 20 rows
  on an FM preset and does not wrap; **Erase Preset is row 18**. SEL opens the question with Cancel highlighted, one
  SELECT down is Erase, SEL opens the engines with FM highlighted, VA is one down and 8-Bit two, SEL erases. In RAM on
  97: the highlighted row at `0x01C681DC`, its place among the five on screen at `0x01C681C8`, and `0x01C0E85B` is 5 on
  HOME and 3 on a preset's own list. `app/unit.js` sends the 26 presses in 1.3 s.
- **The 59 bytes after the voice in the edit buffer are the preset's record**, as a stored preset has it
  (`fm1_readback.read_record`). The effects are in bytes 3 to 18; the envelope in 53 to 57. On a Virtual Analog preset
  byte 19 is the wave (1 to 4), 20 to 22 Super, Detune, Drift, 23 to 25 the cutoff, resonance and filter envelope
  (each 128 + its 0 to 100), 26 the filter type in two bits and the key tracking in the next two (+ 128), and 45 to 51
  Sub, Noise, filter Velocity, PWM, Shape, LFO to Cutoff, filter Decay (128 + each). An 8-Bit preset has 255 in 23
  to 25 and 45 to 51, an FM one values under 128 (`engine_of`). An erased preset is named INIT and its DX7 voice is
  the plain one, whatever the engine.
- **Every Virtual Analog setting has its controller**, as the manual lists them (24 to 31: Waveform, Super, Detune,
  Drift, Sub, Noise, PWM, filter Type; 74 Cutoff, 71 Resonance; 52 to 57: filter Envelope, Decay, Shape, Velocity, Key
  Tracking, LFO to Cutoff). An amount is kept as `round(value * 100 / 127)` (every third value of Resonance read back),
  a choice of four as `value * 4 >> 7` (all 128 values of Waveform). Sixteen settings sent as the app sends them: all
  sixteen held.
- **Its sound**: Sine has no harmonic over -60 dB; Saw has harmonic n at 1/n (-6.4, -9.1, -11.7, -14.8 dB for 2 to
  5); Square the odd ones at 1/n and the even ones 68 dB down; Tri the odd ones at 1/n squared (-18.7, -28.7). A new
  preset is a saw with the filter open. **The cutoff's 0 to 100 is 20 Hz to 20 kHz, three decades**: the resonant
  peak of a 55 Hz saw through LP24 was at 165, 275, 605, 1100, 2420, 4895 Hz for 30, 40, 50, 60, 70, 80 (the formula
  159, 317, 632, 1262, 2518, 5024; harmonics are 55 Hz apart). At 1 kHz on a saw at C3 the 20th harmonic is 16 dB
  lower through LP24 than LP12, HP takes 36 dB off the first harmonic, BP 12 dB. Sub at 100 is a square an octave
  below, 3 dB over the note's own first harmonic; Noise at 100 raises 3 to 6 kHz by 80 dB over a sine's nothing.
- **An 8-Bit preset's keys are where the manual puts them, with C4 as key 60**: nothing under key 17; twelve drums on
  17 to 28 (F0 to E1), twelve sound effects on 29 to 40, the bass on 41 to 76 at the key's pitch (a triangle), the
  lead on 77 to 112 an octave under its key, and a key over 112 taken down by octaves into the lead. A bar of the
  twelve drums sent as the drum sequencer sends an 8-Bit kit (no voice parameters): all heard, 9 to 12 ms after
  their messages. Its tone (the fifteen waves, the duty sequences, the parts' arpeggios) has no controllers.
- Not measured: Super, Detune, Drift and PWM by ear; the filter envelope; the 8-Bit engine's waves and levels; how
  many notes each engine plays at once (12, or 8 on Tri and Square, by the manual); any of it on 96.
- **In the workbench**: `app/unit.js`, the "Unit's engine" row under Play with the Virtual Analog panel and the 8-Bit
  keys, `Engine.setUnit` (no FM voice is sent while the unit is on another engine) and "8-Bit kit" in the Drums tab.
  The Software FM-1 has neither engine.

## Additive stacks and grain clouds on the unit (2026-10-11, `test_web_engine.py`, FM-1+VA 097)
- **A note struck once for each of several voices is one note of all their partials** (`app/additive.js`,
  `Engine.layers`; the unit gives every note-on of a key a voice of its own, see "One key holds several voices").
  Two voices of a saw's first twelve harmonics, six sines each on algorithm 32: every harmonic within 0.4 dB of 1/n,
  the 13th and 14th 81 dB down, the second voice's note-on 2.5 ms after the first (twelve parameters differ between
  the voices: the pitches and the levels). A 25 % pulse of 18 partials on three voices: within 0.7 dB, its 4th, 8th,
  12th... harmonics 81 dB down, the third voice 5.1 ms after the first. Four such notes at once (eight note-ons):
  fundamentals within 1.1 dB of each other. **Every voice ends with its key**, a note-off for each: -72 dB a quarter of
  a second after it, -98 dB after the chord.
- **A cloud of 78 grains** (`app/grains.js`: 30 a second, 24 ms each, two keys held, scattered 5 semitones and an
  octave, each with its own modulator level and carrier rates sent before it): the unit's loudness in 5 ms steps goes
  with the Software FM-1 playing the same messages (correlation 0.96), and it is silent when the keys are up.
- Found on the way, in `app/engine.js` (and `core/Engine.kt`): two notes of one key planned in the same pass, the first
  one's length shorter than the gap, had the first note cut at the second's start instead of at its own length (the
  arpeggiator's Repeat mode and same-key grains played full-length notes at first). The first note's own note-off is
  now sent at its time.

## Reading the unit back (2026-10-01, `fm1_readback.py`, `test_readback.py`, FM-1+VA 093)
Other FM-1 projects had found what `probe.py` did not. The messages are in `fm1_readback.py`; they only read.

- **Identity**: `F0 00 32 45 00 00 00 40 7F F7`, the updater's handshake, is answered with the firmware's name:
  `FM-1_093` here. M-VAVE's firmware answers too (by others' reports; numbers up to 19 are M-VAVE's, 20 and up FM-1+VA).
  So the firmware no longer has to be chosen by hand.
- **FM-1+VA sends back its stored presets** (`F0 43 00 7D 10 <slot> <sum> F7`: the packed voice and a 59-byte record of
  effects and settings) **and its RAM** (`... 7D 11 <address> <length> ...`, up to 256 bytes a request; the whole
  512 KB in 5 s). On FM-1_093 the edit buffer is at `0x01C10070` (155 voice values, then the operator switches) and the
  number of the selected preset at `0x01C0FEFA` (addresses from Virtual FM-1). Reading the edit buffer takes 1 to 7 ms.
  On another build `find_edit_buffer()` names the voice, looks for the name in RAM and keeps the place where a changed
  parameter shows up (the name is in RAM twice); it found the same address in 5 s.
- **The unit holds exactly what the workbench sends.** 12 random voices over every parameter's whole range, 156
  parameter changes each in one burst and read back at once: every value identical, the operator switches (parameter
  155) and the transpose included. A program change drops the edits: the edit buffer then equals the stored preset.
- **FM-1+VA's controllers write the edit buffer**, 8 to 45 ms after the message: CC 76 the LFO speed, 77 its pitch
  depth, 78 its delay (each `round(value * 99 / 127)`), 71 the feedback, 58 the algorithm. CC 74 (brightness)
  rewrites every modulator's level and cannot be undone by sending 64 again (levels 60/0/61/96 came back as 53/40/53/53
  after CC 74 = 64, 127, 0, 64). CC 7, the mod wheel and pitch bend change nothing in it. The laws of 71, 58 and 74,
  and what 73/75/70/72 do, are under "FM-1+VA's knob controllers".
- **Why CC 76 is ignored after the same speed by SysEx** (the quirk under "FM-1 Controller plugin"): the controller is
  turned into a speed and compared with the edit buffer; when they are equal nothing happens, and the running LFO, which
  only the controller updates, keeps its rate. 127 values cover 100 speeds, so for 16 speeds (2, 5, 16, 19, 27, 30, 41,
  44, 55, 58, 69, 72, 80, 83, 94, 97) the controller value next to the right one (value ^ 1) is the same speed. The
  plugin sent that one first, so at those speeds the LFO kept its old rate: speed 19 after 70 played at 16.9 Hz
  instead of 3.1. Sending the next speed's value first works at every speed (plugin and MCP server now do).
- The MCP server uses all this: `fm1_identify`, `fm1_read_voice` (what the unit holds, what differs from what the server
  sent, and take it over), `fm1_read_preset`; every voice load reports `read_back: identical`; a program change reads
  the preset's voice. `mcp_server/test_readback.py`: 13 of 13.
- Not sent, ever: FM-1+VA's write messages (`7D 04` stores a preset, `7D 20` writes sequencer steps), and the updater's
  other messages. M-VAVE's firmware has a memory read of its own (czietz/fm1-read-voice); not tried, the unit runs FM-1+VA.

## FM-1+VA's knob controllers (2026-10-10, `test_knob_ccs.py`, FM-1+VA 093)
The fixed controller map on the MIDI channel, by read-back and by the unit's audio. Parameter changes, controllers,
program changes and reads only. `python test_knob_ccs.py` repeats all of it against the web app's model: 39 of 39.

- **CC 71 is the feedback, `round(value * 7 / 127)`**, all 128 values read back. It reaches a note that is sounding
  (operator 6 alone: second harmonic from -91 to -7 dB) and the notes that follow.
- **CC 58 is the algorithm, `value >> 2`**, all 128 values (so 4 values an algorithm, not `round(value * 31 / 127)`). A
  note that is sounding keeps the algorithm it started with; the next one has the new.
- **CC 74 (brightness) sets the mean level of the modulators.** The modulators are the operators that are not carriers
  in the algorithm in force, switched on or not. Target `round(value * 99 / 127)`; the mean of the modulators' output
  levels, rounded with a half going up (10.5 is 11); every modulator's level moves by target minus mean and stops at 0
  and at 99. Carriers stay; algorithm 32 has no modulator and nothing moves. It keeps no memory of the knob: the same
  value twice moves the levels twice if one of them was stopped the first time. That is why 64 does not undo it, and
  it gives the read-back above exactly (60/0/61/96: 64 moves them -4 to 56/0/57/92, 127 then +48 to 99/48/99/99 with
  three stopped, 0 then -86 to 13/0/13/13, 64 then +40 to 53/40/53/53). 48 random voices of three values each, a walk of 30 values over algorithm 18's five
  modulators and 14 rounding cases: every level as the law gives it. It reaches a sounding note (2 > 1: the harmonics
  from the 4th up go from -19 to -45 dB at 0, to +24 dB at 127) and the notes that follow, 16 to 29 ms after the message.
- **CC 73 / 75 / 70 / 72 are an envelope of FM-1+VA's own, not the voice's.** They change nothing in the 156 values of
  the edit buffer. They write five bytes at `0x01C10141` (093; `fm1_readback.read_envelope`): a flag, 0 until the first
  of the four arrives and 64 from then on, and attack, decay, sustain, release as `round(value * 100 / 127)`. Before
  that the bytes are 0, 0, 0, 100, 0. A program change puts the preset's own five there (they are bytes 53 to 57 of a
  preset's 59-byte record; all 128 presets on this unit have 0, 0, 0, 100, 0), so **selecting a preset is what switches
  it off**, and nothing else was found that does. CC 79 to 84 change nothing; 77 is the LFO's pitch depth.
- **What it does to the sound** (a plain sine, levels as fractions of the same note with the envelope off): a gain on
  the whole voice, one for every note (C4 held at its sustain while E5 comes in from nothing), in straight lines of
  amplitude.
  - Attack: from nothing to full in 8 ms a step (10 / 50 / 100: 0.08 / 0.40 / 0.80 s; 0 is at once).
  - Decay: from full to the sustain level in 100 ms + 8 ms a step (0 / 25 / 50 / 100: 0.10 / 0.30 / 0.50 / 0.90 s), the
    same time whether the sustain level is 10 % or 45 %.
  - Sustain: 10 % + 0.7 % a step (0 / 10 / 25 / 50 / 75 / 100: 0.10 / 0.17 / 0.27 / 0.45 / 0.62 / 0.80). So it is never
    silent, and with the envelope on a held note is at 80 % (-1.9 dB) at most, after a 100 ms peak at full.
  - Release: to nothing in 100 ms + 19.2 ms a step (0 / 50 / 100: 0.10 / 1.06 / 2.02 s), from whatever level the note
    was at: sustain 10, sustain 100, the middle of an attack or of a decay all take the same time.
  - The voice's own envelopes run under it. A voice whose release rate is 99 is gone 12 to 24 ms after the key whatever
    this release is, and a voice with a long release of its own is cut to this one's: 0.1 s with the knob at 0.
- **A knob moved under a note is heard at once, as a jump.** Each stage is worked out from the time the note has spent
  in it and the knobs as they are: attack 25 made 100 a tenth of a second in drops the note from 0.45 to 0.18 and it
  climbs the longer slope; attack 100 made 25 at 0.3 s is over, so the note jumps to full and decays; decay 100 made
  0 at 0.3 s puts the note on its sustain level at once; a held note follows the sustain knob within 4 ms; release 50
  made 100 0.3 s into the release lifts the note back onto the longer slope. A knob for a stage the note has passed
  does nothing to it. **The release starts from the level the attack or the decay last gave**, not from where the note
  is: after the sustain knob went from 100 to 0 under a note (now at 0.10), the key going up lifts it back to 0.80 and
  releases from there, and a decay cut short at 0.70 releases from 0.70.
- **The envelope coming on under notes**: a held note starts it from the attack (attack 0: full, the decay, 80 %; attack
  100: from nothing), a note already let go starts its release, from 0.80. The unit takes the flag and the knob's value
  in two steps, and a held note can fall between them: with attack 100 as the first of the four, one take in four had
  the note treated as past an attack of 0.
- The unit takes a controller up 0 to 35 ms after the message (fitted take by take); its audio is 10 ms behind a note-on.
- **In the workbench**: `app/fm1-synth.js` (profile `va`) and the Kotlin port have all of this, the unit's and the
  software's loudness curves differing by 0.1 to 0.5 % of full on average over each of 31 takes; `app/engine.js` keeps its
  picture of the unit's voice through feedback, algorithm and brightness (`DX7.brighten`) and knows the envelope is on;
  the knob row shows what each slider gives and has "Envelope off" (the preset in the Program box selected again, the
  voice and the effects sent after it); FMX sends 58, 71 and 74 to the engines that follow the editor and the
  envelope's four to all of them. Until now the Software FM-1 had the algorithm as `round(value * 31 / 127)` and on
  the sounding note, brightness as a knob with a memory, and no envelope; the Engine sent 48 parameters again after
  an envelope controller for nothing.
- Not measured: the stock firmware (it has no such map); a note let go before the envelope came on and shorter than
  100 ms. FM-1+VA 97 keeps the same laws and the same RAM address (39 of 39 again, the day it was installed).

## The web app's Engine on the unit (2026-10-10, `test_web_engine.py`, FM-1+VA 093)
`tools/web_engine.cjs` runs `app/engine.js`, `play.js`, `clock.js`, `kalimba.js` and `organ.js` in Node on a clock
stepped by hand and writes out what the page would send, message by message; `test_web_engine.py` plays that to the
unit and listens. 15 of 15.

- **The web app's LFO speed never reached FM-1+VA.** The Engine sent parameter 137 and then CC 76 with exactly that
  speed, which the unit takes no notice of (see "Reading the unit back"). A voice at speed 20, then one at 60, each
  with a note of vibrato: both played at 5.80 Hz, the rate the unit happened to have (3.29 and 9.93 Hz asked for). So
  on FM-1+VA every voice the workbench or the Android app sent kept whatever LFO rate the unit had, and an edit of
  the speed in the editor did nothing: `E.setParam` sent no controller at all.
  - `app/engine.js` and `core/Engine.kt` now send a neighbouring value and then the value itself (`lfoSync`), for the
    speed (CC 76) and the delay (CC 78), with a voice and with an edit of either. On the unit: speed 20, 60 and, by an
    edit, 35 give 3.28, 9.93 and 5.80 Hz (the voice's: 3.29, 9.93, 5.80). The organ maker's vibrato turns at 6.98 Hz
    (6.98). The delay was not measured on its own.
- **The arpeggiator and the chord keys** (`Play.player`), as sent: 1/16 at 120 a minute, 1/32 at 180 (a note every
  41.7 ms, each 20.8 ms long), the whole chord on every 1/16 at 150 (the same three keys let go and struck again every
  100 ms), strummed seventh chords 30 ms a note. All 147 notes sound, each 8 to 12 ms after its message (the unit's
  audio is 10 ms behind a note-on), and the unit is silent at the end of each.
- **A MIDI clock under the notes does nothing to them.** Start, 104 pulses at 24 a beat and Stop under sixteen notes:
  each starts within 2.0 ms of where it does without the clock, levels within 1.0 dB (take to take), and the unit
  plays nothing of its own. Its Sync setting was as it stood; with Sync on at the unit, what its arpeggiator and
  sequencer do with the pulses is still not measured.
- **The makers' voices sound on the unit as the Software FM-1 (profile `va`) plays them.** C4 for a second, loudness
  contour in 10 ms frames, third-octave spectrum of the first 0.3 s, level against the other voices:

  | voice | contour dB | spectrum dB | level dB |
  |---|---|---|---|
  | kalimba, steel | 1.3 | 0.1 | 0.0 |
  | kalimba, bamboo, hard, short | 0.2 | 0.5 | -0.1 |
  | kalimba, glass, soft, long, buzzing | 1.9 | 0.8 | -0.1 |
  | kalimba, brass, no twin, damped | 0.2 | 0.1 | 0.0 |
  | organ 888000000 | 0.5 | 0.0 | 0.0 |
  | organ 888888000 | 1.1 | 0.1 | +0.1 |
  | organ 006876540 | 1.2 | 0.1 | +0.2 |
  | organ 808000008, percussion 2nd fast | 0.7 | 0.1 | 0.0 |
  | organ 888000000, vibrato 3 | 0.6 | 1.5 | 0.0 |

  From run to run the contours move by up to 0.7 dB and the vibrato voice's spectrum between 0.2 and 1.5 (where the
  LFO stands in the window). The 12 library voices of `test_soft_parity.py` are at 2.1 and 2.7 dB. A tine that rings on is still there, 30 dB
  down, 2.5 s after its key: the comparison waits for it.

## Pitch bend, mod wheel, aftertouch (2026-10-01, `test_pitch_bend.py`, FM-1+VA 093)
- **Pitch bend works: ±12 semitones, linear** (1.5 semitones per 1024), on sounding notes within 2 to 8 ms and on the
  notes that follow, with no smoothing: a ramp of one message a millisecond glides in steps of the messages.
- **Bend moves fixed-frequency operators too**, by the same interval (a fixed 1000 Hz carrier next to a ratio one:
  both +6.00 semitones at +4096). In the speech voice (fixed carrier at a formant, ratio modulator at the pitch) the
  formant moves with the pitch, 1514 to 2141 Hz. So bend transposes speech, it does not intone it.
- **The mod wheel (CC 1) and channel aftertouch add LFO vibrato**, full depth at 127: 1848 cents peak to peak at pitch
  sensitivity 7 with the voice's own LFO depth at 0. Breath (CC 2) and foot (CC 4) do nothing. None changes the level.
- **The mod wheel is a pitch control that leaves fixed-frequency operators alone.** With a square LFO at speed 0
  (LFW 3, LFS 0 through CC 76, LPMS 7) the "vibrato" is a steady offset: wheel 32 / 64 / 96 / 127 gives -224 / -457 /
  -691 / -925 cents (7.3 cents a step), steady within the measurement's 7 cents, there 2 to 12 ms after the message,
  present from the note-on when the wheel was set before it. On the speech voice the carrier stays at 1513.5 Hz while
  the sideband spacing goes from 110.0 to 64.5 Hz. The square wave changes sign after 7.75 s (speed 0 is 0.0645 Hz), so
  the offset flips to +457; a note that starts after silence starts the LFO again (LFO key sync on). This is the
  continuous pitch under fixed formants that the speech sections below say MIDI does not offer. Not yet used by
  `speech.js`; open points: one offset for all sounding notes, the 7.75 s limit in a phrase without a gap, lower
  sensitivities for finer steps.
- The LFO's waveform parameter (142) does reach FM-1+VA's LFO; its speed needs CC 76.

## Velocity and LFO speed are Dexed's (2026-10-01, `test_velocity_lfo.py`, FM-1+VA 093)
- **Velocity: the unit scales it to 0-99 (`velocity * 100 >> 7`) and then uses Dexed's table and formula.** One sine
  carrier at 43 velocities, relative to sensitivity 0: that formula is within 0.18 dB everywhere at sensitivity 7 (rms
  0.05) and 0.07 dB at sensitivity 3. The Software FM-1's formula until now (the table with 257 for 239) was off by up
  to 2.8 dB (rms 0.74); scaling by 100/127, as Virtual FM-1 has it, by up to 0.8 dB. Velocity 127 gives exactly the
  stored level (126 and 127 are the same step), which is why nothing boosts above it. Measured on FM-1+VA only; the
  2026-09-30 fit on M-VAVE's firmware used six velocities at which the two formulas differ by at most 0.75 dB.
- **LFO speed: Dexed's table of the DX7's 100 speeds, times 1.031**, at every one of 17 speeds from 5 to 99 (0.774 Hz to
  50.78 Hz), the stored speed read back each time. Dexed itself plays its table 4437500000 / 2^32 = 1.033 times fast.
  The Software FM-1 joined four measured speeds by curves and was 2 to 6 times too slow below speed 31 (speed 20:
  1.04 Hz against 3.29) and up to 10 % off above. The "CC 76 = 0 -> 0.4 Hz" in the firmware table below was the
  lowest rate a 3-second take could show; speed 0 is 0.0645 Hz.
- `app/fm1-synth.js`, the Kotlin port and the plugin's port now use both. The plugin's port equals the JS in Node to
  2e-8 as before, and against the unit sits within -0.8 to +0.8 dB (median -0.2) on the eight ROM1A voices. The
  Kotlin port was changed by hand and its parity vectors regenerated, but its tests were not run (no Java here).

## A keyboard through the computer (2026-10-04, `flkey.py`, `test_flkey.py --hw`, FM-1+VA 093)
`flkey.py` passes a Novation FLkey 37 on to the unit (macOS ports `FLkey 37 FLkey MIDI Out` and `... DAW Out`; the DAW
port is FL Studio's and is never opened). Checked with a virtual MIDI port in the keyboard's place, the unit's USB audio
recorded and its edit buffer read back: 52 of 52, the rules that need no hardware included.

- **What this FLkey 37 sends on its own** (`--monitor`, played by hand): keys as notes on channel 3, pads as notes on
  channel 1 with polyphonic aftertouch (50, 51, 53, 55 and 62, 63, 65, 67 were pressed), every release as a note-on
  with velocity 0, and one of its buttons (which one was not noted) as CC 107 on channel 16, 127 down and 0 up. Passed
  on as it is, that controller would have been one of the unit's panel buttons (next point). **Not yet seen: its
  knobs**, and CC 106, which the bridge takes for that button's neighbour. The bridge takes CC 21-28 for the eight pots
  and says so when another controller arrives.
- **Only a short list is passed on**: notes (from any channel, onto the MIDI channel), pitch bend, CC 1, CC 64, channel
  aftertouch, program changes, and the eight knobs as other controllers. By FM-1+VA's manual, as
  benny-sparra/fm1-dx7-patch-importer's `docs/fm1-research.md` reports it, the unit reads on its MIDI channel CC 85-90
  as its own knobs, 102-115 as its buttons (REC, PLAY, and Erase Preset behind EDIT) and 116-119 as PRESETS and SELECT,
  and CC 24-31 and 52-57 as Virtual Analog settings. Those were not sent here and nothing in the workbench sends them.
  A plain MIDI thru would hand a keyboard's transport buttons to the unit's panel.
- **CC 74 (brightness) moves every modulator's level by the same amount, so that their mean becomes
  `round(value * 99 / 127)`, and clamps each to 0-99.** BRASS 1 (modulators at 82 and 86) at 0, 32, 64, 96, 127:
  0/2, 24/26, 49/51, 74/76, 98/99; carriers untouched. One modulator at 80, value 100: 78. The clamp is why it cannot be
  undone: the same rule turns 60/0/61/96 into the 53/40/53/53 of "Reading the unit back".
- CC 71 writes the feedback as `round(value * 7 / 127)` and CC 58 the algorithm as `round(value * 31 / 127)` (0, 32,
  64, 96, 127 gave 0, 2, 4, 5, 7 and 0, 8, 16, 24, 31).
- **The envelope controllers (73 attack, 75 decay, 70 sustain, 72 release) change nothing in the edit buffer and shape
  the note all the same.** With attack at 127 a note is at -90 dBFS 10 to 30 ms in, against -52 at 0; sustain at 0
  holds 18 dB under sustain at 127; release at 0 silences a voice whose own release is slow (R4 45) within 0.25 s of
  the note-off, at 127 the voice's own release is heard. Once one of them has been sent a held sine sits 1.8 dB lower
  than before, even with sustain at 127 (the preset's Envelope switching on, by the manual).
- **Selecting the selected preset again puts everything back**: the voice, the effects (filter and reverb changed on the
  Effect channel: level, brightness and tail as before) and the envelope (the held level is back).
- The unit keeps up with a knob: 257 values of CC 74 a millisecond apart on a held note; the edit buffer holds the last
  one and the note ends at its note-off.
- **The pedal (CC 64) holds a note after its note-off**, whether it went down before the note or during it, and
  lifting it ends the note within 100 ms. Under the pedal a key pressed twice sounds twice (two sines that add by their
  phase: 5.6 dB more, 2.4 more and 1.2 less in three takes); lifting it ends both.
- **Pads that speak** (`--speech`): a pad says a phrase of `speech_banks.json`, compiled by `app/speech.js` in Node as
  `speech/web_speak.cjs` does. "Hello world." from a pad sounded for 0.84 s (planned 0.98 s to the last note-off) and
  its loudness per 10 ms correlates at 0.96 with the Software FM-1's render of the same phrase. A phrase takes the
  unit over, so the bridge reads the edit buffer first, ends the held keys and lifts the pedal before the first
  parameter change (every phrase sets the transpose), keeps keys, pedal and program changes back while it plays, and
  sends all 156 values back after the last note-off: read back identical, on a voice with transpose 12 too, and the
  key plays 220.0 Hz before and after.
- **A key that is down twice needs a note-off for each.** Speech's soft joins overlap notes, and 13 of the 79 note-ons
  of "One, two, three, four." land on a key that is still down. A phrase cut off with one note-off per key left a
  voice sounding at -30 dBFS; with one per note-on, cuts at twelve points from 0.12 to 1.3 s all ended in silence.

## One key holds several voices (2026-10-03, `test_restrike.py`, FM-1+VA 093)
A sustained 110 Hz sine, every note-on a whole number of periods after the first so that voices add up.
- **A key struck again while it sounds gets another voice.** Two: +5.9 dB (two voices in step are +6.0). Eight note-ons
  on one key: +5.9, +9.1, +11.6, +13.5, +15.0, +16.2, +17.3 dB (in step exactly: +18.1 for eight).
- **A note-off releases one voice, the oldest on its key.** Eight note-offs after those eight note-ons: 16.3, 15.1,
  13.5, 11.6, 9.3, 6.0, 0.0 dB, silence. With two voices that sound different on one key (the carrier's ratio doubled
  between the note-ons), the first note-off leaves the second voice (110 Hz gone to -106 dBFS, 220 Hz unchanged).
- So a note-on without a note-off of its own hangs, even when the key gets a note-off later, and one note-off a key
  ("all notes off" as a loop over the keys) leaves voices sounding if a key was struck more than once: the first run
  of this test ended that way, and its voices stayed on until they were given note-offs of their own.
- **Not as the Software FM-1 does it:** `FM1Core.noteOff` releases every voice of the key at once, the Engine drops
  the note-off of a note whose key was struck again (`E.lastOn`), and FMX keeps one note a key and engine. On the
  unit a sequence that strikes a sounding key again therefore needs both note-offs. Not changed yet.
- The same pitch from another key is the same level: A3 with the carrier at ratio 0.5 and A2 at ratio 1, both
  -30.6 dBFS; together +5.9 dB; each released by its own note-off.

## The effects in time (2026-10-03, `test_fx_response.py`, FM-1+VA 093)
A click (a 3136 Hz sine that is 40 dB down after 3 ms) through each effect: when its copies arrive after the sound
itself and how long the tail lasts. Controllers on the effects' channel; on every effect mix 127 is the effect alone.
- **Chorus** (CC 16-19): one copy, 5 ms after the sound (3 to 5.5 ms as the depth moves it; the frequency is how fast).
  Mix 64: as loud as the sound; 32: 2 to 9 dB under it.
- **Reverb** (CC 4-7), types 0 to 3: nothing for the first 64 ms (type 0), 46 ms (type 1) or 35 ms (types 2 and 3),
  then reflections every 2 to 5 ms. At mix 64 they are 17 to 23 dB under the sound (types 0, 1) or 25 to 31 dB (types
  2, 3). The tail is 40 dB down after 250 to 380 ms at decay 0, about 1.1 s at decay 40, 1.8 to 2.2 s at 90 and
  1.9 to 2.4 s at 127. No setting is shorter than a quarter of a second, and none has an early reflection.
- **Delay** (CC 8-11): the first echo 113.5 ms after the sound at rates 100 to 127, the shortest there is, and the
  repeats 105 ms apart. Mix 64: as loud as the sound; 32: 4.3 dB under. Decay 0 is one echo; at 40 each repeat is 9 dB
  quieter.
- So the unit's effects offer a copy at 5 ms, a wash from 35 ms on, or an echo from 113 ms on: nothing between 6 and
  35 ms, where copies help speech (below). Copies there come from more voices instead ("Speech on the unit").

## Windows changes what it records (2026-10-03)
- **"Microphone (FM-1 Audio)" through MME, DirectSound or shared WASAPI is processed by Windows on this PC.** A held
  110 Hz sine recorded through MME falls from -32 to -48 dBFS in 2 s (DirectSound -33 to -50, shared WASAPI -32 to
  -38); 55 Hz falls too; 220 and 440 Hz stay level. The idle unit reads -99.7 dBFS. Through WDM-KS the same note stays
  at -31 dBFS for as long as it is held, and silence is exact zeros. The processing depends on the frequency and not on
  the key (110 Hz from A2 or from A3 at ratio 0.5 both fall; 440 Hz from A2 at ratio 4 does not).
- It made the restrike test read nonsense (a second voice "+4.5 dB", "-3.6 dB" after one note-off, a single voice
  10 dB quieter after a second); through WDM-KS the same test gives the textbook figures above.
- **`fm1.py` now records through WDM-KS on Windows.** It needs the device to itself: a browser tab with "Hear FM-1
  here" on, or FL Studio, has to let go of it (`FM1_AUDIO_API=MME` picks the old path). Levels of held low notes and
  of release and reverb tails measured through MME on this PC before today may read low; pitches and timings do not
  depend on it. Switching the device's audio enhancements off in Windows' sound settings should do the same for the
  other paths (not tried).

## Stuck notes: transpose (2026-09-29)
- **The FM-1 matches a note-off using the voice transpose (TRNP) in effect at note-OFF time.** Change TRNP while a
  note is held and that note hangs forever (measured: -42 dB 400 ms after note-off vs -99.6 dB normally).
- 49% of the library (17,156 voices, mostly -12) and 25 of 47 kit voices use a transpose, so voice switching with
  ringing notes (kits, player, looper, Transpose p-lock) could hang notes. All engines (web, Android, MCP) now keep
  the device TRNP at 24 and shift note numbers instead; verified on hardware (-99.7 dB after note-off).
- Separately (Baud Girl): a note ended with note-on velocity 0 keeps sounding - our engines always send 0x80.

## Speech resynthesis (2026-09-29, speech/resynth.py --hw)
- TTS -> 20 ms frames, one note + param diff per frame (median 5 params, max 10), alternating keys, TRNP fixed: plays
  cleanly at 50 notes/s, no stuck notes, loudness envelope matches the software mock. Whisper word accuracy on 6
  phrases: FM-1 8/21 vs mock 11/21 vs TTS 20/21; results vary between runs.

## Web speech + Software FM-1 (2026-09-29)
- `app/fm1-synth.js` (Software FM-1, AudioWorklet + Node) is calibrated on the unit: release rate 72 = -38 dB at
  +50 ms (FM-1 ~-40), sideband at modulator OL 58 = -14.6 dB (FM-1 -14..-15). TTS resynthesis through it scores the
  same as the Python mock (11/21), so it stands in for the hardware when developing.
- Typed text: diphone units cut from Windows SAPI speech (`speech/build_units.py`). **SAPI's PhonemeReached
  AudioPosition drifts against the audio (up to ~250 ms late, not a constant scale)**; phone order, pauses and relative
  durations are fine, so phones are aligned to energy islands instead. That took Whisper from 8/46 to 11/46 words
  (12 phrases, software FM-1); smoothing formants across unit joins -> 13/46. Grammar intonation 8 vs flat 6 before
  the alignment fix (within noise). Hardware scoring of the web path: `speech/eval_web.py --hw` (not yet run).

## Beat-linked control: what moves under a sounding note (2026-10-01, `test_beat_controls.py`, FM-1+VA 093)
For the plugin's Beat tab (`vst/src/beat.rs`, `vst/README.md` "Beat-linked effects").
- **CC 7 master volume moves a held note**, linear in the value (127: 0 dB, 64: -6.0, 32: -12.0, 16: -18.2, 8: -24.6,
  0: silent), no zipper noise (energy above 3 kHz unchanged during a 24-value ramp). **It is slew-limited**: nothing
  for about 40 ms, then a straight line, the full range in about 125 ms (100 -> 0: 0.86 of full at 50 ms, 0.55 at
  100 ms, 0.26 at 140 ms; 0 -> 100 the same upwards).
- **Distortion Level (CC 15, distortion on, gain 0) also moves a held note**: 127 and 112: 0 dB, 96: -0.3, 80: -1.7,
  64: -3.4, 48: -5.5, 32: -8.3, 16: -12.5, 8: -15.6, 0: -20.7. Starts within 5 ms, crosses its range in about 100 ms.
  With the distortion on the energy above 3 kHz of a sine rises from -55 to -35 dB re the note.
- **Filter cutoff (CC 2) follows a sweep under a held note.** First harmonic 3 dB down: 12: 110 Hz, 24: 220, 36: 440,
  48: 880, 60: 2420, 72: 3410, 84: 3740, 96 and 107: none below 6.5 kHz. The level falls with it (-27.8 dBFS open,
  -42.9 at 0, on a bright voice).
- **Delay time by rate (CC 10)**: 0: 801 ms, 8: 746, 16: 690, 24: 633, 32: 578, 48: 465, 64: 353, 80: 241, 96: 128,
  112 and 127: 100. So 801 - 7.01 x rate ms, floor 100 ms.
- A duck sent as if the unit answered at once reaches 5.7 dB with its lowest point 116 ms late; sent early by the
  dead time and the slew it is 28 dB deep, 14 ms from the beat (`vst/beat_check.py`).

## Speech: soft joins (2026-10-01, `speech/softstart.py`, `test_eg_softstart.py`, recorded on the FM-1)
- **Operator attacks on the FM-1+VA follow the DX7 rates**, and the software model matches (rise to full: R1 80 ~5 ms, 75 ~9 ms,
  70 ~18 ms, 50 ~150 ms, 35 ~700 ms).
  - A **partial-depth start** works too: R1 99 -> L1 86, then R2 65 -> L2 99 jumps to about -7 dB and eases to full over ~10 ms.
  - Probes through `test_soft_parity.hardware()` recorded over a still-sounding previous note: -14 dB before the onset, then a
    6 dB "jump". That made attacks look instant. `test_eg_softstart.py` uses one MIDI session and checks for
    silence before each note.
  - **Cause: the release tail of an earlier note, not a stuck note.** A tail keeps the release rate of the voice it was played
    with (the next voice's parameters do not reach it), no MIDI message ends it (note-off, CC 120 and CC 123 all leave it), and
    a slow one outlasts several calls: after one R4 20 note the next three calls started at -31, -28 and -29 dB (sustain -26);
    R4 30 gives -42 dB, R4 40 -71 dB. With R4 99 or 80 the helper was clean (-99.6 dB before every note). Ruled out: messages
    lost when the port closes (8 of 8 note-offs sent right before closing arrived) and a transpose hang (TRNP stays 24).
    A note held on another channel is released by a note-off on channel 1.
  - **Fix: `fm1.silence()`**, called by `hardware()` and `test_pitch_eg.py` before the voice is sent. It sets every operator
    to level 0 with an instant release and plays 32 notes, which steals the voices the tails sit on (12 notes are enough,
    8 are not; about 30 ms), then records until the unit is below -90 dB. `hardware()` also warns when the recording is not
    silent before the note. After R4 20 notes every call now starts at -99.6 dB.
  - Re-run through the fixed helper (`test_soft_probe.py attack`, ms to -3 dB of the sustain, FM-1 / software): R1 20
    1565 / 1565, 35 565 / 450, 50 95 / 85, 65 20 / 20, 80 0 / 5.
- **Parameter changes never reach a sounding note on FM-1+VA** either (level, ratio, fixed frequency: `test_live_params.py`).
- Metrics: 50 Hz line and clicks (the 50 Hz line of the >2.5 kHz envelope) in dB; loudness of the loud stretches against the
  default; words on the 24 phrases.

| FM-1 | 50 Hz line | clicks >2.5 kHz | loudness | words /95 |
|---|---|---|---|---|
| previous default (phase-locked) | 6.1-7.6 | 5.9-6.9 | 0 | 61, 59 |
| partial starts -4/-6/-9 dB (+ short overlap) | 5.1-5.4 | 5.5-6.9 | +0.2-0.5 | - |
| release/overlap only | 4.8 | 5.7 | +0.5 | - |
| crossfade every join (attack 80, overlap 20, release 75) | 2.6-3.6 | 4.4-4.5 | +0.3-0.6 | 39, 60 |
| **soft joins: crossfade only voiced -> voiced** (default) | **2.7-3.4** | **3.6-4.4** | **+0.3-0.6** | **59, 58** |

- The overlapping notes are phase-aligned (sync), so they add up and nothing gets quieter.
- Crossfading consonant onsets smears them (one run 39/95).
- The partial-depth starts barely help: the gravel comes from the abrupt handover between notes, which a long, matched overlap removes.
- UI: Smoothness = Soft joins (default) / Phase-locked / Smooth / Raw.

## Speech: diphthongs as one gliding note (2026-10-01, `speech/diphthongs.py`, `test_peg_sweep.py`, recorded on the FM-1)
- **Staggered operator onsets alone do not glide.** One voice where the start vowel's formant carriers fade and the end vowel's
  carriers start late (or two overlapping notes doing the same) swaps two fixed tones: the F2 track jumps (1060 -> 1510 Hz in "bite").
- **The FM-1's pitch EG moves ratio-mode operators but NOT fixed-frequency ones** (fixed op held -0.14 st while PEG 40 -> 60 moved a
  ratio op +5 st). So `diph: 'sweep'` (algorithm 22) uses:
  - op4 = F2 in ratio mode, swept by the pitch EG in two stages (slow drift for 35 % of the vowel, the main glide by 80 %);
  - op6/op2 fixed at f0, so the pitch holds; FF steps make f0 accurate to 2.3 %;
  - op5 = F3 fixed;
  - F1 by staggered onset: op3 (start) fades and op1 (end) starts late. When F1 holds, op1 is the body again.
  - Example: "toy" on the FM-1 glides F2 940 -> 1870 Hz in one note (TTS 830 -> 1890).
- **Slow pitch-EG sweeps on the FM-1 are 1.37x slower than the DX7 figure** (90 % of a 20-step glide: PR1 40 437 ms, 60 202, 80 98;
  software was 315/157/70). The software FM-1 now uses 29.2 instead of 21.3 (JS and Kotlin).
  Measured again after the silence fix in `hardware()`: 440 / 205 / 102 ms, software with 29.2 435 / 220 / 98. The fit stands.
- Operator EG timing for the fades and late onsets is in `speech/eg_table.cjs` (software): a rise from 0 at rate 50 stays quiet,
  then reaches -6 dB at 104 ms.

| FM-1 | diphthongs (closed set) | 50 Hz line, diphthong phrases | 24 phrases, words /95 (3 runs) |
|---|---|---|---|
| note chain | 3/13 | 7.4 dB | 68, 56, 58 (avg 60.7) |
| **one-note glide** (default) | **5/13** | 6.3 dB | 63, 58, 65 (avg 62) |
| crossfade only (single voice) | 3/13 | 8.0 dB | 65 |
| every vowel one note | 3/13 | 5.6 dB | 49 |

The FM-1 phrase score varies by about ±6 words between runs (free-running LFO, Whisper). UI: Diphthongs = One-note glide /
All vowels / Note chain.

## Speech: the "gravel" (2026-10-01, `speech/smoothness.py`, `test_pitch_eg.py`, `test_mono_glide.py`, recorded on the FM-1)
Speech is one FM-1 note per 20 ms frame, so every frame restarts the operators at a random phase. That gives a 50 Hz click train,
heard as gravel. The metric is the 50 Hz frame-line level (dB above its neighbours in the envelope spectrum), 24 phrases, Whisper words /95:

| variant | 50 Hz line | words |
|---|---|---|
| TTS reference | 5.6 | - |
| old chain | 11.5 | 62 |
| **sync** (each voiced onset a whole number of pitch periods after the last; default) | **7.2** | **64** |
| sync + crossfade (attack 80, overlap 20 ms, release 75) | 3.3 | 55 |
| "smooth" = sync + crossfade + continuous pitch via pitch EG (fine) + glide | 2.9 | 61 |

- True portamento is not available over MIDI. FM-1+VA ignores the DX7 function parameters (mono 64, portamento 67/69) and CC 5/65/126/127.
  (Found later: the mod wheel over a square LFO at speed 0 moves the pitch of a sounding note and leaves fixed-frequency
  operators alone; see "Pitch bend, mod wheel, aftertouch".)
  Mono and Glide exist only on the unit's own screens (preset Mono row, GLOBE→Glide). That route is untested: a legato voice would also
  have to accept per-frame parameter changes.
- The per-note pitch EG is the substitute for portamento. Levels are linear around 50 (1/32 octave per step, 27-85 ≈ ±1.4 oct).
  90 % of a 10-step glide (from 5 ms after the onset): PR1 99 18 ms (soft 28), 90 30 (30), 80 45 (50), 70 70 (75); 5 or 6 steps
  at PR1 85 15-20 ms (soft 18-23). (An earlier "PR1 85: 55 ms vs 35 in soft" predates the 29.2 constant. `test_pitch_eg.py`
  then printed 0 ms for the FM-1 and the software 9 semitones low: it read the pitch of the silence before the note as the
  start of the glide and rendered the software at C4. Both fixed.)
  `fine` keys the note to the nearest semitone and puts the remainder in the PEG. `glide` starts each note at the previous note's pitch.
- UI: Smoothness = Phase-locked (sync, default) / Smooth / Raw, on the web and Android.

## Speech through FMX: which modes a recogniser hears better (2026-10-03, `speech/eval_fmx.py`, software only)
The web app's speech events played through FMX's engines in Node (`speech/fmx_speak.cjs`: `FMX.route` + `FMXMix`, 48 kHz,
left + right summed), 24 phrases, Whisper `base.en` words /95. A setup always gives the same sound, but Whisper is not
steady: a few milliseconds of silence in front change what it hears. So every setup is scored several times with
different lead-ins, and a difference counts only when it is larger than that spread (up to 9 words for one setup).
The 50 Hz line is the gravel metric above, on the same audio.

| setup (3 runs: 0, 13, 29 ms lead-in) | words (lowest-highest run) | 50 Hz line |
|---|---|---|
| one FM-1 | 63.0 (61-64) | 4.3 dB |
| one FM-1 at 22 kHz (the rate of the evals above) | 62.3 | 4.4 |
| one engine, Clean x2 / x4 | 63.0 / 62.0 | 4.2 |
| unison 4, no detune (the same sound four times) | 62.3 (59-64) | 4.3 |
| unison 2 / 4 / 8, detune 8 | 63.7 / 64.0 / 63.0 | 4.3 |
| unison 4, detune 25 | 63.0 | 4.3 |
| unison 4, detune 8, Clean x2 | 62.7 | 4.2 |
| Stack octaves (4), tilt 100 / 200 % | 64.7 / 63.3 | 4.5 / 4.4 |
| Stack harmonics (4), tilt 100 / 200 % / with Clean x2 | 63.3 / 64.3 / 64.3 | 4.5 / 4.5 / 4.4 |
| Stack odd harmonics (4) | 62.7 | 4.2 |
| Stack organ stops (6) | 66.3 (63-69) | 4.4 |
| rotate 4 | 60.7 (58-63) | 4.3 |
| room 10 x 8 m, 4 in an arc, ORTF, open air | 61.3 | 2.9 |
| the same room, one bounce (walls 0.5) | 66.7 (65-68) | 3.3 |
| the same room, two bounces, bare walls (0.85) | 67.0 (64-70) | 3.0 |
| unison 4, Lag 12 ms | 64.7 (60-69) | 2.7 |
| **unison 4, Lag 30 ms** | **72.3** (70-76) | 3.1 |

The lag sweep (`--lag`), 5 runs each (0, 7, 13, 21, 29 ms lead-in), detune 8 unless noted:

| setup | words (lowest-highest run) | 50 Hz line |
|---|---|---|
| one FM-1 | 62.0 (60-63) | 4.3 dB |
| **unison 4, Lag 20 ms** | **74.2** (73-75) | 1.2 |
| **unison 4, Lag 30 ms** | **74.0** (71-78) | 3.1 |
| unison 4, Lag 30 ms, no detune | 73.2 (70-79) | 3.1 |
| unison 4, Lag 40 ms / the same, no detune | 69.8 (67-72) / 69.0 (65-74) | 1.7 |
| unison 4, Lag 60 ms (past the control's 40) | 68.4 (63-72) | 3.5 |
| unison 4, Lag 90 ms | 50.6 (47-53) | 3.5 |
| unison 2, Lag 30 / 40 ms | 67.6 (64-71) / 67.0 (63-72) | 4.4 / 4.1 |
| unison 8, Lag 30 / 40 ms | 67.8 (66-69) / 64.0 (63-66) | 2.5 / 2.3 |
| unison 4, Lag 30 ms, Stack organ stops | 69.4 (64-72) | 4.4 |
| room, one bounce, with Lag 30 ms | 70.6 (68-74) | 2.4 |

- **Only copies later in time help.** Four engines with 20-30 ms of Lag: 74 words against 62, every run above every run of
  one FM-1. Phrase by phrase at 20 ms: 10 phrases better, 3 worse, 11 the same (over the phrase-runs that changed, 36
  better and 10 worse). The words come from phrases one FM-1 gets wrong: "please call me later" 2 -> 20 of 20,
  "good morning everyone" 0 -> 10 of 15, "it is a beautiful day" 15 -> 25 of 25. Lost: "where are my keys" -> "ears".
- Detune is not part of it: four copies of the same sound (at 0, 0.24, 0.62 and 0.85 of the lag) do as well.
- Two or eight engines give about half of it. Past 30 ms it fades (40-60 ms: +6 to +8), and at 90 ms the copies are
  echoes and it is 11 words *worse* than one FM-1.
- The room's wall reflections are later copies too: +4 (inside the spread on their own, the same in both rooms). With
  Lag on top: +8.6, less than Lag alone. Organ stops with Lag: +7.4, also less than Lag alone.
- Clean, Detune, Stack (any series or tilt), rotate, and 48 against 22 kHz are all inside Whisper's spread.
- The gravel line does not explain it: two engines with Lag 30 ms have one FM-1's line (4.4 dB) and +5.6 words; the
  open-air room has a low line (2.9 dB) and no gain. The cause is not established. One reading: speech is a new note
  every 20 ms, and copies up to about a frame later overlap each frame with the next, so the formants move in smaller
  steps; copies much later than that overlap neighbouring sounds.
- **Sub octave** stack (added the same day; every second engine an octave below; 3 runs, one FM-1 63.0): two engines
  63.0 with the sub half as loud and 64.3 as loud; four engines with Lag 20 ms 73.3 and 70.7. In FMX the sub neither
  helps nor hurts the recogniser, and Lag keeps its gain with it. FMX's sub is under every note, the noise of the
  consonants too; on the unit a sub under the voiced notes only is worth 12 words (next section).
- Not tested: another recogniser, listeners. On the unit the same thing is done with voices: the next section.

## Speech on the unit: more voices a note, and the unit's effects (2026-10-03, `speech/eval_hw.py`, FM-1+VA 093)
The web app's speech events played on the unit and its USB audio recorded (through WDM-KS), 24 phrases, Whisper
`base.en` words /95. The unit differs from run to run by up to 10 words (16 with its long effects on).

**Layers** are more notes for every 20 ms note of the speech, which one unit can play because a key holds several
voices (`Speech.toEvents`: `voices`, `lag`, `sub`): the note struck again a few milliseconds later, as FMX's Lag does
with engines, and the note on the key an octave below (the voice's formants are fixed-frequency operators, so only its
pitch drops: an octave subharmonic). A copy has to take the same snapshot of the voice as its note, so the next note's
parameter changes are sent just before that note ("tight") and a copy that would come after them moves in front.

| the engine's plain note chain (as the other speech evals), 3 runs | words (lowest-highest run) |
|---|---|
| as it is | 61.3 (57-67) |
| tight, no more notes | 58.7 (56-61) |
| **2 voices a note** (again 12.4 ms later) | **73.3** (69-79) |
| 4 voices a note (4.7, 12.4 and 17.1 ms later) | 73.0 (71-75) |
| **sub** (every voiced note also an octave below, as loud) | **73.7** (72-75) |
| 2 voices a note and the sub | 69.0 (68-70) |

| the Speech tab as it plays untouched (Natural: soft joins, gliding diphthongs), 3 runs | words |
|---|---|
| as it is | 62.3 (58-66) |
| 2 voices a note | 56.0 (49-61) |
| the sub | 59.7 (57-64) |
| 2 voices a note and the sub | 56.7 (54-59) |
| 2 voices a note with sync joins in place of soft joins | 68.7 (66-71) |
| 2 voices a note with note-chain diphthongs in place of glides (soft joins kept) | 62.0 (62-62) |
| **2 voices a note with sync joins and note-chain diphthongs** | **73.0** (70-75) |
| the same, sent in bursts every 4 ms as the browser sends to the hardware | 75.0 (72-78) |
| the sub with sync joins and note-chain diphthongs, in 4 ms bursts | 74.0 (69-77) |

| the unit's effects on the plain chain, 2 runs | words |
|---|---|
| chorus, the copy 5 ms late as loud / quieter | 63.0 (59, 67) / 67.0 (66, 68) |
| reverb type 1, shortest, mix 64 / 100 | 56.5 (55, 58) / 64.5 (67, 62) |
| reverb type 2, shortest, mix 64 | 57.5 (61, 54) |
| delay, one echo at 113 ms, 4 dB under | 63.0 (60, 66) |
| delay and reverb | 44.0 (52, 36) |
| chorus and reverb | 52.5 (50, 55) |
| 4 voices a note and reverb | 53.0 (54, 52) |

| layers with a sound of their own, on the plain chain, 3 runs | words | share of the energy (as it is -> with it) |
|---|---|---|
| soft tone at level 80 / 86 / 92 | 60.7 (56-68) / 58.0 (52-61) / 57.0 (53-60) | 60-180 Hz: -22.0 -> -18.2 / -14.5 / -10.6 dB |
| nasal resonance on m, n, ng, level 88 / 99 | 61.7 (58-66) / 64.3 (60-71) | 200-340 Hz: -12.3 -> -12.1 / -10.3 dB |
| nasal resonance under every voiced note, level 80 / 91 | 65.0 (63-66) / 64.3 (62-66) | 200-340 Hz: -12.3 -> -11.4 / -8.3 dB |
| soft tone 86 with the nasal resonance on m, n, ng | 62.3 (61-64) | |
| 2 voices a note with the soft tone 86 | 70.3 (68-72) | |
| 2 voices a note with the nasal resonance on m, n, ng | 74.7 (73-77) | |
| 2 voices a note with both | 73.7 (71-77) | |

- **One more voice a note is worth about 12 words on the unit**, what four engines with Lag are worth in software.
  Two voices do as much as four (a first pass with the layers made in Python: 2 voices 75, 78; 4 voices at lag 20 ms
  70, 79, at 16 ms 81, 71, at 12 ms 66, 72).
- **The sub does as much**, as long as it is under voiced notes only; under every note it gains less (65, 67 in the
  first pass: the noise voices' modulators follow the key). The two do not add up (69).
- **Soft joins take the gain away** (62.0 with them, 73.0 without) and gliding diphthongs some of it (68.7 against
  73.0). Soft joins already crossfade each note into the next, and copies on top of that add nothing (56.0 against
  62.3 without them). So the Speech tab plays layered speech with sync joins and note-chain diphthongs, and that
  holds when the messages go out in the browser's 4 ms bursts (75.0, 74.0).
- When a note's parameter changes are sent makes no difference: early (as the app sends them) 56, 59, 60, 57, 67;
  tight 60, 63, 56, 59, 61 over both passes.
- **The unit's own effects do not help speech.** The chorus (one copy at 5 ms) and the reverb on its own (reflections
  from 35 to 64 ms on, a quarter of a second at the least) are inside the spread, +6 to -5. The reverb with anything
  else costs words: with the chorus 9, with the delay 17, and it undoes the layers (53).
- **A layer can have a sound of its own on the one unit.** A note takes a snapshot of the voice when it starts, so
  the unit's voice is switched to the layer's just before the layer's note and back just before the next speech note,
  as the sequencer plays a kit on one FM-1 (`Speech.toEvents`: `soft`, `nasal`). A layer's voice is the speech voice
  of that moment with a few operators changed, under 16 parameter changes each way. The **soft tone** is operator 1
  at the pitch with a little of operator 2 in it, the formant carriers silent, a soft start and end: one note for as
  long as the pitch stays on its key (10.9 notes a second, 53 ms the median), two octaves below with its ratios times
  four. The **nasal resonance** is operator 1 fixed at 270 Hz with the pitch in it and a quiet resonance at 1 kHz,
  from the note before each m, n or ng to its end (1.1 notes a second, 118 ms the median), three octaves below with
  ratios times eight; or under every voiced note. Each track keeps to keys of its own, because a note-off releases
  the oldest voice of its key. Parameter changes go from 597 a second to 729 with the soft tone, 624 with the nasals,
  851 with the nasal colour throughout; the speech notes stay on their times (90 % within 6 ms, the worst one pitch
  period late).
- **These two change the sound, not the score.** The soft tone lifts the band around the pitch by 4 to 11 dB and
  the nasal resonance its band by up to 4 dB; Whisper's words stay inside the spread (the loudest soft tone reads
  lowest, 57). Over the 21 phrases that have a nasal, 158 words of 252 without the layer and 159 with it at level
  88. With two voices a note the gain of those is kept (70 to 75).
- Why later copies and the sub help is not established. One reading: both put more of each sound under the next one
  (the copy in time, the sub with twice as many partials under each formant). Listeners were not asked; Whisper is the
  only judge here, and a deeper voice is a different voice.
- UI: Speech tab, **Voices a note** (1, 2, 4) and **Sub octave**, for the hardware output only (the Software FM-1 and
  FMX release every voice of a key at once: "One key holds several voices"); **Soft tone** (off, 80, 86, 92) and
  **Nasal** (off, on m n ng, the whole voice; level 99), on every output, since they never put two voices on one
  key. Events: `node app/test_speech.cjs`.

## Speech characters (2026-09-30, `speech/characters.py`, recorded on the FM-1)
18 presets (`Speech.CHARACTERS`, web + Android): pitch/formant shifts, whisper (every frame as aspiration noise on
its formants), robots (flat pitch, harmonic design, 30-40 ms frames, optional chopped notes), cyborg (op6 modulator
off the harmonic grid, ratio 1.41: bell-like), alien, singer (each word on the next melody note, long vowels,
vibrato), the FM-1's own effects (radio = band-pass + distortion, cathedral, chorus, echo; switched off again after),
and intonation styles (uptalk, sing-song, drawl, excited). Regional vowel accents are not modelled.
Whisper words /18 on the FM-1, "Hello there. I am the FM-1, and I can speak in many voices. Can you hear me?":
alien 18, drawl 16, natural/cyborg/excited 15, feminine/singer 14, giant/robot/uptalk/sing-song 13, child/radio/
cathedral 11, whisper 10 (software 4), glitch robot 6, chorus 4, echo 1 (the unit's echoes make Whisper loop).
Reel: dumps/characters/fm1_character_reel.wav.

## Speech: consonants, noise bands, voicing and unit selection (2026-09-30, `speech/consonants.py`)
- **Metallic fricatives, cause:** the FM-1's feedback is 1/4 of the DX7's, so the old fricative voice (feedback op
  modulating harmonic carriers) was a comb on the key's harmonics, not noise: fricative "tonality" (peak normalised
  autocorrelation) 0.45 vs 0.32 in the TTS; "s" centred at 3.3 kHz vs 5.0 kHz (the design clipped it at 3.4 kHz).
- **Noise bands** (FS1R-style voiced/unvoiced split), chosen per frame from the high-band share (energy above
  4 kHz, a new unit field; s 0 dB, sh -9, vowels -30, nasals -46):
  hiss band (fixed carriers across the band, low inharmonic modulators - wide cascades spread energy down to 500 Hz
  where a real "s" is 38 dB down), aspiration for h and post-stop breath (noise on the frame's own F1-F3), voiced
  fricative (voice bar + hiss), and a percussive envelope for a stop release after silence.
  Software: tonality 0.31-0.33 (TTS 0.33), flatness 0.13-0.15 (0.12), "s" at 4.5 kHz.
- **Voicing detection was wrong for this low voice:** the autocorrelation was normalised by the whole window, which
  under-reads long lags, so only ~42 % of vowel frames counted as voiced and the band mode turned vowels into hiss.
  Normalising by both overlapping parts (threshold 0.4) -> vowels 81-87 % voiced, s/sh 13 %; plus a planner rule that
  loud frames with a vowel-like spectrum are voiced. Fixed in all three analysers (Python units, JS, Kotlin).
- **Unit selection:** a larger corpus (284 lines), up to 4 candidates per diphone, Viterbi over join cost (formant /
  energy / voicing jumps at seams) + length target. Helps with noise bands on the software FM-1, neutral on the unit.

| 24 phrases, Whisper words /95 | software FM-1 | FM-1 |
|---|---|---|
| before this work (fixedfm) | 34-35 | 26, 29 |
| voicing fix, old fricatives, no selection | 65 | 52 |
| voicing fix, old fricatives, selection | 57 | 57 |
| voicing fix, noise bands, no selection | 52-54 | 66 |
| **voicing fix, noise bands, selection (default)** | **67** | **65** |

- Isolated single words (closed-set rhyme lists, Whisper prompted with the list) stay hard: 3-6/33 vs 32/33 for the
  TTS; stops 0/12 - bursts shorter than a 20 ms frame are the next target.

## Speech: voice designs from the FM/formant literature (2026-09-30, `speech/eval_designs.py`, 24 phrases)
Sweep of related work and what it suggested:
- Chowning's FM voice (carrier on the harmonic nearest the formant, modulator at f0) is what `harmonic` did. Chafe,
  *Glitch Free FM Vocal Synthesis* (CCRMA 2013): rounding to harmonics makes formants jump/click on pitch or phoneme
  changes; Le Brun's fix cross-fades the two bracketing harmonics (`lebrun`, DX7 algorithm 24).
- Sine-wave speech (Remez & Rubin; also C64 SAM): three tones at the *exact* formant frequencies are intelligible
  (`sine`, fixed-frequency operators, algorithm 32).
- Combination (`fixedfm`): fixed-frequency carriers at the exact F1-F3, modulated by op6 at f0 so the sidebands sit
  at F +- k*f0. FM-1 fixed-frequency operators are exact (302/1514/2512 Hz within 0.3 Hz at keys 45/57/69).
- Yamaha FS1R formant sequences (fs1r-wav2syx): 4-6 bands, ~28 ms frames, smoothed tracks -> tried 10/30 ms frames.

| design | software FM-1 (Whisper words /95) | FM-1 (2 runs) |
|---|---|---|
| harmonic (previous default) | 28, 31 | 24, 24 |
| lebrun | 31 | - |
| sine | 30 | - |
| **fixedfm (new default)** | **35, 34, 34** | **26, 29** |
| fixedfm + LFO vibrato 12 | 33 | - |
| fixedfm bright 46 / 62 | 31 / 31 | - |
| fixedfm 10 ms / 30 ms frames | 29 / 20 | - |

Exact formant frequencies help most (+15-20 % words, both engines); vibrato, brightness and frame-rate changes don't.
The planner and the Android port default to `fixedfm`; the Speech tabs offer all four as "Voice".

## Intonation from grammar (2026-09-29, `speech/eval_prosody.py`, software FM-1, no hardware)
25 sentences (statements, yes/no and wh-questions, exclamations, comma phrases, "It's raining." / "It's raining?").
Part-of-speech tagger: HMM from the Brown corpus (`speech/build_pos.py`), 94.4 % on held-out Brown text.

| intonation | ends the right way (plan) | (keys sent) | r vs TTS f0 | Whisper "?" right | words |
|---|---|---|---|---|---|
| flat | 0 % | 0 % | 0.00 | 68 % | 39/117 |
| function-word list | 92 % | 80 % | 0.21 | 72 % | 44/117 |
| part of speech + nuclear accent | **100 %** | **96 %** | **0.24** | **80 %** | 38/117 |

- The nuclear tune must turn *on* the nuclear vowel (a ramp), or one-syllable final words ("mat", "now", "show") never
  fall/rise: that took the POS model from 84 % to 100 %.
- Whisper's question mark is the only perceptual measure here; it improved. Word accuracy moved within Whisper's
  run-to-run noise (about ±4 words) - but it is not better, so intonation is not yet buying intelligibility.
- TTS contours are noisy references (the f0 tracker slips octaves on creaky endings): correlations stay low for all.

## FM-1 Controller plugin (2026-10-01, `vst/`, FM-1+VA 093, macOS)
Measured with `vst/hw_check.py` and the examples in `vst/examples/`, recording the USB audio.

- **FM-1+VA ignores a CC 76 that repeats the LFO speed the voice was just given by SysEx.** After param 137 = 31
  arrives, CC 76 = 40 (31 scaled to 0-127) changes nothing: the LFO keeps its previous rate. CC 76 = 41 is applied, and
  so is 39 followed by 40. CC 76 first and the SysEx afterwards also works. The same stream replayed through mido
  behaves the same, so it is the unit, not the sender.
  - The plugin therefore sends a neighbouring value and then the real one (`Engine::sync_lfo`).
  - **`app/engine.js` and the Kotlin port send param 137 and then CC 76 with exactly that scaled value**, so on FM-1+VA
    their LFO speed probably does not follow a voice switch. Not changed here: it needs the browser and the parity
    vectors. (Measured and changed on 2026-10-10: "The web app's Engine on the unit".) CC 78 (delay) was not tested separately; the plugin treats it the same way.
- **A whole voice in one burst is safe.** 156 parameter changes with no gaps and a note-on straight after: eight
  library voices matched the same voices loaded at 2 ms per parameter (spectral similarity 1.000, level within 0.1 dB;
  TAKE OFF 0.97, no worse than two slow loads of it against each other).
- **Timing from CoreMIDI timestamps**: eight notes 250 ms apart came out within 1 ms of each other (64-sample blocks).
- **Per-hit voice switching without lookahead** made some hits late by the time the differences take on the wire
  (FINDINGS above: about 14 ms for ~89 parameters). The plugin sends the differences when the hit arrives and the note
  20 ms later (adjustable), and reports that to the host as latency. 82 of 82 hits sounded across four kits; hit
  timing could not be scored reliably (drum voices differ too much in attack for one onset detector).
- Kit 0's open hat (carrier R4 27-31) rings for about ten seconds after its note-off: -51 dBFS in the first second,
  silent after eleven. It is a slow release, not a hanging note.
- **Speech through the plugin** (`app/speech.js` run unmodified in QuickJS; events identical to Node's for four test
  phrases): a 6.8 s sentence, 4,114 messages scheduled with CoreMIDI timestamps, none dropped; the unit sounded for
  6.70 s against 6.72 s in the Software FM-1 render of the same events, loudness contours correlating at 0.77, lag 0.
- CC 7 volume 100 -> 32: 9.9 dB (9.7 above). CC 76 = 40 / 80 / 127: 4.8 / 10.2 / 50.5 Hz (5.0 / 10.4 / 50.7 above).

### The plugin's built-in synth against the unit (2026-10-01, `vst/synth_check.py --va`)
The plugin has a Rust port of the Software FM-1 (`vst/src/synth.rs`); its samples equal `app/fm1-synth.js` in Node to
2e-8 for 14 test renders. Comparing that port with the unit's USB audio turned up three things about the unit:

- **The unit's output is a first-order high-pass at 20 Hz.** Init voice (a sine) on low notes, relative to note 60:
  -0.4 dB at 65 Hz, -0.7 at 46, -1.4 at 33, -2.4 at 23, -3.9 at 16.4, -6.0 at 11.6, -8.4 at 8.2. Every point fits
  -10 log10(1 + (20/f)^2) within 0.1 dB.
- **The Software FM-1 carries a wandering offset the unit does not.** A feedback operator modulating a carrier at the
  same pitch, a few detune steps apart, makes the wave lopsided by an amount that swells and fades at their beat rate
  (well under 1 Hz to a few Hz). SYN-LEAD 1 (ROM1A 14): offset -5 dB relative to the signal; FLUTE 1 -12 dB; BRASS 1
  -20 dB. The unit's 20 Hz high-pass removes it; with the same filter the port's is below -36 dB.
  Since 2026-10-15 `app/fm1-synth.js` and the Kotlin port have the filter too, before their final soft limiter
  (`app/test_output.cjs`: low notes within 0.1 dB of the curve; the Rust parity test now compares the whole output,
  filter included, and the Android vectors were made again). It also takes out a DC offset the distortion leaves in
  the delay's and reverb's tails (the vectors' effects scenario: -17.7 dB of DC in its last 30 ms, -50 dB with it).
- **Level.** At its default volume (0.8) the Software FM-1 is 4.9 dB louder than the unit's USB audio with the
  unit's master volume (CC 7) at 127, over eight ROM1A voices at note 60 (4.3 to 5.5 dB). The plugin's synth uses
  0.456 instead and then sits within -1.4 to +0.8 dB of the unit over three runs (median -0.2), spectra alike to 0.93-1.00
  (sixth-octave bands, 60 Hz to 15 kHz; E.PIANO 1 and BRASS 1 lowest, as in the 12-voice comparison below).
- **The Software FM-1's sustain pedal did not hold.** `noteOff` under the pedal cleared `down`, and the envelope code
  treated a voice that is not `down` as released, so the note faded while its voice lingered (A4: -84 dB within a
  second). The port held the envelopes until the pedal lifted; since 2026-10-15 the web and Kotlin synths do too
  (`app/test_output.cjs`, the `pedal` parity scenario). The unit's own pedal behaviour was not measured.

## Baud Girl's FM-1+VA firmware (FM-1_093, installed 2026-09-30; `test_firmware_quirks.py`)
Installed from https://baudgirl.com/work/FM-1+VA/install (Web MIDI in Chrome). Rollback: M-VAVE V15 `FM-1.fwsc`
(699,956 bytes, sha256 db1642b2...edb8a) kept in the git-ignored `firmware/`, installed via "Install a file".

| | M-VAVE V15 | FM-1+VA 093 |
|---|---|---|
| DX7 param change applies to the next note | yes | yes (Workbench voice switching works unchanged) |
| detune beat at A4, DT 0 / DT 14 vs DT 7 | 4.8 / 5.2 Hz (~2.8 cents/step) | 1.6 / 1.6 Hz (~0.9 cents/step, symmetric) |
| patch LFO speed (DX7 param 137, by param change) | ignored, fixed ~5.8-6 Hz | still ignored (4.0 Hz) - **but CC 76 sets it** |
| CC 76 LFO speed, MIDI ch | - | 0 -> 0.4 Hz, 40 -> 5.0, 80 -> 10.4, 110 -> 33.7, 127 -> 50.7 Hz |
| CC 7 volume, MIDI ch (needs MIDI ch != FX ch) | ignored | 100 -2.3 dB, 64 -6.5, 32 -12, 0 silent |
| note-on velocity 0 | releases | releases |
| TRNP changed while a note is held | note hangs | note still hangs (engines keep TRNP 24) |
| single-voice VCED dump | loads the edit buffer | **overwrites the selected stored preset, no prompt** |

- FM-1+VA adds a fixed CC map on the MIDI channel (manual, "Controlling the FM-1 From a Controller"): 74 brightness,
  71 feedback, 73/75/70/72 envelope, 76/77/78 LFO speed/pitch depth/delay, 58 algorithm; changes apply to sounding
  notes (all but the algorithm, as measured later: "FM-1+VA's knob controllers") and are kept only on SAVE. Presets can be backed up/restored on its Presets page (stock cannot dump them).
- The Software FM-1 (fitted on stock) matches FM-1+VA even closer: 12 ROM voices spectrum within 2.7 dB (stock 4.8),
  loudness contour 2.1 dB (3.2). Speech: FM-1+VA 11/46 words (stock 13-14, within Whisper's spread).
- Workbench: header "Firmware" selector. FM-1+VA mode sends CC 76/78 with every voice switch (LFO speed/delay; in a
  way the unit ignored until 2026-10-10, see "The web app's Engine on the unit") and
  enables the Volume control (CC 7); the Software FM-1 switches to the matching profile (detune, LFO, CC 7).
- Probe scripts now load voices by param changes only (`test_soft_parity.py`), never dumps.

## Engine details measured against the Software FM-1 (2026-09-30, `test_soft_probe.py`, `test_soft_parity.py`)
Each mechanism probed on its own (sustained A4, effects off), the software model then fitted:
- **Modulation depth**: DX7-exact (4π at full level); first sideband within 0.4 dB from OL 40 to 99.
- **Output treble roll-off**: -1 dB @3.5 kHz, -2.8 @5.3k, -4.7 @7-10.5k, -8 @13.6k (a one-pole 5.6 kHz low-pass
  fits within 0.5 dB). Ratio-14 sidebands read ~2 dB low for this reason, not because of the index.
- **Feedback** is 1/4 of the DX7-emulation strength: H2 at FB1 -38.9 dB (msfa-style formula gave -26). Scales with
  output level and envelope level exactly like the DX7 (checked at OL/L 99-74).
- **Velocity** never boosts above the stored level: same curve shape as the DX7 table (38 dB from vel 20 to 127 at
  KVS 7) but ~0.87 dB lower per KVS step at every velocity. (The exact rule, found later: velocity scaled to 0-99
  before Dexed's table; see "Velocity and LFO speed are Dexed's".)
- **LFO: fixed ~5.8 Hz, near-sine, free-running - the patch's LFO speed, waveform and delay are ignored** (same result
  for speeds 0-99 by dump or param change, all six waveforms, delay 0-99). Depths follow the patch: vibrato = DX7
  sensitivity table x0.88 (±41/137/383/1069 cents at PMS 1/3/5/7, LPMD 99); tremolo 2.1 / 5.3 dB p-p at AMS 1 / 2,
  and **AMS 3 silences the operator at every trough**, even at LAMD 50.
- Algorithm 22 routing, attack rates (R1 20-80) and keyboard rate scaling (RS 0/4/7, notes 48-84) match the DX7.
- Result on 12 ROM1 voices: loudness contour within 3.2 dB, 1/3-octave spectrum within 4.8 dB, relative loudness
  within 0.6 dB (E.PIANO 1 spectrum 9.7 -> 1.2 dB after the velocity fix). Still off: BRASS 1 (~11 dB, its feedback
  modulator sounds ~4.5 dB stronger on the unit; not explained by any probe) and STEEL DRUM, whose AMS 3 tremolo
  makes every take differ with the free-running LFO phase.
- Speech through the identical MIDI: software 15/46 words, FM-1 14/46.

## The unit's effects colour everything
- With the unit's effects as the user had them, a pure 110 Hz sine came out with a 2nd harmonic as loud as the
  fundamental plus peaks at 1.3/2.0/3.0 kHz; switching filter/reverb/delay/distortion/chorus/phaser off (CCs on the FX
  channel) gave a clean sine but 30+ dB quieter - the distortion effect was adding most of the level (see the
  "blasting in FL" issue).

## Voice switching (basis of the drum sequencer / multi-voice player)
- Send only the params that differ between voices (~89 msgs / 14 ms for very different ROM voices).
  Alternating 4 ROM voices at 62–250 ms steps: 24/24 notes on time (test_diffswap.py); each hit sounds like a
  clean reference of its voice, 16/16 (test_voice_identity.py).
- **Sounding notes keep their voice** when the edit buffer changes → overlapping tails from different voices.
- Diffs can therefore be sent right after the previous note-on, ahead of the next note.
- Browser timing (test_e2e_sine.py, sine voices, every note a voice switch): our own just-in-time queue on a 2 ms
  worker tick: onset error median ~1 ms, p95 ~3.5 ms. Web MIDI future timestamps: median 2–4 ms, max ~9 ms.

## Output level (2026-09-28, test_level_controls.py)
- No MIDI master volume: CC7, CC11 and Universal SysEx Master Volume do nothing.
- Distortion on + gain 0 + Level (CC15, FX ch) is a usable output trim (level 20 ≈ −14 dB). Carrier OL and velocity work.
- USB capture has no hardware gain (Windows endpoint range 0..0 dB). USB playback to "Speakers (FM-1 Audio)" loops back
  into the USB capture (~−54 dB at low volume).
- Raw USB level is low (full sine ≈ −58…−61 dBFS peak −54) — loudness in FL comes from FL/Windows gain, not the unit.
  FL Studio ASIO here uses the Windows default devices: input FM-1, output the system's default output.
- MIDI port names changed overnight from "FM-1 Audio 0/1" to "FM-1 Midi 0/1": find ports by substring.

## MCP server (`mcp_server/fm1_mcp.py`, registered in `.mcp.json`, venv `.venv`)
22 tools: status, identify, search/load/get/init voice, read_voice, read_preset, set_params, play_note, play_sequence
(per-note voices), stop, panic, pitch_bend, mod_wheel, set_fx, output_trim, program_change, measure, meter, record (WAV),
export_voice. It asks the unit for its firmware; on FM-1+VA it sends the LFO speed and delay as CC 76 / 78 with every
voice and compares each voice it sent with what the unit holds. Smoke test: `.venv/bin/python mcp_server/test_client.py`
(Windows: `.venv\Scripts\python`); read-back checks: `mcp_server/test_readback.py`.

## Drum kits & macros (2026-09-28)
- `build_kits.py` picks drum voices with strict name rules, builds 9 kits (5 coherent drum banks + 4 themed), plays
  every voice on the FM-1 (param diffs), drops voices silent at their key (6 dropped), records level/decay, and writes a
  per-voice Level macro that balances each kit → `app/library/kits.json`. Re-run it to re-measure.
- Drum macros (`app/drums.js`) are offsets on the voice's own parameters. Verified on hardware (`test_macro_hw.py`):
  Level −20 → −15.2 dB (0.75 dB/step); Decay acts on carrier R2/R3 only (on all ops it made hits sound *shorter*);
  Tone = modulator levels; Punch/Sweep = pitch-EG L4/R1; Grit = feedback.
- The unit's delay/reverb echoes contaminate decay measurements: measure with 3 s gaps and energy ratios, not
  "time to −40 dB".

## Workbench app (`app/`, launch with `start-workbench.cmd` → http://localhost:8731)
Hardware needs Chrome/Edge (Web MIDI + SysEx permission); the Software FM-1 works in browsers with Web Audio. Library in IndexedDB
(per browser profile). DX7 pack/unpack tested: `node app/test_dx7.cjs`.
Tabs: Editor · Drums (multi-voice step sequencer) · Player (.mid with per-channel voices, ch10 → drum kit) · Speech · Tuning.
`build_library.py` indexes `sysexFinal/` → `app/library/index.json` (35,782 unique voices, 2,223 drum-tagged).

## Scripts
`fm1.py` helpers · `dx7.py` VCED builder · `fm1_readback.py` firmware, presets and edit buffer read from the unit ·
`probe.py` dump requests · `listen.py` passive capture · `flkey.py` a keyboard passed on to the unit, `test_flkey.py` ·
`test_readback.py`, `test_pitch_bend.py`, `test_velocity_lfo.py` ·
`test_velocity.py`, `test_patch.py`, `test_cc_scan.py`, `test_fx_cc.py`, `test_busy.py`, `test_rules.py`,
`test_diffswap.py`, `test_voice_identity.py` hardware measurements · `test_e2e.py`, `test_e2e_sine.py` drive the app in
a throwaway Chrome profile (Playwright) and verify against recorded audio · `make_demo_mid.py` → `app/samples/demo.mid`.

## Review follow-up (2026-10-15, software checks)

- Hardware VA/8-Bit state belongs to its output. Software FM-1/FM X accept FM patches and returning to hardware does
  not select or overwrite a stored preset. Android uses the same effective software/hardware engine distinction.
- MIDI Continue resumes the next unheard step and chain position, undoing sequencer lookahead; Start still resets.
  Both ports reanchor the clock after a pause without learning the pause as a slower tempo.
- Android Stop, output changes and disposal stop the arpeggiator and grain producers, release their notes and clear
  queued starts. Clouds keep separate physical-key owners when scale snapping or chords produce a shared pitch.
- The measured 20 Hz high-pass precedes the final soft limiter on JS/Kotlin/Rust outputs. Loud-distortion renders
  remain finite and within full scale; low-note response, DC rejection and sustain regressions still pass.
- The MIDI keyboard bridge tracks every forwarded note-on, including repeated keys and shared pitches on different
  source channels. Hush and exit send every matching note-off. A capture with no post-warmup samples is an error,
  not evidence of silence (`test_capture_validation.py`).
- Android's optional library/kit startup fix from `54bb1cc` is included: missing files give empty lists and the
  starter kit remains usable. Private voice banks are not required for an APK built from this source.
- `test_live_site.py` defaults to a muted, hardware-disabled browser check with a generated init voice, optional
  library, all tabs, FMX modes, demo MIDI, malformed pattern input and production CSP. `--hardware` is explicit.
  Both the public site and the local changes passed. No new hardware measurements were made in this follow-up.
- Verification: 16 Node suites, 88 Rust library tests, 105 fresh Android unit tests with no skips, capture validation
  and FLkey bridge tests passed. A debug APK was built without `index.json` or `kits.json` bundled. Browser checks
  used generated voices and a throwaway profile with hardware disabled; they do not establish physical-unit behavior.
