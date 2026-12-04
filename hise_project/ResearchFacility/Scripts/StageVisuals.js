/* ============================================================================
   Sweet Melody - stage visual library (docs/33 section 5b), included by Interface.js

   16 visuals for the PLAY / LOOPS stage, ported from design/future_ui/stage_visuals.js.
   docs/18 rules: the 33 ms timer builds Paths into a small display list (visBuild),
   the paint routine only draws it (visPaint). No blur, layers or blend modes: glow is
   a radial gradient or 2-3 stacked strokes at falling alpha. Every motion follows real
   signal: SY (FFT, Interface buildSpectrum), the scope ring (SCL / SCR), F.lvl and
   F.kick (master level, low-band onset), held notes (HELD), the last note-on, the host
   tempo and the GUIDE chord (MG). Silence shows a still frame at about 18% energy.

   The canvas reference fades the previous frame for trails; HISE redraws every frame,
   so trails are dropped (particles, sparks) or kept as the previous frame's path at
   lower alpha (bloom).

   Always opens on 01 PARTICLE FIELD in signal indigo; RANDOM (on) picks a visual from
   the sound's pool and a random accent on every sound or kit load. Not saved with a Set.
   ============================================================================ */

const var VIS_NAMES = ["PARTICLE FIELD", "SPECTRUM TERRAIN", "HOLO CORE", "HUD SCOPES", "WARP GRID", "AURORA",
                       "NOTE ORBITS", "RIDGELINES", "KALEIDO", "HYPERSPACE", "NOTE RAIN", "SKYLINE",
                       "HEX TUNNEL", "STRING HARP", "BLOOM", "HALFTONE"];
const var VIS_ACCENTS = [0xFF6E78FF, 0xFF7FE7FF, 0xFFB07CFF, 0xFFF2F2F2];   // signal indigo, ice, violet, white
const var VIS_WHITE = 0xFFF2F2F2;
const var VIS_GROUND = 0xFF030304;
// docs/33 5b pools (0-based visual index)
const var VIS_POOL = {"keys": [0, 5, 6, 7, 13, 14], "pads": [0, 5, 6, 7, 14], "chords": [0, 2, 5, 6, 14],
                      "bass": [1, 2, 4, 9, 11, 12, 15], "leads": [3, 4, 8, 9, 10],
                      "vox": [0, 5, 6, 7, 14, 3, 4, 8, 9, 10], "bells": [0, 5, 6, 7, 14, 3, 4, 8, 9, 10],
                      "guitar": [0, 5, 6, 7, 13, 14], "plucks": [3, 4, 8, 9, 10, 13],
                      "archive": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]};
const var VIS_KIT_BASS = [1, 2, 4, 9, 11, 12, 15];
const var VIS_KIT_DARK = [7, 0, 10, 3, 6];
const var VIS_KIT_CLUB = [4, 5, 14, 15];
const var VIS_NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const var VIS_MONO = "Menlo";              // stand-in for JetBrains Mono (docs/33 2) until the font is embedded
const var VIS_SANS = "Helvetica Bold";

const var VZ = {"mode": 0, "acc": 0xFF6E78FF, "random": true, "t": 0.0, "dt": 0.033, "kick": 0.0, "kickHit": false,
                "kPrev": 0.0, "snare": 0.0, "sPrev": 0.0, "level": 0.0, "live": false, "noteSeq": 0, "noteSeen": 0,
                "mel": -1, "melT": -9.0, "push": 0.0, "warpZ": 0.0, "hexZ": 0.0, "frame": 0, "buildMs": 0.0,
                "hover": "", "seeded": false, "lastMode": -1, "hold": false, "descA": 1.0, "ovf": false};

// ---------------------------------------------------------------------------
// signal: 64 log bands, notes, chord
// ---------------------------------------------------------------------------
const var SB = [];
const var PK64 = [];
for (vzi = 0; vzi < 64; vzi++) { SB.push(0.0); PK64.push(0.0); }
const var VNOTES = [];             // held notes this frame (max 16)
const var VPCS = [];               // chord pitch classes, root first
const var VPCS_LAST = [9, 0, 4];   // last chord seen (A minor until something plays)

inline function visBand(lo, hi)
{
    local s = 0.0;
    local b = 0;
    for (b = lo; b < hi; b++) s = s + SB[b];
    return s / (hi - lo);
}

inline function visSignal()
{
    local b = 0;
    local n = 0;
    VZ.dt = F.dt;
    VZ.t = F.t;
    VZ.live = F.lvl > 0.02;
    VZ.level = F.lvl;
    for (b = 0; b < 64; b++)
    {
        local v = 0.5 * (SY[2 * b] + SY[2 * b + 1]);
        if (!VZ.live)                                        // STANDBY: a still frame at about 18% energy
            v = 0.18 * (0.22 * Math.pow(1.0 - b / 64.0, 0.8) + 0.08 * (1.0 + Math.sin(b * 0.31 + VZ.t * 0.7)));
        SB[b] = SB[b] + (v - SB[b]) * 0.5;
    }
    local spk = 0.0005;
    for (n = 0; n < SCL.length; n += 16) spk = Math.max(spk, Math.max(Math.abs(SCL[n]), Math.abs(SCR[n])));
    F.scGain = ease(F.scGain, Math.min(1.0 / spk, 30.0), 0.05, 0.6);
    VZ.kickHit = VZ.live && F.kick > VZ.kPrev + 0.3;
    VZ.kPrev = F.kick;
    VZ.kick = VZ.live ? F.kick : 0.06 + 0.04 * Math.sin(VZ.t * 1.4);
    local sn = visBand(30, 44);
    if (VZ.live && sn - VZ.sPrev > 0.12) VZ.snare = 1.0;
    VZ.sPrev = sn;
    VZ.snare = VZ.snare * Math.exp(-VZ.dt / 0.08);
    // notes: held keys, else the last note-on for half a second
    VNOTES.clear();
    for (n = 0; n < 128 && VNOTES.length < 16; n++)
        if (HELD[n] > 0) VNOTES.push(n);
    if (VZ.noteSeq != VZ.noteSeen) { VZ.melT = VZ.t; VZ.noteSeen = VZ.noteSeq; }
    // chord: the GUIDE chord when a KEY MODE is on, else the held notes' pitch classes (lowest first)
    VPCS.clear();
    if (MG.mode > 0 && MG.info.length > 0)
    {
        for (n = 0; n < MG.info[MG.cur].pcs.length; n++) VPCS.push(MG.info[MG.cur].pcs[n]);
    }
    else
    {
        for (n = 0; n < VNOTES.length; n++)
            if (VPCS.indexOf(VNOTES[n] % 12) < 0) VPCS.push(VNOTES[n] % 12);
    }
    if (VPCS.length >= 2)
    {
        VPCS_LAST.clear();
        for (n = 0; n < VPCS.length; n++) VPCS_LAST.push(VPCS[n]);
    }
    else
    {
        VPCS.clear();
        for (n = 0; n < VPCS_LAST.length; n++) VPCS.push(VPCS_LAST[n]);
    }
}

inline function visNoteHit()
{
    return VZ.live && VZ.t - VZ.melT < VZ.dt * 1.5 && VZ.mel >= 0;
}

// chord name from pitch classes (root first): C, Cm, Cdim, Caug, C7, Cmaj7, Cm7, or the root alone
inline function visChordName(pcs)
{
    if (pcs.length == 0) return "-";
    local r = pcs[0];
    local hasm3 = pcs.indexOf((r + 3) % 12) >= 0;
    local hasM3 = pcs.indexOf((r + 4) % 12) >= 0;
    local has5 = pcs.indexOf((r + 7) % 12) >= 0;
    local hasb5 = pcs.indexOf((r + 6) % 12) >= 0;
    local has7 = pcs.indexOf((r + 10) % 12) >= 0;
    local hasM7 = pcs.indexOf((r + 11) % 12) >= 0;
    local nm = VIS_NOTE[r];
    if (hasM3 && hasM7) return nm + "maj7";
    if (hasM3 && has7) return nm + "7";
    if (hasm3 && has7) return nm + (hasb5 && !has5 ? "m7b5" : "m7");
    if (hasm3 && hasb5 && !has5) return nm + "dim";
    if (hasm3) return nm + "m";
    if (hasM3 && pcs.indexOf((r + 8) % 12) >= 0 && !has5) return nm + "aug";
    return nm;
}

