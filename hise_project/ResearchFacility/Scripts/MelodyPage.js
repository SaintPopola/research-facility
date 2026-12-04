/* ============================================================================
   Sweet Melody - MELODY page (docs/32 section 3), included by Interface.js

   GUIDE  the piano shows the notes of the chords you pick: root, chord tones,
          scale tones, outside notes and a ghost of the next chord. KEY MODE
          GUIDE only colours; SCALE / CHORD also move what you play to the
          nearest scale / chord note (KeyShift.js, audio thread). The chord
          follows the host bar, or a click, or a trigger key.
   CREATE the plug-in writes a melody (MelodyGen.js, a port of
          scripts/melody_gen.py), plays it through the current sound on the
          "Melody Player" MidiPlayer (after KeyShift, so never snapped or
          shifted) and hands it to Live as a .mid file (DRAG MIDI).

   State lives in MG (Interface.js); the hidden MelodyKey label saves it with
   the Set as numbers. A generated melody is rebuilt from its settings and seed.
   ============================================================================ */

const var MEL_NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const var MEL_VARS = ["TRIAD", "7TH", "SUS2", "SUS4", "ADD9"];
const var MEL_VAR_SUF = ["", "7", "sus2", "sus4", "add9"];
const var MEL_MODES = ["OFF", "GUIDE", "SCALE", "CHORD"];
const var MEL_ADV = ["BAR", "HALF", "HAND"];
const var MEL_TRIG = [-1, 24, 36, 48];                 // trigger zone lowest note (HISE names: C3 = 60)
const var MEL_TRIG_SLOT = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6, 7];   // same table as KeyShift.js
const var MEL_RANGE = ["LOW", "MID", "HIGH"];
const var MEL_BARS = [2, 4, 8];
const var MEL_BIT = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];   // HiseScript "<<" refuses doubles
const var MEL_ROLE_NAMES = ["HOOK / LEAD", "ARP", "BASSLINE", "COUNTER", "CHORDS"];
const var MelPlayer = Synth.getMidiPlayer("Melody Player");
MelPlayer.setUseTimestampInTicks(true);

// every GUIDE preset: [genre index, progression index], in MelodyBank order
const var MEL_PRESETS = [];
for (mgi = 0; mgi < MELODY_GENRES.length; mgi++)
    for (mgj = 0; mgj < MELODY_DATA.genres[MELODY_GENRES[mgi]].progressions.length; mgj++)
        MEL_PRESETS.push([mgi, mgj]);

// ---------------------------------------------------------------------------
// music theory for GUIDE: chords stacked in the 7-note parent of the scale
// ---------------------------------------------------------------------------
inline function melHarm()
{
    local nm = MELODY_SCALES[MG.scale];
    return MELODY_DATA.scales[isDefined(MG_HARMONY[nm]) ? MG_HARMONY[nm] : nm];
}

inline function melChordPcs(d, v)
{
    local harm = melHarm();
    local steps = [0, 2, 4];
    if (v == 1) steps = [0, 2, 4, 6];
    if (v == 2) steps = [0, 1, 4];
    if (v == 3) steps = [0, 3, 4];
    if (v == 4) steps = [0, 2, 4, 1];
    local out = [];
    local k = 0;
    for (k = 0; k < steps.length; k++)
    {
        local hj = mgMod(d + steps[k], harm.length);
        out.push(mgMod(MG.key + harm[hj], 12));
    }
    return out;
}

// degree d (0..6) with colour v (MEL_VARS) -> {pcs, name ("Am7"), roman ("i7"), notes ("A C E G"),
// mask (bit per pitch class), voicing (from C2 up, for PLAY CHORD)}
inline function melChordInfo(d, v)
{
    local pcs = melChordPcs(d, v);
    local r = pcs[0];
    local third = mgMod(pcs[1] - r, 12);
    local fifth = mgMod(pcs[2] - r, 12);
    local q = "";
    if (v == 0 || v == 1 || v == 4)
    {
        if (third == 3) q = fifth == 6 ? "dim" : "m";
        else if (fifth == 8) q = "aug";
    }
    local name = MEL_NOTE[r];
    if (v == 2 || v == 3) name = name + MEL_VAR_SUF[v] + (fifth == 7 ? "" : (fifth == 6 ? "b5" : "#5"));
    else if (v == 1)
    {
        local sev = mgMod(pcs[3] - r, 12);
        if (q == "") name = name + (sev == 11 ? "maj7" : "7");
        else if (q == "m") name = name + (sev == 11 ? "mMaj7" : "m7");
        else if (q == "dim") name = name + (sev == 9 ? "dim7" : "m7b5");
        else name = name + (sev == 11 ? "maj7#5" : "7#5");
    }
    else if (v == 4) name = name + q + "add9";
    else name = name + q;
    local rom = MG_ROMAN[d];
    if (third == 4 || v == 2 || v == 3) rom = rom.toUpperCase();
    if (q == "dim") rom = rom + "o";
    if (q == "aug") rom = rom + "+";
    rom = rom + MEL_VAR_SUF[v];
    local notes = "";
    local mask = 0;
    local voi = [];
    local k = 0;
    for (k = 0; k < pcs.length; k++)
    {
        notes = notes + (k > 0 ? " " : "") + MEL_NOTE[pcs[k]];
        mask = mask | MEL_BIT[pcs[k]];
        local up = mgMod(pcs[k] - r, 12);
        if (v == 4 && k == 3) up = up + 12;               // the 9th sits above the triad
        voi.push(48 + r + up);
    }
    return {"pcs": pcs, "name": name, "roman": rom, "notes": notes, "mask": mask, "voicing": voi};
}

