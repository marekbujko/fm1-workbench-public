//! Beat-linked effects: what the FM-1 can be made to do in time with the host's tempo.
//!
//! The unit has no tempo of its own, but three of its controls can be moved under a sounding note
//! (measured, `test_beat_controls.py`, FM-1+VA 093):
//!
//! - **Master volume** (CC 7, FM-1+VA): level is linear in the value (64 is -6.0 dB, 32 is
//!   -12.0 dB), with no zipper noise. The unit does not jump to a new value: nothing happens for
//!   about 40 ms, then the level moves in a straight line, the full range in about 125 ms.
//! - **Distortion Level** (CC 15 with distortion on and gain 0, either firmware): 0 to -20.7 dB,
//!   starting within 5 ms and crossing its range in about 100 ms. Having the distortion on adds
//!   some harmonics.
//!
//! That slew is what shapes the effects here. A full duck sent on the beat has barely begun
//! when its release starts, and reaches only 7 dB; so the fall is sent early enough to bottom
//! out on the beat, and a gate's edges are sent early by half the slew so that their mid-points
//! sit on the grid.
//! - **Filter cutoff** (CC 2): follows a sweep under a held note; about an octave per 12 steps
//!   low down (110 Hz at 12, 880 Hz at 48), faster above.
//!
//! And two can be set from the tempo: the **delay time** is 801 ms at rate 0, falling 7.01 ms a
//! step to a floor of 100 ms, and the FM-1+VA **LFO** follows a speed with a known frequency.
//!
//! Everything here is plain arithmetic on a beat position, so that it can be tested without a
//! host. A change is known ahead of time, which lets the caller send it early by the unit's lag.

/// Note lengths a rate can be set to: name, and length in quarter-note beats. Index 0 is "off".
pub const DIVISIONS: [(&str, f64); 10] = [
    ("Off", 0.0),
    ("1/1", 4.0),
    ("1/2", 2.0),
    ("1/4", 1.0),
    ("1/8", 0.5),
    ("1/16", 0.25),
    ("1/4 dotted", 1.5),
    ("1/8 dotted", 0.75),
    ("1/4 triplet", 2.0 / 3.0),
    ("1/8 triplet", 1.0 / 3.0),
];

/// Gate patterns over one bar of sixteenths: name, and a bit per step (bit 0 is the first step).
pub const GATES: [(&str, u16); 7] = [
    ("Off", 0xFFFF),
    ("Eighths", 0b0101_0101_0101_0101),
    ("Off-beats", 0b0100_0100_0100_0100),
    ("Sixteenths", 0xFFFF),
    ("Trance", 0b1101_1101_1101_1101),
    ("Gallop", 0b1001_1001_1001_1001),
    ("Tresillo", 0b0100_1001_0100_1001),
];

/// The pattern whose steps are split into a sounding half and a gap; in the others a step is
/// open or shut for its whole length.
const SIXTEENTHS: i32 = 3;

/// How a control answers a change: `dead_ms` pass before anything moves, then it crosses its
/// whole range in `slew_s` seconds, in a straight line.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Response {
    pub dead_ms: f64,
    pub slew_s: f64,
}

impl Response {
    /// The built-in synth, and anything else that follows a controller at once.
    pub const IMMEDIATE: Response = Response { dead_ms: 0.0, slew_s: 0.0 };
    /// FM-1+VA's master volume (CC 7).
    pub const VOLUME: Response = Response { dead_ms: 40.0, slew_s: 0.125 };
    /// The distortion Level used as a trim (CC 15).
    pub const TRIM: Response = Response { dead_ms: 5.0, slew_s: 0.1 };
    /// The filter cutoff (CC 2). Its lag was not measured separately; a sweep follows closely.
    pub const CUTOFF: Response = Response { dead_ms: 20.0, slew_s: 0.0 };

    /// How early an edge is sent so that its mid-point lands on time, in seconds.
    pub fn edge_lead(&self) -> f64 {
        self.dead_ms / 1000.0 + self.slew_s / 2.0
    }
}

/// The length in beats of a rate setting, or None when it is off.
pub fn period(division: i32) -> Option<f64> {
    DIVISIONS.get(division as usize).map(|d| d.1).filter(|&beats| beats > 0.0)
}

/// The beat position, from the host while it plays and counted from the tempo while it does not,
/// so that a part played by hand with the transport stopped still pumps in time.
#[derive(Default)]
pub struct Clock {
    beats: f64,
}

impl Clock {
    /// The position at the start of a block that lasts `seconds`.
    pub fn tick(&mut self, host_beats: Option<f64>, playing: bool, tempo: f64, seconds: f64) -> f64 {
        let at = match (playing, host_beats) {
            (true, Some(beats)) => beats,
            _ => self.beats,
        };
        self.beats = at + seconds * tempo / 60.0;
        at
    }
}

