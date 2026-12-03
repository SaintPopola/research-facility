/* ============================================================================
   Sweet Melody - MelodyGen: HiseScript port of scripts/melody_gen.py (docs/32 section 3)

   The MELODY page's CREATE tab writes melodies with this. It is a literal port of the
   Python reference: same inputs and seed give the same notes. The RF self-test runs
   every MELODY_PARITY case (MelodyBank.js, written by scripts/build_melody_bank.py from
   the reference) through mgGenerate and fails on any difference.

   HiseScript differences the port works around (HISE 4.1.0 JavascriptEngineOperators.cpp):
   - "%" on doubles rounds both sides to 32-bit ints, so Park-Miller uses Schrage's method
     (every product stays below 2^31) and fractional steps use mgMod (floor based);
   - Python's sort is stable: notes and candidate lists use stable insertion sorts;
   - rounding is floor(x + 0.5), as in the reference (which never uses Python's round
     for a value that decides a note).
   ============================================================================ */

const var MG_ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii"];
const var MG_CONTOURS = ["arch", "wave", "fall", "rise"];
const var MG_HARMONY = {"minor_pent": "minor", "major_pent": "major"};
const var MG_M = 2147483647;
const var MG_DIGITS = "0123456789";
const var MG_RNG = [1];          // Park-Miller state; generation runs on the UI thread, one at a time

inline function mgMod(a, b)
{
    return a - b * Math.floor(a / b);           // Python a % b for doubles and negative ints
}

inline function mgRnd(x)
{
    return Math.floor(x + 0.5);
}

inline function mgSeed(seed)
{
    local s = mgMod(seed, MG_M);
    MG_RNG[0] = s > 0 ? s : 1;
}

inline function mgNext()
{
    // Schrage: 2147483647 = 48271 * 44488 + 3399, so (48271 * s) mod m needs no product over 2^31
    local s = MG_RNG[0];
    local hi = Math.floor(s / 44488);
    local lo = s - 44488 * hi;
    local t = 48271 * lo - 3399 * hi;
    if (t <= 0) t = t + MG_M;
    MG_RNG[0] = t;
    return t / 2147483647.0;
}

inline function mgIndex(n)
{
    return Math.min(n - 1, Math.floor(mgNext() * n));
}

inline function mgEndsWith(s, suf)
{
    return s.length >= suf.length && s.substring(s.length - suf.length, s.length) == suf;
}

// "VImaj7" -> [5, true]: case only documents the quality; the scale decides it
inline function mgParseDegree(sym)
{
    local s = sym.toLowerCase();
    local seventh = mgEndsWith(s, "7");
    while (s.length > 0 && (MG_DIGITS.indexOf(s.substring(s.length - 1, s.length)) >= 0 || mgEndsWith(s, "maj")))
    {
        if (mgEndsWith(s, "maj")) s = s.substring(0, s.length - 3);
        else s = s.substring(0, s.length - 1);
    }
    return [MG_ROMAN.indexOf(s), seventh];
}

// pitch classes of a diatonic chord, root first: stacked thirds in the harmony scale
inline function mgChordPcs(sym, rootPc, harm)
{
    local pd = mgParseDegree(sym);
    local d = pd[0];
    local n = harm.length;
    local steps = pd[1] ? [0, 2, 4, 6] : [0, 2, 4];
    local out = [];
    local k = 0;
    for (k = 0; k < steps.length; k++)
    {
        local j = d + steps[k];
        local hj = mgMod(j, n);                 // not nested: an inline function's parameters are shared slots
        out.push(mgMod(rootPc + harm[hj] + 12 * Math.floor(j / n), 12));
    }
    return out;
}

// [[step, length_steps], ...] for one bar cell ("x" starts, "-" holds, "." rests)
inline function mgCellOnsets(cell)
{
    local p = cell.p;
    local out = [];
    local i = 0;
    while (i < p.length)
    {
        if (p.substring(i, i + 1) == "x")
        {
            local j = i + 1;
            while (j < p.length && p.substring(j, j + 1) == "-") j = j + 1;
            out.push([i, j - i]);
            i = j;
        }
        else i = i + 1;
    }
    return out;
}

