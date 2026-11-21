// Microtuning: scales (Scala .scl, keyboard maps .kbm, AnaMark .tun, equal divisions) and how one note is retuned.
//
// The FM-1 has no tuning table, but a note takes its parameters when it starts and keeps them while it rings
// (FINDINGS.md). So a note is retuned by what is sent just before its note-on, and a chord can hold differently
// tuned notes:
//   - the key that is sent: the nearest semitone
//   - the four pitch-EG levels moved together: 1/32 octave (37.5 cents) a step, fixed-frequency operators stay put
//   - every operator's detune moved together: a few cents either way (0.9 cents a step on FM-1+VA, 2.8 on M-VAVE's)
// Keys and pitch-EG steps together reach every multiple of 12.5 cents; the detune closes most of what is left.
'use strict';
const Tuning = (() => {
  const PEG_CENTS = 37.5, PEG_MAX = 4;           // +-4 steps reach the whole 12.5-cent grid; small moves keep voices' own pitch EG in range
  // Cents a detune step, by firmware; Melodee's FM6 detunes by MSFA's curve, so its cents depend on the key
  // (FM1Core.fm6Detune: ~2 at C2, ~1 at A4, ~0.5 at A6).
  const fm6Cents = key => { const L = Math.log2(440 * Math.pow(2, (key - 69) / 12)); return 1200 * 0.0209 * Math.exp(-0.396 * L) * L / 7; };
  const DETUNE_CENTS = { va: 0.9, stock: 2.8, v16: 2.8, fm6: fm6Cents, cz: 0, cas: 0 };   // (fm1-cz, CAS: no DX7 detune)
  const C4 = 261.6255653005986;                  // key 60 at A = 440 Hz
  const hzToPitch = hz => 69 + 12 * Math.log2(hz / 440);

  // One line of a .scl file: "3/2", "5" (a ratio) or "701.955" (cents, marked by the point).
  function interval(text) {
    const s = text.trim().split(/\s+/)[0];
    if (!s) throw new Error('empty interval');
    if (s.includes('.')) { const c = Number(s); if (!isFinite(c)) throw new Error('bad cents value "' + s + '"'); return c; }
    const [n, d = '1'] = s.split('/');
    const r = Number(n) / Number(d);
    if (!(r > 0) || !isFinite(r)) throw new Error('bad ratio "' + s + '"');
    return 1200 * Math.log2(r);
  }
  function parseScl(text) {
    const lines = text.split(/\r?\n/).filter(l => !l.startsWith('!'));
    if (lines.length < 2) throw new Error('not a Scala scale');
    const count = parseInt(lines[1], 10);
    if (!(count >= 1) || count > 1024) throw new Error('bad note count');
    const body = lines.slice(2).filter(l => l.trim()).slice(0, count).map(l => l.trim());
    const cents = body.map(interval);
    if (cents.length !== count) throw new Error('the file lists ' + cents.length + ' notes, its header says ' + count);
    return { description: lines[0].trim(), cents, lines: body };     // the last one is the interval the scale repeats at
  }
  function parseKbm(text) {
    const v = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('!'));
    if (v.length < 7) throw new Error('not a Scala keyboard mapping');
    const size = parseInt(v[0], 10);
    const map = v.slice(7, 7 + size).map(x => /^x/i.test(x) ? null : parseInt(x, 10));
    while (map.length < size) map.push(map.length);     // a short list means "the rest in order"
    return { size, first: parseInt(v[1], 10), last: parseInt(v[2], 10), middle: parseInt(v[3], 10),
             refKey: parseInt(v[4], 10), refHz: Number(v[5]), octave: parseInt(v[6], 10), map };
  }
  // A scale as a .scl file. `lines` are intervals as they are written: "3/2", "2" or "701.955".
  const formatScl = (name, lines) => ['! ' + name + '.scl', '!', name, ' ' + lines.length, '!', ...lines.map(l => ' ' + l), ''].join('\n');
  // The mapping for "1/1 on this key at this frequency, one scale step a key".
  const rootMap = (rootKey, rootHz, notes) => ({ size: 0, first: 0, last: 127, middle: rootKey, refKey: rootKey, refHz: rootHz, octave: notes, map: [] });

  // AnaMark .tun: [Tuning] holds whole cents per key above 8.1758 Hz; [Exact Tuning], when present, the precise values.
  function parseTun(text) {
    const cents = new Array(128).fill(null), exact = new Array(128).fill(null);
    let section = '', base = 8.1757989156437;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith(';')) continue;
      const head = /^\[(.+)\]$/.exec(line);
      if (head) { section = head[1].toLowerCase(); continue; }
      const kv = /^([^=]+)=(.*)$/.exec(line);
      if (!kv) continue;
      const key = kv[1].trim().toLowerCase(), val = Number(kv[2]);
      const note = /^note\s+(\d+)$/.exec(key);
      if (note && +note[1] < 128 && isFinite(val)) (section === 'exact tuning' ? exact : section === 'tuning' ? cents : [])[+note[1]] = val;
      else if (key === 'basefreq' && section === 'exact tuning' && val > 0) base = val;
    }
    const table = cents.map((c, k) => exact[k] != null ? hzToPitch(base * 2 ** (exact[k] / 1200)) : c != null ? hzToPitch(8.1757989156437 * 2 ** (c / 1200)) : null);
    if (table.every(x => x == null)) throw new Error('no tuning in this .tun file');
    return table;
  }

  // A tuning is { name, pitch(key) } where pitch is in MIDI notes (69 = 440 Hz, fractions allowed) or null for
  // a key the mapping leaves silent.
  function fromScale(name, cents, kbm) {
    const n = cents.length, period = cents[n - 1];
    const degree = d => { const o = Math.floor(d / n), i = ((d % n) + n) % n; return o * period + (i ? cents[i - 1] : 0); };
    if (!kbm) return { name, pitch: key => hzToPitch(C4) + degree(key - 60) / 100 };
    const size = kbm.size || n, fo = kbm.size ? kbm.octave : n;
    const at = key => {                                   // cents above the scale's 1/1 at the middle note
      const off = key - kbm.middle, o = Math.floor(off / size), i = ((off % size) + size) % size;
      const d = kbm.size ? kbm.map[i] : i;
      return d == null ? null : degree(d + o * fo);
    };
    const ref = at(kbm.refKey) ?? 0;
    return { name, pitch: key => {
      if (key < kbm.first || key > kbm.last) return null;
      const c = at(key);
      return c == null ? null : hzToPitch(kbm.refHz) + (c - ref) / 100;
    } };
  }
  const fromTable = (name, table) => ({ name, pitch: key => table[key] ?? null });
  // Equal division of an interval (the octave unless `cents` says otherwise) with step 0 on middle C.
  // Every built tuning also carries `lines`, its scale as Scala lines, for the editor and for export.
  const fromLines = (name, lines) => ({ ...fromScale(name, lines.map(interval)), lines });
  const equal = (steps, cents = 1200) => fromLines(steps + ' equal' + (Math.abs(cents - 1200) < 1e-9 ? '' : ' steps of ' + cents.toFixed(1) + ' cents'),
    Array.from({ length: steps }, (_, i) => (cents * (i + 1) / steps).toFixed(5)));
  const ratios = fromLines;

  // A few tunings that are plain arithmetic, so the feature can be tried with no files at hand.
  const BUILT_IN = {
    'ji5': () => ratios('Just intonation (5-limit)', '16/15 9/8 6/5 5/4 4/3 45/32 3/2 8/5 5/3 9/5 15/8 2/1'.split(' ')),
    'ji7': () => ratios('Just intonation (7-limit)', '15/14 8/7 7/6 5/4 4/3 7/5 3/2 14/9 5/3 7/4 15/8 2/1'.split(' ')),
    'pyth': () => ratios('Pythagorean', '256/243 9/8 32/27 81/64 4/3 729/512 3/2 128/81 27/16 16/9 243/128 2/1'.split(' ')),
    'mean': () => ratios('Quarter-comma meantone', '76.049 193.157 310.265 386.314 503.422 579.471 696.578 772.627 889.735 1006.843 1082.892 2/1'.split(' ')),
    'harm': () => ratios('Harmonics 8 to 16', '9/8 10/8 11/8 12/8 13/8 14/8 15/8 2/1'.split(' ')),
    'sub': () => ratios('Subharmonics 16 to 8', '16/15 16/14 16/13 16/12 16/11 16/10 16/9 2/1'.split(' ')),
    '5edo': () => equal(5), '7edo': () => equal(7), '10edo': () => equal(10), '15edo': () => equal(15), '17edo': () => equal(17),
    '19edo': () => equal(19), '22edo': () => equal(22), '24edo': () => equal(24), '31edo': () => equal(31),
    '41edo': () => equal(41), '53edo': () => equal(53),
    'bp': () => ({ ...equal(13, 1200 * Math.log2(3)), name: 'Bohlen-Pierce (13 equal steps of 3/1)' }),
    'bpji': () => ratios('Bohlen-Pierce (just)', '27/25 25/21 9/7 7/5 75/49 5/3 9/5 49/25 15/7 7/3 63/25 25/9 3/1'.split(' ')),
    'carlosa': () => ({ ...equal(9, 702), name: 'Carlos Alpha (78 cent steps, no octave)' }),
  };

  // Load files the user picked: one .scl (with an optional .kbm beside it) or one .tun. Returns a tuning.
  function fromFiles(files) {
    const by = ext => files.find(f => f.name.toLowerCase().endsWith(ext));
    const tun = by('.tun'), scl = by('.scl'), kbm = by('.kbm');
    const title = f => f.name.replace(/\.[^.]+$/, '');
    if (scl) return fromScale(title(scl) + (kbm ? ' + ' + title(kbm) : ''), parseScl(scl.text).cents, kbm ? parseKbm(kbm.text) : null);
    if (tun) return fromTable(title(tun), parseTun(tun.text));
    throw new Error('pick a .scl scale (optionally with its .kbm mapping) or a .tun file');
  }

  // How to play `target` (MIDI notes, fractional). `room` is how far the voice's own detunes let every operator move
  // together, {down, up} in steps, and `detuneCents` the size of a step; leave them out to use keys and pitch EG only.
  // `busy(key)` says a key is already sounding.
  function split(target, detuneCents = 0, room = { down: 0, up: 0 }, busy = () => false) {
    let best = null;
    for (let peg = -PEG_MAX; peg <= PEG_MAX; peg++) {
      const key = Math.round(target - peg * PEG_CENTS / 100);
      if (key < 0 || key > 127) continue;
      const rest = (target - key) * 100 - peg * PEG_CENTS;          // cents still missing
      const dc = typeof detuneCents === 'function' ? detuneCents(key) : detuneCents;   // (FM6: by the key)
      let detune = dc ? Math.round(rest / dc) : 0;
      detune = Math.max(-room.down, Math.min(room.up, detune));
      const err = rest - detune * dc;
      // Equal errors: the smaller move wins. A key that is sounding costs 2 cents, so it is used only when nothing else is close.
      const cost = Math.abs(err) + 0.01 * Math.abs(peg) + 0.001 * Math.abs(detune) + (busy(key) ? 2 : 0);
      if (!best || cost < best.cost) best = { key, peg, detune, err, cost };
    }
    return best;
  }

  return { interval, parseScl, parseKbm, parseTun, formatScl, rootMap, fromScale, fromTable, fromFiles, equal, split, BUILT_IN, PEG_CENTS, DETUNE_CENTS, hzToPitch };
})();
