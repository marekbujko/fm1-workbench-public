//! Hardware check for the beat-linked volume effects: hold one note on the init voice and move
//! the volume as the plugin does, from the same functions and through the same MIDI sender.
//! The note starts on beat 0, so in a recording the dips should sit on multiples of the beat.
//!
//! usage: beat_play <duck|gate|trim> [tempo] [seconds] [naive]
//!   duck  FM-1+VA master volume (CC 7), a full duck every quarter note, release 50 %
//!   gate  FM-1+VA master volume, the "Eighths" gate
//!   trim  the distortion Level (CC 15, distortion on at gain 0): the stock-firmware route
//!   naive sends the shape as if the unit answered at once, to show what the timing is for

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use fm1_vst::beat;
use fm1_vst::dx7;
use fm1_vst::engine::{Engine, Msg};
use fm1_vst::midi_out::{clock, MidiOut};

fn cc(channel: u8, controller: u8, value: u8) -> Msg {
    Msg { offset: 0, len: 3, bytes: [0xB0 | channel, controller, value, 0, 0, 0, 0] }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let kind = args.first().map(String::as_str).unwrap_or("duck");
    let number = |index: usize, default: f64| args.get(index).and_then(|a| a.parse().ok()).unwrap_or(default);
    let (tempo, seconds) = (number(1, 120.0), number(2, 4.0));
    let naive = args.get(3).is_some_and(|a| a == "naive");
    let response = match (naive, kind) {
        (true, _) => beat::Response::IMMEDIATE,
        (_, "trim") => beat::Response::TRIM,
        _ => beat::Response::VOLUME,
    };

    let mut out = MidiOut::start(Default::default());
    let deadline = Instant::now() + Duration::from_secs(3);
    while !out.link.connected.load(Ordering::Relaxed) {
        assert!(Instant::now() < deadline, "FM-1 not found");
        std::thread::sleep(Duration::from_millis(10));
    }
    let mut engine = Engine::default();
    engine.sync_voice(&dx7::init_voice(), 0, 0, &mut |m| out.push(0, m));
    // Effects off, then what this check needs.
    for controller in [0, 4, 8, 12, 16, 20] {
        out.push(0, cc(1, controller, 0));
    }
    out.push(0, cc(0, 7, 100));
    if kind == "trim" {
        for (controller, value) in [(12, 127), (13, 0), (14, 50), (15, 100)] {
            out.push(0, cc(1, controller, value));
        }
    }
    std::thread::sleep(Duration::from_millis(500));

    let rate = clock::rate();
    let start = clock::now() + (rate * 0.2) as u64;
    let at = |seconds: f64| start + (rate * seconds) as u64;
    engine.note_on(69, 100, 0, 0, 0, &mut |m| out.push(start, m));
    let beats_at = |seconds: f64| seconds * tempo / 60.0;
    let gain = |time: f64| match kind {
        "gate" => beat::gate_gain(beats_at(time + response.edge_lead()), 1, 1.0),
        _ => beat::duck_gain(beats_at(time + response.dead_ms / 1000.0), 3, 1.0, 0.5, tempo, response.slew_s),
    };
    let (mut last, mut sent) = (255u8, 0);
    let mut time = 0.0;
    while time < seconds {
        let (channel, controller, value) = match kind {
            "trim" => (1, 15, beat::trim_value(100, gain(time))),
            _ => (0, 7, beat::volume_value(100, gain(time))),
        };
        if value != last {
            // Queue each move shortly before it is due, as a host block would.
            let due = Duration::from_secs_f64((at(time) - clock::now().min(at(time))) as f64 / rate);
            std::thread::sleep(due.saturating_sub(Duration::from_millis(20)));
            out.push(at(time), cc(channel, controller, value));
            (last, sent) = (value, sent + 1);
        }
        time += 0.005;
    }
    engine.note_off(69, 0, 0, &mut |m| out.push(at(seconds), m));
    std::thread::sleep(Duration::from_secs_f64(seconds.max(0.0)).saturating_sub(Duration::from_secs_f64(time.min(seconds))));
    std::thread::sleep(Duration::from_millis(400));
    out.push(0, cc(0, 7, 100));
    if kind == "trim" {
        out.push(0, cc(1, 12, 0));
    }
    std::thread::sleep(Duration::from_millis(100));
    let link = out.link.clone();
    drop(out);
    println!(
        "{kind} at {tempo} BPM for {seconds} s{}: {sent} moves; sent {} dropped {}",
        if naive { ", naive" } else { "" },
        link.sent.load(Ordering::Relaxed),
        link.dropped.load(Ordering::Relaxed)
    );
}
