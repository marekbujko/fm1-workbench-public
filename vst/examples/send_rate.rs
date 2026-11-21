//! Hardware check for the MIDI sender's speed: how long the plugin's own output takes to deliver a
//! burst of single-parameter messages. A kit hit sends up to about a hundred before its note, and
//! speech about fifteen every 20 ms, so the sender must manage several per millisecond.
//!
//! usage: send_rate [messages ...]      (the parameter sent is operator 6's detune at its neutral 7)

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use fm1_vst::dx7;
use fm1_vst::engine::Msg;
use fm1_vst::midi_out::MidiOut;

fn main() {
    let mut sizes: Vec<u32> = std::env::args().skip(1).filter_map(|a| a.parse().ok()).collect();
    if sizes.is_empty() {
        sizes = vec![20, 95, 156];
    }
    let mut out = MidiOut::start(Default::default());
    let deadline = Instant::now() + Duration::from_secs(3);
    while !out.link.connected.load(Ordering::Relaxed) {
        assert!(Instant::now() < deadline, "FM-1 not found");
        std::thread::sleep(Duration::from_millis(10));
    }
    for count in sizes {
        let before = out.link.sent.load(Ordering::Relaxed);
        let started = Instant::now();
        for _ in 0..count {
            out.push(0, Msg { offset: 0, len: 7, bytes: dx7::param_change(0, 20, 7) });
        }
        while out.link.sent.load(Ordering::Relaxed) - before < count as _ {
            assert!(started.elapsed() < Duration::from_secs(10), "the sender stalled");
            std::thread::sleep(Duration::from_micros(100));
        }
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        println!("{count} parameter messages: {ms:.1} ms ({:.2} ms each)", ms / count as f64);
        std::thread::sleep(Duration::from_millis(300));
    }
}
