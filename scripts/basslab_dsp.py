"""Sweet Melody Bass Lab generators (docs/32 section 2).

Offline renderers for deep sub, growl, reese, riddim, screech and fx one-shots. They follow the
sigbank_dsp generator contract: gen(note, n, p, rng) -> (left, right) float64 arrays of n samples at
dsp.SR. build_signature_bank.py registers them in dsp.GENERATORS (call install()).

Design rules (docs/32 and docs/27):
- Mono below about 120 Hz: the sub layer is one sine shared by both channels; only the mid/high
  growl layer carries width (the builder's bass_mono() then makes everything under 150 Hz mono).
- Movement inside a sustain loop completes whole cycles over the loop (dsp._loop_rate), so the loop
  seam is continuous. Inside a loop kit, gp["_bpm"] (set by render_loop) locks motion to the beat.
- Distortion runs 2x oversampled (resample_poly), so drive and folding do not alias into the mids.
- Every generator starts from zero with a short attack (no onset click) and leaves DC to the
  builder's dc_block.
"""
import math
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, resample_poly, sosfilt

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sigbank_dsp as dsp  # noqa: E402

SR = dsp.SR


# ---------------------------------------------------------------------------
# shared pieces
# ---------------------------------------------------------------------------

def _pitch_hz(note, n, p):
    """Fundamental per sample: an optional dive (dive_st semitones above, falling with time
    constant dive_t) and an optional slow drop over the whole note (fall_st over fall_t)."""
    t = dsp.tvec(n)
    st = np.zeros(n)
    if p.get("dive_st"):
        st += p["dive_st"] * np.exp(-t / max(p.get("dive_t", 0.05), 1e-3))
    if p.get("fall_st"):
        ft = max(p.get("fall_t", 1.0), 1e-3)
        st -= p["fall_st"] * np.clip(t / ft, 0.0, 1.0) ** p.get("fall_curve", 2.0)
    return dsp.mtof(note) * 2.0 ** (st / 12.0)


def _phase(freq):
    """Running phase in cycles, starting at 0."""
    ph = np.cumsum(freq) / SR
    return ph - ph[0]


def _motion_hz(p, key_hz, key_beats):
    """Rate of a motion: beats at the kit tempo when rendering a loop kit (gp _bpm), else Hz,
    rounded to whole cycles over the sustain loop."""
    if p.get("_bpm") and p.get(key_beats):
        return p["_bpm"] / 60.0 / p[key_beats]
    return dsp._loop_rate(p.get(key_hz, 0.0), p)


def _detune(f0, cents, p):
    """Frequency multiplier for a detuned voice. Inside an L-lock loop (gp llock) the offset is
    snapped to a whole number of extra cycles over the loop, so every voice, and the beating
    between them, repeats exactly at the loop seam (docs/27 L-lock)."""
    lp = p.get("_loop")
    mul = 2.0 ** (cents / 1200.0)
    if not (p.get("llock") and lp) or cents == 0.0:
        return mul
    L = (lp[1] - lp[0]) / SR
    k = round(f0 * (mul - 1.0) * L)
    if k == 0:
        k = 1 if cents > 0 else -1
    return 1.0 + k / (L * f0)


def _lfo_wave(t, hz, shape="sine", ph=0.0):
    x = (t * hz + ph) % 1.0
    if shape == "tri":
        return 2.0 * np.abs(2.0 * x - 1.0) - 1.0
    if shape == "saw_down":                         # classic wobble: fast open, slow close
        return 1.0 - 2.0 * x
    if shape == "square":
        return np.where(x < 0.5, 1.0, -1.0)
    return np.sin(2.0 * np.pi * x)


def _drive_os(x, drive, fold=0.0, asym=0.0):
    """tanh drive (and optional sine wavefolding) at 2x oversampling. drive 1 = gentle."""
    if drive <= 0.0 and fold <= 0.0:
        return x
    u = resample_poly(x, 2, 1)
    if fold > 0.0:
        u = np.sin(u * (1.0 + 3.0 * fold) * math.pi / 2.0)
    if drive > 0.0:
        u = np.tanh((u + asym) * drive) - math.tanh(asym * drive)
        u /= max(math.tanh(drive), 1e-6)
    return resample_poly(u, 1, 2)[: len(x)]


def _lp_sos(hz, order=4):
    return butter(order, hz / (SR / 2.0), btype="lowpass", output="sos")


def _hp_sos(hz, order=4):
    return butter(order, hz / (SR / 2.0), btype="highpass", output="sos")