inline function melScaleMask()
{
    local sc = MELODY_DATA.scales[MELODY_SCALES[MG.scale]];
    local mask = 0;
    local k = 0;
    for (k = 0; k < sc.length; k++) mask = mask | MEL_BIT[mgMod(MG.key + sc[k], 12)];
    return mask;
}

// rebuild chord info, hand the progression to KeyShift and recolour the piano
inline function melPublish()
{
    local i = 0;
    local k = 0;
    if (!isDefined(Globals.mgChord)) return;
    MG.info = [];
    for (i = 0; i < 8; i++) MG.info.push(melChordInfo(MG.deg[i], MG.vars[i]));
    MG.scaleMask = melScaleMask();
    if (MG.cur >= MG.n) MG.cur = 0;
    if (MG.sel >= MG.n) MG.sel = MG.n - 1;
    Globals.mgScale = MG.scaleMask;
    for (i = 0; i < 8; i++)
    {
        Globals.mgChord[i] = MG.info[i].mask;
        for (k = 0; k < 4; k++) Globals.mgVoicing[i * 4 + k] = k < MG.info[i].voicing.length ? MG.info[i].voicing[k] : -1;
    }
    Globals.mgAdv = MG.adv;
    Globals.mgTrig = MEL_TRIG[MG.trig];
    Globals.mgPlayChord = MG.playChord;
    Globals.mgCur = MG.cur;
    Globals.mgN = MG.n;
    Globals.mgMode = MG.mode;
    refreshKeyTints();
}

// key colour while a KEY MODE is on (Interface keyTint)
inline function guideTint(n)
{
    local pc = n % 12;
    local tz = MEL_TRIG[MG.trig];
    if (tz >= 0 && n >= tz && n <= tz + 12)
    {
        local sl = MEL_TRIG_SLOT[n - tz];
        if (sl < 0 || sl >= MG.n) return 0x66000000;
        return Colours.withAlpha(sl == MG.cur ? T.lampGreenGlow : LENS_BLUE, sl == MG.cur ? 0.85 : 0.45);
    }
    local cur = MG.info[MG.cur];
    if (cur.pcs[0] == pc) return 0xFF1E14E6;                                    // docs/33: root = heaven bar
    if (cur.pcs.indexOf(pc) >= 0) return 0xFF6E78FF;                            // chord tone = signal bar
    if (MG.ghost && MG.n > 1 && MG.info[(MG.cur + 1) % MG.n].pcs.indexOf(pc) >= 0) return 0xFF7FE7FF;   // next chord = ice
    if ((MG.scaleMask & MEL_BIT[pc]) != 0) return 0x00000000;
    return MG.mode >= 2 ? 0x8C000000 : 0x59000000;
}

inline function melLoadPreset(pi)
{
    local pr = MEL_PRESETS[mgMod(pi, MEL_PRESETS.length)];
    local gn = MELODY_GENRES[pr[0]];
    local gd = MELODY_DATA.genres[gn];
    local prog = gd.progressions[pr[1]];
    local i = 0;
    MG.preset = mgMod(pi, MEL_PRESETS.length);
    MG.scale = MELODY_SCALES.indexOf(gd.scale);
    MG.n = Math.min(8, prog.length);
    for (i = 0; i < MG.n; i++)
    {
        local pd = mgParseDegree(prog[i]);
        MG.deg[i] = Math.max(0, pd[0]);
        MG.vars[i] = pd[1] ? 1 : 0;
    }
    MG.sel = 0;
    MG.cur = 0;
    melPublish();
}

inline function melPresetText()
{
    local pr = MEL_PRESETS[MG.preset];
    local gn = MELODY_GENRES[pr[0]];
    return gn.replace("_", " ").toUpperCase() + "  " + (pr[1] + 1) + "/" + MELODY_DATA.genres[gn].progressions.length;
}

// ---------------------------------------------------------------------------
// CREATE
// ---------------------------------------------------------------------------
inline function melOpts()
{
    local o = {"genre": MELODY_GENRES[MG.cGenre], "role": MELODY_ROLES[MG.role], "scale": MELODY_SCALES[MG.scale],
               "key": MG.key, "bars": MEL_BARS[MG.bars], "density": MG.density, "complexity": MG.complexity,
               "seed": MG.seed, "octave": MG.range - 1};
    if (MG.mood > 0) o.mood = MELODY_MOODS[MG.mood - 1];
    if (MG.swing >= 0) o.swing = MG.swing;
    if (MG.useGuide)
    {
        local pg = [];
        local i = 0;
        for (i = 0; i < MG.n; i++) pg.push(MG_ROMAN[MG.deg[i]] + (MG.vars[i] == 1 ? "7" : ""));   // sus / add9 reach CREATE as triads
        o.prog = pg;
    }
    return o;
}

inline function melNotes()
{
    // the melody as it plays: the generated notes moved by OCT -/+
    local out = [];
    local i = 0;
    for (i = 0; i < MG.base.length; i++)
    {
        local nt = MG.base[i];
        out.push([nt[0], nt[1], Math.range(nt[2] + 12 * MG.oct, 0, 127), nt[3]]);
    }
    return out;
}

