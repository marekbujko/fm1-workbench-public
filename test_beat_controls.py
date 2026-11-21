"""What can be moved under a sounding note, for beat-linked effects (duck, gate, filter pump, synced delay).
One MIDI session, FM-1+VA firmware. Notes on channel 1, effects on channel 2.
  volume   CC 7 (master volume) stepped and ramped under a held sine: latency, settle time, zipper
  trim     distortion Level (CC 15, distortion on, gain 0) the same way: the stock-firmware volume
  cutoff   filter cutoff (CC 2) under a held bright voice: -3 dB point per value, and a live sweep
  delay    delay rate (CC 10) -> echo spacing in ms
    python test_beat_controls.py [volume trim cutoff delay]
"""
import json, sys, time
import numpy as np, mido
from scipy.signal import butter, sosfilt
import dx7
from fm1 import out_port, recording, SR

OUT = {}


def load(o, v):
    d = dx7.vced_list(v)[:155] + [63]
    for p in list(range(145)) + [155]:
        o.send(mido.Message("sysex", data=[0x43, 0x10, (p >> 7) & 3, p & 127, d[p]]))
    time.sleep(0.4)


def sine():
    v = dx7.init_voice("BEAT", ALG=31, FB=0, OKS=1, LFD=0, LPMD=0, LAMD=0)
    for n in range(1, 7): v["ops"][n].update(OL=0, R1=99, R2=99, R3=99, R4=80, L1=99, L2=99, L3=99, L4=0, DT=7, FC=1, FF=0, KVS=0)
    v["ops"][1]["OL"] = 99
    return v


def bright():                                      # a buzzy voice: carrier with a strong modulator and feedback
    v = dx7.init_voice("BUZZ", ALG=0, FB=7, OKS=1, LFD=0, LPMD=0, LAMD=0)
    for n in range(1, 7): v["ops"][n].update(OL=0, R1=99, R2=99, R3=99, R4=80, L1=99, L2=99, L3=99, L4=0, DT=7, FC=1, FF=0, KVS=0)
    v["ops"][1]["OL"] = 99; v["ops"][2].update(OL=88, FC=1); v["ops"][3].update(OL=80, FC=3)
    return v


def fx(o, cc, val): o.send(mido.Message("control_change", channel=1, control=cc, value=val))


def fx_off(o):
    for c in (0, 4, 8, 12, 16, 20): fx(o, c, 0)


def env_db(x, ms=1.0):
    w = int(ms / 1000 * SR)
    return np.array([10 * np.log10(np.mean(x[i:i + w] ** 2) + 1e-12) for i in range(0, len(x) - w, w)])


def held(o, seconds, actions, note=69):
    """Hold a note for `seconds`, running (time, fn) actions; returns audio from the note-on."""
    with recording(seconds_max=seconds + 1.0) as rec:
        time.sleep(0.25); t0 = time.perf_counter(); o.send(mido.Message("note_on", note=note, velocity=100))
        for at, fn in actions:
            while time.perf_counter() - t0 < at: time.sleep(0.0002)
            fn()
        while time.perf_counter() - t0 < seconds: time.sleep(0.001)
        o.send(mido.Message("note_off", note=note)); time.sleep(0.4)
    x = rec["audio"]; e = env_db(x, 1.0); on = int(np.argmax(e > e.max() - 30))
    return x[int(on * SR / 1000):]


def step_test(o, name, send, hi, lo):
    """Step hi -> lo at 0.5 s and back at 1.0 s; then a 24-step ramp down and up over 120 ms each."""
    send(hi); time.sleep(0.2)
    x = held(o, 1.6, [(0.5, lambda: send(lo)), (1.0, lambda: send(hi))])
    e = env_db(x, 1.0); top, bot = np.median(e[200:450]), np.median(e[700:950])
    mid = (top + bot) / 2
    down = int(np.argmax(e[480:] < mid)) - 20; up = int(np.argmax(e[980:] > mid)) - 20
    settle = int(np.argmax(e[500:] < bot + 1)) - int(np.argmax(e[500:] < top - 1))
    print(f"{name}: {hi} -> {lo} is {top - bot:.1f} dB; half-way {down} ms after the message (down), {up} ms (up); the fall between the 1 dB points takes {settle} ms", flush=True)
    vals = [int(round(hi + (lo - hi) * k / 23)) for k in range(24)]
    acts = [(0.5 + k * 0.005, (lambda v=v: send(v))) for k, v in enumerate(vals)] + [(0.9 + k * 0.005, (lambda v=v: send(v))) for k, v in enumerate(vals[::-1])]
    x = held(o, 1.4, acts); e = env_db(x, 1.0)
    jumps = np.abs(np.diff(e[500:640]))
    print(f"   24-value ramp over 120 ms: level goes {e[480]:.1f} -> {e[680]:.1f} dB; largest 1 ms jump {jumps.max():.1f} dB, typical {np.median(jumps):.2f} dB", flush=True)
    # zipper: energy above 3 kHz during the ramp relative to the steady note (a pure sine has none)
    hp = sosfilt(butter(4, 3000, "highpass", fs=SR, output="sos"), x)
    steady = np.mean(x[int(0.2 * SR):int(0.45 * SR)] ** 2)
    z = 10 * np.log10(np.mean(hp[int(0.5 * SR):int(0.63 * SR)] ** 2) / steady + 1e-12)
    z0 = 10 * np.log10(np.mean(hp[int(0.2 * SR):int(0.45 * SR)] ** 2) / steady + 1e-12)
    print(f"   zipper: energy above 3 kHz during the ramp {z:.1f} dB re the note (steady note: {z0:.1f} dB)", flush=True)
    OUT[name] = dict(depth=float(top - bot), down_ms=down, up_ms=up, settle_ms=settle, jump=float(jumps.max()), zipper=float(z), steady=float(z0))
    curve = []
    for v in (127, 112, 96, 80, 64, 48, 32, 16, 8, 0):
        send(v); time.sleep(0.15); x = held(o, 0.5, []); e = env_db(x, 5.0); curve.append((v, float(np.median(e[20:80]))))
    ref = curve[0][1]
    print("   level by value:", " ".join(f"{v}:{l - ref:+.1f}" for v, l in curve), flush=True)
    OUT[name]["curve"] = [(v, l - ref) for v, l in curve]