def _env_follow(x, ms):
    """RMS envelope, one-pole smoothing of x^2 (vectorised with lfilter)."""
    from scipy.signal import lfilter
    a = math.exp(-1.0 / (ms * 1e-3 * SR))
    e = lfilter([1.0 - a], [1.0, -a], x * x)
    return np.sqrt(np.maximum(e, 0.0))


def ott(x, amt, lo_hz=120.0, hi_hz=2500.0, hi_boost_db=2.0):
    """Three-band upward + downward compression (the 'OTT' sound): every band pulled toward its
    own steady level, so quiet harmonics come up and peaks come down. amt 0..1. Bands split by
    complementary filters (low + mid + high == x exactly when amt = 0)."""
    if amt <= 0.0:
        return x
    low = sosfilt(_lp_sos(lo_hz, 2), x)
    high = sosfilt(_hp_sos(hi_hz, 2), x)
    mid = x - low - high
    out = np.zeros_like(x)
    for band, boost in ((low, 0.0), (mid, 0.0), (high, hi_boost_db)):
        env = _env_follow(band, 12.0)
        ref = float(np.sqrt(np.mean(band * band))) + 1e-9
        floor = ref * 10 ** (-40.0 / 20.0)                 # no upward pull on the tail's hiss
        g = (ref / np.maximum(env, floor)) ** (0.7 * amt)
        g = np.clip(g, 0.25, 6.0)
        g = sosfilt(_lp_sos(40.0, 1), g - 1.0) + 1.0        # smooth gain (about 4 ms)
        out += band * g * 10 ** (boost * amt / 20.0)
    return out


def _formant_path(src, vowels, pos, fscale=1.0, bwmul=1.0, table=None):
    """Parallel band-pass bank whose vowel follows pos (0 .. len(vowels)-1, one value per sample)."""
    tab = table or dsp.FORMANTS
    out = np.zeros_like(src)
    idx = np.arange(len(vowels))
    for fi in range(4):
        fs = [tab[v][fi][0] * fscale for v in vowels]
        bws = [tab[v][fi][1] * fscale * bwmul for v in vowels]
        gs = [10 ** (tab[v][fi][2] / 20.0) for v in vowels]
        fc = np.interp(pos, idx, fs)
        gain = np.interp(pos, idx, gs)
        q = float(np.mean(fs) / np.mean(bws))
        out += gain * dsp.svf(src, fc, q, 1)
    return out


def _vowel_pos(n, p, nv):
    """Vowel position per sample: a sweep over morph_s seconds (shape morph_curve), then held;
    or, with talk_hz / talk_beats, a back-and-forth talk at that rate (loop-locked)."""
    t = dsp.tvec(n)
    if nv <= 1:
        return np.zeros(n)
    rate = _motion_hz(p, "talk_hz", "talk_beats")
    if rate > 0.0:
        w = 0.5 - 0.5 * np.cos(2.0 * np.pi * rate * t)  # 0 -> 1 -> 0 per cycle
        return w * (nv - 1)
    ms = max(p.get("morph_s", 0.3), 1e-3)
    x = np.clip(t / ms, 0.0, 1.0) ** p.get("morph_curve", 1.0)
    return x * (nv - 1)


def _amp_env(n, p):
    return dsp.env_adsr(n, a=p.get("attack", 0.004), d=p.get("decay", 0.4), s=p.get("sustain", 0.9),
                        curve=p.get("env_curve", 4.0))


def _sub_layer(f, n, p, level_key="sub"):
    """Pure sine sub on the same pitch curve (an octave down with sub_oct), mono, faded under 30 Hz."""
    lvl = p.get(level_key, 0.0)
    if lvl <= 0.0:
        return np.zeros(n)
    fs = f * (0.5 if p.get("sub_oct") else 1.0)
    s = np.sin(2.0 * np.pi * _phase(fs)) * lvl * dsp.sub_fade(float(np.median(fs)))
    return s


def _norm(l, r, peak=0.9):
    m = max(float(np.max(np.abs(l))), float(np.max(np.abs(r))), 1e-9)
    return l * (peak / m), r * (peak / m)


# ---------------------------------------------------------------------------
# generators
# ---------------------------------------------------------------------------

def gen_sub_pure(note, n, p, rng):
    """Deep sine sub. h2 / h3 add harmonics an octave and a twelfth up, so the note stays audible
    on laptop speakers and earbuds; sat rounds the sine toward a soft triangle. Mono."""
    f = _pitch_hz(note, n, p)
    ph = 2.0 * np.pi * _phase(f)
    x = np.sin(ph) + p.get("h2", 0.0) * np.sin(2.0 * ph) + p.get("h3", 0.0) * np.sin(3.0 * ph)
    if p.get("sat", 0.0) > 0.0:
        x = _drive_os(x, 1.0 + 3.0 * p["sat"])
    x *= dsp.sub_fade(float(np.median(f)))
    if p.get("t60", 0.0) > 0.0:
        e = dsp.env_exp(n, p["t60"], a=p.get("attack", 0.004))
    else:
        e = _amp_env(n, p)
    x = x * e
    return x, x.copy()