inline function melLoadPlayer()
{
    local notes = melNotes();
    local list = [];
    local i = 0;
    MelPlayer.clearAllSequences();
    MelPlayer.create(4, 4, MG.baseBars);
    for (i = 0; i < notes.length; i++)
    {
        local t = mgTicks(notes[i]);
        local on = Engine.createMessageHolder();
        on.setType(1);
        on.setChannel(1);
        on.setNoteNumber(t[2]);
        on.setVelocity(t[3]);
        on.setTimestamp(t[0]);
        list.push(on);
        local off = Engine.createMessageHolder();
        off.setType(2);
        off.setChannel(1);
        off.setNoteNumber(t[2]);
        off.setVelocity(0);
        off.setTimestamp(Math.min(t[0] + Math.max(1, t[1]), MG.baseBars * 3840 - 1));
        list.push(off);
    }
    MelPlayer.flushMessageList(list);
}

inline function melSetPlaying(on)
{
    if (on && MG.base.length == 0) return;
    MG.playing = on;
    if (on)
    {
        MelPlayer.setPlaybackPosition(0.0);
        MelPlayer.play(0);
    }
    else MelPlayer.stop(0);
}

inline function melSummary()
{
    local gn = MELODY_GENRES[MG.cGenre].replace("_", " ");
    return MEL_NOTE[MG.key] + " " + MELODY_SCALE_NAMES[MG.scale] + ", " + gn + " " + MEL_ROLE_NAMES[MG.role].toLowerCase() +
           ", " + MG.baseBars + " bars, " + MG.base.length + " notes, seed " + MG.seed + ".";
}

// what: 0 = GENERATE (new seed unless the settings just changed), 1 = VARIATION, 2 = rebuild (load / OCT)
inline function melGenerate(what)
{
    local old = MG.base;
    local oldBars = MG.baseBars;
    if (what <= 1 && old.length > 0) MG.seed = 1 + Math.floor(Math.random() * 99999);
    local res = mgGenerate(melOpts());
    local nw = res.notes;
    local out = nw;
    local i = 0;
    local half = res.bars * 2.0;
    if (what == 1 && old.length > 0 && oldBars == res.bars)
    {
        // VARIATION keeps the first half (the call) and writes a new answer
        out = [];
        for (i = 0; i < old.length; i++) if (old[i][0] < half) out.push(old[i]);
        for (i = 0; i < nw.length; i++) if (nw[i][0] >= half) out.push(nw[i]);
    }
    else if (what == 0 && old.length > 0 && oldBars == res.bars && (MG.lockR || MG.lockN))
    {
        out = [];
        if (MG.lockR && MG.lockN) out = old;
        else if (MG.lockR)
            for (i = 0; i < old.length; i++) out.push([old[i][0], old[i][1], nw[i % nw.length][2], old[i][3]]);   // old timing, new notes
        else
            for (i = 0; i < nw.length; i++) out.push([nw[i][0], nw[i][1], old[i % old.length][2], nw[i][3]]);   // new timing, old notes
    }
    MG.base = out;
    MG.baseBars = res.bars;
    MG.prog = res.prog;
    MG.msg = melSummary() + " Drag MIDI into a Live clip slot to keep it.";
    melLoadPlayer();
    melSave();
}

// .mid in AppData/Melodies; saveAsMidiFile adds a track to an existing file, so it is replaced
inline function melMidiFile()
{
    local dir = FileSystem.getFolder(FileSystem.AppData).createDirectory("Melodies");
    local nm = MELODY_GENRES[MG.cGenre] + "_" + MELODY_ROLES[MG.role] + "_" + MEL_NOTE[MG.key].replace("#", "s") +
               (MELODY_SCALES[MG.scale].indexOf("minor") >= 0 || MELODY_SCALES[MG.scale] == "phrygian" || MELODY_SCALES[MG.scale] == "dorian" ? "m" : "") +
               "_" + MG.seed + (MG.oct != 0 ? "_o" + MG.oct : "") + ".mid";
    local f = dir.getChildFile(nm);
    if (f.isFile()) f.deleteFileOrDirectory();
    if (!MelPlayer.saveAsMidiFile(f, 0)) return 0;
    return f;
}

// ---------------------------------------------------------------------------
// saved state: numbers in a hidden label (sessions and Live device presets)
// ---------------------------------------------------------------------------
const var MelodyKey = Content.addLabel("MelodyKey", 0, 0);
Content.setPropertiesFromJSON("MelodyKey", {"saveInPreset": true, "visible": false, "width": 1, "height": 1, "editable": false, "text": ""});

inline function melSave()
{
    local a = [1, MG.key, MG.scale, MG.n, MG.sel, MG.mode, MG.adv, MG.trig, MG.playChord ? 1 : 0, MG.preset, MG.tab,
               MG.cGenre, MG.mood, MG.role, Math.round(MG.density * 1000), MG.range, MG.bars, Math.round(MG.complexity * 1000),
               MG.swing < 0 ? -1 : Math.round(MG.swing * 1000), MG.useGuide ? 1 : 0, MG.seed, MG.lockR ? 1 : 0, MG.lockN ? 1 : 0,
               MG.oct, MG.base.length > 0 ? 1 : 0];
    local i = 0;
    for (i = 0; i < 8; i++) a.push(MG.deg[i]);
    for (i = 0; i < 8; i++) a.push(MG.vars[i]);
    MelodyKey.setValue(a.join(","));
}

