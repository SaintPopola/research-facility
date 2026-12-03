/* ============================================================================
   Sweet Melody - KeyShift (realtime MIDI processor, runs BEFORE Interface)

   The on-screen keyboard (and the Mac keyboard mapped to it) sends on MIDI
   channel 16. This script moves only those notes by Globals.keyShift octaves
   ("[" / "]" in the Interface). The channel is left alone (the samplers take every
   channel, and the uniform voice handler must see the same event it allocated).

   Mac-keyboard notes come from JUCE's MidiKeyboardComponent, which maps the
   QWERTY row to MIDI 60-76 (base octave 5, CustomKeyboard.cpp:236). Only
   that zone shifts, so mouse clicks elsewhere on the piano still play the
   key that was clicked. Every note-off reuses the shift its note-on got
   (matched by event id), so changing octave while holding keys can never
   leave a stuck note.
   ============================================================================ */

Globals.keyShift = 0;
Globals.macVel = 110;          // Mac-key velocity, set by the Interface (digits 1-5)
Globals.loopMode = false;      // set by the Interface: LOOPS page active
Globals.loopLatch = false;     // LATCH toggle: a press starts a loop, the next press of that key stops it
Globals.latchEpoch = 0;        // bumped by the Interface after all-notes-off, so stale latches clear
Globals.latchMask = 0;         // bit (note - 60) set while that lane loop is latched; the Interface lights keys from it
Globals.latchOnNote = -1;      // last latched press (the deferred Interface never receives artificial events,
Globals.latchOnVel = 0;        // ScriptProcessorModules.cpp DeferredExecutioner skips them), so its
Globals.latchOnCount = 0;      // note readout and particles read these instead
if (!isDefined(Globals.hostRun)) Globals.hostRun = false;

// docs/32 E3 MELODY GUIDE. The Interface publishes the progression as 12-bit pitch-class masks;
// this script (audio thread) follows the host bar, turns trigger keys into chord changes (and
// one-finger chords) and moves played notes in SCALE / CHORD mode. Only host and controller notes
// on the instrument (not LOOPS, not SAMPLES, not artificial notes such as the CREATE player's).
if (!isDefined(Globals.mgChord))
{
    Globals.mgMode = 0;          // 0 OFF, 1 GUIDE (colours only), 2 SCALE, 3 CHORD
    Globals.mgScale = 0;         // scale pitch classes, bit pc
    Globals.mgN = 0;             // chord slots in use, 0..8
    Globals.mgChord = [0, 0, 0, 0, 0, 0, 0, 0];
    Globals.mgVoicing = [];      // 4 notes per slot for PLAY CHORD, -1 = none
    for (si = 0; si < 32; si++) Globals.mgVoicing.push(-1);
    Globals.mgAdv = 0;           // 0 one chord per bar, 1 two per bar, 2 by hand only
    Globals.mgTrig = -1;         // trigger zone: lowest note (a C), -1 = off
    Globals.mgPlayChord = true;
    Globals.mgCur = 0;           // sounding slot: written here (bars, trigger keys) and by the Interface (clicks)
    Globals.mgBeat = 0;          // quarter within the bar, for the next-chord ghost
}
// trigger zone: the white keys C D E F G A B C pick slots 1-8; its black keys are consumed silently
const var TRIG_SLOT = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6, 7];
const var KS_BIT = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
const var TRIG_HELD = [];
const var TRIG_IDS = [];
for (si = 0; si < 128; si++) TRIG_HELD.push(0);
for (si = 0; si < 512; si++) TRIG_IDS.push(-1);
reg mgN0 = 0;
reg mgT = 0;
reg mgK = 0;
reg mgV = 0;

// nearest note whose pitch class is in the mask (ties go down); an empty mask changes nothing
inline function mgSnap(n, mask)
{
    local d = 0;
    if (mask == 0) return n;
    for (d = 0; d < 7; d++)
    {
        if (n - d >= 0 && (mask & KS_BIT[(n - d) % 12]) != 0) return n - d;
        if (n + d <= 127 && (mask & KS_BIT[(n + d) % 12]) != 0) return n + d;
    }
    return n;
}

inline function mgActive()
{
    return Globals.mgMode > 0 && Globals.mgN > 0 && Globals.loopMode != true && Globals.smpMode != true;
}

// host bars pick the slot: beat = quarters since the song start (MainController, 4/4 assumed)
const var KsTransport = Engine.createTransportHandler();
inline function onKsBeat(beat, isNewBar)
{
    Globals.mgBeat = beat % 4;
    if (Globals.mgN > 0 && Globals.mgAdv < 2)
        Globals.mgCur = Math.floor(beat / (Globals.mgAdv == 1 ? 2 : 4)) % Globals.mgN;
}
KsTransport.setOnBeatChange(true, onKsBeat);

// LOOPS latch (needs this non-deferred script: the Interface defers its MIDI callbacks).
// A latched press becomes an artificial note whose key-up is dropped; HISE re-inserts an
// artificial note-on whose note-off was ignored, so Synth.noteOffByEventId stops it later.
const var LATCH = [];
const var LATCH_STOP = [];
for (si = 0; si < 128; si++) { LATCH.push(-1); LATCH_STOP.push(0); }
const var LBIT = [];
for (si = 0; si < 16; si++) LBIT.push(Math.pow(2, si));
reg latchEpoch = 0;
reg lzNote = 0;

// DAW audit 2: LATCH is for playing by hand. It applies to the on-screen keyboard and Mac keys
// (channel 16) and to host notes only while the transport is stopped (Globals.hostRun, from
// SampleRouter's transport handler), so recorded MIDI always plays back as a plain gate, the
// same on every pass and in a bounce.
inline function inLoopZone(n)
{
    return Globals.loopMode && Globals.loopLatch && n >= 60 && n <= 75
        && (Message.getChannel() == 16 || Globals.hostRun != true);
}