def gen_growl_fm(note, n, p, rng):
    """FM growl: sine carrier phase-modulated by one or two sines (ratio, ratio2), index moving from
    idx_a to idx_b over idx_t (or wobbling at wob_hz / wob_beats), blended with a band-limited saw,
    driven / folded at 2x, through a vowel morph (vowels, morph_s or talk_hz), 3-band OTT, a
    high-pass so the growl leaves the lows to a clean mono sine sub."""
    f = _pitch_hz(note, n, p)
    t = dsp.tvec(n)
    # index path
    ia, ib = p.get("idx_a", 2.0), p.get("idx_b", 2.0)
    it = max(p.get("idx_t", 0.4), 1e-3)
    idx = ia + (ib - ia) * np.clip(t / it, 0.0, 1.0) ** p.get("idx_curve", 1.0)
    wob = _motion_hz(p, "wob_hz", "wob_beats")
    w = None
    if wob > 0.0:
        w = 0.5 + 0.5 * _lfo_wave(t, wob, p.get("wob_shape", "sine"))   # 0..1
        idx = idx * (p.get("wob_floor", 0.25) + (1.0 - p.get("wob_floor", 0.25)) * w)
    chans = []
    for side, cents in ((-1, p.get("width_c", 6.0)), (1, p.get("width_c", 6.0))):
        f0 = dsp.mtof(note)
        fm = f * p.get("ratio", 1.0) * _detune(f0 * p.get("ratio", 1.0), side * cents / 2.0, p)
        mod = np.sin(2.0 * np.pi * _phase(fm))
        if p.get("ratio2"):
            fm2 = f * p["ratio2"] * _detune(f0 * p["ratio2"], -side * cents / 2.0, p)
            mod = mod + p.get("idx2", 0.5) * np.sin(2.0 * np.pi * _phase(fm2))
        car = np.sin(2.0 * np.pi * _phase(f) + idx * mod)
        if p.get("saw_mix", 0.0) > 0.0:
            car = car * (1.0 - p["saw_mix"]) + p["saw_mix"] * dsp.saw(f * _detune(f0, side * cents / 2.0, p))
        x = _drive_os(car, p.get("drive", 2.0), p.get("fold", 0.0), p.get("asym", 0.0))
        vowels = p.get("vowels", ["o"])
        if p.get("fmix", 0.0) > 0.0:
            pos = _vowel_pos(n, p, len(vowels))
            if w is not None and p.get("wob_vowel", 0.0) > 0.0:
                pos = np.clip(pos + p["wob_vowel"] * (len(vowels) - 1) * (w - 0.5), 0, len(vowels) - 1)
            fx = _formant_path(x, vowels, pos, p.get("fscale", 1.0), p.get("bwmul", 1.2))
            fx *= float(np.std(x)) / (float(np.std(fx)) + 1e-9)
            x = x * (1.0 - p["fmix"]) + fx * p["fmix"]
        if w is not None and p.get("wob_lp", 0.0) > 0.0:
            lo, hi = p.get("wob_lp_lo", 300.0), p.get("wob_lp", 0.0)
            fc = lo * (hi / lo) ** w
            x = dsp.svf(dsp.svf(x, fc, 0.5412, 0), fc, p.get("wob_q", 1.6), 0)
        if p.get("comb_ms"):                          # metallic neuro edge: short feedforward comb
            d = int(p["comb_ms"] * 1e-3 * SR)
            x = x + p.get("comb_amt", 0.5) * np.concatenate([np.zeros(d), x[:-d]])
        x = ott(x, p.get("ott", 0.6))
        x = sosfilt(_hp_sos(p.get("growl_hp", 90.0), 2), x)
        if p.get("lp"):
            x = dsp.lp24(x, p["lp"], p.get("reso", 0.0))
        chans.append(x)
    env = _amp_env(n, p)
    sub = _sub_layer(f, n, p) * env
    gl = p.get("growl", 1.0)
    l = chans[0] * env * gl + sub
    r = chans[1] * env * gl + sub
    return _norm(l, r)