inline function onMelodyKey(component, value)
{
    local s = "" + value;
    if (s == "" || s == "0") return;
    local p = s.split(",");
    if (p.length < 41 || parseInt(p[0]) != 1) return;
    local i = 0;
    MG.key = parseInt(p[1]); MG.scale = parseInt(p[2]); MG.n = parseInt(p[3]); MG.sel = parseInt(p[4]);
    MG.mode = parseInt(p[5]); MG.adv = parseInt(p[6]); MG.trig = parseInt(p[7]); MG.playChord = parseInt(p[8]) == 1;
    MG.preset = parseInt(p[9]); MG.tab = parseInt(p[10]); MG.cGenre = parseInt(p[11]); MG.mood = parseInt(p[12]);
    MG.role = parseInt(p[13]); MG.density = parseInt(p[14]) / 1000.0; MG.range = parseInt(p[15]); MG.bars = parseInt(p[16]);
    MG.complexity = parseInt(p[17]) / 1000.0; MG.swing = parseInt(p[18]) < 0 ? -1 : parseInt(p[18]) / 1000.0;
    MG.useGuide = parseInt(p[19]) == 1; MG.seed = parseInt(p[20]); MG.lockR = parseInt(p[21]) == 1; MG.lockN = parseInt(p[22]) == 1;
    MG.oct = parseInt(p[23]);
    for (i = 0; i < 8; i++) MG.deg[i] = parseInt(p[25 + i]);
    for (i = 0; i < 8; i++) MG.vars[i] = parseInt(p[33 + i]);
    MG.base = [];
    if (parseInt(p[24]) == 1) melGenerate(2);         // the same settings and seed write the same melody
    melPublish();
    MelodyPage.repaint();
}
MelodyKey.setControlCallback(onMelodyKey);

// ---------------------------------------------------------------------------
// page: 3 rack units like MOD (720 x 532)
// ---------------------------------------------------------------------------
const var MelodyPage = Content.addPanel("MelodyPage", LAYOUT.page[0], LAYOUT.page[1]);
Content.setPropertiesFromJSON("MelodyPage", {"width": 720, "height": 532, "allowCallbacks": "Clicks, Hover & Dragging", "visible": false});
MelodyPage.data.hover = "";
MelodyPage.data.slide = "";
MelodyPage.data.dragged = false;
MelodyPage.data.downOn = "";

inline function melShow(on)
{
    MelodyPage.showControl(on);
    if (on) MelodyPage.repaint();
}

// hit rects per tab: [id, x, y, w, h]
const var MEL_HITS_TOP = [["tab0", 24, 34, 84, 28], ["tab1", 114, 34, 84, 28], ["key", 220, 34, 112, 28], ["scale", 338, 34, 186, 28],
                          ["mode0", 540, 34, 40, 28], ["mode1", 582, 34, 40, 28], ["mode2", 624, 34, 40, 28], ["mode3", 666, 34, 40, 28]];
const var MEL_HITS_GUIDE = [["slots", 24, 262, 112, 26], ["preset", 144, 262, 250, 26], ["clear", 402, 262, 70, 26],
                            ["adv0", 480, 262, 70, 26], ["adv1", 554, 262, 70, 26], ["adv2", 628, 262, 70, 26],
                            ["trig", 448, 360, 196, 26], ["pchord", 652, 358, 30, 30]];
const var MEL_HITS_CREATE = [["cgenre", 24, 140, 236, 26], ["mood", 24, 172, 236, 26], ["role", 24, 204, 236, 26],
                             ["bars", 24, 236, 116, 26], ["range", 144, 236, 116, 26],
                             ["s_density", 274, 140, 180, 26], ["s_complexity", 274, 172, 180, 26], ["s_swing", 274, 204, 180, 26],
                             ["dice", 380, 236, 74, 26], ["useguide", 274, 268, 180, 26],
                             ["gen", 24, 352, 124, 44], ["play", 154, 352, 96, 44], ["var", 256, 352, 104, 44],
                             ["lockr", 366, 352, 108, 44], ["lockn", 480, 352, 108, 44], ["octd", 594, 352, 50, 44], ["octu", 650, 352, 50, 44],
                             ["drag", 24, 412, 196, 50], ["save", 226, 412, 96, 50]];

inline function melHitIn(list, x, y)
{
    local i = 0;
    for (i = 0; i < list.length; i++)
    {
        local r = list[i];
        if (x >= r[1] && x < r[1] + r[3] && y >= r[2] && y < r[2] + r[4]) return r[0];
    }
    return "";
}

inline function melHit(x, y)
{
    local h = melHitIn(MEL_HITS_TOP, x, y);
    if (h != "") return h;
    local i = 0;
    if (MG.tab == 0)
    {
        for (i = 0; i < 8; i++)
            if (x >= 24 + i * 84 && x < 24 + i * 84 + 80 && y >= 146 && y < 246) return "slot" + i;
        for (i = 0; i < 7; i++)
            if (x >= 24 + i * 58 && x < 24 + i * 58 + 54 && y >= 360 && y < 390) return "deg" + i;
        for (i = 0; i < 5; i++)
            if (x >= 24 + i * 82 && x < 24 + i * 82 + 76 && y >= 398 && y < 424) return "var" + i;
        return melHitIn(MEL_HITS_GUIDE, x, y);
    }
    return melHitIn(MEL_HITS_CREATE, x, y);
}

