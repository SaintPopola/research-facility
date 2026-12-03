# 32. Bass Lab pack and MELODY modes (2026-12-03)

User request: deep sub and heavy dubstep / electronic sounds and loops; an easy, ready-to-go way to make
melodies with two modes (GUIDE: show the notes of the chords the user picks; CREATE: the plug-in writes
the melody from instrument, genre, mood and details); a MIDI piano controller must work; no glitches while
playing, recording and playing back on the laptop.

Lanes: the pack session writes assets/packs, docs, the offline Bass Lab DSP module and the melody reference
generator with its data. The build session owns engine code (HiseScript, XML, builder wiring), CI, commits
and installs.

## 1. Audit findings (measured 2026-12-02/03)

### MIDI controller

Already in the patch (XmlPresetBackups/ResearchFacility.xml and HISE 4.1.0 source):

- Host MIDI on every channel reaches the samplers. Only channel 16 is special (the on-screen piano).
- Pitch bend: PitchWheel modulators "Bend A" / "Bend Sub", intensity 0.1667 = +/-2 semitones (BEND knob).
- Mod wheel (CC1) and aftertouch MidiController modulators; VIA WHEEL per preset.
- Sustain pedal: ModulatorSynth handles CC 64 itself (4.1.0 ModulatorSynth.cpp line 779).
- No controller was connected during the audit (CoreMIDI: 0 sources), so nothing was played from hardware.

Gaps: no visible proof in the plug-in that controller MIDI arrives; a controller sending on channel 16
while MAC KEYS is on PREVIEW gets octave-shifted like the Mac keys (rare).

Controller messages played into the installed VST3 (0.3.0) under pedalboard, default sound:

| Test | Result |
|---|---|
| Pitch bend to +8191 on A (440 Hz) | 441.3 Hz to 495.1 Hz = +1.99 semitones (expected +2.00) |
| Notes on channels 1, 2, 10 | all sound (-19.9, -22.6, -20.5 dB) |
| Velocity 40 vs 120 | -26.1 vs -19.5 dB |
| Sustain pedal (CC 64) held across key-up | 1.0-1.8 s: -30.1 dB with pedal vs -34.1 dB without (the default sound's long release narrows the gap); after pedal-up -45.9 dB |
| Mod wheel CC 1 + channel aftertouch | plays on, output finite |

### Glitches

- Live 12.1.10 log: Scarlett Solo 4th Gen at 48 kHz with a **32-sample** buffer (0.67 ms) on 16 of the
  last 50 device starts; the built-in output runs 512.
- Installed plug-in (VST3, 0.3.0) timed per host block under pedalboard, dense phrase (5-note chords on
  every beat plus a 16th-note line, about 10 voices), default sound:

| Block | Budget | Mean load | p99 | Worst block | Overruns |
|---|---|---|---|---|---|
| 32 | 0.67 ms | 1.6% | 3.0% | 25-53% (first block) | 0 of 13,285 (one run: 1 at 176%) |
| 64 | 1.33 ms | 1.1% | 2.1% | 24% | 0 |
| 128 | 2.67 ms | 0.8% | 1.6% | 10% | 0 |
| 256 | 5.33 ms | 0.7% | 1.5% | 7% | 0 |

  A second pass (14,035 blocks per size) had 2 overruns at 32 samples (worst 164% of the budget) and none
  at 64 or 128; output peaks reached 1.12-1.24 on the same phrase. (Patching PresetKey in the saved state
  did not switch sounds under pedalboard: the preset restore runs on the UI thread, which that host does
  not pump, so all passes measured the default sound.)
  The plug-in alone fits even at 32, but at 32 samples Live, every other device and macOS share 0.67 ms,
  so any scheduling hiccup is a click. Recommendation to the user: 128 samples while recording with the
  Scarlett (about 3 ms each way), 256 or 512 for mixing and playback.
- Output peak reached 1.02 (above 0 dBFS) on that phrase: hot chords can clip the interface. Engine item E4.
- No sample-to-sample jumps above 0.5 in any render (no clicks from the plug-in itself).

## 2. Bass Lab pack (pack session)

New offline generators in `scripts/basslab_dsp.py` (vectorised numpy + numba where needed), registered in
build_signature_bank.py like flagship_dsp:

| Generator | What it makes |
|---|---|
| `sub_pure` | sine sub with an optional 2nd/3rd harmonic layer that keeps the note audible on laptop speakers; mono; DC-safe |
| `growl_fm` | FM growl: carrier + modulator ratio and index envelopes, a formant (vowel) morph across the note, waveshaper, 3-band upward/downward compression (OTT-style), sub mixed in mono under 120 Hz |
| `reese_x` | 2-4 detuned saws through a phasing comb and a slow moving low-pass; loop-safe motion |
| `riddim_sq` | square/saw stab with hard clip, pitch dive and short body |
| `screech` | high FM screech through a band-pass and drive |
| `fx_zap` | laser zaps, drops and impacts (one-shots) |

Motion baked into held samples always completes whole cycles inside the sustain loop, so the loop seam is
continuous. In loops the motion locks to the kit tempo (needs E2).

Presets (bass, leads, fx): deep sub family, warm sub, reese, growls (yoi, wah, talk), riddim stab, screech,
wobble basses (runtime LFO wobble needs E1), future-bass supersaw chords, zaps.

Built 2026-12-03: 17 presets in `assets/packs/instruments/bass_lab.json` (pack "Bass Lab"):

| Preset | Generator | Notes |
|---|---|---|
| Deep Sine Sub, Laptop Sub, Warm Tri Sub | sub_pure | pure; +octave and twelfth for small speakers; soft triangle |
| Long Drop Sub | sub_pure | 5 st dive in 35 ms, 3.2 s ring, 2 velocity layers |
| Yoi Growl, Wah Growl, Neuro Comb Growl | growl_fm | one-shots: o-e-i / u-o-a vowel sweeps, 3 ms comb |
| Talking Growl | growl_fm | held, talks u-o-a-e; L-lock loop |
| Wobble Bass | growl_fm | LFO 2 (8ths) -> Cutoff on a resonant ladder at runtime; loops bake the same wobble at the kit tempo |
| Tunnel Reese, Rolling Reese | reese_x | detunes snapped to whole beats per L-lock loop |
| Riddim Stab, Riddim Ping | riddim_sq | clipped pulse, dive, nasal peak, low-passed (centroid about 1.5 kHz) |
| Screech Lead | screech | FM ratio 3.5, band-pass sweep, late vibrato |
| Laser Zap, Sub Drop FX, Impact Boom | fx_zap | one-shots |

Measured per preset (scratch audition harness, builder's own render_voice): L-lock loops wrap with a
jump of 0.00-0.01 x the 99th-percentile sample step; low band L/R correlation 0.95-1.00; mono fold
loss 0 to -2.9 dB.

Loop kits (18, `assets/packs/loop_kits/`, 4 bars, patterns written by `scripts/melody_gen.py`, one shared
progression per kit, takes = main, variation, breakdown, build):

| Kit | Genre | BPM | Key | Lanes (KEYS / BASS / PLUCK / AIR) |
|---|---|---|---|---|
| Yoi Drop | dubstep | 140 | F phrygian | velvet_witch_pad / yoi_growl / screech_lead / laser_zap |
| Wah Factory | dubstep | 140 | G phrygian | smoke_hoover_chords / wah_growl / nerve_arp_dark / talking_growl |
| Wobble Season | dubstep | 140 | F phrygian | gate_room_supersaw / wobble_bass / halo_trance_lead / machine_hymn_vox |
| Riddim Stairs | riddim | 150 | G minor | velvet_witch_pad / riddim_stab / riddim_ping / screech_lead |
| Neuro Pipe | dnb | 172 | E minor | mirror_wide_pad / neuro_comb_growl / glass_halo_bells / sub_drop_fx |
| Tunnel Liquid | dnb | 172 | E minor | lantern_ensemble_strings / tunnel_reese / y2k_shimmer_arp / corridor_glow_pad |
| Future Bloom | future bass | 150 | D major | seven_sun_saw / laptop_sub / pixel_pop_pluck / nerve_arp_wide |
| Warehouse 124 | house | 124 | A minor | lg_clank_house / warm_tri_sub / airlock_pluck_chords / hiccup |
| Two-Step Smoke | garage | 132 | C# minor | mono_memory_pad / rolling_reese / nerve_arp_short / ay_vowel_chop |
| Neon Sub 140 | trap | 140 | B minor pent. | eight_second_ivory / long_drop_sub / haunted_box / cave_chant |
| Ashen Lullaby | dark cinematic | 96 | D harmonic minor | paper_mute_upright / deep_sine_sub / glasgow_forks / bowed_metal |
| Waterphone Vigil | dark lullaby | 96 | C hungarian minor | folding_field_harmonium / tunnel_reese / tin_rod_lullaby / rod_ring_waterbowl |
| Bronze Omen | dark exotic | 100 | E phrygian dominant | dust_harmonium / warm_tri_sub / eight_hertz / cave_chant |
| Black Choir | dark trap | 145 | F# phrygian | machine_hymn_vox / long_drop_sub / haunted_box / undertone_lead |
| Tape Funeral | dark cinematic | 98 | A harmonic minor | eight_second_ivory / deep_sine_sub / three_track_frame_a / hillside_lament |
| Witch Parlor | dark trap | 145 | G# harmonic minor | velvet_witch_pad / laptop_sub / lullaby_underwater / bowed_bar |
| Iron Mass | dark exotic | 100 | C# phrygian dominant | lg_basement_drop / rolling_reese / fork_piano / machine_hymn_vox |
| Moth Hymn | dark lullaby | 96 | B hungarian minor | low_tide_fm_pad / deep_sine_sub / lantern_celeste / bowed_metal |

The last eight are the dark song starters (user, 2026-12-03: "more quality songstarters samples rare
ones very dark melody ones"): rarer instruments from the bank in dark scales. Slow ones sit at 96-100 BPM
because a 4-bar kit under about 93 BPM breaks the 32 MB cap. Rendered through render_loop with the kit
tempo passed in: 288 stems wrap with at most 1.2 x the 99.9th-percentile sample step, peaks under
-1 dBFS; the four lanes summed reached +0.3 to +6.1 dBFS before trim (the docs/30 sum-headroom finding,
engine item E4). Wobble Season's bass stem measured 4.66 Hz brightness modulation (8ths at 140 BPM
= 4.67 Hz).

## 3. MELODY page (engine, build session)

One new page beside PLAY / SHAPE / MOD / LOOPS / SAMPLES with two tabs.

### GUIDE tab: the piano shows what to play

- KEY (root) and SCALE (minor, major, dorian, phrygian, harmonic minor, minor pentatonic, major pentatonic).
- PROGRESSION: up to 8 chord slots. Pick a genre preset (from MelodyBank.js) or click scale degrees
  (i ii III iv v VI VII, with 7 / sus / add9 variants). Each slot shows its name and notes, e.g. `Am7  A C E G`.
- Current chord, two ways:
  - DAW playing: follows the host bar (TransportHandler.setOnBeatChange, synchronous), 1 or 2 chords per bar.
  - By hand: click a slot, or press a TRIGGER key. The trigger zone is one octave (default the lowest octave
    of an 88-key controller, MIDI 24-35), switchable off. Trigger notes are consumed; with PLAY CHORD on
    they also play the chord voicing (one-finger chords), and the note-off ends it.
- Piano colours (Engine.setKeyColour): chord root, other chord tones, scale tones, outside notes (dim),
  plus a ghost of the next chord on the last beat before it changes.
- KEY MODE, like a smart keyboard:
  - GUIDE: colours only, every key plays as pressed.
  - SCALE: out-of-scale notes move to the nearest scale note.
  - CHORD: every note moves to the nearest chord tone of the current chord (cannot hit a wrong note).
  Remapping runs in the non-deferred KeyShift script on the audio thread; each note-off reuses its note-on's
  mapping by event id (the existing SHIFT_OF pattern), so no stuck notes. Live records the controller's
  original notes; they play back remapped while the mode stays on. The manual must say so.

### CREATE tab: the plug-in writes the melody

- Inputs: GENRE (dubstep, riddim, future bass, house, garage, drum and bass, trap, neoperreo, R&B, lo-fi,
  dark trap, dark cinematic, dark exotic, dark lullaby), MOOD (dark, sad, dreamy, happy, aggressive, haunted, sinister), ROLE (hook/lead, arp, bassline,
  counter-melody, chords), DENSITY, RANGE (low/mid/high), BARS (2/4/8), COMPLEXITY (catchy to intricate),
  SWING, KEY/SCALE (or USE GUIDE PROGRESSION), SEED (dice).
- Buttons: GENERATE, PLAY/STOP, LOCK RHYTHM, LOCK NOTES, VARIATION, OCTAVE -/+, DRAG MIDI, SAVE.
- PLAY: a MidiPlayer module plays the result through the current sound, synced to the host
  (TransportHandler.setEnableGrid + MidiPlayer.setSyncToMasterClock), or on the internal clock at the host
  tempo when the DAW is stopped. Generated notes must bypass KeyShift snapping and octave shift.
- DRAG MIDI: MidiPlayer.saveAsMidiFile to AppData/Melodies/<genre>_<seed>.mid, then
  ScriptPanel.startExternalFileDrag into a Live clip slot. This is how the melody gets recorded: Live never
  records notes made inside the plug-in (manual section 4).
- The algorithm is a port of `scripts/melody_gen.py` (pack session writes it). Data:
  `assets/packs/melody/*.json` -> `Scripts/MelodyBank.js` (builder writes it, CI drift-checked). Parity
  gate: CI runs the Python reference and the HiseScript port on fixed seeds; note lists must be identical.
  Random numbers come from a Park-Miller generator (seed * 48271 mod 2^31-1), exact in doubles in both.

All APIs above checked in the HISE 4.1.0 tag source (ScriptingApiObjects.cpp ScriptedMidiPlayer: create,
flushMessageList, play, stop, saveAsMidiFile, setSyncToMasterClock; ScriptingApi.cpp TransportHandler:
setOnBeatChange, setOnGridChange, setEnableGrid, setSyncMode; ScriptingApiContent.cpp
ScriptPanel.startExternalFileDrag). setSyncToMasterClock reports an error unless the grid is enabled first.

## 4. Engine items (build session)

| Id | Item |
|---|---|
| E1 | Preset recipes carry LFO + matrix routes (optional key `mod`: LFO rate/sync/wave, routes like LFO1 -> CUTOFF), applied on preset load, so wobble basses follow host tempo out of the box |
| E2 | Register the basslab_dsp generators; render_loop passes the kit tempo (gp["_bpm"]) so baked motion locks to the loop |
| E3 | MELODY page: GUIDE tab (section 3) |
| E4 | Output ceiling: a true-peak-safe limiter at -0.3 dBFS on the master (measured 1.02 peak on dense chords) |
| E5 | CREATE tab + MidiPlayer + MelodyBank.js + parity gate (section 3) |
| E6 | MIDI-in light in the header (last host note / CC), so a connected controller is visibly working; MIDI learn left on for the 8 macros |
| E7 | Hook Lab VST3 reported version 0.3.1 in Live's 2026-12-02 20:48 scan while the bundle plist reads 0.3.3: check the VST3 class version string |

## 5. Verification plan

- Bass Lab: spectra per preset (sub energy share, centroid, mono below 120 Hz, true peak), loop seams,
  kit size cap, check_render_qa.
- MELODY: parity gate in CI; standalone screenshots of GUIDE colours and CREATE; a generated .mid opened
  and checked (notes in key, bar count).
- MIDI controller: CC 64, pitch bend and CC 1 rendered through the plug-in under pedalboard (sustain holds
  after note-off; bend moves pitch 2 st), then a real controller in Live when one is plugged in.
- Glitches: the per-block benchmark above on the new build, worst presets and LOOPS mode included.