def gen_reese_x(note, n, p, rng):
    """Reese: 2-4 detuned saws (voices, detune_c) split left / right, slow drift, a phaser sweep
    (ph_hz, loop-locked), a moving 24 dB low-pass (lp_lo .. lp_hi at lp_hz), drive, and a mono sine sub."""
    f = _pitch_hz(note, n, p)
    t = dsp.tvec(n)
    nv = int(p.get("voices", 2))
    det = p.get("detune_c", 18.0)
    wr = dsp.wrng(p, rng)
    L = np.zeros(n)
    R = np.zeros(n)
    for v in range(nv):
        c = det * (2.0 * v / max(nv - 1, 1) - 1.0)
        if p.get("llock"):                       # exact beating over the loop, no random drift
            fr = f * _detune(dsp.mtof(note), c, p)
        else:
            fr = f * 2.0 ** (c / 1200.0) * dsp.drift(n, wr, 2.0, 0.15 + 0.05 * v)
        s = dsp.saw(fr, float(wr.uniform(0, 1)))
        pan = 0.5 + 0.35 * (2.0 * v / max(nv - 1, 1) - 1.0)
        L += s * math.cos(pan * math.pi / 2.0)
        R += s * math.sin(pan * math.pi / 2.0)
    L /= nv
    R /= nv
    outs = []
    for k, x in enumerate((L, R)):
        if p.get("ph_hz", 0.0) > 0.0:
            rate = dsp._loop_rate(p["ph_hz"], p)
            sweep = 0.5 + 0.5 * np.sin(2.0 * np.pi * rate * t + k * 0.6)
            fc = 300.0 * (8.0 ** sweep)
            y = x
            for _ in range(4):                       # 4 notches via band-reject = x - 2*BP blend
                y = y - p.get("ph_depth", 0.7) * dsp.svf(y, fc, 1.2, 1)
            x = 0.5 * (x + y)
        lpr = _motion_hz(p, "lp_hz", "lp_beats")
        if lpr > 0.0:
            sw = 0.5 + 0.5 * np.sin(2.0 * np.pi * lpr * t - math.pi / 2.0)
        else:
            sw = np.zeros(n)
        lo, hi = p.get("lp_lo", 400.0), p.get("lp_hi", 1400.0)
        fc = lo * (hi / lo) ** sw * 2.0 ** ((note - 36) / 24.0)
        x = dsp.svf(dsp.svf(x, fc, 0.5412, 0), fc, 0.7 + p.get("reso", 0.3), 0)
        x = _drive_os(x, p.get("drive", 1.6))
        x = ott(x, p.get("ott", 0.3))
        x = sosfilt(_hp_sos(p.get("growl_hp", 80.0), 2), x)
        outs.append(x)
    env = _amp_env(n, p)
    sub = _sub_layer(f, n, p) * env
    return _norm(outs[0] * env + sub, outs[1] * env + sub)


def gen_riddim_sq(note, n, p, rng):
    """Riddim stab: pulse + saw with a pitch dive, hard drive at 2x, a resonant peak (peak_hz, peak_q)
    for the nasal bite, short body (decay, sustain), and a sine sub under it."""
    f = _pitch_hz(note, n, p)
    pw = p.get("pw", 0.35)
    x = dsp.pulse(f, pw) * (1.0 - p.get("saw_mix", 0.3)) + dsp.saw(f) * p.get("saw_mix", 0.3)
    x = _drive_os(x, p.get("drive", 4.0), p.get("fold", 0.0))
    if p.get("peak_hz"):
        x = x + p.get("peak_amt", 1.5) * dsp.svf(x, p["peak_hz"], p.get("peak_q", 4.0), 1)
    x = ott(x, p.get("ott", 0.5))
    x = sosfilt(_hp_sos(p.get("growl_hp", 100.0), 2), x)
    if p.get("lp"):                                    # tame the clipped pulse's fizz above the bite
        x = dsp.lp24(x, p["lp"], p.get("reso", 0.0))
    env = _amp_env(n, p)
    sub = _sub_layer(f, n, p) * env
    l = x * env + sub
    # a touch of width from a 9 ms Haas copy above the sub
    r = np.concatenate([np.zeros(int(0.009 * SR)), x[: n - int(0.009 * SR)]]) * env * p.get("width", 0.4) \
        + x * env * (1.0 - p.get("width", 0.4)) + sub
    return _norm(l, r)