inline function mgContour(kind, x)
{
    if (kind == "arch") return Math.sin(Math.PI * x) * 2.0 - 1.0;
    if (kind == "wave") return Math.sin(2.0 * Math.PI * x);
    if (kind == "fall") return 1.0 - 2.0 * x;
    if (kind == "rise") return 2.0 * x - 1.0;
    return 0.0;                                  // riff: hold a centre
}

inline function mgPitchesIn(pcs, lo, hi)
{
    local out = [];
    local m = 0;
    for (m = lo; m <= hi; m++)
        if (pcs.indexOf(mgMod(m, 12)) >= 0) out.push(m);
    return out;
}

// stable ascending sort of [a, b, ...] rows by row[0], then row[1]
inline function mgSortRows(rows, keyB)
{
    local i = 0;
    for (i = 1; i < rows.length; i++)
    {
        local r = rows[i];
        local j = i - 1;
        while (j >= 0 && (rows[j][0] > r[0] || (rows[j][0] == r[0] && rows[j][keyB] > r[keyB])))
        {
            rows[j + 1] = rows[j];
            j = j - 1;
        }
        rows[j + 1] = r;
    }
}

inline function mgSortNums(a)
{
    local i = 0;
    for (i = 1; i < a.length; i++)
    {
        local v = a[i];
        local j = i - 1;
        while (j >= 0 && a[j] > v)
        {
            a[j + 1] = a[j];
            j = j - 1;
        }
        a[j + 1] = v;
    }
}

inline function mgOpt(opts, key, dflt)
{
    return isDefined(opts[key]) ? opts[key] : dflt;
}

