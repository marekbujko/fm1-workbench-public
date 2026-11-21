// Node self-test for the MIDI clock (clock.js): the pulses to send, and the follower that makes a tempo and the times
// of the pulses to come out of pulses that arrive a little early or late.
//   node app/test_clock.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/clock.js', 'utf8') + '\nthis.Clock = Clock;', ctx);
const { Clock } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const near = (x, y, eps, msg) => assert.ok(Math.abs(x - y) <= eps, `${msg}: ${x} is not within ${eps} of ${y}`);

// ---- out ----
assert.strictEqual(Clock.pulseMs(120), 500 / 24);
let st = { next: 1000 };
same(Clock.due(st, 125, 1100), [1000, 1020, 1040, 1060, 1080], '24 pulses to a beat: one every 20 ms at 125 a minute');
same(Clock.due(st, 125, 1100), [], 'none twice');
same(Clock.due(st, 250, 1125), [1100, 1110, 1120], 'a new tempo goes on from the last pulse');
st = { next: 1000 };
let all = [];
for (let h = 1003; h < 3000; h += 7) all = all.concat(Clock.due(st, 120, h));
assert.strictEqual(all.length, Math.ceil(1996 / (500 / 24)), 'planned a little at a time: every pulse once');
all.forEach((t, i) => near(t, 1000 + i * 500 / 24, 1e-6, 'pulse ' + i));
st = { next: 1100 };                                          // pulses are out up to 1100; the clock runs every 20 ms
same([Clock.pulseAfter(st, 125, 1100), Clock.pulseAfter(st, 125, 1101), Clock.pulseAfter(st, 125, 1065), Clock.pulseAfter(st, 125, 1161)], [1100, 1120, 1080, 1180], 'the first pulse at or after a time');
same([Clock.PULSE, Clock.START, Clock.CONTINUE, Clock.STOP], [0xF8, 0xFA, 0xFB, 0xFC]);

// ---- in: the follower ----
// A clock at `bpm` from time t0, each pulse up to `jitter` ms early or late (a seeded dice).
let seed = 99;
const dice = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const feed = (f, bpm, t0, count, jitter = 0) => { const ms = 60000 / bpm / 24; for (let i = 0; i < count; i++) f.pulse(t0 + i * ms + (dice() * 2 - 1) * jitter); return t0 + count * ms; };

let f = Clock.follower(100);
assert.ok(!f.heard() && f.at(0) === Infinity && !f.alive(0), 'before any pulse: nothing is known');
f.pulse(5000);
same([f.n, f.at(0), f.heard()], [0, 5000, true], 'the first pulse seen is number 0');
near(f.bpm(), 100, 1e-9, 'one pulse: the tempo it was told to go by');
f.pulse(5000 + 500 / 24);
near(f.bpm(), 120, 1e-6, 'two pulses: the tempo between them');
near(f.at(24), 5500, 1e-6, 'and the next beat');

// steady pulses that arrive up to 1 ms early or late (USB), and up to 3 ms: the line through a beat of them reads
// the tempo far closer than the jitter, and foretells the pulse a 1/16 step ahead no worse than one pulse's own lateness
for (const jitter of [1, 3]) for (const bpm of [60, 97.3, 120, 174]) {
  f = Clock.follower();
  const ms = 60000 / bpm / 24;
  let worst = 0, off = 0;
  for (let i = 0; i < 240; i++) {
    f.pulse(10000 + i * ms + (dice() * 2 - 1) * jitter);
    if (i < 24) continue;
    worst = Math.max(worst, Math.abs(f.bpm() / bpm - 1));
    off = Math.max(off, Math.abs(f.at(i + 6) - (10000 + (i + 6) * ms)));
  }
  assert.ok(worst * ms < 0.06 * jitter && worst < 0.012, `${bpm} a minute, ${jitter} ms of jitter: a pulse's length read to 6% of the jitter (${(worst * ms).toFixed(3)} ms, ${(worst * 100).toFixed(2)}% of the tempo)`);
  assert.ok(off < jitter, `${bpm} a minute: a step ahead foretold within ${jitter} ms (${off.toFixed(2)} ms)`);
  assert.ok(f.alive(10000 + 240 * ms) && !f.alive(10000 + 240 * ms + 2000), 'alive while pulses come, not two seconds after the last');
}
// a pulse on its own is 3 ms out; the line is much nearer: that is the point of the fit
f = Clock.follower();
feed(f, 120, 0, 96, 3);
near(f.at(95), 95 * 500 / 24, 1.5, 'the last pulse, as the line has it');

// Start: the next pulse is number 0, and what was learnt of the tempo is kept
f = Clock.follower();
let end = feed(f, 120, 1000, 30);
assert.ok(!f.running);
f.start(end - 10);
assert.ok(f.running && f.heard() && f.n === -1, 'Start with the clock running');
same([Math.round(f.at(0)), Math.round(f.at(24))], [Math.round(end), Math.round(end + 500)], 'the first pulse after Start is number 0, and when it will come is known before it does');
f.pulse(end);
same([f.n, Math.round(f.at(0))], [0, Math.round(end)]);
// Start with no clock running (it starts with Start): nothing is known until the first pulse has come
f = Clock.follower(100);
f.start(0);
assert.ok(f.running && !f.heard() && f.at(0) === Infinity, 'after Start, until its first pulse, nothing is counted');
f.pulse(700);
same([f.n, f.at(0), f.heard()], [0, 700, true]);
f = Clock.follower();
feed(f, 120, 1000, 30);
f.start(9000); f.pulse(9100);                                // the clock had stopped long before this Start
same([f.n, f.at(0)], [0, 9100], 'a stale clock does not foretell the first pulse');
f.stop(); assert.ok(!f.running);
f.cont(); assert.ok(f.running && f.n === 0, 'Continue goes on from where it was');
// a jump in tempo is followed within a few pulses, not the two beats the line is long
f = Clock.follower();
end = feed(f, 120, 0, 96);
end = feed(f, 90, end, 8);
near(f.bpm(), 90, 0.5, 'from 120 to 90 a minute, eight pulses on');
near(f.at(f.n + 6), end + 5 * 60000 / 90 / 24, 1, 'and the step ahead is where the new tempo puts it');
// a slow change (a knob turned) is followed with a little lag: 120 to 132 over four beats, a step ahead within 6 ms
f = Clock.follower();
let tt = feed(f, 120, 0, 48), slip = 0;
for (let i = 0; i < 96; i++) { const ms = 60000 / (120 + 12 * i / 96) / 24; f.pulse(tt); const ahead = f.at(f.n + 6); let real = tt; for (let k = 1; k <= 6; k++) real += 60000 / (120 + 12 * Math.min(96, i + k) / 96) / 24; slip = Math.max(slip, Math.abs(ahead - real)); tt += ms; }
assert.ok(slip < 6, `a tempo sliding from 120 to 132: a step ahead within 6 ms (${slip.toFixed(2)} ms)`);
// a clock that stopped and comes back starts counting again
f = Clock.follower();
end = feed(f, 120, 0, 48);
f.pulse(end + 3000);
same([f.n, f.at(0)], [0, end + 3000], 'after a silence the count starts again');
// the next beat for something that wants to start on one
f = Clock.follower();
feed(f, 120, 2000, 30);                                       // pulses 0..29: beats at 2000, 2500, 3000...
same([f.beatAfter(2000), f.beatAfter(2001), f.beatAfter(2600), f.beatAfter(100)], [0, 24, 48, 0]);

console.log('clock: the pulses to send, and the follower\'s tempo, pulse times, Start and Stop all pass');
