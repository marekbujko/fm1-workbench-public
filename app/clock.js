// MIDI clock: 24 pulses to a beat, with Start, Continue and Stop. Out: the times of the pulses to send, so the FM-1's
// own arpeggiator and sequencer keep time with the drums here. In: a follower that turns the pulses coming in (from
// an FM-1 on FM-1+VA 97 or later with Clock Out on, or anything else that sends a clock) into a tempo and the time
// of every pulse to come, so the drums and the arpeggiator here keep time with it. Times are ms on one clock
// (performance.now); nothing here sends or schedules anything.
'use strict';
const Clock = (() => {
  const PPQ = 24, PULSE = 0xF8, START = 0xFA, CONTINUE = 0xFB, STOP = 0xFC;
  const FIT = 36;                // pulses the follower's line goes through: a beat and a half
  const pulseMs = bpm => 60000 / bpm / PPQ;

  // ---- out ----
  // The pulses due before `horizon`: st.next is the time of the next one, and moves on. The tempo may change between
  // calls: the pulses go on from where they were.
  function due(st, bpm, horizon) {
    const out = [], ms = pulseMs(bpm);
    while (st.next < horizon) { out.push(st.next); st.next += ms; }
    return out;
  }
  // The first pulse at or after `t` of a clock that is running (for something that must start on the clock).
  const pulseAfter = (st, bpm, t) => st.next + Math.ceil((t - st.next) / pulseMs(bpm)) * pulseMs(bpm);

  // ---- in ----
  // The follower. Pulses are numbered: the first one after a Start is 0 (as is the first one ever seen). A straight
  // line through the last beat and a half of them (least squares) gives the tempo and says when pulse n is or was:
  // a pulse that arrives a few ms early or late hardly moves the line (longer would be steadier still, and slower to
  // follow a tempo that is being turned). When the tempo jumps, three pulses in a row
  // land well off the line, and it is drawn again through those. `fallback` is the tempo to go by while only one
  // pulse has come.
  function follower(fallback = 120) {
    const f = { n: -1, last: 0, running: false };
    let pts = [], a = 0, b = pulseMs(fallback), armed = false, off = 0;
    function fit() {
      const m = pts.length;
      if (m < 2) { a = pts[0][1] - b * pts[0][0]; return; }
      let sn = 0, st = 0;
      for (const [n, t] of pts) { sn += n; st += t; }
      const mn = sn / m, mt = st / m;
      let num = 0, den = 0;
      for (const [n, t] of pts) { num += (n - mn) * (t - mt); den += (n - mn) * (n - mn); }
      b = num / den; a = mt - b * mn;
    }
    const renumber = () => { pts.forEach(p => { p[0] -= f.n + 1; }); f.n = -1; if (pts.length) fit(); };   // the next pulse will be number 0
    f.pulse = t => {
      if (pts.length && t - f.last > Math.max(250, 4 * b)) { pts = []; f.n = -1; }      // the clock had stopped: a new start
      if (armed) { renumber(); armed = false; }
      f.n++; f.last = t;
      off = pts.length > 2 && Math.abs(t - (a + b * f.n)) > Math.max(6, 0.3 * b) ? off + 1 : 0;
      pts.push([f.n, t]);
      if (off >= 3) { pts = pts.slice(-3); off = 0; }             // a new tempo: the line through the old one is no use
      if (pts.length > FIT) pts.shift();
      fit();
    };
    // Start, at time `now`: the next pulse is number 0, the first of the piece. With the clock already running, when
    // that pulse will come is known at once; with none (the clock starts with Start), only when it has come.
    f.start = now => { f.running = true; if (f.alive(now)) { renumber(); armed = false; } else armed = true; };
    // A sequencer resuming after Stop keeps the tempo and pulse number, but fits the new pulses afresh: a pause
    // (even one shorter than alive's timeout) is not a sudden drop in tempo.
    f.cont = (reanchor = false) => { f.running = true; if (reanchor) { pts = []; off = 0; } };
    f.stop = () => { f.running = false; };
    f.at = n => pts.length ? a + b * n : Infinity;               // when pulse n is, was or will be
    f.pulseMs = () => b;
    f.bpm = () => 60000 / (b * PPQ);
    f.heard = () => pts.length > 0 && !armed;                    // a pulse has come (since the last Start)
    f.alive = now => pts.length > 0 && now - f.last < Math.max(250, 4 * b);   // and they are still coming
    // The first pulse on a beat (a multiple of 24) that is at or after time t.
    f.beatAfter = t => { let n = Math.max(0, Math.ceil((t - a) / b / PPQ)) * PPQ; while (f.at(n) < t) n += PPQ; return n; };
    return f;
  }

  return { PPQ, PULSE, START, CONTINUE, STOP, pulseMs, due, pulseAfter, follower };
})();