def gen_screech(note, n, p, rng):
    """Screech lead: high-ratio FM (ratio 3..7) with a rising index, band-pass sweep (bp_a -> bp_b
    over bp_t), drive, delayed vibrato. For leads from about C3 up."""
    f = _pitch_hz(note, n, p)
    t = dsp.tvec(n)
    vib = p.get("vib_c", 25.0) * np.clip((t - p.get("vib_delay", 0.25)) / 0.3, 0.0, 1.0) * \
        np.sin(2.0 * np.pi * dsp._loop_rate(p.get("vib_hz", 5.5), p) * t)
    f = f * 2.0 ** (vib / 1200.0)
    idx = p.get("idx_a", 1.0) + (p.get("idx_b", 4.0) - p.get("idx_a", 1.0)) * np.clip(t / p.get("idx_t", 0.3), 0.0, 1.0)
    chans = []
    for side in (-1, 1):
        mod = np.sin(2.0 * np.pi * _phase(f * p.get("ratio", 3.5) * 2.0 ** (side * 4.0 / 1200.0)))
        x = np.sin(2.0 * np.pi * _phase(f) + idx * mod)
        x = _drive_os(x, p.get("drive", 3.0), p.get("fold", 0.2))
        bpa, bpb = p.get("bp_a", 900.0), p.get("bp_b", 3200.0)
        fc = bpa * (bpb / bpa) ** np.clip(t / p.get("bp_t", 0.35), 0.0, 1.0) * 2.0 ** ((note - 60) / 24.0)
        x = 0.5 * x + 1.2 * dsp.svf(x, fc, p.get("bp_q", 2.5), 1)
        x = ott(x, p.get("ott", 0.5))
        if p.get("lp"):
            x = dsp.lp24(x, p["lp"], 0.0)
        chans.append(sosfilt(_hp_sos(150.0, 2), x))
    env = _amp_env(n, p)
    return _norm(chans[0] * env, chans[1] * env)


def gen_fx_zap(note, n, p, rng):
    """Zaps, drops and impacts. kind 'zap': pitch falls zap_st semitones to the key over zap_t (FM
    edge with idx); 'drop': a slow fall of the sub from the key down fall_st; 'impact': a sine
    boom with a noise crack and a pitch dive."""
    kind = p.get("kind", "zap")
    t = dsp.tvec(n)
    if kind == "zap":
        st = p.get("zap_st", 36.0) * np.exp(-t / max(p.get("zap_t", 0.08), 1e-3))
        f = dsp.mtof(note) * 2.0 ** (st / 12.0)
        mod = np.sin(2.0 * np.pi * _phase(f * p.get("ratio", 2.0)))
        x = np.sin(2.0 * np.pi * _phase(f) + p.get("idx", 1.5) * mod)
        x = _drive_os(x, p.get("drive", 1.5))
        e = dsp.env_exp(n, p.get("t60", 0.6), a=0.001)
        x = x * e
        r = np.concatenate([np.zeros(int(0.006 * SR)), x[: n - int(0.006 * SR)]])
        return _norm(x, 0.6 * x + 0.4 * r)
    if kind == "drop":
        f = dsp.mtof(note) * 2.0 ** (-p.get("fall_st", 24.0) * np.clip(t / p.get("fall_t", 1.5), 0, 1) ** 2 / 12.0)
        x = np.sin(2.0 * np.pi * _phase(f)) + 0.25 * np.sin(4.0 * np.pi * _phase(f))
        x = _drive_os(x, p.get("drive", 1.5))
        e = _amp_env(n, p)
        x = x * e * np.clip((f - 25.0) / 15.0, 0.0, 1.0)
        return _norm(x, x.copy())
    # impact
    st = p.get("dive_st", 24.0) * np.exp(-t / p.get("dive_t", 0.04))
    f = dsp.mtof(note) * 2.0 ** (st / 12.0)
    boom = np.sin(2.0 * np.pi * _phase(f)) * dsp.env_exp(n, p.get("t60", 2.5), a=0.001)
    crack = dsp.svf(dsp.noise(n, rng), 2500.0, 0.6, 1) * np.exp(-t / 0.03) * p.get("crack", 0.6)
    x = _drive_os(boom + crack, p.get("drive", 2.0))
    wr = dsp.wrng(p, rng)
    tail = dsp.svf(dsp.noise(n, wr), 1200.0, 0.5, 1) * np.exp(-t / 0.4) * p.get("air", 0.15)
    return _norm(x + tail, x - tail)


GENERATORS = {
    "sub_pure": gen_sub_pure,
    "growl_fm": gen_growl_fm,
    "reese_x": gen_reese_x,
    "riddim_sq": gen_riddim_sq,
    "screech": gen_screech,
    "fx_zap": gen_fx_zap,
}


def install(registry):
    """Register the Bass Lab generators in sigbank_dsp.GENERATORS (build_signature_bank.py)."""
    for k, g in GENERATORS.items():
        registry[k] = g