// ---------------------------------------------------------------------------
// display list: the timer fills it, the paint routine draws it
// type 0 fill path, 1 stroke path, 2 radial glow, 3 text, 4 rect, 5 horizontal gradient rect,
//      6 vertical gradient rect
// ---------------------------------------------------------------------------
const var VPATH = [];
for (vzi = 0; vzi < 112; vzi++) VPATH.push(Content.createPath());
const var DL_T = [];
const var DL_P = [];
const var DL_C = [];
const var DL_W = [];
const var DL_X = [];
const var DL_Y = [];
const var DL_R = [];
const var DL_S = [];
for (vzi = 0; vzi < 320; vzi++)
{
    DL_T.push(0); DL_P.push(0); DL_C.push(0); DL_W.push(0.0); DL_X.push(0.0); DL_Y.push(0.0); DL_R.push(0.0); DL_S.push("");
}
const var VDN = [0, 0];            // [commands, paths] used this frame

inline function vpn()
{
    local i = VDN[1];
    if (i >= VPATH.length) { i = VPATH.length - 1; VZ.ovf = true; }
    else VDN[1] = VDN[1] + 1;
    VPATH[i].clear();
    return i;
}

inline function dlAdd(t, p, c, w, x, y, r)
{
    local i = VDN[0];
    if (i >= DL_T.length) { VZ.ovf = true; return -1; }
    DL_T[i] = t; DL_P[i] = p; DL_C[i] = c; DL_W[i] = w; DL_X[i] = x; DL_Y[i] = y; DL_R[i] = r;
    VDN[0] = i + 1;
    return i;
}

inline function dlFill(p, c) { dlAdd(0, p, c, 0.0, 0.0, 0.0, 0.0); }
inline function dlStroke(p, c, w) { dlAdd(1, p, c, w, 0.0, 0.0, 0.0); }
inline function dlGlow(x, y, r, c) { dlAdd(2, 0, c, 0.0, x, y, r); }
inline function dlRect(x, y, w, h, c) { dlAdd(4, 0, c, w, x, y, h); }

// a glowing stroke without blur: wide faint, medium, then the line itself
inline function dlGlowStroke(p, c, w, a)
{
    dlStroke(p, Colours.withAlpha(c, 0.10 * a), w * 4.0);
    dlStroke(p, Colours.withAlpha(c, 0.22 * a), w * 2.2);
    dlStroke(p, Colours.withAlpha(c, a), w);
}

inline function dlText(s, x, y, w, h, c, size)
{
    local i = dlAdd(3, size, c, w, x, y, h);
    if (i >= 0) DL_S[i] = s;
}

inline function dlTextL(s, x, y, w, h, c, size)
{
    local i = dlAdd(8, size, c, w, x, y, h);
    if (i >= 0) DL_S[i] = s;
}

inline function va(c, a)
{
    return Colours.withAlpha(c, Math.range(a, 0.0, 1.0));
}

// ---------------------------------------------------------------------------
// 01 PARTICLE FIELD
// ---------------------------------------------------------------------------
const var NQ = 300;
const var QX = [];
const var QY = [];
const var QZ = [];
const var QT = [];
for (vzi = 0; vzi < NQ; vzi++) { QX.push(0.0); QY.push(0.0); QZ.push(Math.random()); QT.push(0); }
inline function visNewPart(i, z)
{
    QX[i] = (Math.random() * 2.0 - 1.0) * 1.7;
    QY[i] = (Math.random() * 2.0 - 1.0) * 1.1;
    QZ[i] = 0.05 + z * 0.95;
    QT[i] = Math.random() < 0.28 ? 1 : 0;
}
for (vzi = 0; vzi < NQ; vzi++) visNewPart(vzi, Math.random());
const var RING_Z = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
const var NSP = 60;
const var SPX = [];
const var SPY = [];
const var SPVX = [];
const var SPVY = [];
const var SPL = [];
for (vzi = 0; vzi < NSP; vzi++) { SPX.push(0.0); SPY.push(0.0); SPVX.push(0.0); SPVY.push(0.0); SPL.push(0.0); }
const var PART_SZ = [0.7, 1.1, 1.7, 2.6];
const var PART_A = [0.22, 0.42, 0.68, 0.95];

inline function visParticles(W, H, A)
{
    local cx = W / 2.0;
    local cy = H * 0.47;
    local f = Math.min(W, H) * 0.55;
    local dt = VZ.dt;
    local i = 0;
    local k = 0;
    local speed = (VZ.live ? 0.22 : 0.05) + 0.9 * VZ.kick * (VZ.live ? 1.0 : 0.2);
    if (VZ.kickHit)
        for (i = 0; i < 6; i++) if (RING_Z[i] <= 0.0) { RING_Z[i] = 1.0; break; }
    if (visNoteHit())
    {
        local made = 0;
        for (i = 0; i < NSP && made < 22; i++)
        {
            if (SPL[i] <= 0.0)
            {
                local a = Math.random() * 6.2832;
                local v = 40.0 + Math.random() * 160.0;
                SPX[i] = cx + (VZ.mel - 74) * 6.0 * W / 720.0;
                SPY[i] = cy;
                SPVX[i] = Math.cos(a) * v;
                SPVY[i] = Math.sin(a) * v;
                SPL[i] = 0.9;
                made = made + 1;
            }
        }
    }
    dlGlow(cx, cy, (120.0 + 120.0 * VZ.kick) * W / 720.0, va(A, 0.30 + 0.40 * VZ.kick));
    for (i = 0; i < 6; i++)
    {
        if (RING_Z[i] <= 0.0) continue;
        RING_Z[i] = RING_Z[i] - speed * dt * 1.4;
        if (RING_Z[i] < 0.06) { RING_Z[i] = 0.0; continue; }
        local rad = f * 0.95 / RING_Z[i];
        local rp = vpn();
        VPATH[rp].addEllipse([cx - rad, cy - rad * 0.62, rad * 2.0, rad * 1.24]);
        dlStroke(rp, va(A, 0.75 * (1.0 - RING_Z[i])), 1.0 + 2.0 * (1.0 - RING_Z[i]));
    }
    local pb = [vpn(), vpn(), vpn(), vpn()];
    local pt = vpn();
    for (i = 0; i < NQ; i++)
    {
        QZ[i] = QZ[i] - speed * dt;
        if (QZ[i] < 0.04) { visNewPart(i, 1.0); continue; }
        local px = cx + QX[i] / QZ[i] * f * 0.5;
        local py = cy + QY[i] / QZ[i] * f * 0.5;
        if (px < -4 || px > W + 4 || py < -4 || py > H + 4) continue;
        local kk = 1.0 - QZ[i];
        local bk = Math.min(3, Math.floor(kk * 4.0));
        local sz = PART_SZ[bk];
        if (QT[i] == 1) VPATH[pt].addRectangle([px - sz * 0.5, py - sz * 0.5, sz, sz]);
        else VPATH[pb[bk]].addRectangle([px - sz * 0.5, py - sz * 0.5, sz, sz]);
    }
    for (k = 0; k < 4; k++) dlFill(pb[k], va(VIS_WHITE, PART_A[k]));
    dlFill(pt, va(A, 0.75 + 0.25 * VZ.kick));
    local sp = vpn();
    local any = false;
    for (i = 0; i < NSP; i++)
    {
        if (SPL[i] <= 0.0) continue;
        SPL[i] = SPL[i] - dt;
        if (SPL[i] <= 0.0) continue;
        SPX[i] = SPX[i] + SPVX[i] * dt;
        SPY[i] = SPY[i] + SPVY[i] * dt;
        SPVX[i] = SPVX[i] * 0.96;
        SPVY[i] = SPVY[i] * 0.96;
        VPATH[sp].addRectangle([SPX[i] - 1.0, SPY[i] - 1.0, 2.0, 2.0]);
        any = true;
    }
    if (any) dlFill(sp, 0xDCDCE0FF);
}

// ---------------------------------------------------------------------------
// 02 SPECTRUM TERRAIN and 08 RIDGELINES share a history of 40-band rows
// ---------------------------------------------------------------------------
const var HR_ROWS = 30;
const var HR_B = 40;
const var HR = [];                 // HR_ROWS rows of HR_B, row r at r * HR_B
for (vzi = 0; vzi < HR_ROWS * HR_B; vzi++) HR.push(0.0);
const var HRS = [0, 0, -9.0];      // [newest row index, rows filled, time of last push]

inline function visRowPush(every)
{
    local b = 0;
    local r = 0;
    if (HRS[1] == 0)                                       // seed the history: it never opens empty
    {
        for (r = 0; r < HR_ROWS; r++)
            for (b = 0; b < HR_B; b++)
                HR[r * HR_B + b] = Math.max(0.0, SB[Math.floor(b * 64 / HR_B)] * (0.55 + 0.45 * Math.sin(r * 0.7 + b * 0.31)));
        HRS[1] = HR_ROWS;
        HRS[2] = VZ.t;
    }
    if (VZ.t - HRS[2] >= every)
    {
        HRS[0] = (HRS[0] + 1) % HR_ROWS;
        for (b = 0; b < HR_B; b++) HR[HRS[0] * HR_B + b] = SB[Math.floor(b * 64 / HR_B)];
        HRS[2] = VZ.t;
    }
    return Math.min(1.0, (VZ.t - HRS[2]) / every);
}