// opts: genre, role, mood, scale, key, bars, density, complexity, swing, seed, octave, prog
// returns {genre, role, scale, key, bars, bpm, prog, chords, notes: [[start, length, pitch, vel], ...]}
inline function mgGenerate(opts)
{
    local D = MELODY_DATA;
    local gen = D.genres[opts.genre];
    local roleName = mgOpt(opts, "role", "lead");
    local role = D.roles[roleName];
    local moodName = mgOpt(opts, "mood", "");
    local hasMood = moodName != "" && isDefined(D.moods[moodName]);
    local mood = hasMood ? D.moods[moodName] : {};
    local scaleName = mgOpt(opts, "scale", "");
    if (scaleName == "") scaleName = hasMood ? mood.scale : gen.scale;
    local mel = D.scales[scaleName];
    local harm = D.scales[isDefined(MG_HARMONY[scaleName]) ? MG_HARMONY[scaleName] : scaleName];
    local key = mgMod(mgOpt(opts, "key", 9), 12);
    local bars = mgOpt(opts, "bars", 4);
    local density = mgOpt(opts, "density", 0.6) * role.density;
    local complexity = mgOpt(opts, "complexity", 0.4);
    local swing = mgOpt(opts, "swing", gen.swing);
    mgSeed(mgOpt(opts, "seed", 1) * 7919 + 17);

    local melPcs = [];
    local i = 0;
    for (i = 0; i < mel.length; i++) melPcs.push(mgMod(key + mel[i], 12));
    local shift = hasMood ? mood.shift : 0;
    local octv = mgOpt(opts, "octave", 0);
    local lo = role.lo + shift + octv * 12;
    local hi = role.hi + shift + octv * 12;

    // 1. progression (one chord per bar, cycled)
    local prog = mgOpt(opts, "prog", []);
    if (prog.length == 0) prog = gen.progressions[mgIndex(gen.progressions.length)];
    local chords = [];
    local b = 0;
    for (b = 0; b < bars; b++) chords.push(mgChordPcs(prog[mgMod(b, prog.length)], key, harm));

    // 2. form and one rhythm cell per section letter
    local form = gen.form;
    local labels = [];
    for (b = 0; b < bars; b++) labels.push(form[mgMod(b, form.length)]);
    if (bars >= 8) labels[bars - 1] = labels[bars - 1].substring(0, 1) + "2";
    local letters = [];
    for (b = 0; b < bars; b++)
    {
        local l0 = labels[b].substring(0, 1);
        if (letters.indexOf(l0) < 0) letters.push(l0);
    }
    local allowTrip = mgNext() < gen.triplets;
    local cellOf = {};
    local li = 0;
    for (li = 0; li < letters.length; li++)
    {
        local tgt = density + (li > 0 ? 0.15 * complexity : 0.0);
        local cands = [];
        local ci = 0;
        for (ci = 0; ci < gen.cells.length; ci++)
        {
            local c = gen.cells[ci];
            if (c.g != 16 && !allowTrip) continue;
            cands.push([Math.abs(c.d - tgt) + 0.001 * ci, ci]);
        }
        mgSortRows(cands, 1);
        local pick = cands[0][1];
        if (cands.length > 1 && !(mgNext() < 0.7)) pick = cands[1][1];
        cellOf[letters[li]] = pick;
    }

    local contours = isDefined(gen.contours) ? gen.contours : MG_CONTOURS;
    local ckind = contours[mgIndex(contours.length)];
    local vel0 = hasMood ? mood.vel : 100;

    local notes = [];
    local motif = {};
    local prev = mgRnd((lo + hi) / 2.0);
    local prevIv = 0;
    local arpDir = mgNext() < 0.5 ? 1 : -1;
    local arpI = 0;
    local voicing = [];
    local scaleTones = mgPitchesIn(melPcs, lo, hi);
    for (b = 0; b < bars; b++)
    {
        local lab = labels[b];
        local letter = lab.substring(0, 1);
        local cell = gen.cells[cellOf[letter]];
        local g = cell.g;
        local ons = mgCellOnsets(cell);
        if (mgEndsWith(lab, "2") && ons.length > 1)
        {
            if (mgNext() < 0.5)
            {
                local cut = [];
                for (i = 0; i < ons.length - 1; i++) cut.push(ons[i]);
                ons = cut;
            }
        }
        if (roleName == "counter")
        {
            local thin = [];
            for (i = 0; i < ons.length; i++)
                if (i == 0 || mgNext() < 0.6) thin.push(ons[i]);
            ons = thin;
        }
        local ch = chords[b];
        local nxt = chords[mgMod(b + 1, bars)];
        local tones = mgPitchesIn(ch, lo, hi);
        local lastBar = b == bars - 1;
        local rootDeg = melPcs.indexOf(ch[0]) >= 0 ? melPcs.indexOf(ch[0]) : 0;
        local reuse = isDefined(motif[letter]) && (roleName == "lead" || roleName == "counter");
        local stored = [];
        local k = 0;
        for (k = 0; k < ons.length; k++)
        {
            local step = ons[k][0];
            local ln = ons[k][1];
            local s16 = step * 16.0 / g;
            local strong = mgMod(s16, 8) == 0 || (density > 0.6 && mgMod(s16, 4) == 0);
            local pos = (b + step / g) / bars;
            local target = (lo + hi) / 2.0 + mgContour(ckind, pos) * (hi - lo) * 0.3;
            local isFinal = lastBar && k == ons.length - 1;
            local chosen = [];
            local m = 0;
            if (roleName == "chords")
            {
                local want = ch.length;
                if (voicing.length == 0)
                {
                    local centre = mgRnd((lo + hi) / 2.0);
                    for (i = 0; i < ch.length; i++)
                    {
                        local bestV = -1;
                        for (m = centre - 6; m < centre + 6; m++)
                            if (mgMod(m, 12) == ch[i] && (bestV < 0 || Math.abs(m - centre) < Math.abs(bestV - centre))) bestV = m;
                        voicing.push(bestV);
                    }
                }
                else
                {
                    local newv = [];
                    for (i = 0; i < want; i++)
                    {
                        local ref = i < voicing.length ? voicing[i] : voicing[voicing.length - 1];
                        local bestN = -1;
                        for (m = ref - 6; m < ref + 7; m++)
                            if (mgMod(m, 12) == ch[i] && m >= lo && m <= hi && (bestN < 0 || Math.abs(m - ref) < Math.abs(bestN - ref))) bestN = m;
                        newv.push(bestN >= 0 ? bestN : ref);
                    }
                    voicing = newv;
                }
                for (i = 0; i < voicing.length; i++) chosen.push(voicing[i]);
                mgSortNums(chosen);
            }
            else if (roleName == "arp")
            {
                // chord tones across about an octave and a half from just above the low limit,
                // bounced up and down so the pattern never wraps by 2 octaves
                local base = lo + 5;
                local pool = [];
                for (i = 0; i < tones.length; i++)
                    if (tones[i] >= base && tones[i] <= base + 19) pool.push(tones[i]);
                if (pool.length == 0) pool = tones.length > 0 ? tones : scaleTones;
                local span = pool.length > 1 ? 2 * pool.length - 2 : 1;
                local ph = mgMod(arpI, span);
                local idx = ph < pool.length ? ph : span - ph;
                if (arpDir < 0) idx = pool.length - 1 - idx;
                chosen.push(pool[idx]);
                arpI = arpI + 1;
            }
            else if (roleName == "bass")
            {
                local roots = mgPitchesIn([ch[0]], lo, hi);
                local fifths = mgPitchesIn([ch.length > 2 ? ch[2] : ch[0]], lo, hi);
                local bpool = roots;
                if (!(strong || k == 0) && mgNext() < 0.3) bpool = fifths;
                local best = bpool[0];
                for (i = 0; i < bpool.length; i++)
                {
                    m = bpool[i];
                    if (Math.abs(m - prev) < Math.abs(best - prev) || (Math.abs(m - prev) == Math.abs(best - prev) && m < best)) best = m;
                }
                if (!strong && mgNext() < gen.octave_pop && best + 12 <= hi) best = best + 12;
                if (k == ons.length - 1 && !lastBar && nxt[0] != ch[0] && mgNext() < 0.5)
                {
                    local nroot = mgPitchesIn([nxt[0]], lo, hi);
                    local nr = nroot[0];
                    for (i = 0; i < nroot.length; i++)
                        if (Math.abs(nroot[i] - best) < Math.abs(nr - best)) nr = nroot[i];
                    local up = [];
                    local dn = [];
                    for (i = 0; i < scaleTones.length; i++)
                    {
                        if (scaleTones[i] > nr) up.push(scaleTones[i]);
                        if (scaleTones[i] < nr) dn.push(scaleTones[i]);
                    }
                    if (dn.length > 0 && (up.length == 0 || mgNext() < 0.5)) best = dn[dn.length - 1];
                    else if (up.length > 0) best = up[0];
                }
                chosen.push(best);
            }
            else
            {
                if (reuse && k < motif[letter].length)
                {
                    local deg = motif[letter][k][0];
                    local pc = melPcs[mgMod(rootDeg + deg, melPcs.length)];
                    local cand = -1;
                    for (m = lo; m <= hi; m++)
                        if (mgMod(m, 12) == pc && (cand < 0 || Math.abs(m - prev) < Math.abs(cand - prev))) cand = m;
                    chosen.push(cand >= 0 ? cand : prev);
                }
                else
                {
                    local lpool = (strong || isFinal) ? tones : scaleTones;
                    if (isFinal) lpool = mgPitchesIn([ch[0], ch[1]], lo, hi);
                    local bestL = -1;
                    local bestScore = 0.0;
                    for (i = 0; i < lpool.length; i++)
                    {
                        m = lpool[i];
                        local iv = m - prev;
                        local sc = Math.abs(m - target) * 0.6 + Math.abs(iv) * 1.0;
                        if (Math.abs(iv) > gen.max_leap) sc = sc + 100.0;
                        if (Math.abs(prevIv) > 4 && iv * prevIv > 0) sc = sc + 6.0;     // gap fill after a leap
                        if (iv == 0) sc = sc + 2.5;
                        if (!strong && ch.indexOf(mgMod(m, 12)) < 0 && Math.abs(iv) > 2) sc = sc + 4.0;   // passing tones step
                        sc = sc + mgNext() * (2.0 + 4.0 * complexity);
                        if (bestL < 0 || sc < bestScore)
                        {
                            bestL = m;
                            bestScore = sc;
                        }
                    }
                    if (bestL < 0) bestL = prev;
                    if (!strong && !isFinal && gen.octave_pop > 0)
                    {
                        if (mgNext() < gen.octave_pop * 0.5 && bestL + 12 <= hi && Math.abs(bestL + 12 - prev) <= gen.max_leap)
                            bestL = bestL + 12;
                    }
                    chosen.push(bestL);
                    if (!isDefined(motif[letter]))
                    {
                        local pcb = mgMod(bestL, 12);
                        stored.push([melPcs.indexOf(pcb) >= 0 ? melPcs.indexOf(pcb) - rootDeg : 0, k]);
                    }
                }
            }
            local start = b * 4.0 + step * 4.0 / g;
            if (g == 16 && mgMod(step, 2) == 1) start = start + swing / 12.0;
            local nlen = ln * 4.0 / g * role.legato;
            if (isFinal) nlen = Math.max(nlen, (g - step) * 4.0 / g * 0.95);
            nlen = Math.max(nlen, 0.0625);
            local acc = mgMod(s16, 4) == 0 ? 10 : (mgMod(s16, 2) == 1 ? -8 : 0);
            if (s16 == 0) acc = acc + 6;
            local vel = vel0 + acc + mgRnd((mgNext() - 0.5) * 10.0);
            vel = Math.max(30, Math.min(127, vel));
            for (i = 0; i < chosen.length; i++) notes.push([start, nlen, chosen[i], vel]);
            if (roleName != "chords")
            {
                prevIv = chosen[0] - prev;
                prev = chosen[0];
            }
        }
        if (stored.length > 0 && !isDefined(motif[letter])) motif[letter] = stored;
    }
    mgSortRows(notes, 2);
    return {"genre": opts.genre, "role": roleName, "scale": scaleName, "key": key, "bars": bars,
            "bpm": gen.bpm, "prog": prog, "chords": chords, "notes": notes};
}