inline function melRect(list, id)
{
    local i = 0;
    for (i = 0; i < list.length; i++) if (list[i][0] == id) return [list[i][1], list[i][2], list[i][3], list[i][4]];
    return [0, 0, 1, 1];
}

inline function melSlider(g, r, label, v, txt, hot)
{
    g.setColour(0xFF0B0B0C);
    g.fillRoundedRectangle(r, 3.0);
    g.setColour(Colours.withAlpha(T.lampAmber, hot ? 0.75 : 0.55));
    g.fillRoundedRectangle([r[0] + 2, r[1] + 2, Math.max(2, (r[2] - 4) * v), r[3] - 4], 2.0);
    g.setColour(T.txt);
    g.setFontWithSpacing(T.BOLD, 9, 0.1);
    g.drawAlignedText(label, [r[0] + 8, r[1], r[2] - 16, r[3]], "left");
    g.drawAlignedText(txt, [r[0] + 8, r[1], r[2] - 16, r[3]], "right");
}

MelodyPage.setPaintRoutine(function(g)
{
    var hv = this.data.hover;
    var i = 0;
    drawPlate(g, 0, 124, 1);
    drawPlate(g, 124, 330, 0);
    drawPlate(g, 330, 532, 0);
    drawHandle(g, 2, 157, 307);
    drawHandle(g, 704, 157, 307);
    drawHandle(g, 2, 357, 507);
    drawHandle(g, 704, 357, 507);

    // top unit: tabs, key, scale, KEY MODE
    g.setColour(T.txt);
    g.setFontWithSpacing(T.SUB, 11, 0.12);
    g.drawAlignedText("MELODY", [24, 12, 200, 14], "left");
    g.drawAlignedText("KEY MODE", [540, 12, 166, 14], "left");
    drawLitKey(g, [24, 34, 84, 28], "GUIDE", MG.tab == 0, hv == "tab0", T.lampAmber);
    drawLitKey(g, [114, 34, 84, 28], "CREATE", MG.tab == 1, hv == "tab1", T.lampAmber);
    drawStepper(g, [220, 34, 112, 28], "KEY  " + MEL_NOTE[MG.key], hv == "key");
    drawStepper(g, [338, 34, 186, 28], MELODY_SCALE_NAMES[MG.scale].toUpperCase(), hv == "scale");
    for (i = 0; i < 4; i++)
        drawLitKey(g, [540 + i * 42, 34, 40, 28], MEL_MODES[i], MG.mode == i, hv == "mode" + i, i == 0 ? T.cardDim : (i == 1 ? T.lampAmber : LENS_BLUE));
    var help = MG.tab == 0
        ? "Pick chords; with KEY MODE on the piano lights them: red root, amber chord tones, plain scale tones, dark outside notes, blue = next chord. SCALE and CHORD also move what you play onto those notes."
        : "Set genre, mood and role, press GENERATE, PLAY to hear it on this sound, then drag DRAG MIDI onto a Live clip slot to record it. Live never records notes the plug-in plays itself.";
    drawScribble(g, [24, 70, 682, 44], help);

    if (MG.tab == 0)
    {
        // PROGRESSION: up to 8 chord cards; the lit lamp is the chord sounding now
        g.setColour(T.txt);
        g.setFontWithSpacing(T.SUB, 11, 0.12);
        g.drawAlignedText("PROGRESSION", [24, 130, 300, 12], "left");
        for (i = 0; i < 8; i++)
        {
            var cx = 24 + i * 84;
            var used = i < MG.n;
            if (used)
            {
                var inf = MG.info[i];
                g.setGradientFill([i == MG.sel ? 0xFFF0E8D2 : T.cardHi, 0, 146, T.card, 0, 246, false]);
                g.fillRoundedRectangle([cx, 146, 80, 100], 3.0);
                g.setColour(i == MG.sel ? T.lampAmber : 0x80000000);
                g.drawRoundedRectangle([cx + 0.5, 146.5, 79, 99], 3.0, i == MG.sel ? 2.0 : 1.0);
                drawLamp(g, cx + 6, 152, 10, i == MG.cur && MG.mode > 0, T.lampGreen, T.lampGreenGlow);
                g.setColour(T.cardDim);
                g.setFont(T.TYPE, 10);
                g.drawAlignedText("" + (i + 1), [cx, 150, 74, 12], "right");
                g.setColour(T.cardInk);
                g.setFont(T.TYPEB, 20);
                g.drawAlignedText(inf.roman, [cx, 166, 80, 26], "centred");
                g.setFont(T.TYPEB, 13);
                g.drawFittedText(inf.name, [cx + 3, 196, 74, 16], "centred", 1, 0.7);
                g.setColour(T.cardDim);
                g.setFont(T.TYPE, 10);
                g.drawFittedText(inf.notes, [cx + 3, 216, 74, 22], "centred", 2, 0.7);
            }
            else
            {
                g.setColour(0x40000000);
                g.fillRoundedRectangle([cx, 146, 80, 100], 3.0);
                g.setColour(hv == "slot" + i ? T.txt : T.faint);
                g.drawRoundedRectangle([cx + 0.5, 146.5, 79, 99], 3.0, 1.0);
                g.setFontWithSpacing(T.BOLD, 18, 0.0);
                g.drawAlignedText("+", [cx, 146, 80, 100], "centred");
            }
        }
        drawStepper(g, [24, 262, 112, 26], "SLOTS  " + MG.n, hv == "slots");
        drawStepper(g, [144, 262, 250, 26], melPresetText(), hv == "preset");
        drawLitKey(g, [402, 262, 70, 26], "CLEAR", false, hv == "clear", T.lampAmber);
        for (i = 0; i < 3; i++) drawLitKey(g, [480 + i * 74, 262, 70, 26], MEL_ADV[i], MG.adv == i, hv == "adv" + i, T.lampAmber);
        g.setColour(T.dim);
        g.setFontWithSpacing(T.BOLD, 8, 0.1);
        g.drawAlignedText("CHORD CHANGES WITH THE HOST: EVERY BAR, EVERY HALF BAR, OR ONLY BY HAND", [24, 294, 680, 12], "left");

        // CHORD for the selected card: degree and colour
        g.setColour(T.txt);
        g.setFontWithSpacing(T.SUB, 11, 0.12);
        g.drawAlignedText("CHORD  " + (MG.sel + 1), [24, 340, 300, 12], "left");
        g.drawAlignedText("TRIGGER KEYS", [448, 340, 200, 12], "left");
        for (i = 0; i < 7; i++)
            drawLitKey(g, [24 + i * 58, 360, 54, 30], melChordInfo(i, 0).roman, MG.deg[MG.sel] == i, hv == "deg" + i, T.lampAmber);
        for (i = 0; i < 5; i++) drawLitKey(g, [24 + i * 82, 398, 76, 26], MEL_VARS[i], MG.vars[MG.sel] == i, hv == "var" + i, LENS_BLUE);
        var tz = MEL_TRIG[MG.trig];
        drawStepper(g, [448, 360, 196, 26], tz < 0 ? "OFF" : Engine.getMidiNoteName(tz) + " TO " + Engine.getMidiNoteName(tz + 12), hv == "trig");
        drawLitSq(g, [652, 358, 30, 30], MG.playChord, hv == "pchord", T.lampAmber);
        g.setColour(T.txt);
        g.setFontWithSpacing(T.BOLD, 8, 0.1);
        g.drawAlignedText("PLAY", [640, 392, 54, 10], "centred");
        g.drawAlignedText("CHORD", [640, 402, 54, 10], "centred");
        drawScribble(g, [24, 436, 420, 84], "Click a card to edit it and make it sound now. TRIGGER KEYS: the white keys of that octave pick cards 1 to 8 (they never sound); with PLAY CHORD lit they also play the chord. KEY MODE SCALE / CHORD changes what Live plays back too, while it stays on.");
        drawScribble(g, [452, 436, 252, 84], "Live records the keys you pressed, not the moved notes. To keep moved notes, use CREATE or turn the mode off before you record.");
    }
    else
    {
        // CREATE settings
        g.setColour(T.txt);
        g.setFontWithSpacing(T.SUB, 11, 0.12);
        g.drawAlignedText("WRITE A MELODY", [24, 124 + 4, 300, 12], "left");
        drawStepper(g, [24, 140, 236, 26], "GENRE  " + MELODY_GENRES[MG.cGenre].replace("_", " ").toUpperCase(), hv == "cgenre");
        drawStepper(g, [24, 172, 236, 26], "MOOD  " + (MG.mood == 0 ? "ANY" : MELODY_MOODS[MG.mood - 1].toUpperCase()), hv == "mood");
        drawStepper(g, [24, 204, 236, 26], "ROLE  " + MEL_ROLE_NAMES[MG.role], hv == "role");
        drawStepper(g, [24, 236, 116, 26], MEL_BARS[MG.bars] + " BARS", hv == "bars");
        drawStepper(g, [144, 236, 116, 26], MEL_RANGE[MG.range], hv == "range");
        melSlider(g, [274, 140, 180, 26], "DENSITY", MG.density, Math.round(MG.density * 100) + "%", hv == "s_density");
        melSlider(g, [274, 172, 180, 26], "COMPLEXITY", MG.complexity, Math.round(MG.complexity * 100) + "%", hv == "s_complexity");
        var sw = MG.swing < 0 ? MELODY_DATA.genres[MELODY_GENRES[MG.cGenre]].swing : MG.swing;
        melSlider(g, [274, 204, 180, 26], "SWING", sw / 0.6, MG.swing < 0 ? "GENRE" : Math.round(sw * 100) + "%", hv == "s_swing");
        drawMiniLed(g, [274, 236, 100, 26], "SEED " + MG.seed, T.ALPHA, 11);
        drawLitKey(g, [380, 236, 74, 26], "DICE", false, hv == "dice", T.lampAmber);
        drawLitKey(g, [274, 268, 180, 26], "USE GUIDE CHORDS", MG.useGuide, hv == "useguide", LENS_BLUE);

        // the melody on a small phosphor roll, playhead while PLAY is lit
        var rr = [470, 140, 228, 154];
        drawCrt(g, rr);
        var notes = MG.base;
        if (notes.length > 0)
        {
            var lo = 127;
            var hi = 0;
            for (i = 0; i < notes.length; i++)
            {
                lo = Math.min(lo, notes[i][2] + 12 * MG.oct);
                hi = Math.max(hi, notes[i][2] + 12 * MG.oct);
            }
            lo = lo - 2;
            hi = hi + 2;
            var beats = MG.baseBars * 4.0;
            g.setColour(Colours.withAlpha(PHOSPHOR, 0.15));
            for (i = 1; i < MG.baseBars; i++) g.fillRect([rr[0] + rr[2] * i / MG.baseBars, rr[1] + 4, 1, rr[3] - 8]);
            g.setColour(PHOSPHOR);
            for (i = 0; i < notes.length; i++)
            {
                var nx = rr[0] + 4 + (rr[2] - 8) * notes[i][0] / beats;
                var nw = Math.max(2, (rr[2] - 8) * notes[i][1] / beats);
                var ny = rr[1] + 6 + (rr[3] - 14) * (1.0 - (notes[i][2] + 12 * MG.oct - lo) / Math.max(1, hi - lo));
                g.fillRect([nx, ny, nw, 3]);
            }
            if (MG.playing)
            {
                g.setColour(Colours.withAlpha(T.lampGreenGlow, 0.8));
                g.fillRect([rr[0] + 4 + (rr[2] - 8) * MelPlayer.getPlaybackPosition(), rr[1] + 3, 1.5, rr[3] - 6]);
            }
        }
        else
        {
            g.setColour(Colours.withAlpha(PHOSPHOR, 0.5));
            g.setFontWithSpacing(T.BOLD, 9, 0.12);
            g.drawAlignedText("PRESS GENERATE", rr, "centred");
        }

        // transport and tools
        drawLitKey(g, [24, 352, 124, 44], "GENERATE", false, hv == "gen", T.lampAmber);
        drawLitKey(g, [154, 352, 96, 44], MG.playing ? "STOP" : "PLAY", MG.playing, hv == "play", T.lampGreen);
        drawLitKey(g, [256, 352, 104, 44], "VARIATION", false, hv == "var", T.lampAmber);
        drawLitKey(g, [366, 352, 108, 44], "LOCK RHYTHM", MG.lockR, hv == "lockr", LENS_BLUE);
        drawLitKey(g, [480, 352, 108, 44], "LOCK NOTES", MG.lockN, hv == "lockn", LENS_BLUE);
        drawLitKey(g, [594, 352, 50, 44], "OCT -", false, hv == "octd", T.lampAmber);
        drawLitKey(g, [650, 352, 50, 44], "OCT +", false, hv == "octu", T.lampAmber);
        drawLitKey(g, [24, 412, 196, 50], MG.base.length > 0 ? "DRAG MIDI TO LIVE" : "DRAG MIDI", false, hv == "drag", T.lampGreen);
        drawLitKey(g, [226, 412, 96, 50], "SAVE .MID", false, hv == "save", T.lampAmber);
        drawScribble(g, [330, 412, 374, 108], MG.msg != "" ? MG.msg : "GENERATE writes a new melody each press. VARIATION keeps the first half and answers it. LOCK RHYTHM / LOCK NOTES keep that part when you generate again. OCT moves it all.");
        g.setColour(T.dim);
        g.setFontWithSpacing(T.BOLD, 8, 0.1);
        g.drawAlignedText("OCT " + (MG.oct > 0 ? "+" : "") + MG.oct, [594, 398, 106, 10], "centred");
    }
});

