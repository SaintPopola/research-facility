# 33. Future UI: LIFTED x futuristic PLAY page (2026-12-03)

User: "it needs a new interface make it look more futuristic on the visuals when playing a song and a
different vibe, look at other plug ins and copy their style and mix it with lifted style", then
"aesthetics". Answers: PLAY page + visuals first; all four visual modes (3D particle field, spectrum
terrain, holographic core, HUD scopes); no saved design system, so the LIFTED brand tokens are the base.
This replaces the vintage wood/orange PLAY look (docs/28) on the PLAY page.

Mockup (interactive, the plug-in's real 1200 x 800 size; PREVIEW plays a 140 BPM demo so the visuals and
keys move): a private claude.ai artifact of the user's (link kept out of this public repo). Boards: PLAY page,
tokens and parts, and the four stage visuals.

## 1. Direction

- LIFTED base: black ground, white type, LIFTED grey #8a8a8a, Helvetica for names and headings, mono for
  every number and small label, one brand accent (Heaven indigo #1e14e6, the LIFTED checkout accent).
- Futuristic layer, by design language (no copied assets, logos or layouts):
  - Vital: live modulation drawn on the knobs (ring arcs).
  - Serum 2: crisp scopes and spectra.
  - Output Portal: one large cinematic central visual.
  - Teenage Engineering OP-1: minimal, sparse controls.
  - iZotope: HUD readouts in mono.
- One glowing primary control per screen (PREVIEW). Everything else is a hairline outline.

## 2. Tokens

| Token | Hex | Use |
|---|---|---|
| ground | #050505 | page; stage #030304 |
| panel | #0B0B0E | fields, preset box; rack #08080A |
| hairline | #1C1C21 | panel edges, separators |
| outline | #2A2A31 | buttons, chips, inputs |
| white | #F2F2F2 | names, values, corner brackets |
| soft white | #B9B9C0 | body copy, knob labels |
| LIFTED grey | #8A8A8A | mono labels, quiet text |
| heaven indigo | #1E14E6 | fills only: held keys, primary button, chord roots, mode selection |
| signal indigo | #6E78FF | lines and text on black (about 5:1 on ground), knob arcs, meters |
| key white | #E9E9EC | white keys; chord-tone tint #DADCF5 |

Type: Helvetica Bold (wordmark 15 px tracking 0.32 em; preset name 30 px tracking 0.08 em; tabs 11 px
tracking 0.2 em); JetBrains Mono (OFL, embed with the plug-in) 9-10 px tracking 0.16-0.24 em for labels,
11-24 px for numbers. No other faces on PLAY.

## 3. Layout (1200 x 800, px)

| Area | Rect (x, y, w, h) | Content |
|---|---|---|
| Header | 0, 0, 1200, 64 | indigo square mark + SWEET MELODY / RESEARCH FACILITY; preset box (prev, dot, NAME, 001/210, heart, next) 420 wide; tabs PLAY SHAPE MOD LOOPS SAMPLES MELODY (NEW badge), gear |
| Library | 0, 64, 260, 576 | search, category chips (selected = white fill), vibe chips (dashed), preset rows 27 px, footer count |
| Stage | 276, 80, 808, 352 | visual canvas; white corner brackets; mode switch top-left; BPM / KEY / CHORD / LIVE top-right; preset name, description, tags bottom-left; PREVIEW bottom-right |
| Macro rack | 276, 448, 808, 176 | groups PERFORMANCE (MOTION, PUMP), VOICE (BODY, GRIT, ATTACK, RELEASE), TONE (big), AMBIENCE (WIDTH, SPACE, ECHO); strip: A/B, UNDO, VARIATION, RESET, info line |
| Output | 1100, 64, 100, 576 | power, L/R 26-segment meters, VOICES, CPU %, OUTPUT |
| Guide strip | 0, 640, 1200, 24 | GUIDE chord name + notes, NEXT chord, legend ROOT / CHORD / SCALE |
| Keyboard | 0, 664, 1200, 136 | PITCH and MOD wheels (signal-indigo position bar); 49 keys C1-C5 from x 100 |

## 4. Parts

- Ring knob: 270 degree track #24242A 3 px, value arc signal indigo 3 px, white 2.6 px dot at the value,
  hub #0E0E12 with the mono value. Small 52 px, TONE 72 px. A modulated knob adds a thin second arc for
  the live modulation range (Vital idea; the matrix already knows source levels).
- Keys: held = heaven indigo fill (black keys #4D5BFF) with glow; GUIDE marks sit low on the key: root =
  5 px heaven bar, chord tone = 5 px signal bar + tint #DADCF5, scale tone = 5 px grey dot. A held key
  always reads first.
- Meters: 26 segments 16 x 7, gap 2; signal indigo, top three white.
- Corner brackets: 16 px white L-shapes on live areas only (stage).

## 5. Stage visuals (all four, switchable; the choice is saved per user)

Every motion follows real signal, as docs/18 requires: SpecBuf (FFT), ScopeBuf, master peak, the host
beat (TransportHandler), held notes (KeyShift / HELD) and the GUIDE chord. In the mockup, a synthetic
140 BPM signal drives them.

| Mode | What it draws | Driven by |
|---|---|---|
| PARTICLES | about 700 points streaming toward the viewer through a tunnel; a ring launches on each kick; note-ons burst sparks from the centre; a soft indigo core glow | level -> speed, kick (low-band onset) -> rings, note-ons -> bursts |
| TERRAIN | the spectrum as a 3D landscape: 44 history rows scroll from the horizon toward the viewer, each row occludes the ones behind; loud rows turn signal indigo | SpecBuf 64 log bands, pushed every 55 ms |
| CORE | a white-to-indigo orb that swells on the kick; 128 radial spectrum bars; three dashed rings rotating (the middle one flashes on the snare); a 12-note circle where the current chord is drawn as a glowing polygon, the melody note flashing white | SpecBuf, kick, snare band, GUIDE chord, held notes |
| HUD | 40 px grid, a triggered oscilloscope, 64 spectrum bars with peak hold, an XY Lissajous of root and fifth, mono readouts (BPM, KEY, CHORD, PEAK, VOICES), a slow scan sweep | ScopeBuf (pitch-triggered per docs/18), SpecBuf, master peak, voices |

HISE rules (docs/18 performance budget):
- Build Paths on the 33 ms timer.
- Paint routines only draw cached Paths and sprites.
- No blur, layers or blend modes in timer panels: glow comes from pre-baked sprite PNGs (scripts/build_vis_assets.py) or from 2-3 stacked strokes at falling alpha.
- 30 fps while sound moves, 6 fps idle.
- Idle shows a still frame at about 18% energy (the mockup's STANDBY state).

## 5b. Visual library: 16 visuals, random per sound (2026-12-04)

User: "for each song is a randomize visuals so make a full batch of high quality visuals for a lot of
instruments and song it changes randomly but the main one when they open is visual 1". Earlier the user
said visual 1 (particle field) "looks good".

Reference code: `design/future_ui/stage_visuals.js` (one class, one `m_<id>` method per visual, same
signal model as the mockup); live gallery harness `design/future_ui/visual_gallery_test.html`; canvas
board "All 16 visuals" in the mockup.

| # | Id | Name | What it draws | Pool |
|---|---|---|---|---|
| 01 | particles | PARTICLE FIELD | points through a tunnel, rings on kicks, sparks on notes | default on open; keys, pads, chords |
| 02 | terrain | SPECTRUM TERRAIN | spectrum history as a landscape flying toward you | bass |
| 03 | core | HOLO CORE | orb, radial spectrum, chord polygon on the 12-note circle | chords, bass |
| 04 | hud | HUD SCOPES | grid, scope, spectrum + peak hold, XY, mono readouts | leads |
| 05 | warp | WARP GRID | wireframe floor and ceiling rushing past, floor bends on kicks | bass, leads |
| 06 | aurora | AURORA | five ribbons, one per band group | pads, keys, chords |
| 07 | orbits | NOTE ORBITS | held notes as planets, pitch = orbit radius | keys, pads, chords |
| 08 | ridges | RIDGELINES | spectrum history stacked as ridges peaking in the centre | keys, pads |
| 09 | kaleido | KALEIDO | waveform wrapped into a six-fold mirrored polar scope | leads |
| 10 | hyper | HYPERSPACE | star streaks; kicks throw them into light speed | bass, leads |
| 11 | rain | NOTE RAIN | columns of note names; the chord's columns light up | leads |
| 12 | skyline | SKYLINE | spectrum as an isometric city of light | bass |
| 13 | hex | HEX TUNNEL | rotating hexagons rushing forward, thick where loud | bass |
| 14 | harp | STRING HARP | 32 strings as standing waves; chord strings glow | keys |
| 15 | bloom | BLOOM | rose curves with as many petals as the chord's notes plus two | keys, pads, chords |
| 16 | halftone | HALFTONE | dot screen; kick ripples, spectrum columns | bass |

Rules:
- The plug-in always opens on 01 PARTICLE FIELD with signal indigo.
- RANDOM (on by default): loading a sound, a loop kit or a song section picks a visual from that sound's
  category pool, never the one showing, plus a random accent from signal indigo #6E78FF, ice #7FE7FF,
  violet #B07CFF and white #F2F2F2. Loop kits use their tags: dubstep, riddim, dnb -> the bass pool;
  song-starter and dark kits -> ridges, particles, rain, hud, orbits; house, garage, future bass ->
  warp, aurora, bloom, halftone. VOX and BELLS use the pads and leads pools.
- Arrows step through all 16 by hand; RANDOM off keeps the chosen visual. The last visual is not saved
  with a Set, so a reopened Set starts on 01 again (the user's rule).
- Draw calls per frame at 720 x 405 (headless count of the reference, playing): particles 575, terrain
  5,948, core 598, hud 1,037, warp 450, aurora 1,888, orbits 41, ridges 3,513, kaleido 1,206, hyper 1,263,
  rain 607, skyline 1,435, hex 165, harp 931, bloom 1,098, halftone 3,891. Terrain, ridges and halftone
  are the heavy ones: in HISE build them as one Path per row (terrain, ridges) or cache the dot grid
  and redraw only dots that changed (halftone).
- Terrain and ridges seed their history on the first frame, so they never open empty.

## 6. Build stages (build session)

| Stage | Work |
|---|---|
| U1 | tokens + fonts; header, library, rack, output, guide strip and keyboard restyled on PLAY (no layout logic changes: same controls, same host parameters) |
| U2 | stage frame + mode switch; PARTICLES and HUD |
| U3 | TERRAIN and CORE; GUIDE chord feeding CORE and the keyboard marks (shares E3's chord state) |
| U3b | the other 12 visuals of section 5b, the visual browser (arrows, number, name, accent dot, RANDOM) and the per-sound random pick |
| U4 | carry the tokens to SHAPE, MOD, LOOPS, SAMPLES and MELODY |

Check each stage in the standalone app (screenshot) and the per-block CPU benchmark (docs/32): visuals
run on the UI thread and must not change audio-thread load.