/// Where in its cycle a position is, 0 to 1.
fn phase(beats: f64, period: f64) -> f64 {
    (beats / period).rem_euclid(1.0)
}

/// The dip of a pump: 1 at the start of the cycle, easing to 0 by `release` (a fraction of the
/// cycle), 0 after it. Squared, so that it lets go quickly at first, like a compressor.
fn dip(beats: f64, period: f64, release: f64) -> f64 {
    let position = phase(beats, period);
    let release = release.clamp(0.02, 1.0);
    if position >= release {
        return 0.0;
    }
    let left = 1.0 - position / release;
    left * left
}

/// Gain of the duck at a position: fully down by `depth` (0 to 1) on the beat, back up by
/// `release` of the cycle.
///
/// `slew_s` is how long the control takes to cross its range. The fall is asked for that much
/// ahead of the beat (in proportion to the depth), so that a control which can only move so fast
/// is at the bottom on the beat instead of still on its way down when the release begins.
pub fn duck_gain(beats: f64, division: i32, depth: f64, release: f64, tempo: f64, slew_s: f64) -> f64 {
    let Some(period) = period(division) else { return 1.0 };
    let depth = depth.clamp(0.0, 1.0);
    let to_next_s = (1.0 - phase(beats, period)) * period * 60.0 / tempo.max(1.0);
    if to_next_s <= depth * slew_s {
        return 1.0 - depth;
    }
    1.0 - depth * dip(beats, period, release)
}

/// Gain of the gate at a position: closed steps are down by `depth`.
pub fn gate_gain(beats: f64, pattern: i32, depth: f64) -> f64 {
    let Some(&(_, bits)) = GATES.get(pattern as usize).filter(|_| pattern > 0) else { return 1.0 };
    let sixteenths = beats * 4.0;
    let step = sixteenths.floor().rem_euclid(16.0) as u32;
    let sounding = pattern != SIXTEENTHS || sixteenths.rem_euclid(1.0) < 0.5;
    let open = bits >> step & 1 == 1 && sounding;
    if open {
        1.0
    } else {
        1.0 - depth.clamp(0.0, 1.0)
    }
}

/// The filter cutoff at a position: down by `depth` steps on the beat, back at `base` by `release`.
pub fn pump_cutoff(beats: f64, division: i32, base: u8, depth: f64, release: f64) -> u8 {
    match period(division) {
        Some(period) => (base as f64 - depth * dip(beats, period, release)).round().clamp(0.0, 127.0) as u8,
        None => base,
    }
}

/// Master volume (CC 7) for a gain: the unit's level is linear in the value.
pub fn volume_value(volume: u8, gain: f64) -> u8 {
    (volume as f64 * gain.clamp(0.0, 1.0)).round().clamp(0.0, 127.0) as u8
}

/// Distortion Level values and the level each gives in dB below the value 127 (measured).
const TRIM_DB: [(u8, f64); 10] = [
    (0, -20.7),
    (8, -15.6),
    (16, -12.5),
    (32, -8.3),
    (48, -5.5),
    (64, -3.4),
    (80, -1.7),
    (96, -0.3),
    (112, 0.0),
    (127, 0.0),
];

fn trim_db(value: u8) -> f64 {
    let above = TRIM_DB.iter().position(|&(v, _)| v >= value).unwrap_or(TRIM_DB.len() - 1).max(1);
    let ((v0, d0), (v1, d1)) = (TRIM_DB[above - 1], TRIM_DB[above]);
    d0 + (d1 - d0) * (value.clamp(v0, v1) - v0) as f64 / (v1 - v0) as f64
}

/// Distortion Level for a gain applied to the level that `level` gives. The trim only reaches
/// 20.7 dB down, so a deep duck bottoms out there.
pub fn trim_value(level: u8, gain: f64) -> u8 {
    if gain >= 1.0 {
        return level;
    }
    let want = trim_db(level) + 20.0 * gain.max(1e-4).log10();
    // The lowest value that is still at least as loud as wanted.
    (0..=level).find(|&value| trim_db(value) >= want).unwrap_or(level)
}

/// The delay rate (CC 10) whose echo is `beats` long at `tempo`. The unit's delay runs from 100
/// to 801 ms; a time outside that is halved or doubled into it, which stays in rhythm.
pub fn delay_rate(tempo: f64, beats: f64) -> u8 {
    let mut ms = beats * 60_000.0 / tempo.clamp(20.0, 999.0);
    while ms > 801.0 {
        ms /= 2.0;
    }
    while ms < 100.0 {
        ms *= 2.0;
    }
    ((801.0 - ms) / 7.01).round().clamp(0.0, 127.0) as u8
}