inline function latchZone(n)
{
    return Globals.loopMode && n >= 60 && n <= 75;
}

const var SHIFT_OF = [];
for (si = 0; si < 1024; si++) SHIFT_OF.push(0);

reg ksNote = 0;
reg ksOff = 0;
reg ksTarget = 0;

function onNoteOn()
{
    SHIFT_OF[Message.getEventId() % 1024] = 0;
    if (Message.getChannel() == 16)
    {
        ksNote = Message.getNoteNumber();
        ksOff = 0;
        // Mac keys always send velocity 127 (JUCE MidiKeyboardComponent default);
        // mouse clicks take velocity from click height, so they play the key clicked
        // only while MAC KEYS is on (DAW audit 4): a host track or controller on channel 16 plays as sent
        if (Globals.macKeys == true && ksNote >= 60 && ksNote <= 76 && Message.getVelocity() == 127)
        {
            ksOff = Globals.keyShift * 12;
            Message.setVelocity(Globals.macVel);    // JUCE sends 127 for every Mac key (doc 23 B9)
        }
        ksTarget = ksNote + ksOff;
        if (ksTarget < 0) ksTarget = 0;
        if (ksTarget > 127) ksTarget = 127;
        SHIFT_OF[Message.getEventId() % 1024] = ksTarget - ksNote;
        Message.setNoteNumber(ksTarget);
    }
    if (!Message.isArtificial() && Message.getChannel() != 15 && mgActive())
    {
        mgN0 = Message.getNoteNumber();
        mgT = Globals.mgTrig;
        if (mgT >= 0 && mgN0 >= mgT && mgN0 <= mgT + 12)
        {
            // trigger key: choose the chord (and play it with PLAY CHORD); the key itself never sounds
            mgK = TRIG_SLOT[mgN0 - mgT];
            TRIG_HELD[mgN0] = 1;
            if (mgK >= 0 && mgK < Globals.mgN)
            {
                Globals.mgCur = mgK;
                if (Globals.mgPlayChord)
                {
                    for (mgV = 0; mgV < 4; mgV++)
                    {
                        if (Globals.mgVoicing[mgK * 4 + mgV] >= 0)
                            TRIG_IDS[mgN0 * 4 + mgV] = Synth.playNote(Globals.mgVoicing[mgK * 4 + mgV], Message.getVelocity());
                    }
                }
            }
            Message.ignoreEvent(true);
            return;
        }
        if (Globals.mgMode >= 2)
        {
            // SCALE: nearest scale note; CHORD: nearest tone of the sounding chord. The note-off
            // reuses this offset (SHIFT_OF), so changing chord while holding a key cannot hang it.
            mgT = mgSnap(mgN0, Globals.mgMode == 2 ? Globals.mgScale : Globals.mgChord[Globals.mgCur]);
            SHIFT_OF[Message.getEventId() % 1024] = SHIFT_OF[Message.getEventId() % 1024] + mgT - mgN0;
            Message.setNoteNumber(mgT);
        }
    }
    if (Globals.latchEpoch != latchEpoch)
    {
        for (si = 0; si < 128; si++) { LATCH[si] = -1; LATCH_STOP[si] = 0; }
        latchEpoch = Globals.latchEpoch;
        Globals.latchMask = 0;
    }
    lzNote = Message.getNoteNumber();
    if (inLoopZone(lzNote))
    {
        if (LATCH[lzNote] >= 0)
        {
            Synth.noteOffByEventId(LATCH[lzNote]);      // second press: stop the latched loop
            LATCH[lzNote] = -1;
            LATCH_STOP[lzNote] = 1;
            Globals.latchMask = Globals.latchMask - LBIT[lzNote - 60];
            Message.ignoreEvent(true);
        }
        else
        {
            LATCH[lzNote] = Message.makeArtificial();     // first press: keep it going
            Globals.latchMask = Globals.latchMask + LBIT[lzNote - 60];
            Globals.latchOnNote = lzNote;
            Globals.latchOnVel = Message.getVelocity();
            Globals.latchOnCount = Globals.latchOnCount + 1;
        }
    }
}

function onNoteOff()
{
    if (Message.getChannel() == 16 || !Message.isArtificial())
    {
        ksOff = SHIFT_OF[Message.getEventId() % 1024];
        Message.setNoteNumber(Message.getNoteNumber() + ksOff);
    }
    mgN0 = Message.getNoteNumber();
    if (TRIG_HELD[mgN0] == 1 && !Message.isArtificial())
    {
        TRIG_HELD[mgN0] = 0;
        for (mgV = 0; mgV < 4; mgV++)
        {
            if (TRIG_IDS[mgN0 * 4 + mgV] >= 0)
            {
                Synth.noteOffByEventId(TRIG_IDS[mgN0 * 4 + mgV]);
                TRIG_IDS[mgN0 * 4 + mgV] = -1;
            }
        }
        Message.ignoreEvent(true);
        return;
    }
    lzNote = Message.getNoteNumber();
    if (latchZone(lzNote))
    {
        if (LATCH_STOP[lzNote] == 1)
        {
            LATCH_STOP[lzNote] = 0;                     // key-up of the stopping press
            Message.ignoreEvent(true);
        }
        else if (LATCH[lzNote] >= 0)
        {
            Message.makeArtificial();                   // key-up of a latched loop: drop it
            Message.ignoreEvent(true);
        }
    }
}

function onController()
{
}

function onTimer()
{
}

function onControl(number, value)
{
}