inline function visTerrain(W, H, A)
{
    local frac = visRowPush(0.055);
    local yh = H * 0.34;
    local cx = W / 2.0;
    local fov = W * 0.5;
    local i = 0;
    local b = 0;
    dlAdd(6, 0, VIS_GROUND, 0.0, 0.0, 0.0, yh + 10.0);
    DL_W[VDN[0] - 1] = va(A, 0.12 + 0.2 * VZ.kick);
    local hz = vpn();
    VPATH[hz].startNewSubPath(0, yh);
    VPATH[hz].lineTo(W, yh);
    dlStroke(hz, va(A, 0.9), 1.0);
    for (i = 0; i < HR_ROWS; i++)                           // newest at the horizon, older rows fly toward you
    {
        local row = (HRS[0] - i + HR_ROWS) % HR_ROWS;
        local d = 14.0 - (i + frac) * (12.8 / HR_ROWS);
        if (d < 1.1) continue;
        local near = 1.0 - (d - 1.1) / 12.9;
        local pl = vpn();
        local pf = vpn();
        local mx = 0.0;
        for (b = 0; b < HR_B; b++)
        {
            local v = HR[row * HR_B + b];
            local x = cx + ((b / (HR_B - 1.0)) - 0.5) * 4.6 * fov / d;
            local y = yh + (1.0 - v * 1.6) * fov / d;
            if (b == 0) { VPATH[pl].startNewSubPath(x, y); VPATH[pf].startNewSubPath(x, y); }
            else { VPATH[pl].lineTo(x, y); VPATH[pf].lineTo(x, y); }
            mx = Math.max(mx, v);
        }
        VPATH[pf].lineTo(cx + 2.3 * fov / d, H + 10);
        VPATH[pf].lineTo(cx - 2.3 * fov / d, H + 10);
        VPATH[pf].closeSubPath();
        dlFill(pf, VIS_GROUND);
        if (mx > 0.75 && VZ.live)
        {
            dlStroke(pl, va(A, 0.14 * near), 3.0 + 4.0 * near);
            dlStroke(pl, va(A, 0.25 + 0.75 * near), 1.0 + 1.4 * near);
        }
        else dlStroke(pl, va(VIS_WHITE, 0.08 + 0.7 * near), 0.8 + 0.6 * near);
    }
}

inline function visRidges(W, H, A)
{
    visRowPush(0.07);
    local N = 24;
    local x0 = W * 0.12;
    local x1 = W * 0.88;
    local top = H * 0.16;
    local stp = (H * 0.78) / N;
    local i = 0;
    local b = 0;
    for (i = N - 1; i >= 0; i--)
    {
        local row = (HRS[0] - i + HR_ROWS) % HR_ROWS;
        local yb = top + (N - i) * stp;
        local pl = vpn();
        local pf = vpn();
        local mx = 0.0;
        for (b = 0; b < HR_B; b++)
        {
            local u = b / (HR_B - 1.0);
            local win = 0.3 + 0.7 * Math.exp(-Math.pow((u - 0.5) / 0.2, 2.0));
            local v = HR[row * HR_B + b];
            local x = x0 + u * (x1 - x0);
            local y = yb - v * 70.0 * win * H / 405.0;
            if (b == 0) { VPATH[pl].startNewSubPath(x, y); VPATH[pf].startNewSubPath(x, y); }
            else { VPATH[pl].lineTo(x, y); VPATH[pf].lineTo(x, y); }
            mx = Math.max(mx, v);
        }
        VPATH[pf].lineTo(x1, yb + 2.0);
        VPATH[pf].lineTo(x0, yb + 2.0);
        VPATH[pf].closeSubPath();
        dlFill(pf, VIS_GROUND);
        local front = 1.0 - i / N;
        if (i == 0 || (mx > 0.85 && VZ.live)) dlStroke(pl, va(A, 0.5 + 0.5 * front), i == 0 ? 1.8 : 1.1);
        else dlStroke(pl, va(VIS_WHITE, 0.15 + 0.75 * front), 1.1);
    }
}

// ---------------------------------------------------------------------------
// 03 HOLO CORE
// ---------------------------------------------------------------------------
inline function visCircleNote(cx, cy, RN, pc)
{
    local a = pc / 12.0 * 6.2832 - 1.5708;
    return [cx + Math.cos(a) * RN, cy + Math.sin(a) * RN];
}

inline function visDashRing(p, cx, cy, r, on, off, rot)
{
    // a dashed circle as short arcs (Path.addArc takes radians, clockwise from 12 o'clock)
    local circ = 6.2832 * r;
    local n = Math.max(6, Math.floor(circ / (on + off)));
    local da = 6.2832 / n;
    local frac = on / (on + off);
    local k = 0;
    for (k = 0; k < n; k++)
    {
        local a0 = rot + k * da;
        VPATH[p].addArc([cx - r, cy - r, 2.0 * r, 2.0 * r], a0, a0 + da * frac);
    }
}

inline function visCore(W, H, A)
{
    local cx = W / 2.0;
    local cy = H / 2.0;
    local R = Math.min(W, H) * 0.17;
    local r0 = R * (1.0 + 0.12 * VZ.kick);
    local i = 0;
    local pw = vpn();
    local ph = vpn();
    for (i = 0; i < 96; i++)
    {
        local bnd = i < 48 ? Math.floor(i * 64 / 48) : Math.floor((95 - i) * 64 / 48);
        local a = i / 96.0 * 6.2832 - 1.5708;
        local len = SB[bnd] * R;
        local p = SB[bnd] > 0.7 ? ph : pw;
        VPATH[p].startNewSubPath(cx + Math.cos(a) * (r0 + 6.0), cy + Math.sin(a) * (r0 + 6.0));
        VPATH[p].lineTo(cx + Math.cos(a) * (r0 + 6.0 + len), cy + Math.sin(a) * (r0 + 6.0 + len));
    }
    dlStroke(pw, va(VIS_WHITE, 0.55), 1.6);
    dlStroke(ph, va(A, 0.95), 1.6);
    dlGlow(cx, cy, r0 * 1.6, va(A, 0.35 + 0.3 * VZ.kick));
    dlGlow(cx, cy, r0 * 0.95, va(A, 0.85));
    dlGlow(cx, cy, r0 * 0.45, va(0xFFFFFFFF, 0.75 + 0.25 * VZ.kick));
    local rot = VZ.t / 4.0 * 6.2832;
    local r1 = vpn();
    local r2 = vpn();
    local r3 = vpn();
    visDashRing(r1, cx, cy, R * 1.75, 2.0, 9.0, rot);
    visDashRing(r2, cx, cy, R * 2.15, 14.0, 6.0, -rot * 0.6);
    visDashRing(r3, cx, cy, R * 2.6, 1.0, 5.0, rot * 0.35);
    dlStroke(r1, va(VIS_WHITE, 0.35), 1.0);
    dlStroke(r2, va(A, 0.45 + 0.5 * VZ.snare), 2.0);
    dlStroke(r3, va(VIS_WHITE, 0.35), 1.0);
    // the chord on the circle of 12 notes
    local RN = R * 2.15;
    local cp = vpn();
    for (i = 0; i < VPCS.length; i++)
    {
        local q = visCircleNote(cx, cy, RN, VPCS[i]);
        if (i == 0) VPATH[cp].startNewSubPath(q[0], q[1]);
        else VPATH[cp].lineTo(q[0], q[1]);
    }
    VPATH[cp].closeSubPath();
    dlGlowStroke(cp, A, 1.6, 0.9);
    local don = vpn();
    local doff = vpn();
    local droot = vpn();
    local dmel = vpn();
    local melPc = (VZ.mel >= 0 && VZ.t - VZ.melT < 0.4) ? VZ.mel % 12 : -1;
    for (i = 0; i < 12; i++)
    {
        local q2 = visCircleNote(cx, cy, RN, i);
        local on = VPCS.indexOf(i) >= 0;
        local rr = i == VPCS[0] ? 6.0 : (on || i == melPc ? 4.5 : 2.5);
        local tgt = i == melPc ? dmel : (i == VPCS[0] ? droot : (on ? don : doff));
        VPATH[tgt].addEllipse([q2[0] - rr, q2[1] - rr, rr * 2.0, rr * 2.0]);
        dlText(VIS_NOTE[i], cx + (q2[0] - cx) * 1.15 - 12, cy + (q2[1] - cy) * 1.15 - 6, 24, 12, on ? VIS_WHITE : 0xFF55555C, 9);
    }
    dlFill(doff, 0xFF2A2A31);
    dlFill(don, A);
    dlFill(droot, A);
    dlFill(dmel, 0xFFFFFFFF);
}