/// Echo time in milliseconds of a delay rate, as measured.
pub fn delay_ms(rate: u8) -> f64 {
    (801.0 - 7.01 * rate as f64).max(100.0)
}

/// The LFO speed (0 to 99) whose cycle is closest to `beats` long at `tempo`, given the frequency
/// of each speed.
pub fn lfo_speed(tempo: f64, beats: f64, hz_of: impl Fn(u8) -> f64) -> u8 {
    let want = tempo.clamp(20.0, 999.0) / 60.0 / beats;
    (0..=99u8)
        .min_by(|&a, &b| {
            let off = |speed: u8| (hz_of(speed) / want).ln().abs();
            off(a).total_cmp(&off(b))
        })
        .unwrap_or(35)
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUARTER: i32 = 3;
    const EIGHTH: i32 = 4;

    #[test]
    fn divisions_and_gates_have_names_and_off_is_first() {
        assert_eq!(DIVISIONS[0].0, "Off");
        assert_eq!(GATES[0].0, "Off");
        assert_eq!(period(0), None);
        assert_eq!(period(QUARTER), Some(1.0));
        assert_eq!(period(99), None);
    }

    #[test]
    fn the_clock_follows_the_host_while_it_plays_and_counts_by_itself_when_stopped() {
        let mut clock = Clock::default();
        assert_eq!(clock.tick(Some(8.0), true, 120.0, 0.5), 8.0);
        // Stopped: it carries on from where the last block ended, at the tempo.
        assert_eq!(clock.tick(Some(8.0), false, 120.0, 0.5), 9.0);
        assert_eq!(clock.tick(None, false, 60.0, 1.0), 10.0);
        assert_eq!(clock.tick(None, true, 60.0, 1.0), 11.0);
        // The host jumps (a loop, a seek): the position is the host's again.
        assert_eq!(clock.tick(Some(2.0), true, 120.0, 0.5), 2.0);
    }

    #[test]
    fn the_duck_is_down_on_the_beat_and_back_by_its_release() {
        let duck = |beats, division, depth| duck_gain(beats, division, depth, 0.5, 120.0, 0.0);
        assert_eq!(duck(4.0, QUARTER, 1.0), 0.0);
        assert_eq!(duck(4.0, QUARTER, 0.6), 0.4);
        assert_eq!(duck(4.25, QUARTER, 1.0), 0.75); // half-way through the release: (1/2)^2 left
        assert_eq!(duck(4.5, QUARTER, 1.0), 1.0);
        assert_eq!(duck(4.9, QUARTER, 1.0), 1.0);
        // Every eighth, and before bar 1 (a host may count in from a negative position).
        assert_eq!(duck(4.5, EIGHTH, 1.0), 0.0);
        assert_eq!(duck(-1.0, QUARTER, 1.0), 0.0);
        assert_eq!(duck(3.3, 0, 1.0), 1.0); // off
        // It never rises above 1 or falls below 0, whatever it is given.
        for step in 0..400 {
            let gain = duck_gain(step as f64 * 0.01, QUARTER, 2.0, 0.0, 120.0, 0.3);
            assert!((0.0..=1.0).contains(&gain), "{gain}");
        }
    }

    #[test]
    fn a_slow_control_is_asked_to_fall_before_the_beat() {
        // 120 BPM, a quarter-note duck: a beat is 0.5 s. A control that needs 125 ms for its
        // whole range is told to go down 125 ms (0.25 beats) before the beat for a full duck.
        let slow = |beats, depth| duck_gain(beats, QUARTER, depth, 0.5, 120.0, 0.125);
        assert_eq!(slow(4.70, 1.0), 1.0);
        assert_eq!(slow(4.76, 1.0), 0.0);
        assert_eq!(slow(4.99, 1.0), 0.0);
        assert_eq!(slow(5.0, 1.0), 0.0);
        // Half as deep: half the distance, so half the time, and only down to a half.
        assert_eq!(slow(4.86, 0.5), 1.0);
        assert_eq!(slow(4.89, 0.5), 0.5);
        // At twice the tempo the same 125 ms is twice as many beats.
        assert_eq!(duck_gain(4.6, QUARTER, 1.0, 0.5, 240.0, 0.125), 0.0);
        // An edge is sent early by the dead time and half the slew.
        assert!((Response::VOLUME.edge_lead() - 0.1025).abs() < 1e-9);
        assert_eq!(Response::IMMEDIATE.edge_lead(), 0.0);
    }

    #[test]
    fn the_gate_opens_on_its_steps_and_leaves_a_gap() {
        let eighths = 1;
        assert_eq!(gate_gain(0.0, eighths, 1.0), 1.0); // step 0, open
        assert_eq!(gate_gain(0.2, eighths, 1.0), 1.0); // for the whole step
        assert_eq!(gate_gain(0.25, eighths, 1.0), 0.0); // step 1, closed
        // Sixteenths: every step sounds for its first half.
        assert_eq!((gate_gain(0.3, 3, 1.0), gate_gain(0.4, 3, 1.0)), (1.0, 0.0));
        assert_eq!(gate_gain(0.5, eighths, 1.0), 1.0); // step 2
        assert_eq!(gate_gain(0.25, eighths, 0.5), 0.5);
        assert_eq!(gate_gain(0.25, 0, 1.0), 1.0); // off
        // Tresillo: 3 + 3 + 2 sixteenths, twice a bar.
        let open: Vec<u32> = (0..16).filter(|&s| gate_gain(s as f64 / 4.0, 6, 1.0) == 1.0).collect();
        assert_eq!(open, [0, 3, 6, 8, 11, 14]);
        // The pattern repeats every bar.
        assert_eq!(gate_gain(4.5, eighths, 1.0), gate_gain(0.5, eighths, 1.0));
    }

    #[test]
    fn volume_is_linear_in_the_value_and_the_trim_follows_the_measured_curve() {
        assert_eq!(volume_value(100, 1.0), 100);
        assert_eq!(volume_value(100, 0.5), 50);
        assert_eq!(volume_value(100, 0.0), 0);
        assert_eq!(volume_value(127, 2.0), 127);
        // The trim: 127 and 64 are 0 and -3.4 dB; half the amplitude (-6 dB) from full is near 44.
        assert_eq!(trim_value(127, 1.0), 127);
        assert!((trim_db(64) + 3.4).abs() < 1e-9);
        let half = trim_value(127, 0.5);
        assert!((trim_db(half) + 6.02).abs() < 0.4, "{half} gives {}", trim_db(half));
        // From a lower level, and bottoming out at the trim's floor.
        let lower = trim_value(64, 0.5);
        assert!((trim_db(lower) + 3.4 + 6.02).abs() < 0.5, "{lower} gives {}", trim_db(lower));
        assert_eq!(trim_value(127, 0.0), 0);
        // More gain never means a lower value.
        let values: Vec<u8> = (0..=20).map(|g| trim_value(127, g as f64 / 20.0)).collect();
        assert!(values.windows(2).all(|pair| pair[0] <= pair[1]), "{values:?}");
    }

    #[test]
    fn the_filter_pump_closes_on_the_beat_and_stays_in_range() {
        assert_eq!(pump_cutoff(2.0, QUARTER, 90, 40.0, 0.5), 50);
        assert_eq!(pump_cutoff(2.5, QUARTER, 90, 40.0, 0.5), 90);
        assert_eq!(pump_cutoff(2.0, QUARTER, 20, 60.0, 0.5), 0);
        assert_eq!(pump_cutoff(2.0, 0, 90, 40.0, 0.5), 90);
    }

    #[test]
    fn the_delay_rate_gives_the_measured_echo_time_for_a_note_length() {
        // 120 BPM: a quarter is 500 ms, an eighth 250, a dotted eighth 375.
        for (beats, ms) in [(1.0, 500.0), (0.5, 250.0), (0.75, 375.0)] {
            let rate = delay_rate(120.0, beats);
            assert!((delay_ms(rate) - ms).abs() <= 3.6, "{beats} beats: rate {rate} is {} ms", delay_ms(rate));
        }
        assert_eq!(delay_rate(120.0, 1.0), 43);
        // Out of range: a whole note at 120 (2000 ms) is halved to 500; a sixteenth at 180
        // (83 ms) is doubled to 167.
        assert_eq!(delay_rate(120.0, 4.0), 43);
        assert!((delay_ms(delay_rate(180.0, 0.25)) - 166.7).abs() < 3.6);
        // The measured ends of the range.
        assert_eq!(delay_ms(0), 801.0);
        assert_eq!(delay_ms(127), 100.0);
    }

    #[test]
    fn the_lfo_speed_is_the_one_closest_to_the_note_length() {
        // A made-up table: speed n runs at n / 10 Hz. One cycle per beat at 120 BPM is 2 Hz.
        let hz = |speed: u8| (speed.max(1) as f64) / 10.0;
        assert_eq!(lfo_speed(120.0, 1.0, hz), 20);
        assert_eq!(lfo_speed(120.0, 0.5, hz), 40);
        assert_eq!(lfo_speed(60.0, 4.0, hz), 3); // 0.25 Hz: between 0.2 and 0.3, nearer 0.3 by ratio
        assert_eq!(lfo_speed(240.0, 0.25, hz), 99); // 16 Hz: past the table, the fastest
    }
}