// 960 PPQ integers of one note, and the 31-bit checksum build_melody_bank.py writes
inline function mgTicks(nt)
{
    return [mgRnd(nt[0] * 960.0), mgRnd(nt[1] * 960.0), nt[2], nt[3]];
}

inline function mgChecksum(notes)
{
    local h = 7;
    local i = 0;
    local j = 0;
    for (i = 0; i < notes.length; i++)
    {
        local t = mgTicks(notes[i]);
        for (j = 0; j < 4; j++)
        {
            h = h * 31 + t[j];
            h = h - MG_M * Math.floor(h / MG_M);
        }
    }
    return h;
}

// self-test: every parity case must give the reference's note count and checksum
inline function mgParity()
{
    local bad = 0;
    local i = 0;
    for (i = 0; i < MELODY_PARITY.length; i++)
    {
        local c = MELODY_PARITY[i];
        local res = mgGenerate(c.o);
        local h = mgChecksum(res.notes);
        if (res.notes.length != c.n || h != c.h)
        {
            bad = bad + 1;
            if (bad <= 3)
            {
                local f = "";
                local q = 0;
                for (q = 0; q < Math.min(4, res.notes.length); q++) f = f + mgTicks(res.notes[q]).join(",") + " ";
                Console.print("RF selftest melody parity case " + i + " " + c.o.genre + "/" + c.o.role + ": " + res.notes.length +
                              " notes (want " + c.n + "), hash " + h + " (want " + c.h + "), first " + f);
            }
        }
    }
    return bad;
}