inline function melStep(id, dir)
{
    if (id == "key") MG.key = mgMod(MG.key + dir, 12);
    else if (id == "scale") MG.scale = mgMod(MG.scale + dir, MELODY_SCALES.length);
    else if (id == "slots") MG.n = Math.range(MG.n + dir, 1, 8);
    else if (id == "preset") melLoadPreset(MG.preset + dir);
    else if (id == "trig") MG.trig = mgMod(MG.trig + dir, MEL_TRIG.length);
    else if (id == "cgenre")
    {
        MG.cGenre = mgMod(MG.cGenre + dir, MELODY_GENRES.length);
        if (MG.mood == 0) MG.scale = MELODY_SCALES.indexOf(MELODY_DATA.genres[MELODY_GENRES[MG.cGenre]].scale);
    }
    else if (id == "mood")
    {
        MG.mood = mgMod(MG.mood + dir, MELODY_MOODS.length + 1);
        if (MG.mood > 0) MG.scale = MELODY_SCALES.indexOf(MELODY_DATA.moods[MELODY_MOODS[MG.mood - 1]].scale);
        else MG.scale = MELODY_SCALES.indexOf(MELODY_DATA.genres[MELODY_GENRES[MG.cGenre]].scale);
    }
    else if (id == "role") MG.role = mgMod(MG.role + dir, MELODY_ROLES.length);
    else if (id == "bars") MG.bars = Math.range(MG.bars + dir, 0, 2);
    else if (id == "range") MG.range = Math.range(MG.range + dir, 0, 2);
}

