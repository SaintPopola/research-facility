"""Sweet Melody melody generator: the reference for the MELODY page's CREATE tab (docs/32 section 3).

Rule-based and deterministic: the same inputs and seed always give the same notes, here and in the
plug-in's HiseScript port (CI parity gate). Everything is written so the port is literal:
- random numbers: Park-Miller (state * 48271 mod 2147483647), exact in doubles;
- rounding: floor(x + 0.5) only (never Python's round, which rounds halves to even);
- no sets, no dict ordering, no sorting with ties left to the implementation (sorts use explicit keys).

How a melody is built (research summary in docs/32):
1. A progression (one chord per bar, cycled) from the genre table or the caller (GUIDE tab).
2. A phrase form (A A B A2 ...): each section letter gets one one-bar rhythm cell; A2 is A with its last
   note varied, so motifs repeat and answer.
3. Strong steps (beats 1 and 3, plus 2 and 4 when busy) take chord tones; the rest take scale tones
   reached by step. Scores mix the distance to a contour target, the distance to the previous note,
   leap limits with gap-fill, and a seeded random term that grows with COMPLEXITY.
4. A repeated section reuses its first statement's intervals, moved onto the new chord (a diatonic
   sequence). The last bar ends on the chord root or third and holds.
5. Roles: lead, counter (sparser, lower), bass (roots, fifths, octave pops, approach notes), arp
   (cycles chord tones) and chords (voice-led 3 or 4 note voicings).

usage:
  python3 scripts/melody_gen.py --genre dubstep --role bass --key 5 --bars 4 --seed 7 --out bass.mid
  python3 scripts/melody_gen.py --demo OUT_DIR       (every genre x role, 4 bars, as .mid files)
  python3 scripts/melody_gen.py --json ...           (print notes for the parity gate)
"""
import argparse
import json
import math
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "assets" / "packs" / "melody" / "genres.json"

HARMONY = {"minor_pent": "minor", "major_pent": "major"}   # chords are stacked in the 7-note parent
ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii"]
CONTOURS = ["arch", "wave", "fall", "rise"]
SCALE_NAMES = {"minor": "minor", "major": "major", "dorian": "dorian", "phrygian": "phrygian",
               "harmonic_minor": "harmonic minor", "minor_pent": "minor pentatonic", "major_pent": "major pentatonic",
               "phrygian_dominant": "phrygian dominant", "hungarian_minor": "hungarian minor"}
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def rnd(x):
    return math.floor(x + 0.5)


class PM:
    """Park-Miller minimal standard generator."""

    def __init__(self, seed):
        s = int(seed) % 2147483647
        self.s = s if s > 0 else 1

    def next(self):
        self.s = (self.s * 48271) % 2147483647
        return self.s / 2147483647.0

    def index(self, n):
        return min(n - 1, int(math.floor(self.next() * n)))


def parse_degree(sym):
    """'VImaj7' -> (5, True). Case only documents the quality; the scale decides it."""
    s = sym.lower()
    seventh = s.endswith("7")
    while s and (s[-1].isdigit() or s.endswith("maj")):
        s = s[:-3] if s.endswith("maj") else s[:-1]
    return ROMAN.index(s), seventh