// ---------------------------------------------------------------------------
// 04 HUD SCOPES
// ---------------------------------------------------------------------------
inline function visHud(W, H, A)
{
    local i = 0;
    local x = 0;
    local gp = vpn();
    for (x = 40; x < W; x += 40) { VPATH[gp].startNewSubPath(x + 0.5, 0); VPATH[gp].lineTo(x + 0.5, H); }
    for (x = 40; x < H; x += 40) { VPATH[gp].startNewSubPath(0, x + 0.5); VPATH[gp].lineTo(W, x + 0.5); }
    dlStroke(gp, va(VIS_WHITE, 0.05), 1.0);
    // triggered scope from the real output (rising zero crossing, so a held note stands still)
    local oy = H * 0.44;
    local amp = H * 0.16 * (0.25 + VZ.level);
    local n = SCL.length;
    local trig = 0;
    for (i = 1; i < n / 2; i++)
        if (trig == 0 && SCL[i - 1] < 0.0 && SCL[i] >= 0.0) trig = i;
    local ax = vpn();
    VPATH[ax].startNewSubPath(0, oy);
    VPATH[ax].lineTo(W, oy);
    dlStroke(ax, va(VIS_WHITE, 0.18), 1.0);
    local sc = vpn();
    local sg = VZ.live ? F.scGain * 0.85 : 0.0;
    for (i = 0; i <= 180; i++)
    {
        local v = Math.range(SCL[Math.min(n - 1, trig + i * 6)] * sg, -1.0, 1.0);
        if (!VZ.live) v = 0.25 * Math.sin(i * 0.21 + VZ.t * 2.0) * 0.4;
        local xx = i * W / 180.0;
        if (i == 0) VPATH[sc].startNewSubPath(xx, oy - v * amp);
        else VPATH[sc].lineTo(xx, oy - v * amp);
    }
    dlGlowStroke(sc, VIS_WHITE, 1.4, 1.0);
    // spectrum bars with peak hold
    local bw = (W - 80.0) / 64.0;
    local by = H - 22.0;
    local bwh = vpn();
    local bac = vpn();
    local bpk = vpn();
    for (i = 0; i < 64; i++)
    {
        local sv = SB[i];
        PK64[i] = Math.max(sv, PK64[i] - VZ.dt * 0.35);
        local hgt = sv * H * 0.2;
        VPATH[sv > 0.7 ? bac : bwh].addRectangle([40.0 + i * bw, by - hgt, bw - 2.0, hgt]);
        VPATH[bpk].addRectangle([40.0 + i * bw, by - PK64[i] * H * 0.2 - 2.0, bw - 2.0, 1.5]);
    }
    dlFill(bwh, va(VIS_WHITE, 0.6));
    dlFill(bac, A);
    dlFill(bpk, VIS_WHITE);
    // XY figure of the chord's root and fifth
    local lx = W - 92.0;
    local ly = 76.0;
    local lr = Math.min(58.0, H * 0.2);
    local lc = vpn();
    VPATH[lc].addEllipse([lx - lr, ly - lr, lr * 2.0, lr * 2.0]);
    VPATH[lc].startNewSubPath(lx - lr, ly);
    VPATH[lc].lineTo(lx + lr, ly);
    VPATH[lc].startNewSubPath(lx, ly - lr);
    VPATH[lc].lineTo(lx, ly + lr);
    dlStroke(lc, va(VIS_WHITE, 0.25), 1.0);
    local f1 = Math.pow(2.0, ((48 + VPCS[0]) - 69) / 12.0) * 440.0;
    local f2 = f1 * 1.4983;
    local lj = vpn();
    local scx = lr * 0.85 * (0.4 + VZ.level * 0.6);
    for (i = 0; i <= 160; i++)
    {
        local tt = i / 160.0 * 0.05 + VZ.t * 0.002;
        local qx = lx + Math.sin(6.2832 * f1 * tt) * scx;
        local qy = ly + Math.sin(6.2832 * f2 * tt + VZ.t / 0.6) * scx;
        if (i == 0) VPATH[lj].startNewSubPath(qx, qy);
        else VPATH[lj].lineTo(qx, qy);
    }
    dlStroke(lj, va(A, 0.9), 1.0);
    // readouts
    local pk = Math.max(Engine.getMasterPeakLevel(0), Engine.getMasterPeakLevel(1));
    local lab = ["BPM", "KEY", "CHORD", "PEAK", "VOICES"];
    local kn = (MG.mode > 0) ? VIS_NOTE[MG.key] + " " + MELODY_SCALE_NAMES[MG.scale].toUpperCase() : "-";
    local val = [Engine.doubleToString(Engine.getHostBpm(), 1), kn, visChordName(VPCS),
                 (pk > 0.0001 ? Engine.doubleToString(Engine.getDecibelsForGainFactor(pk), 1) : "-INF") + " DB",
                 (Math.round(S.voices) < 10 ? "0" : "") + Math.round(S.voices)];
    for (i = 0; i < 5; i++)
    {
        dlTextL(lab[i], 18, 52 + i * 16, 60, 12, 0xFF8A8A8A, 10);
        dlTextL(val[i], 78, 52 + i * 16, 160, 12, VIS_WHITE, 10);
    }
    local sw = (VZ.t / 2.0 - Math.floor(VZ.t / 2.0)) * W;
    dlAdd(5, 0, va(A, 0.22), 60.0, sw - 60.0, 0.0, H);
}

// ---------------------------------------------------------------------------
// 05 WARP GRID
// ---------------------------------------------------------------------------
inline function visWarp(W, H, A)
{
    local cx = W / 2.0;
    local hy = H * 0.5;
    local fov = H * 0.62;
    local spc = 0.6;
    local i = 0;
    local side = 0;
    VZ.warpZ = VZ.warpZ + VZ.dt * (VZ.live ? 2.2 + 5.0 * VZ.level : 0.4);
    local off = VZ.warpZ - spc * Math.floor(VZ.warpZ / spc);
    local base = Math.floor(VZ.warpZ / spc);
    local bend = 26.0 * VZ.kick;
    dlAdd(6, 0, va(A, 0.0), va(A, 0.35 + 0.3 * VZ.kick), 0.0, hy - 40.0, 40.0);
    dlAdd(6, 0, va(A, 0.35 + 0.3 * VZ.kick), va(A, 0.0), 0.0, hy, 40.0);
    local lw = [vpn(), vpn(), vpn()];
    local lh = vpn();
    for (side = 0; side < 2; side++)
    {
        local sgn = side == 0 ? 1.0 : -1.0;
        for (i = 30; i >= 0; i--)
        {
            local d = spc * (i + 1) - off;
            if (d < 0.25) continue;
            local y = hy + sgn * (fov / d + (sgn > 0 ? bend / d : 0.0));
            local a = Math.max(0.0, 1.0 - d / 18.0);
            local hot = (base + i) % 4 == 0;
            local tp = hot ? lh : lw[Math.min(2, Math.floor(a * 3.0))];
            VPATH[tp].startNewSubPath(0, y);
            VPATH[tp].lineTo(W, y);
        }
    }
    dlStroke(lw[0], va(VIS_WHITE, 0.12), 1.0);
    dlStroke(lw[1], va(VIS_WHITE, 0.32), 1.0);
    dlStroke(lw[2], va(VIS_WHITE, 0.55), 1.0);
    dlStroke(lh, va(A, 0.85), 1.5);
    local vl = vpn();
    for (side = 0; side < 2; side++)
    {
        local sg2 = side == 0 ? 1.0 : -1.0;
        for (i = -12; i <= 12; i++)
        {
            VPATH[vl].startNewSubPath(cx + i * fov / 0.3, hy + sg2 * fov / 0.3);
            VPATH[vl].lineTo(cx + i * fov / 18.0, hy + sg2 * fov / 18.0);
        }
    }
    dlStroke(vl, va(VIS_WHITE, 0.22), 1.0);
    dlGlow(cx, hy, 90.0 + 80.0 * VZ.kick, va(A, 0.5));
    dlGlow(cx, hy, 20.0 + 18.0 * VZ.kick, va(0xFFFFFFFF, 0.5 + 0.5 * VZ.kick));
}