inline function melSlide(id, x)
{
    local v = Math.range((x - 276) / 176.0, 0.0, 1.0);
    if (id == "s_density") MG.density = v;
    else if (id == "s_complexity") MG.complexity = v;
    else if (id == "s_swing") MG.swing = v * 0.6;
}

MelodyPage.setMouseCallback(function(event)
{
    var h = melHit(event.x, event.y);
    if (event.mouseUp)
    {
        if (this.data.slide != "") melSave();
        this.data.slide = "";
        this.data.dragged = false;
        refocusKeys();
    }
    if (event.drag)
    {
        if (this.data.slide != "")
        {
            melSlide(this.data.slide, event.x);
            this.repaint();
        }
        else if (this.data.downOn == "drag" && !this.data.dragged && MG.base.length > 0)
        {
            // DRAG MIDI: Live takes the file as a new clip in the slot it is dropped on
            this.data.dragged = true;
            var mf = melMidiFile();
            if (isDefined(mf) && mf != 0) this.startExternalFileDrag(mf, false, function(ok) {});
        }
        return;
    }
    if (event.clicked)
    {
        this.data.downOn = h;
        var changed = true;
        var stepDir = 1;
        if (h.indexOf("tab") == 0) MG.tab = parseInt(h.substring(3, 4));
        else if (h.indexOf("mode") == 0) MG.mode = parseInt(h.substring(4, 5));
        else if (h.indexOf("adv") == 0) MG.adv = parseInt(h.substring(3, 4));
        else if (h.indexOf("slot") == 0)
        {
            var si = parseInt(h.substring(4, 5));
            if (si >= MG.n) MG.n = si + 1;
            MG.sel = si;
            MG.cur = si;
        }
        else if (h.indexOf("deg") == 0) MG.deg[MG.sel] = parseInt(h.substring(3, 4));
        else if (h.indexOf("var") == 0 && h.length == 4) MG.vars[MG.sel] = parseInt(h.substring(3, 4));
        else if (h == "clear")
        {
            var ci = 0;
            MG.n = 4;
            for (ci = 0; ci < 8; ci++) { MG.deg[ci] = 0; MG.vars[ci] = 0; }
            MG.sel = 0;
            MG.cur = 0;
        }
        else if (h == "pchord") MG.playChord = !MG.playChord;
        else if (h == "key" || h == "scale" || h == "slots" || h == "preset" || h == "trig" || h == "cgenre" || h == "mood" ||
                 h == "role" || h == "bars" || h == "range")
        {
            var sr = melRect(h == "key" || h == "scale" ? MEL_HITS_TOP : (MG.tab == 0 ? MEL_HITS_GUIDE : MEL_HITS_CREATE), h);
            stepDir = event.x < sr[0] + sr[2] / 2 ? -1 : 1;
            melStep(h, stepDir);
        }
        else if (h.indexOf("s_") == 0)
        {
            this.data.slide = h;
            melSlide(h, event.x);
        }
        else if (h == "dice") MG.seed = 1 + Math.floor(Math.random() * 99999);
        else if (h == "useguide") MG.useGuide = !MG.useGuide;
        else if (h == "gen") melGenerate(0);
        else if (h == "var") melGenerate(1);
        else if (h == "play")
        {
            if (MG.base.length == 0) melGenerate(0);
            melSetPlaying(!MG.playing);
        }
        else if (h == "lockr") MG.lockR = !MG.lockR;
        else if (h == "lockn") MG.lockN = !MG.lockN;
        else if (h == "octd" || h == "octu")
        {
            MG.oct = Math.range(MG.oct + (h == "octu" ? 1 : -1), -2, 2);
            if (MG.base.length > 0) melLoadPlayer();
        }
        else if (h == "save")
        {
            if (MG.base.length == 0) melGenerate(0);
            var sf = melMidiFile();
            MG.msg = (isDefined(sf) && sf != 0) ? "Saved " + sf.toString(3) + " in " + sf.getParentDirectory().toString(0) : "Could not write the MIDI file.";
        }
        else changed = false;
        if (changed)
        {
            melPublish();
            melSave();
            this.repaint();
        }
    }
    if (h != this.data.hover)
    {
        this.data.hover = h;
        this.repaint();
    }
});