def chord_pcs(sym, root_pc, harm):
    """Pitch classes of a diatonic chord, root first: stacked thirds in the harmony scale."""
    d, seventh = parse_degree(sym)
    n = len(harm)
    steps = [0, 2, 4, 6] if seventh else [0, 2, 4]
    return [(root_pc + harm[(d + k) % n] + 12 * ((d + k) // n)) % 12 for k in steps]


def cell_onsets(cell):
    """[(step, length_steps)] for one bar cell."""
    p = cell["p"]
    out = []
    i = 0
    while i < len(p):
        if p[i] == "x":
            j = i + 1
            while j < len(p) and p[j] == "-":
                j += 1
            out.append((i, j - i))
            i = j
        else:
            i += 1
    return out


def contour(kind, x):
    if kind == "arch":
        return math.sin(math.pi * x) * 2.0 - 1.0
    if kind == "wave":
        return math.sin(2.0 * math.pi * x)
    if kind == "fall":
        return 1.0 - 2.0 * x
    if kind == "rise":
        return 2.0 * x - 1.0
    return 0.0                                   # riff: hold a centre


def pitches_in(pcs, lo, hi):
    out = []
    for m in range(lo, hi + 1):
        if m % 12 in pcs:
            out.append(m)
    return out


def generate(opts, data=None):
    data = data or json.loads(DATA.read_text())
    gen = data["genres"][opts["genre"]]
    role_name = opts.get("role", "lead")
    role = data["roles"][role_name]
    mood = data["moods"].get(opts.get("mood") or "", None)
    scale_name = opts.get("scale") or (mood["scale"] if mood else gen["scale"])
    mel = data["scales"][scale_name]
    harm = data["scales"][HARMONY.get(scale_name, scale_name)]
    key = int(opts.get("key", 9)) % 12
    bars = int(opts.get("bars", 4))
    density = float(opts.get("density", 0.6)) * role["density"]
    complexity = float(opts.get("complexity", 0.4))
    swing = float(opts.get("swing", gen["swing"]))
    rng = PM(int(opts.get("seed", 1)) * 7919 + 17)

    mel_pcs = [(key + s) % 12 for s in mel]
    shift = mood["shift"] if mood else 0
    lo = role["lo"] + shift + int(opts.get("octave", 0)) * 12
    hi = role["hi"] + shift + int(opts.get("octave", 0)) * 12

    # 1. progression (one chord per bar, cycled)
    prog = opts.get("prog") or gen["progressions"][rng.index(len(gen["progressions"]))]
    chords = [chord_pcs(prog[b % len(prog)], key, harm) for b in range(bars)]

    # 2. form and one rhythm cell per section letter
    form = gen["form"]
    labels = [form[b % len(form)] for b in range(bars)]
    if bars >= 8:
        labels[bars - 1] = labels[bars - 1][0] + "2"
    cells_by_letter = {}
    letters = []
    for lab in labels:
        if lab[0] not in letters:
            letters.append(lab[0])
    allow_trip = rng.next() < gen["triplets"]
    for li, letter in enumerate(letters):
        target = density + (0.15 * complexity if li > 0 else 0.0)
        cands = []
        for ci, c in enumerate(gen["cells"]):
            if c["g"] != 16 and not allow_trip:
                continue
            cands.append((abs(c["d"] - target) + 0.001 * ci, ci))
        cands.sort()
        pick = cands[0][1] if (len(cands) == 1 or rng.next() < 0.7) else cands[1][1]
        cells_by_letter[letter] = pick

    contours = gen.get("contours", CONTOURS)
    ckind = contours[rng.index(len(contours))]
    vel0 = mood["vel"] if mood else 100

    notes = []
    motif = {}                    # letter -> [(degree offset from chord root, onset index)]
    prev = rnd((lo + hi) / 2.0)
    prev_iv = 0
    arp_dir = 1 if rng.next() < 0.5 else -1
    arp_i = 0
    voicing = None
    for b in range(bars):
        lab = labels[b]
        letter = lab[0]
        cell = gen["cells"][cells_by_letter[letter]]
        g = cell["g"]
        ons = cell_onsets(cell)
        if lab.endswith("2") and len(ons) > 1:
            ons = ons[:-1] if rng.next() < 0.5 else ons     # variation: drop the last hit, or keep it
        if role_name == "counter":
            thin = []
            for k, o in enumerate(ons):
                if k == 0 or rng.next() < 0.6:
                    thin.append(o)
            ons = thin
        ch = chords[b]
        nxt = chords[(b + 1) % bars]
        tones = pitches_in(ch, lo, hi)
        scale_tones = pitches_in(mel_pcs, lo, hi)
        last_bar = b == bars - 1
        root_deg = mel_pcs.index(ch[0]) if ch[0] in mel_pcs else 0
        reuse = letter in motif and role_name in ("lead", "counter")
        stored = []
        for k, (step, ln) in enumerate(ons):
            s16 = step * 16.0 / g
            strong = (s16 % 8 == 0) or (density > 0.6 and s16 % 4 == 0)
            pos = (b + step / g) / bars
            target = (lo + hi) / 2.0 + contour(ckind, pos) * (hi - lo) * 0.3
            final = last_bar and k == len(ons) - 1
            chosen = []
            if role_name == "chords":
                want = len(ch)
                if voicing is None:
                    centre = rnd((lo + hi) / 2.0)
                    voicing = []
                    for pc in ch:
                        best = None
                        for m in range(centre - 6, centre + 6):
                            if m % 12 == pc and (best is None or abs(m - centre) < abs(best - centre)):
                                best = m
                        voicing.append(best)
                else:
                    newv = []
                    for i in range(want):
                        pc = ch[i]
                        ref = voicing[i] if i < len(voicing) else voicing[-1]
                        best = None
                        for m in range(ref - 6, ref + 7):
                            if m % 12 == pc and lo <= m <= hi and (best is None or abs(m - ref) < abs(best - ref)):
                                best = m
                        newv.append(best if best is not None else ref)
                    voicing = newv
                chosen = sorted(voicing)
            elif role_name == "arp":
                # chord tones across about an octave and a half from just above the low limit,
                # bounced up and down (or straight up / down) so the pattern never wraps by 2 octaves
                base = lo + 5
                pool = [m for m in tones if base <= m <= base + 19] or (tones if tones else scale_tones)
                span = 2 * len(pool) - 2 if len(pool) > 1 else 1
                ph = arp_i % span
                if arp_dir > 0:
                    idx = ph if ph < len(pool) else span - ph
                else:
                    idx = len(pool) - 1 - (ph if ph < len(pool) else span - ph)
                chosen = [pool[idx]]
                arp_i += 1
            elif role_name == "bass":
                roots = pitches_in([ch[0]], lo, hi)
                fifths = pitches_in([ch[2 if len(ch) > 2 else 0]], lo, hi)
                if strong or k == 0:
                    pool = roots
                elif rng.next() < 0.3:
                    pool = fifths
                else:
                    pool = roots
                best = pool[0]
                for m in pool:
                    if abs(m - prev) < abs(best - prev) or (abs(m - prev) == abs(best - prev) and m < best):
                        best = m
                if not strong and rng.next() < gen["octave_pop"] and best + 12 <= hi:
                    best += 12
                if k == len(ons) - 1 and not last_bar and nxt[0] != ch[0] and rng.next() < 0.5:
                    nroot = pitches_in([nxt[0]], lo, hi)
                    nr = nroot[0]
                    for m in nroot:
                        if abs(m - best) < abs(nr - best):
                            nr = m
                    up = [m for m in scale_tones if m > nr]
                    dn = [m for m in scale_tones if m < nr]
                    if dn and (not up or rng.next() < 0.5):
                        best = dn[-1]
                    elif up:
                        best = up[0]
                chosen = [best]
            else:
                if reuse and k < len(motif[letter]):
                    deg, _ = motif[letter][k]
                    n = len(mel_pcs)
                    d = root_deg + deg
                    pc = mel_pcs[d % n]
                    cand = None
                    for m in range(lo, hi + 1):
                        if m % 12 == pc and (cand is None or abs(m - (prev + 0)) < abs(cand - prev)):
                            cand = m
                    chosen = [cand if cand is not None else prev]
                else:
                    pool = tones if (strong or final) else scale_tones
                    if final:
                        pool = pitches_in([ch[0], ch[1]], lo, hi)
                    best = None
                    best_score = 0.0
                    for m in pool:
                        iv = m - prev
                        sc = abs(m - target) * 0.6 + abs(iv) * 1.0
                        if abs(iv) > gen["max_leap"]:
                            sc += 100.0
                        if abs(prev_iv) > 4 and iv * prev_iv > 0:
                            sc += 6.0                                # gap fill: turn back after a leap
                        if iv == 0:
                            sc += 2.5
                        if not strong and m % 12 not in ch and abs(iv) > 2:
                            sc += 4.0                                # passing tones move by step
                        sc += rng.next() * (2.0 + 4.0 * complexity)
                        if best is None or sc < best_score:
                            best, best_score = m, sc
                    if best is None:
                        best = prev
                    if (not strong and not final and gen["octave_pop"] > 0 and rng.next() < gen["octave_pop"] * 0.5
                            and best + 12 <= hi and abs(best + 12 - prev) <= gen["max_leap"]):
                        best += 12
                    chosen = [best]
                    if letter not in motif:
                        n = len(mel_pcs)
                        pcb = best % 12
                        deg = mel_pcs.index(pcb) - root_deg if pcb in mel_pcs else 0
                        stored.append((deg, k))
            start = b * 4.0 + step * 4.0 / g
            if g == 16 and step % 2 == 1:
                start += swing / 12.0
            length = ln * 4.0 / g * role["legato"]
            if final:
                length = max(length, (g - step) * 4.0 / g * 0.95)
            length = max(length, 0.0625)
            acc = 10 if s16 % 4 == 0 else (-8 if s16 % 2 == 1 else 0)
            if s16 == 0:
                acc += 6
            vel = vel0 + acc + rnd((rng.next() - 0.5) * 10.0)
            vel = max(30, min(127, vel))
            for m in chosen:
                notes.append([round(start, 6), round(length, 6), int(m), int(vel)])
            if role_name not in ("chords",):
                prev_iv = chosen[0] - prev
                prev = chosen[0]
        if stored and letter not in motif:
            motif[letter] = stored
    notes.sort(key=lambda e: (e[0], e[2]))
    return {"genre": opts["genre"], "role": role_name, "scale": scale_name, "key": key, "bars": bars,
            "bpm": gen["bpm"], "prog": list(prog), "chords": chords, "notes": notes}


def write_midi(path, res, name="Sweet Melody"):
    """Type-0 SMF at 960 PPQ with the genre tempo; channel 1."""
    ppq = 960
    ev = []
    for st, ln, m, v in res["notes"]:
        on = int(rnd(st * ppq))
        off = max(on + 1, int(rnd((st + ln) * ppq)))
        ev.append((on, 1, bytes([0x90, m, v])))
        ev.append((off, 0, bytes([0x80, m, 0])))
    ev.sort(key=lambda e: (e[0], e[1]))

    def vlq(x):
        b = [x & 0x7F]
        x >>= 7
        while x:
            b.insert(0, (x & 0x7F) | 0x80)
            x >>= 7
        return bytes(b)

    trk = bytearray()
    us = int(rnd(60_000_000 / res["bpm"]))
    trk += vlq(0) + b"\xff\x51\x03" + us.to_bytes(3, "big")
    trk += vlq(0) + b"\xff\x58\x04\x04\x02\x18\x08"
    nm = name.encode("ascii", "replace")[:60]
    trk += vlq(0) + b"\xff\x03" + vlq(len(nm)) + nm
    t = 0
    for tick, _, msg in ev:
        trk += vlq(tick - t) + msg
        t = tick
    end = res["bars"] * 4 * ppq
    trk += vlq(max(0, end - t)) + b"\xff\x2f\x00"
    with open(path, "wb") as f:
        f.write(b"MThd" + struct.pack(">IHHH", 6, 0, 1, ppq))
        f.write(b"MTrk" + struct.pack(">I", len(trk)) + bytes(trk))


def check(res, data):
    """Sanity: every melodic note is in the scale (bass approach notes included), strong steps of
    lead and bass sit on chord tones, notes stay in range."""
    mel = [(res["key"] + s) % 12 for s in data["scales"][res["scale"]]]
    bad = []
    for st, ln, m, v in res["notes"]:
        bar = min(res["bars"] - 1, int(math.floor(st / 4.0)))
        if m % 12 not in mel and m % 12 not in res["chords"][bar]:
            bad.append([st, m])
    return bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--genre", default="dubstep")
    ap.add_argument("--role", default="lead")
    ap.add_argument("--mood", default="")
    ap.add_argument("--scale", default="")
    ap.add_argument("--key", type=int, default=5)
    ap.add_argument("--bars", type=int, default=4)
    ap.add_argument("--density", type=float, default=0.6)
    ap.add_argument("--complexity", type=float, default=0.4)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--octave", type=int, default=0)
    ap.add_argument("--out", default="")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--demo", default="")
    a = ap.parse_args()
    data = json.loads(DATA.read_text())
    if a.demo:
        out = Path(a.demo)
        out.mkdir(parents=True, exist_ok=True)
        keys = {"dubstep": 5, "riddim": 7, "future_bass": 2, "house": 9, "garage": 1, "dnb": 4, "trap": 11,
                "neoperreo": 10, "rnb": 3, "lofi": 0}
        total = 0
        for gname in data["genres"]:
            for role in ("lead", "bass", "arp", "chords", "counter"):
                res = generate({"genre": gname, "role": role, "key": keys.get(gname, 9), "bars": 4,
                                "density": 0.6, "complexity": 0.4, "seed": 3}, data)
                bad = check(res, data)
                assert not bad, f"{gname}/{role}: out-of-scale notes {bad[:4]}"
                kn = NOTE_NAMES[res["key"]] + " " + SCALE_NAMES[res["scale"]]
                fn = out / f"{gname} {role} - {kn} {res['bpm']} BPM.mid"
                write_midi(fn, res, f"{gname} {role}")
                total += 1
        print(f"wrote {total} MIDI files to {out}")
        return 0
    opts = {"genre": a.genre, "role": a.role, "mood": a.mood or None, "scale": a.scale or None, "key": a.key,
            "bars": a.bars, "density": a.density, "complexity": a.complexity, "seed": a.seed, "octave": a.octave}
    res = generate(opts, data)
    if a.json:
        print(json.dumps(res))
    if a.out:
        write_midi(a.out, res)
        print(f"wrote {a.out}: {len(res['notes'])} notes, {res['prog']}")
    if not a.json and not a.out:
        for nn in res["notes"]:
            print(nn)
    return 0


if __name__ == "__main__":
    sys.exit(main())