// ---------------------------------------------------------------------------
// 06 AURORA
// ---------------------------------------------------------------------------
inline function visAurora(W, H, A)
{
    local cols = [A, VIS_WHITE, 0xFF7FE7FF, A, 0xFFB9B9C0];
    local k = 0;
    local x = 0;
    for (k = 0; k < 5; k++)
    {
        local e = visBand(k * 12, k * 12 + 12);
        local y0 = H * (0.24 + 0.13 * k);
        local pf = vpn();
        local pl = vpn();
        local tops = [];
        local bots = [];
        for (x = -10; x <= W + 10; x += 12)
        {
            local y = y0 + Math.sin(x * 0.007 * (k + 1) + VZ.t * (0.5 + 0.18 * k)) * (14.0 + 60.0 * e)
                      + Math.sin(x * 0.019 + VZ.t / 0.7 * (k % 2 == 1 ? 1.0 : -1.0)) * 12.0 * e;
            local th = 4.0 + 22.0 * e * (0.55 + 0.45 * Math.sin(x * 0.011 + VZ.t / 0.9 + k));
            tops.push(y - th);
            bots.push(y + th);
            if (x == -10) VPATH[pl].startNewSubPath(x, y);
            else VPATH[pl].lineTo(x, y);
        }
        local j = 0;
        for (j = 0; j < tops.length; j++)
        {
            if (j == 0) VPATH[pf].startNewSubPath(-10 + j * 12, tops[j]);
            else VPATH[pf].lineTo(-10 + j * 12, tops[j]);
        }
        for (j = bots.length - 1; j >= 0; j--) VPATH[pf].lineTo(-10 + j * 12, bots[j]);
        VPATH[pf].closeSubPath();
        dlFill(pf, va(cols[k], 0.07 + 0.16 * e));
        dlStroke(pl, va(cols[k], 0.25 + 0.6 * e), 1.2);
    }
}

// ---------------------------------------------------------------------------
// 07 NOTE ORBITS
// ---------------------------------------------------------------------------
const var ORB_A = [];
for (vzi = 0; vzi < 128; vzi++) ORB_A.push(Math.random() * 6.2832);
inline function visOrbits(W, H, A)
{
    local cx = W / 2.0;
    local cy = H / 2.0;
    local sc = Math.min(W, H) * 0.0095;
    local r = 0;
    local og = vpn();
    for (r = 1; r <= 5; r++) VPATH[og].addEllipse([cx - r * 34.0 * sc, cy - r * 34.0 * sc * 0.55, r * 68.0 * sc, r * 68.0 * sc * 0.55]);
    dlStroke(og, va(VIS_WHITE, 0.06), 1.0);
    dlGlow(cx, cy, 26.0 * sc * (1.0 + 0.3 * VZ.kick) * 1.6, va(A, 0.8));
    dlGlow(cx, cy, 26.0 * sc * 0.5, va(0xFFFFFFFF, 0.9));
    local list = [];
    local i = 0;
    for (i = 0; i < VNOTES.length; i++) list.push(VNOTES[i]);
    if (list.length == 0)                                  // nothing held: the chord as a resting system
        for (i = 0; i < VPCS.length; i++) list.push(48 + VPCS[i]);
    local pw = vpn();
    local pr = vpn();
    local pm = vpn();
    local ml = vpn();
    for (i = 0; i < list.length; i++)
    {
        local nn = list[i];
        local rad = (20.0 + (nn - 36) * 3.4) * sc;
        ORB_A[nn] = ORB_A[nn] + VZ.dt * 2.4 / Math.pow(Math.max(0.2, rad / (40.0 * sc)), 1.5) * (VZ.live ? 1.0 : 0.2);
        local px = cx + Math.cos(ORB_A[nn]) * rad;
        local py = cy + Math.sin(ORB_A[nn]) * rad * 0.55;
        local isMel = nn == VZ.mel && VZ.t - VZ.melT < 0.6;
        local isRoot = nn % 12 == VPCS[0];
        local rr = isMel ? 4.0 : (isRoot ? 3.6 : 2.6);
        VPATH[isMel ? pm : (isRoot ? pr : pw)].addEllipse([px - rr, py - rr, rr * 2.0, rr * 2.0]);
        if (isMel) { VPATH[ml].startNewSubPath(cx, cy); VPATH[ml].lineTo(px, py); }
    }
    dlStroke(ml, va(A, 0.4), 1.0);
    dlFill(pw, va(VIS_WHITE, 0.85));
    dlFill(pr, A);
    dlFill(pm, 0xFFFFFFFF);
}

// ---------------------------------------------------------------------------
// 09 KALEIDO
// ---------------------------------------------------------------------------
inline function visKaleido(W, H, A)
{
    local cx = W / 2.0;
    local cy = H / 2.0;
    local R0 = Math.min(W, H) * 0.16;
    local R1 = Math.min(W, H) * 0.2 * (0.4 + VZ.level);
    local n = SCL.length;
    local trig = 0;
    local i = 0;
    for (i = 1; i < n / 2; i++)
        if (trig == 0 && SCL[i - 1] < 0.0 && SCL[i] >= 0.0) trig = i;
    local pts = [];
    for (i = 0; i <= 48; i++)
    {
        local v = Math.range(SCL[Math.min(n - 1, trig + i * 8)] * F.scGain * 0.8, -1.0, 1.0);
        if (!VZ.live) v = 0.35 * Math.sin(i * 0.26 + VZ.t);
        pts.push(v);
    }
    local rot = VZ.t / 6.0 * 6.2832;
    local pwh = vpn();
    local pac = vpn();
    local k = 0;
    local m = 0;
    for (k = 0; k < 6; k++)
    {
        for (m = 0; m < 2; m++)
        {
            local mir = m == 0 ? 1.0 : -1.0;
            local tp = k % 2 == 1 ? pac : pwh;
            for (i = 0; i <= 48; i++)
            {
                local th = rot + k * 1.0472 + mir * i / 48.0 * 0.5236;
                local rr = R0 + pts[i] * R1;
                if (i == 0) VPATH[tp].startNewSubPath(cx + Math.cos(th) * rr, cy + Math.sin(th) * rr);
                else VPATH[tp].lineTo(cx + Math.cos(th) * rr, cy + Math.sin(th) * rr);
            }
        }
    }
    dlStroke(pwh, va(VIS_WHITE, 0.7), 1.2);
    dlGlowStroke(pac, A, 1.2, 0.85);
    local st = vpn();
    for (k = 0; k <= 12; k++)
    {
        local th2 = -rot * 1.5 + k * 0.5236;
        local r2 = (k % 2 == 1 ? 0.35 : 0.8) * R0 * (1.0 + 0.25 * VZ.kick);
        if (k == 0) VPATH[st].startNewSubPath(cx + Math.cos(th2) * r2, cy + Math.sin(th2) * r2);
        else VPATH[st].lineTo(cx + Math.cos(th2) * r2, cy + Math.sin(th2) * r2);
    }
    dlStroke(st, va(A, 0.9), 1.5);
}

// ---------------------------------------------------------------------------
// 10 HYPERSPACE
// ---------------------------------------------------------------------------
const var NST = 200;
const var STA = [];
const var STD = [];
const var STT = [];
for (vzi = 0; vzi < NST; vzi++) { STA.push(Math.random() * 6.2832); STD.push(0.02 + Math.random() * 1.1); STT.push(Math.random() < 0.22 ? 1 : 0); }
inline function visHyper(W, H, A)
{
    local cx = W / 2.0;
    local cy = H / 2.0;
    local Rm = Math.sqrt(W * W + H * H) / 2.0;
    local speed = VZ.live ? 0.35 + 2.2 * VZ.level + 4.0 * VZ.kick : 0.08;
    local i = 0;
    local pb = [vpn(), vpn(), vpn()];
    local pt = vpn();
    for (i = 0; i < NST; i++)
    {
        STD[i] = STD[i] + speed * VZ.dt * (0.15 + STD[i]);
        if (STD[i] > 1.15) { STA[i] = Math.random() * 6.2832; STD[i] = 0.02; STT[i] = Math.random() < 0.22 ? 1 : 0; continue; }
        local len = Math.min(STD[i], 0.015 + speed * 0.035 * STD[i]);
        local r1 = STD[i] * Rm;
        local r2 = (STD[i] - len) * Rm;
        local tp = STT[i] == 1 ? pt : pb[Math.min(2, Math.floor(STD[i] * 2.6))];
        VPATH[tp].startNewSubPath(cx + Math.cos(STA[i]) * r2, cy + Math.sin(STA[i]) * r2);
        VPATH[tp].lineTo(cx + Math.cos(STA[i]) * r1, cy + Math.sin(STA[i]) * r1);
    }
    dlStroke(pb[0], va(VIS_WHITE, 0.3), 0.8);
    dlStroke(pb[1], va(VIS_WHITE, 0.6), 1.2);
    dlStroke(pb[2], va(VIS_WHITE, 0.95), 1.8);
    dlStroke(pt, va(A, 0.9), 1.4);
    dlGlow(cx, cy, 60.0 + 60.0 * VZ.kick, va(A, 0.5 * VZ.kick + 0.1));
}