// main timer (Interface Visualiser, about 30 per second): follow the chord KeyShift picked,
// light the next chord on the last beat before it changes, stop the preview when the DAW starts
inline function melTick()
{
    local cur = Globals.mgCur;
    local lastBeat = MG.adv == 1 ? (Globals.mgBeat == 1 || Globals.mgBeat == 3) : Globals.mgBeat == 3;
    local ghost = MG.mode > 0 && MG.adv < 2 && Globals.hostRun == true && lastBeat;
    if (cur != MG.cur || ghost != MG.ghost)
    {
        MG.cur = Math.range(cur, 0, Math.max(0, MG.n - 1));
        MG.ghost = ghost;
        if (MG.mode > 0) refreshKeyTints();
        if (S.mode == 0 && S.page == 3) MelodyPage.repaint();
    }
    if (MG.playing && Globals.hostRun == true && MG.runSeen == false)
    {
        melSetPlaying(false);
        MG.msg = "Preview stopped: Live started playing. Drag the MIDI to a clip slot to play it with your song.";
        if (S.mode == 0 && S.page == 3) MelodyPage.repaint();
    }
    MG.runSeen = Globals.hostRun == true;
    if (MG.playing && S.mode == 0 && S.page == 3 && MG.tab == 1 && S.tick % 2 == 0) MelodyPage.repaint();
}

melPublish();

// a timer object, not a panel timer: it keeps running while the plug-in window is closed, so the
// preview still stops when Live starts playing
const var MelClock = Engine.createTimerObject();
MelClock.setTimerCallback(function() { melTick(); });
MelClock.startTimer(50);