def harmonics(x):
    seg = x[int(0.2 * SR):int(0.2 * SR) + 16384]
    s = np.abs(np.fft.rfft(seg * np.hanning(16384)))
    return np.array([s[int(round(k * 110.0 * 16384 / SR)) - 2:int(round(k * 110.0 * 16384 / SR)) + 3].max() for k in range(1, 60)])


def main(which):
    with out_port() as o:
        fx_off(o); o.send(mido.Message("control_change", channel=0, control=7, value=100))
        if "volume" in which:
            load(o, sine())
            step_test(o, "CC 7 volume", lambda v: o.send(mido.Message("control_change", channel=0, control=7, value=v)), 100, 40)
            o.send(mido.Message("control_change", channel=0, control=7, value=100))
        if "trim" in which:
            load(o, sine()); fx(o, 12, 127); fx(o, 13, 0); fx(o, 14, 64); time.sleep(0.2)
            step_test(o, "distortion Level trim", lambda v: fx(o, 15, v), 100, 40)
            fx(o, 12, 0)
        if "cutoff" in which:
            load(o, bright()); fx(o, 1, 0); fx(o, 3, 0)
            fx(o, 0, 0); time.sleep(0.2); ref = harmonics(held(o, 0.7, [], note=45))
            fx(o, 0, 127); rows = []
            for c in (107, 96, 84, 72, 60, 48, 36, 24, 12, 0):
                fx(o, 2, c); time.sleep(0.2); x = held(o, 0.7, [], note=45)
                att = 20 * np.log10((harmonics(x) + 1e-9) / (ref + 1e-9))
                cut = next((float((k + 1) * 110) for k, a in enumerate(att) if a < -3), None)
                level = 20 * np.log10(np.sqrt(np.mean(x[int(0.2 * SR):int(0.6 * SR)] ** 2)) + 1e-12)
                rows.append((c, cut, float(level)))
                print(f"cutoff {c:3}: first harmonic 3 dB down at {cut} Hz, level {level:.1f} dBFS", flush=True)
            OUT["cutoff"] = rows
            fx(o, 2, 107); time.sleep(0.2)
            vals = list(range(107, 23, -4))
            acts = [(0.5 + k * 0.01, (lambda v=v: fx(o, 2, v))) for k, v in enumerate(vals)] + [(1.0 + k * 0.01, (lambda v=v: fx(o, 2, v))) for k, v in enumerate(vals[::-1])]
            x = held(o, 1.6, acts, note=45)
            cen, ff = [], np.fft.rfftfreq(2048, 1 / SR)
            for i in range(0, len(x) - 2048, 441):
                s = np.abs(np.fft.rfft(x[i:i + 2048] * np.hanning(2048))); cen.append(float((s * ff).sum() / (s.sum() + 1e-9)))
            print("live sweep, spectral centroid every 100 ms from the note-on:", " ".join(f"{c:.0f}" for c in cen[::10][:16]), flush=True)
            OUT["cutoff_sweep"] = cen[:160]
            fx(o, 0, 0); fx(o, 2, 107)
        if "delay" in which:
            v = sine()
            for n in range(1, 7): v["ops"][n].update(R4=99)
            v["ops"][1].update(R2=70, L2=0, R3=99, L3=0)          # a blip
            load(o, v); fx(o, 8, 127); fx(o, 9, 60); fx(o, 11, 100)
            rows = []
            for r in (0, 8, 16, 24, 32, 48, 64, 80, 96, 112, 127):
                fx(o, 10, r); time.sleep(0.4)
                with recording(seconds_max=3.2) as rec:
                    time.sleep(0.2); o.send(mido.Message("note_on", note=81, velocity=100)); time.sleep(0.05)
                    o.send(mido.Message("note_off", note=81)); time.sleep(2.7)
                e = 10 ** (env_db(rec["audio"], 1.0) / 20)
                loud = e > e.max() * 0.2
                starts = np.flatnonzero(loud[1:] & ~loud[:-1]) + 1
                gaps = [int(g) for g in np.diff(starts) if g > 15][:4]
                a = e - e.mean(); ac = np.correlate(a, a, "full")[len(a) - 1:]; ac[:25] = 0
                lag = int(np.argmax(ac[:1600]))
                rows.append((r, lag, gaps))
                print(f"delay rate {r:3}: echo spacing {lag} ms by autocorrelation; onset gaps {gaps}", flush=True)
            OUT["delay"] = rows
            fx(o, 8, 0)
        fx_off(o)
    json.dump(OUT, open("dumps/beat_controls.json", "w"), default=float)


if __name__ == "__main__":
    main(sys.argv[1:] or ["volume", "trim", "cutoff", "delay"])