// ---------------------------------------------------------------------------
// 11 NOTE RAIN: one text per column and brightness, so about 100 draw calls
// ---------------------------------------------------------------------------
const var RAIN_CW = 20;
const var RAIN_N = 36;
const var RAIN_Y = [];
const var RAIN_V = [];
const var RAIN_G = [];
for (vzi = 0; vzi < RAIN_N; vzi++)
{
    RAIN_Y.push(Math.random() * 300.0);
    RAIN_V.push(40.0 + Math.random() * 110.0);
    RAIN_G.push("");
}
for (vzi = 0; vzi < RAIN_N; vzi++)
{
    var rg = [];
    for (vzj = 0; vzj < 16; vzj++) rg.push(Math.random() < 0.6 ? VIS_NOTE[Math.floor(Math.random() * 12)] : "" + Math.floor(Math.random() * 10));
    RAIN_G[vzi] = rg;
}
inline function visRain(W, H, A)
{
    local i = 0;
    local j = 0;
    local cw = W / RAIN_N;
    for (i = 0; i < RAIN_N; i++)
    {
        RAIN_Y[i] = RAIN_Y[i] + RAIN_V[i] * VZ.dt * (VZ.live ? 0.6 + 1.2 * VZ.level : 0.2);
        if (RAIN_Y[i] > H + 16 * 14) RAIN_Y[i] = -10.0;
        local pc = i % 12;
        local lit = VPCS.indexOf(pc) >= 0 && VZ.live;
        local gl = RAIN_G[i];
        local off = Math.floor(RAIN_Y[i] / 14.0);
        local s1 = "";
        local s2 = "";
        local s3 = "";
        for (j = 15; j >= 1; j--)
        {
            local ch = gl[(j + off) % 16];
            if (j > 10) { s1 = s1 + ch + "\n"; }
            else if (j > 5) { s2 = s2 + ch + "\n"; }
            else { s3 = s3 + ch + "\n"; }
        }
        local x = i * cw;
        local yt = RAIN_Y[i] - 15 * 14 - 7;
        dlText(s1, x, yt, cw, 5 * 14, lit ? va(A, 0.25) : va(0xFF8A8A8A, 0.15), 12);
        dlText(s2, x, yt + 5 * 14, cw, 5 * 14, lit ? va(A, 0.55) : va(0xFF8A8A8A, 0.3), 12);
        dlText(s3, x, yt + 10 * 14, cw, 5 * 14, lit ? va(A, 0.9) : va(0xFF8A8A8A, 0.45), 12);
        dlText(gl[off % 16], x, RAIN_Y[i] - 7, cw, 14, (lit || VZ.kick > 0.6) ? 0xFFFFFFFF : va(VIS_WHITE, 0.8), 12);
    }
}

// ---------------------------------------------------------------------------
// 12 SKYLINE: one path per diagonal and face, back to front
// ---------------------------------------------------------------------------
inline function visSkyline(W, H, A)
{
    local nx = 16;
    local ny = 4;
    local sx = W / 30.0;
    local sy = sx * 0.42;
    local ox = W / 2.0 - (nx - ny) / 2.0 * sx;
    local oy = H * 0.92 - (nx + ny) * sy;
    local i = 0;
    local j = 0;
    local gp = vpn();
    for (i = 0; i <= nx; i++) { VPATH[gp].startNewSubPath(ox + i * sx, oy + i * sy); VPATH[gp].lineTo(ox + (i - ny) * sx, oy + (i + ny) * sy); }
    for (j = 0; j <= ny; j++) { VPATH[gp].startNewSubPath(ox - j * sx, oy + j * sy); VPATH[gp].lineTo(ox + (nx - j) * sx, oy + (nx + j) * sy); }
    dlStroke(gp, va(VIS_WHITE, 0.06), 1.0);
    local hs = H / 405.0;
    local dsum = 0;
    for (dsum = 0; dsum <= nx + ny - 2; dsum++)
    {
        local pL = vpn();
        local pR = vpn();
        local pT = vpn();
        local pH = vpn();
        local anyHot = false;
        for (j = 0; j < ny; j++)
        {
            i = dsum - j;
            if (i < 0 || i >= nx) continue;
            local v = SB[Math.min(63, j * nx + i)];
            local h = 4.0 + v * 125.0 * hs;
            local x = ox + (i - j) * sx;
            local y = oy + (i + j) * sy;
            VPATH[pL].addQuadrilateral([x - sx, y + sy - h], [x, y + 2 * sy - h], [x, y + 2 * sy], [x - sx, y + sy]);
            VPATH[pR].addQuadrilateral([x, y + 2 * sy - h], [x + sx, y + sy - h], [x + sx, y + sy], [x, y + 2 * sy]);
            local hot = v > 0.7 && VZ.live;
            if (hot) anyHot = true;
            VPATH[hot ? pH : pT].addQuadrilateral([x, y - h], [x + sx, y + sy - h], [x, y + 2 * sy - h], [x - sx, y + sy - h]);
        }
        dlFill(pL, 0xFF16161B);
        dlFill(pR, 0xFF0E0E12);
        dlFill(pT, va(VIS_WHITE, 0.35 + 0.6 * visBand(Math.max(0, dsum * 3 - 4), Math.min(64, dsum * 3 + 4))));
        if (anyHot) dlFill(pH, A);
    }
}

// ---------------------------------------------------------------------------
// 13 HEX TUNNEL
// ---------------------------------------------------------------------------
inline function visHex(W, H, A)
{
    local cx = W / 2.0;
    local cy = H / 2.0;
    local R = Math.min(W, H) * 0.12;
    local N = 18;
    local i = 0;
    local k = 0;
    VZ.hexZ = VZ.hexZ + VZ.dt * (VZ.live ? 0.18 + 0.7 * VZ.level : 0.04);
    for (i = 0; i < N; i++)
    {
        local u = i / N + VZ.hexZ;
        local z = 1.0 - (u - Math.floor(u)) * 0.96;
        local r = R / z;
        local e = SB[Math.floor(i / N * 48)];
        local rot = VZ.t / 3.0 + z * 1.2;
        local p = vpn();
        for (k = 0; k <= 6; k++)
        {
            local a = rot + k * 1.0472;
            if (k == 0) VPATH[p].startNewSubPath(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
            else VPATH[p].lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        }
        local al = Math.min(1.0, (1.0 - z) * 1.4);
        dlStroke(p, (e > 0.6 && VZ.live) ? va(A, al) : va(VIS_WHITE, al * 0.6), 0.8 + e * 4.0 * (1.0 - z));
    }
}

// ---------------------------------------------------------------------------
// 14 STRING HARP
// ---------------------------------------------------------------------------
inline function visHarp(W, H, A)
{
    local n = 32;
    local x0 = W * 0.08;
    local x1 = W * 0.92;
    local y0 = H * 0.12;
    local y1 = H * 0.88;
    local k = 0;
    local j = 0;
    local pegOn = vpn();
    local pegOff = vpn();
    for (k = 0; k < n; k++)
    {
        local x = x0 + (x1 - x0) * k / (n - 1.0);
        local e = SB[k * 2];
        local lit = VPCS.indexOf(k % 12) >= 0 && VZ.live;
        local ph = Math.sin(VZ.t * 6.2832 * (3.0 + k * 0.35));
        local p = vpn();
        for (j = 0; j <= 16; j++)
        {
            local u = j / 16.0;
            local dx = Math.sin(3.1416 * u) * e * 16.0 * ph;
            if (j == 0) VPATH[p].startNewSubPath(x + dx, y0 + (y1 - y0) * u);
            else VPATH[p].lineTo(x + dx, y0 + (y1 - y0) * u);
        }
        if (lit) dlGlowStroke(p, A, 1.6, 0.5 + 0.5 * e);
        else dlStroke(p, va(VIS_WHITE, 0.18 + 0.6 * e), 1.0);
        VPATH[lit ? pegOn : pegOff].addRectangle([x - 1.5, y0 - 6, 3, 3]);
        VPATH[lit ? pegOn : pegOff].addRectangle([x - 1.5, y1 + 3, 3, 3]);
    }
    dlFill(pegOff, 0xFF2A2A31);
    dlFill(pegOn, A);
}

// ---------------------------------------------------------------------------
// 15 BLOOM: rose curves; last frame's curves stay as a faint trail
// ---------------------------------------------------------------------------
const var BLOOM_PV = [];            // two sets of 3 curves: this frame writes one, the other is the trail
for (vzi = 0; vzi < 6; vzi++) BLOOM_PV.push(Content.createPath());
inline function visBloom(W, H, A)
{
    local cx = W / 2.0;
    local cy = H / 2.0;
    local R = Math.min(W, H) * 0.38;
    local kk = VPCS.length + 2;
    local L = [[1.0, 0.9], [0.72, -0.6], [0.48, 0.4]];
    local li = 0;
    local j = 0;
    for (li = 0; li < 3; li++)
    {
        local col = li == 1 ? VIS_WHITE : A;
        local cur = (VZ.frame % 2) * 3 + li;
        local prv = (1 - VZ.frame % 2) * 3 + li;
        local pc = BLOOM_PV[cur];
        pc.clear();
        for (j = 0; j <= 180; j++)
        {
            local th = j / 180.0 * 6.2832;
            local e = SB[Math.floor(j / 180.0 * 63)];
            local r = R * L[li][0] * (0.25 + 0.75 * Math.abs(Math.cos(kk * th / 2.0 + VZ.t / 3.0 * L[li][1])))
                      * (0.6 + 0.5 * e) * (1.0 + 0.08 * VZ.kick);
            if (j == 0) pc.startNewSubPath(cx + Math.cos(th) * r, cy + Math.sin(th) * r);
            else pc.lineTo(cx + Math.cos(th) * r, cy + Math.sin(th) * r);
        }
        pc.closeSubPath();
        if (VZ.frame > 0) dlAdd(7, prv, va(col, 0.18), 1.0, 0.0, 0.0, 0.0);
        dlAdd(9, cur, va(col, 0.04), 0.0, 0.0, 0.0, 0.0);
        dlAdd(7, cur, va(col, li == 1 ? 0.55 : 0.8), 1.2, 0.0, 0.0, 0.0);
    }
}

// ---------------------------------------------------------------------------
// 16 HALFTONE: dots bucketed by size, so about a dozen fills
// ---------------------------------------------------------------------------
const var HT_WR = [0.0, 0.0, 0.0, 0.0];
const var HT_WA = [0.0, 0.0, 0.0, 0.0];
inline function visHalftone(W, H, A)
{
    local cols = 40;
    local cell = W / cols;
    local rows = Math.floor(H / cell);
    local cx = W / 2.0;
    local cy = H / 2.0;
    local i = 0;
    local c = 0;
    local r = 0;
    if (VZ.kickHit)
        for (i = 0; i < 4; i++) if (HT_WA[i] < 0.03) { HT_WR[i] = 0.0; HT_WA[i] = 1.0; break; }
    for (i = 0; i < 4; i++)
    {
        if (HT_WA[i] < 0.03) continue;
        HT_WR[i] = HT_WR[i] + 320.0 * VZ.dt * W / 720.0;
        HT_WA[i] = HT_WA[i] * Math.pow(0.25, VZ.dt);
    }
    local bw = [vpn(), vpn(), vpn(), vpn(), vpn(), vpn()];
    local ba = [vpn(), vpn()];
    for (c = 0; c < cols; c++)
    {
        local e = SB[Math.floor(c / cols * 64)];
        for (r = 0; r < rows; r++)
        {
            local x = (c + 0.5) * cell;
            local y = (r + 0.5) * cell;
            local v = 0.06;
            local d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
            for (i = 0; i < 4; i++)
                if (HT_WA[i] >= 0.03) v = v + HT_WA[i] * Math.exp(-Math.pow((d - HT_WR[i]) / 16.0, 2.0));
            if ((rows - 1 - r) / rows < e * 0.8) v = v + 0.5;
            v = Math.min(1.0, v);
            local q = Math.min(5, Math.floor(v * 6.0));
            local rad = cell * 0.46 * (q + 1) / 6.0;
            if (v > 0.8 && VZ.live) VPATH[ba[q > 4 ? 1 : 0]].addEllipse([x - rad, y - rad, rad * 2.0, rad * 2.0]);
            else VPATH[bw[q]].addEllipse([x - rad, y - rad, rad * 2.0, rad * 2.0]);
        }
    }
    for (i = 0; i < 6; i++) dlFill(bw[i], va(VIS_WHITE, 0.25 + 0.7 * (i + 0.5) / 6.0));
    dlFill(ba[0], va(A, 0.85));
    dlFill(ba[1], A);
}

// ---------------------------------------------------------------------------
// frame build, paint, browser
// ---------------------------------------------------------------------------
inline function visBuild(W, H)
{
    local t0 = Engine.getUptime();
    local A = VZ.acc;
    VDN[0] = 0;
    VDN[1] = 0;
    visSignal();
    if (VZ.mode != VZ.lastMode) { HRS[1] = 0; VZ.lastMode = VZ.mode; }
    if (VZ.mode == 0) visParticles(W, H, A);
    else if (VZ.mode == 1) visTerrain(W, H, A);
    else if (VZ.mode == 2) visCore(W, H, A);
    else if (VZ.mode == 3) visHud(W, H, A);
    else if (VZ.mode == 4) visWarp(W, H, A);
    else if (VZ.mode == 5) visAurora(W, H, A);
    else if (VZ.mode == 6) visOrbits(W, H, A);
    else if (VZ.mode == 7) visRidges(W, H, A);
    else if (VZ.mode == 8) visKaleido(W, H, A);
    else if (VZ.mode == 9) visHyper(W, H, A);
    else if (VZ.mode == 10) visRain(W, H, A);
    else if (VZ.mode == 11) visSkyline(W, H, A);
    else if (VZ.mode == 12) visHex(W, H, A);
    else if (VZ.mode == 13) visHarp(W, H, A);
    else if (VZ.mode == 14) visBloom(W, H, A);
    else visHalftone(W, H, A);
    VZ.frame = VZ.frame + 1;
    local show = (F.t - STG.descT < 5.0) || Visualiser.data.hover || S.quiet > 60;    // lower third: 5 s after a load, on hover, idle
    VZ.descA = VZ.descA + ((show ? 1.0 : 0.0) - VZ.descA) * 0.15;
    VZ.buildMs = 0.9 * VZ.buildMs + 0.1 * (Engine.getUptime() - t0) * 1000.0;
}

inline function visPaint(g, W, H)
{
    local i = 0;
    g.fillAll(VIS_GROUND);
    for (i = 0; i < VDN[0]; i++)
    {
        local t = DL_T[i];
        if (t == 0)
        {
            g.setColour(DL_C[i]);
            g.fillPath(VPATH[DL_P[i]], false);
        }
        else if (t == 1)
        {
            g.setColour(DL_C[i]);
            g.drawPath(VPATH[DL_P[i]], false, DL_W[i]);
        }
        else if (t == 2)
        {
            local r = DL_R[i];
            g.setGradientFill([DL_C[i], DL_X[i], DL_Y[i], Colours.withAlpha(DL_C[i], 0.0), DL_X[i] + r, DL_Y[i], true]);
            g.fillEllipse([DL_X[i] - r, DL_Y[i] - r, 2.0 * r, 2.0 * r]);
        }
        else if (t == 3)
        {
            g.setColour(DL_C[i]);
            g.setFont(VIS_MONO, DL_P[i]);
            g.drawFittedText(DL_S[i], [DL_X[i], DL_Y[i], DL_W[i], DL_R[i]], "centredTop", 6, 1.0);
        }
        else if (t == 8)
        {
            g.setColour(DL_C[i]);
            g.setFont(VIS_MONO, DL_P[i]);
            g.drawAlignedText(DL_S[i], [DL_X[i], DL_Y[i], DL_W[i], DL_R[i]], "left");
        }
        else if (t == 7)
        {
            g.setColour(DL_C[i]);
            g.drawPath(BLOOM_PV[DL_P[i]], false, DL_W[i]);
        }
        else if (t == 9)
        {
            g.setColour(DL_C[i]);
            g.fillPath(BLOOM_PV[DL_P[i]], false);
        }
        else if (t == 4)
        {
            g.setColour(DL_C[i]);
            g.fillRect([DL_X[i], DL_Y[i], DL_W[i], DL_R[i]]);
        }
        else if (t == 5)
        {
            g.setGradientFill([Colours.withAlpha(DL_C[i], 0.0), DL_X[i], 0, DL_C[i], DL_X[i] + DL_W[i], 0, false]);
            g.fillRect([DL_X[i], DL_Y[i], DL_W[i], DL_R[i]]);
        }
        else
        {
            g.setGradientFill([DL_C[i], 0, DL_Y[i], DL_W[i], 0, DL_Y[i] + DL_R[i], false]);
            g.fillRect([0, DL_Y[i], W, DL_R[i]]);
        }
    }
}

inline function visSetMode(m)
{
    VZ.mode = (m + 16) % 16;
    HRS[1] = 0;
}

// RANDOM: a new visual from the pool (never the one showing) and a new accent
inline function visPick(pool)
{
    if (!VZ.random || pool.length == 0) return;
    local tries = 0;
    local m = pool[Math.floor(Math.random() * pool.length)];
    while (m == VZ.mode && pool.length > 1 && tries < 8)
    {
        m = pool[Math.floor(Math.random() * pool.length)];
        tries = tries + 1;
    }
    visSetMode(m);
    VZ.acc = VIS_ACCENTS[Math.floor(Math.random() * VIS_ACCENTS.length)];
}

inline function visPoolForPreset(p)
{
    return isDefined(VIS_POOL[p.cat]) ? VIS_POOL[p.cat] : VIS_POOL.archive;
}

inline function visPoolForKit(kit)
{
    local tg = kit.tags;
    if (tg.indexOf("dubstep") >= 0 || tg.indexOf("riddim") >= 0 || tg.indexOf("dnb") >= 0) return VIS_KIT_BASS;
    if (tg.indexOf("song-starter") >= 0 || tg.indexOf("dark") >= 0) return VIS_KIT_DARK;
    if (tg.indexOf("house") >= 0 || tg.indexOf("garage") >= 0 || tg.indexOf("uk-garage") >= 0 || tg.indexOf("future-bass") >= 0) return VIS_KIT_CLUB;
    return VIS_POOL.archive;
}

inline function visTwoDigits(i)
{
    return (i < 10 ? "0" : "") + i;
}

// ---------------------------------------------------------------------------
// stage overlay (docs/33 3): corner brackets, visual browser top-left, readouts and MAC KEYS
// top-right, the sound's name / description / tags bottom-left
// ---------------------------------------------------------------------------
const var VIS_HITS = [["vprev", 12, 10, 22, 22], ["vnext", 210, 10, 22, 22], ["vacc", 234, 10, 18, 22], ["vrand", 256, 10, 64, 22]];
inline function visHit(x, y)
{
    local i = 0;
    for (i = 0; i < VIS_HITS.length; i++)
    {
        local r = VIS_HITS[i];
        if (x >= r[1] && x < r[1] + r[3] && y >= r[2] && y < r[2] + r[4]) return r[0];
    }
    return "";
}

inline function visChip(g, r, text, on, hot)
{
    g.setColour(on ? 0xFF1E14E6 : 0xFF0B0B0E);
    g.fillRoundedRectangle(r, 3.0);
    g.setColour(hot ? VIS_WHITE : (on ? 0xFF6E78FF : 0xFF2A2A31));
    g.drawRoundedRectangle([r[0] + 0.5, r[1] + 0.5, r[2] - 1, r[3] - 1], 3.0, 1.0);
    g.setColour(on || hot ? VIS_WHITE : 0xFF8A8A8A);
    g.setFontWithSpacing(VIS_MONO, 9, 0.18);
    g.drawAlignedText(text, r, "centred");
}

inline function visOverlay(g, W, H)
{
    local hv = Visualiser.data.vhover;
    local bl = 16;
    local m = 6;
    // corner brackets on the live area
    g.setColour(VIS_WHITE);
    g.fillRect([m, m, bl, 1.5]);
    g.fillRect([m, m, 1.5, bl]);
    g.fillRect([W - m - bl, m, bl, 1.5]);
    g.fillRect([W - m - 1.5, m, 1.5, bl]);
    g.fillRect([m, H - m - 1.5, bl, 1.5]);
    g.fillRect([m, H - m - bl, 1.5, bl]);
    g.fillRect([W - m - bl, H - m - 1.5, bl, 1.5]);
    g.fillRect([W - m - 1.5, H - m - bl, 1.5, bl]);
    // visual browser: < 01 PARTICLE FIELD >  accent  RANDOM
    visChip(g, [12, 10, 22, 22], "<", false, hv == "vprev");
    g.setColour(0xFF8A8A8A);
    g.setFontWithSpacing(VIS_MONO, 10, 0.16);
    g.drawAlignedText(visTwoDigits(VZ.mode + 1), [40, 10, 24, 22], "left");
    g.setColour(VIS_WHITE);
    g.setFontWithSpacing(VIS_SANS, 11, 0.2);
    g.drawFittedText(VIS_NAMES[VZ.mode], [64, 10, 144, 22], "left", 1, 0.8);
    visChip(g, [210, 10, 22, 22], ">", false, hv == "vnext");
    g.setColour(VZ.acc);
    g.fillEllipse([238, 16, 10, 10]);
    if (hv == "vacc") { g.setColour(VIS_WHITE); g.drawEllipse([236, 14, 14, 14], 1.0); }
    visChip(g, [256, 10, 64, 22], "RANDOM", VZ.random, hv == "vrand");
    // MAC KEYS (a real control: who owns the computer keyboard) and the readouts under it
    visChip(g, [600, 10, 112, 22], S.macKeys ? "MAC KEYS: PREVIEW" : "MAC KEYS: OFF", S.macKeys, Visualiser.data.hoverMac);
    local kn = MG.mode > 0 ? VIS_NOTE[MG.key] + " " + MELODY_SCALE_NAMES[MG.scale].toUpperCase() : "-";
    local rd = "BPM " + Engine.doubleToString(Engine.getHostBpm(), 1) + "   KEY " + kn + "   CHORD " + visChordName(VPCS);
    g.setColour(0xFF8A8A8A);
    g.setFontWithSpacing(VIS_MONO, 9, 0.16);
    g.drawAlignedText(rd, [W - 470, 36, 400, 14], "right");
    g.setColour(Globals.hostRun == true ? VZ.acc : 0xFF2A2A31);
    g.drawAlignedText("LIVE", [W - 66, 36, 54, 14], "right");
    if (S.macKeys)
    {
        g.setColour(0xFF8A8A8A);
        g.drawAlignedText("PREVIEW ONLY, LIVE DOES NOT RECORD THESE   " + qwertyRange() + "  VEL " + S.macVel + "   [ ]  1-5", [14, 36, 420, 14], "left");
    }
    // lower third: the sound (or kit), its description and tags
    local p = FACTORY_BANK[S.cur];
    local lkit = LOOP_KITS[S.kit];
    if (VZ.descA > 0.02)
    {
        g.setColour(Colours.withAlpha(VIS_WHITE, VZ.descA));
        g.setFontWithSpacing(VIS_SANS, 18, 0.08);
        g.drawAlignedText((S.mode == 1 ? lkit.name : p.name).toUpperCase(), [16, H - 66, 560, 22], "left");
        g.setColour(Colours.withAlpha(0xFFB9B9C0, VZ.descA));
        g.setFont("Helvetica", 11);
        g.drawAlignedText(S.mode == 1 ? (lkit.name + " loop kit: 16 original loops at " + lkit.bpm + " BPM in " + lkit.key + ".") : p.desc, [16, H - 42, 600, 14], "left");
        g.setColour(Colours.withAlpha(0xFF8A8A8A, VZ.descA));
        g.setFontWithSpacing(VIS_MONO, 9, 0.2);
        g.drawAlignedText(S.mode == 1 ? "KEYS C3  /  BASS E3  /  PLUCK G#3  /  AIR C4" : p.tags.join("  /  ").toUpperCase(), [16, H - 26, 600, 12], "left");
    }
    if (!VZ.live && S.quiet > 60 && S.lastNote < 0)
    {
        g.setColour(0xFF8A8A8A);
        g.setFontWithSpacing(VIS_MONO, 9, 0.24);
        g.drawAlignedText(S.mode == 1 ? "STANDBY  /  PLAY A LANE KEY  /  LATCH HOLDS A LOOP" : "STANDBY  /  PLAY A KEY  /  PRESS PREVIEW",
                          [0, H * 0.5 + 54, W, 14], "centred");
    }
}

// self-test: every visual builds frames on a live-looking signal; returns "01:1.2 02:..." ms per frame,
// or "" plus a printed reason when a frame overflows the display list or the path pool
inline function visSelfTest()
{
    local out = "";
    local i = 0;
    local k = 0;
    local vm = 0;
    local was = [VZ.mode, VZ.acc, F.lvl, F.kick];
    for (i = 0; i < NPT; i++) SY[i] = clamp01(0.25 + 0.6 * Math.exp(-i / 18.0) + 0.3 * Math.sin(i * 0.4) * Math.sin(i * 0.4));
    HELD[57] = 100;
    HELD[60] = 100;
    HELD[64] = 100;
    VZ.mel = 76;
    for (vm = 0; vm < 16; vm++)
    {
        visSetMode(vm);
        VZ.ovf = false;
        Console.print("RF selftest visual " + visTwoDigits(vm + 1) + " x5 frames:");
        Console.startBenchmark();                             // wall clock (getUptime follows audio time)
        for (k = 0; k < 5; k++)
        {
            F.t = F.t + 0.033;
            F.dt = 0.033;
            F.lvl = 0.6;
            F.kick = k == 0 ? 1.0 : F.kick * 0.6;
            if (k == 2) VZ.noteSeq = VZ.noteSeq + 1;
            visBuild(VIS_W, VIS_H);
        }
        Console.stopBenchmark();
        out = out + visTwoDigits(vm + 1) + ":" + VDN[0] + "/" + VDN[1] + " ";
        if (VZ.ovf || VDN[0] == 0) { Console.print("RF selftest visual " + (vm + 1) + " overflow or empty: " + VDN[0] + " cmds " + VDN[1] + " paths"); return ""; }
    }
    HELD[57] = 0;
    HELD[60] = 0;
    HELD[64] = 0;
    for (i = 0; i < NPT; i++) SY[i] = 0.0;
    VZ.mode = was[0];
    VZ.acc = was[1];
    F.lvl = was[2];
    F.kick = was[3];
    return out;
}
