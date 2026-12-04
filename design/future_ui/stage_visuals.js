// Sweet Melody stage visuals: reference implementation (docs/33 section 5b).
// 16 audio-reactive modes drawn on a 2D canvas; the HiseScript port draws the same shapes with
// Graphics/Path on the 33 ms timer and replaces signal() with real buffers (SpecBuf, ScopeBuf,
// master peak, TransportHandler beat, held notes, GUIDE chord). Glow (shadowBlur, 'lighter') must
// become pre-baked sprites or stacked strokes in HISE (docs/18 performance rules).
class DCLogic { constructor(p) { this.props = p || {}; this.state = {}; } setState(s) { Object.assign(this.state, s); } }
class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.canvas = null;
    this.spec = new Float32Array(64);
    this.peaks = new Float32Array(64);
    this.rows = [];
    this.lastPush = 0;
    this.parts = [];
    this.rings = [];
    this.sparks = [];
    this.stars = [];
    this.cols = [];
    this.waves = [];
    this.orbitAng = {};
    this.warpZ = 0;
    this.hexZ = 0;
    this.prevKick = 0;
    this.prevStep = -1;
    this.prevMode = '';
    this.last = 0;
    this.start = (typeof performance !== 'undefined') ? performance.now() : 0;
    for (let i = 0; i < 760; i++) this.parts.push(this.newPart(Math.random()));
    for (let i = 0; i < 320; i++) this.stars.push(this.newStar(Math.random()));
    this.loop = this.loop.bind(this);
  }
  newPart(z) {
    return { x: (Math.random() * 2 - 1) * 1.7, y: (Math.random() * 2 - 1) * 1.1, z: 0.05 + z * 0.95, tint: Math.random() < 0.28 };
  }
  newStar(d) {
    return { a: Math.random() * Math.PI * 2, d: 0.02 + d * 1.1, tint: Math.random() < 0.22 };
  }
  componentDidMount() { this.raf = requestAnimationFrame(this.loop); }
  componentWillUnmount() { cancelAnimationFrame(this.raf); }
  hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + Math.max(0, Math.min(1, a)).toFixed(3) + ')';
  }
  band(lo, hi) {
    let s = 0;
    for (let b = lo; b < hi; b++) s += this.spec[b];
    return s / (hi - lo);
  }
  signal(now) {
    const playing = this.props.playing !== false;
    const t0 = this.props.t0 || this.start;
    const tp = Math.max(0, (now - t0) / 1000);
    const beat = 60 / 140, bar = beat * 4;
    const inBar = tp % bar;
    let kick = 0, snare = 0;
    [0, 2.5 * beat].forEach((k) => { if (inBar >= k) kick = Math.max(kick, Math.exp(-(inBar - k) / 0.11)); });
    if (inBar >= 2 * beat) snare = Math.exp(-(inBar - 2 * beat) / 0.08);
    const CH = [[57, 60, 64, 67, 45], [53, 57, 60, 64, 41], [55, 60, 64, 48], [55, 59, 62, 67, 43]];
    const PCS = [[9, 0, 4, 7], [5, 9, 0, 4], [0, 4, 7], [7, 11, 2]];
    const ci = Math.floor(tp / bar) % 4;
    const MEL = [76, 0, 74, 72, 0, 74, 76, 79, 76, 0, 72, 71, 72, 0, 74, 69];
    const step = Math.floor(tp / (beat / 2)) % 16;
    const mel = MEL[step];
    const energy = playing ? 1 : 0.18 + 0.06 * Math.sin(now / 900);
    if (!playing) { kick = (0.25 + 0.25 * Math.sin(now / 700)) * 0.3; snare = 0; }
    const notes = CH[ci].concat(mel ? [mel] : []);
    const spec = new Float32Array(64);
    for (let b = 0; b < 64; b++) {
      const f = 30 * Math.pow(2, b / 64 * 9.3);
      let v = 0.22 * Math.pow(1 - b / 64, 0.8);
      v += 0.95 * kick * Math.exp(-b / 6);
      v += 0.5 * snare * Math.exp(-Math.pow((b - 38) / 14, 2));
      for (let i = 0; i < notes.length; i++) {
        const fn = 440 * Math.pow(2, (notes[i] - 69) / 12);
        for (let hN = 1; hN <= 4; hN++) {
          const d = Math.log2(f / (fn * hN)) * 12;
          v += (0.32 / hN) * Math.exp(-d * d / 6) * (notes[i] === mel ? 1.4 : 1);
        }
      }
      v += 0.05 * Math.sin(b * 1.7 + now / 110);
      spec[b] = Math.max(0, Math.min(1.2, v * energy));
    }
    for (let b = 0; b < 64; b++) this.spec[b] += (spec[b] - this.spec[b]) * 0.35;
    const level = Math.min(1, energy * (0.45 + 0.45 * kick));
    const kickHit = playing && kick > this.prevKick + 0.3;
    const noteHit = playing && step !== this.prevStep && !!mel;
    return { playing: playing, tp: tp, kick: kick, snare: snare, ci: ci, pcs: PCS[ci], notes: notes, mel: mel,
      step: step, level: level, kickHit: kickHit, noteHit: noteHit, energy: energy };
  }
  wave(notes, kick, tt) {
    let v = 0;
    for (let i = 0; i < notes.length; i++) v += Math.sin(2 * Math.PI * 440 * Math.pow(2, (notes[i] - 69) / 12) * tt + i) / notes.length;
    return v + 0.6 * kick * Math.sin(2 * Math.PI * 55 * tt);
  }
  prefill() {
    // history modes never start empty: seed 44 rows from the current spectrum with a gentle drift
    while (this.rows.length < 44) {
      const i = this.rows.length, row = new Float32Array(64);
      for (let b = 0; b < 64; b++) row[b] = Math.max(0, this.spec[b] * (0.55 + 0.45 * Math.sin(i * 0.7 + b * 0.31)));
      this.rows.push(row);
    }
  }
  fade(g, W, H, a) {
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(3,3,4,' + a + ')';
    g.fillRect(0, 0, W, H);
  }
  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const cv = this.canvas;
    if (!cv) return;
    const W = this.props.width || 720, H = this.props.height || 405;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016);
    this.last = now;
    const s = this.signal(now);
    const mode = this.props.mode || 'particles';
    const A = this.props.accent || '#6E78FF';
    if (mode !== this.prevMode) { g.globalCompositeOperation = 'source-over'; g.fillStyle = '#030304'; g.fillRect(0, 0, W, H); this.prevMode = mode; }
    const fn = this['m_' + mode] || this.m_particles;
    fn.call(this, g, W, H, s, now, dt, A);
    g.globalCompositeOperation = 'source-over';
    g.shadowBlur = 0;
    g.setLineDash([]);
    this.prevKick = s.kick;
    this.prevStep = s.step;
  }
  // 01 PARTICLE FIELD: points stream through a tunnel; rings on the kick, sparks on notes
  m_particles(g, W, H, s, now, dt, A) {
    const cx = W / 2, cy = H * 0.47, f = Math.min(W, H) * 0.55;
    this.fade(g, W, H, 0.30);
    if (s.kickHit) this.rings.push({ z: 1 });
    if (s.noteHit) {
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 160;
        this.sparks.push({ x: cx + (s.mel - 74) * 6 * W / 720, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.9 });
      }
    }
    const speed = (s.playing ? 0.22 : 0.05) + 0.9 * s.kick * (s.playing ? 1 : 0.2);
    g.globalCompositeOperation = 'lighter';
    const glow = g.createRadialGradient(cx, cy, 0, cx, cy, (120 + 120 * s.kick) * W / 720);
    glow.addColorStop(0, this.hexA(A, 0.35 + 0.4 * s.kick));
    glow.addColorStop(1, this.hexA(A, 0));
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.z -= speed * dt * 1.4;
      if (r.z < 0.06) { this.rings.splice(i, 1); continue; }
      const rad = f * 0.95 / r.z;
      g.strokeStyle = this.hexA(A, 0.75 * (1 - r.z));
      g.lineWidth = 1 + 2 * (1 - r.z);
      g.beginPath(); g.ellipse(cx, cy, rad, rad * 0.62, 0, 0, Math.PI * 2); g.stroke();
    }
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      p.z -= speed * dt;
      if (p.z < 0.04) { this.parts[i] = this.newPart(1); continue; }
      const px = cx + p.x / p.z * f * 0.5, py = cy + p.y / p.z * f * 0.5;
      if (px < -4 || px > W + 4 || py < -4 || py > H + 4) continue;
      const k = 1 - p.z, sz = 0.4 + k * k * 2.6;
      g.fillStyle = p.tint ? this.hexA(A, 0.3 + k + 0.4 * s.kick) : 'rgba(242,242,242,' + Math.min(1, 0.15 + k * 0.9).toFixed(3) + ')';
      g.fillRect(px - sz / 2, py - sz / 2, sz, sz);
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) { this.sparks.splice(i, 1); continue; }
      sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.vx *= 0.96; sp.vy *= 0.96;
      g.fillStyle = 'rgba(220,224,255,' + sp.life.toFixed(3) + ')';
      g.fillRect(sp.x - 1, sp.y - 1, 2, 2);
    }
  }
  // 02 SPECTRUM TERRAIN: spectrum history as a landscape flying toward the viewer
  m_terrain(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    this.prefill();
    const iv = 55;
    if (now - this.lastPush > iv) { this.rows.unshift(Float32Array.from(this.spec)); this.lastPush = now; if (this.rows.length > 44) this.rows.pop(); }
    const frac = Math.min(1, (now - this.lastPush) / iv);
    const yh = H * 0.34, cx = W / 2, fov = W * 0.5, camH = 1.0;
    const sky = g.createLinearGradient(0, 0, 0, yh + 10);
    sky.addColorStop(0, 'rgba(3,3,4,1)');
    sky.addColorStop(1, this.hexA(A, 0.12 + 0.2 * s.kick));
    g.fillStyle = sky; g.fillRect(0, 0, W, yh + 10);
    g.strokeStyle = this.hexA(A, 0.9); g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, yh); g.lineTo(W, yh); g.stroke();
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i];
      const d = 14 - (i + frac) * (12.8 / 44);
      if (d < 1.1) continue;
      const near = 1 - (d - 1.1) / 12.9;
      const pts = [];
      let mx = 0;
      for (let b = 0; b < 64; b++) {
        const x = (b / 63 - 0.5) * 4.6;
        pts.push([cx + x * fov / d, yh + (camH - row[b] * 1.6) * fov / d]);
        mx = Math.max(mx, row[b]);
      }
      g.beginPath();
      pts.forEach((p, j) => { if (j === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      g.lineTo(cx + 2.3 * fov / d, H + 10); g.lineTo(cx - 2.3 * fov / d, H + 10); g.closePath();
      g.fillStyle = '#030304'; g.fill();
      g.beginPath();
      pts.forEach((p, j) => { if (j === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      if (mx > 0.75 && s.playing) { g.strokeStyle = this.hexA(A, 0.25 + 0.75 * near); g.shadowColor = A; g.shadowBlur = 10 * near; g.lineWidth = 1 + 1.4 * near; }
      else { g.strokeStyle = 'rgba(242,242,242,' + (0.08 + 0.7 * near).toFixed(3) + ')'; g.shadowBlur = 0; g.lineWidth = 0.8 + 0.6 * near; }
      g.stroke(); g.shadowBlur = 0;
    }
  }
  // 03 HOLO CORE: orb on the kick, radial spectrum, chord drawn on the circle of 12 notes
  m_core(g, W, H, s, now, dt, A) {
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.17;
    this.fade(g, W, H, 0.40);
    g.globalCompositeOperation = 'lighter';
    const r0 = R * (1 + 0.12 * s.kick);
    for (let i = 0; i < 128; i++) {
      const b = i < 64 ? i : 127 - i;
      const a = i / 128 * Math.PI * 2 - Math.PI / 2;
      const len = this.spec[b] * R;
      g.strokeStyle = this.spec[b] > 0.7 ? this.hexA(A, 0.95) : 'rgba(242,242,242,0.55)';
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * (r0 + 6), cy + Math.sin(a) * (r0 + 6));
      g.lineTo(cx + Math.cos(a) * (r0 + 6 + len), cy + Math.sin(a) * (r0 + 6 + len));
      g.stroke();
    }
    const orb = g.createRadialGradient(cx, cy, 0, cx, cy, r0 * 0.95);
    orb.addColorStop(0, 'rgba(255,255,255,' + (0.75 + 0.25 * s.kick).toFixed(3) + ')');
    orb.addColorStop(0.35, this.hexA(A, 0.85));
    orb.addColorStop(1, this.hexA(A, 0));
    g.fillStyle = orb; g.beginPath(); g.arc(cx, cy, r0 * 0.95, 0, Math.PI * 2); g.fill();
    const rot = now / 4000;
    [[1.75, [2, 9], 1], [2.15, [14, 6], -0.6], [2.6, [1, 5], 0.35]].forEach((rg, j) => {
      g.save(); g.translate(cx, cy); g.rotate(rot * rg[2] * Math.PI * 2); g.setLineDash(rg[1]);
      g.strokeStyle = j === 1 ? this.hexA(A, 0.45 + 0.5 * s.snare) : 'rgba(242,242,242,0.35)';
      g.lineWidth = j === 1 ? 2 : 1;
      g.beginPath(); g.arc(0, 0, R * rg[0], 0, Math.PI * 2); g.stroke(); g.restore();
    });
    g.setLineDash([]);
    const RN = R * 2.15;
    const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const pos = (pc) => { const a = pc / 12 * Math.PI * 2 - Math.PI / 2; return [cx + Math.cos(a) * RN, cy + Math.sin(a) * RN]; };
    g.strokeStyle = this.hexA(A, 0.9); g.shadowColor = A; g.shadowBlur = 14; g.lineWidth = 1.6;
    g.beginPath();
    s.pcs.forEach((pc, i) => { const p = pos(pc); if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
    g.closePath(); g.stroke(); g.shadowBlur = 0;
    g.globalCompositeOperation = 'source-over';
    g.font = '9px "JetBrains Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let pc = 0; pc < 12; pc++) {
      const p = pos(pc);
      const on = s.pcs.indexOf(pc) >= 0, root = pc === s.pcs[0], mel = s.mel && (s.mel % 12) === pc && s.playing;
      g.fillStyle = mel ? '#FFFFFF' : (on ? A : '#2A2A31');
      g.beginPath(); g.arc(p[0], p[1], root ? 6 : (on || mel ? 4.5 : 2.5), 0, Math.PI * 2); g.fill();
      g.fillStyle = on ? '#F2F2F2' : '#55555C';
      g.fillText(NAMES[pc], cx + (p[0] - cx) * 1.13, cy + (p[1] - cy) * 1.13);
    }
  }
  // 04 HUD SCOPES: grid, scope, spectrum with peak hold, XY, readouts, sweep
  m_hud(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    g.strokeStyle = 'rgba(242,242,242,0.05)'; g.lineWidth = 1;
    for (let x = 0; x < W; x += 40) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
    for (let y = 0; y < H; y += 40) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
    const oy = H * 0.44, amp = H * 0.16 * (0.25 + s.level);
    g.strokeStyle = 'rgba(242,242,242,0.18)'; g.beginPath(); g.moveTo(0, oy); g.lineTo(W, oy); g.stroke();
    g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const y = oy - this.wave(s.notes, s.kick, x / W * 0.02) * amp;
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.strokeStyle = '#F2F2F2'; g.lineWidth = 1.4; g.shadowColor = A; g.shadowBlur = 10; g.stroke(); g.shadowBlur = 0;
    const bw = (W - 80) / 64, by = H - 26;
    for (let b = 0; b < 64; b++) {
      const v = this.spec[b];
      this.peaks[b] = Math.max(v, this.peaks[b] - dt * 0.35);
      const hgt = v * H * 0.2;
      g.fillStyle = v > 0.7 ? A : 'rgba(242,242,242,0.6)';
      g.fillRect(40 + b * bw, by - hgt, bw - 2, hgt);
      g.fillStyle = '#F2F2F2';
      g.fillRect(40 + b * bw, by - this.peaks[b] * H * 0.2 - 2, bw - 2, 1.5);
    }
    const lx = W - 92, ly = 88, lr = 58;
    g.strokeStyle = 'rgba(242,242,242,0.25)';
    g.beginPath(); g.arc(lx, ly, lr, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(lx - lr, ly); g.lineTo(lx + lr, ly); g.moveTo(lx, ly - lr); g.lineTo(lx, ly + lr); g.stroke();
    const f1 = 440 * Math.pow(2, (s.notes[0] - 69) / 12), f2 = 440 * Math.pow(2, (s.notes[2] - 69) / 12);
    g.beginPath();
    for (let i = 0; i <= 400; i++) {
      const tt = i / 400 * 0.05 + now / 1000 * 0.002, sc = lr * 0.85 * (0.4 + s.level * 0.6);
      const x = lx + Math.sin(2 * Math.PI * f1 * tt) * sc, y = ly + Math.sin(2 * Math.PI * f2 * tt + now / 600) * sc;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.strokeStyle = this.hexA(A, 0.9); g.lineWidth = 1; g.stroke();
    const NAMES = ['Am7', 'Fmaj7', 'C', 'G'];
    const pk = 20 * Math.log10(Math.max(0.05, s.level)) - 1.2;
    const rows = [['BPM', '140.0'], ['KEY', 'A MIN'], ['CHORD', NAMES[s.ci]], ['PEAK', pk.toFixed(1) + ' dB'], ['VOICES', String(s.notes.length).padStart(2, '0')]];
    g.font = '10px "JetBrains Mono", monospace'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    rows.forEach((r, i) => { g.fillStyle = '#8A8A8A'; g.fillText(r[0], 18, 30 + i * 18); g.fillStyle = '#F2F2F2'; g.fillText(r[1], 78, 30 + i * 18); });
    const sw = ((now / 2000) % 1) * W;
    const sg = g.createLinearGradient(sw - 60, 0, sw, 0);
    sg.addColorStop(0, this.hexA(A, 0)); sg.addColorStop(1, this.hexA(A, 0.22));
    g.fillStyle = sg; g.fillRect(sw - 60, 0, 60, H);
  }
  // 05 WARP GRID: wireframe floor and ceiling rushing past; the floor bends on the kick
  m_warp(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    const cx = W / 2, hy = H * 0.5, fov = H * 0.62, sp = 0.6;
    this.warpZ += dt * (s.playing ? 2.2 + 5 * s.level : 0.4);
    const off = this.warpZ % sp, base = Math.floor(this.warpZ / sp);
    const bend = 26 * s.kick;
    const hz = g.createLinearGradient(0, hy - 40, 0, hy + 40);
    hz.addColorStop(0, this.hexA(A, 0)); hz.addColorStop(0.5, this.hexA(A, 0.35 + 0.3 * s.kick)); hz.addColorStop(1, this.hexA(A, 0));
    g.fillStyle = hz; g.fillRect(0, hy - 40, W, 80);
    for (const sideSign of [1, -1]) {
      for (let i = 30; i >= 0; i--) {
        const d = sp * (i + 1) - off;
        if (d < 0.25) continue;
        const y = hy + sideSign * (fov / d + (sideSign > 0 ? bend / d : 0));
        const a = Math.max(0, 1 - d / 18);
        const hot = ((base + i) % 4) === 0;
        g.strokeStyle = hot ? this.hexA(A, a) : 'rgba(242,242,242,' + (a * 0.6).toFixed(3) + ')';
        g.lineWidth = hot ? 1.5 : 1;
        g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
      }
      for (let xw = -12; xw <= 12; xw++) {
        g.strokeStyle = 'rgba(242,242,242,0.22)'; g.lineWidth = 1;
        g.beginPath();
        g.moveTo(cx + xw * fov / 0.3, hy + sideSign * fov / 0.3);
        g.lineTo(cx + xw * fov / 18, hy + sideSign * fov / 18);
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'lighter';
    const fl = g.createRadialGradient(cx, hy, 0, cx, hy, 90 + 80 * s.kick);
    fl.addColorStop(0, 'rgba(255,255,255,' + (0.5 + 0.5 * s.kick).toFixed(3) + ')'); fl.addColorStop(0.2, this.hexA(A, 0.5)); fl.addColorStop(1, this.hexA(A, 0));
    g.fillStyle = fl; g.fillRect(cx - 200, hy - 200, 400, 400);
  }
  // 06 AURORA: five ribbons of light, one per band group, breathing with the music
  m_aurora(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 0.22);
    g.globalCompositeOperation = 'lighter';
    const cols = [A, '#F2F2F2', '#7FE7FF', A, '#B9B9C0'];
    for (let k = 0; k < 5; k++) {
      const e = this.band(k * 12, k * 12 + 12);
      const y0 = H * (0.28 + 0.11 * k);
      const top = [], bot = [];
      for (let x = -10; x <= W + 10; x += 6) {
        const y = y0 + Math.sin(x * 0.007 * (k + 1) + now / 1000 * (0.5 + 0.18 * k)) * (18 + 80 * e)
          + Math.sin(x * 0.019 + now / 700 * (k % 2 ? 1 : -1)) * 14 * e;
        const th = 4 + 26 * e * (0.55 + 0.45 * Math.sin(x * 0.011 + now / 900 + k));
        top.push([x, y - th]); bot.push([x, y + th]);
      }
      g.beginPath();
      top.forEach((p, i) => { if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      for (let i = bot.length - 1; i >= 0; i--) g.lineTo(bot[i][0], bot[i][1]);
      g.closePath();
      g.fillStyle = this.hexA(cols[k], 0.05 + 0.12 * e); g.fill();
      g.beginPath();
      top.forEach((p, i) => { const y = (p[1] + bot[i][1]) / 2; if (i === 0) g.moveTo(p[0], y); else g.lineTo(p[0], y); });
      g.strokeStyle = this.hexA(cols[k], 0.25 + 0.6 * e); g.lineWidth = 1.2; g.stroke();
    }
  }
  // 07 ORBITS: every held note is a planet; higher notes orbit farther and slower
  m_orbits(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 0.18);
    const cx = W / 2, cy = H / 2, sc = Math.min(W, H) * 0.0095;
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = 'rgba(242,242,242,0.06)'; g.lineWidth = 1;
    for (let r = 1; r <= 5; r++) { g.beginPath(); g.ellipse(cx, cy, r * 34 * sc, r * 34 * sc * 0.55, 0, 0, Math.PI * 2); g.stroke(); }
    g.globalCompositeOperation = 'lighter';
    const core = g.createRadialGradient(cx, cy, 0, cx, cy, 26 * sc * (1 + 0.3 * s.kick));
    core.addColorStop(0, 'rgba(255,255,255,0.9)'); core.addColorStop(0.4, this.hexA(A, 0.8)); core.addColorStop(1, this.hexA(A, 0));
    g.fillStyle = core; g.beginPath(); g.arc(cx, cy, 26 * sc * (1 + 0.3 * s.kick), 0, Math.PI * 2); g.fill();
    s.notes.forEach((n) => {
      const r = (20 + (n - 36) * 3.4) * sc;
      if (this.orbitAng[n] === undefined) this.orbitAng[n] = Math.random() * Math.PI * 2;
      this.orbitAng[n] += dt * 2.4 / Math.pow(r / (40 * sc), 1.5) * (s.playing ? 1 : 0.2);
      const a = this.orbitAng[n];
      const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r * 0.55;
      const isMel = n === s.mel, isRoot = (n % 12) === s.pcs[0];
      g.fillStyle = isMel ? '#FFFFFF' : (isRoot ? A : 'rgba(242,242,242,0.85)');
      g.beginPath(); g.arc(px, py, isMel ? 4 : (isRoot ? 3.6 : 2.6), 0, Math.PI * 2); g.fill();
      if (isMel) { g.strokeStyle = this.hexA(A, 0.4); g.lineWidth = 1; g.beginPath(); g.moveTo(cx, cy); g.lineTo(px, py); g.stroke(); }
    });
  }
  // 08 RIDGELINES: the spectrum's history stacked as ridges, peaking in the centre
  m_ridges(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    this.prefill();
    if (now - this.lastPush > 70) { this.rows.unshift(Float32Array.from(this.spec)); this.lastPush = now; if (this.rows.length > 44) this.rows.pop(); }
    const N = Math.min(26, this.rows.length), x0 = W * 0.12, x1 = W * 0.88, top = H * 0.16, step = (H * 0.78) / 26;
    for (let i = N - 1; i >= 0; i--) {
      const row = this.rows[i];
      const yb = top + (26 - i) * step;
      const pts = [];
      let mx = 0;
      for (let b = 0; b < 64; b++) {
        const u = b / 63, win = 0.3 + 0.7 * Math.exp(-Math.pow((u - 0.5) / 0.2, 2));
        pts.push([x0 + u * (x1 - x0), yb - row[b] * 70 * win * H / 405]);
        mx = Math.max(mx, row[b]);
      }
      g.beginPath();
      pts.forEach((p, j) => { if (j === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      g.lineTo(x1, yb + 2); g.lineTo(x0, yb + 2); g.closePath();
      g.fillStyle = '#030304'; g.fill();
      g.beginPath();
      pts.forEach((p, j) => { if (j === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      const front = 1 - i / 26;
      g.strokeStyle = (i === 0 || (mx > 0.85 && s.playing)) ? this.hexA(A, 0.5 + 0.5 * front) : 'rgba(242,242,242,' + (0.15 + 0.75 * front).toFixed(3) + ')';
      g.lineWidth = i === 0 ? 1.8 : 1.1;
      g.stroke();
    }
  }
  // 09 KALEIDO: the waveform wrapped into a six-fold mirrored polar scope
  m_kaleido(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 0.24);
    g.globalCompositeOperation = 'lighter';
    const cx = W / 2, cy = H / 2, R0 = Math.min(W, H) * 0.16, R1 = Math.min(W, H) * 0.2 * (0.4 + s.level);
    const pts = [];
    for (let j = 0; j <= 96; j++) pts.push(this.wave(s.notes, s.kick, j / 96 * 0.012 + now / 1000 * 0.0005));
    const rot = now / 6000 * Math.PI * 2;
    for (let k = 0; k < 6; k++) {
      for (const mir of [1, -1]) {
        g.beginPath();
        for (let j = 0; j <= 96; j++) {
          const th = rot + k * Math.PI / 3 + mir * j / 96 * Math.PI / 6;
          const r = R0 + pts[j] * R1;
          const x = cx + Math.cos(th) * r, y = cy + Math.sin(th) * r;
          if (j === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.strokeStyle = k % 2 ? this.hexA(A, 0.85) : 'rgba(242,242,242,0.7)';
        g.lineWidth = 1.2; g.stroke();
      }
    }
    g.beginPath();
    for (let k = 0; k <= 12; k++) {
      const th = -rot * 1.5 + k * Math.PI / 6, r = (k % 2 ? 0.35 : 0.8) * R0 * (1 + 0.25 * s.kick);
      const x = cx + Math.cos(th) * r, y = cy + Math.sin(th) * r;
      if (k === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.strokeStyle = this.hexA(A, 0.9); g.lineWidth = 1.5; g.stroke();
  }
  // 10 HYPERSPACE: star streaks from the centre; the drop throws them into light speed
  m_hyper(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 0.35);
    g.globalCompositeOperation = 'lighter';
    const cx = W / 2, cy = H / 2, Rm = Math.hypot(W, H) / 2;
    const speed = (s.playing ? 0.35 + 2.2 * s.level + 4 * s.kick : 0.08);
    for (let i = 0; i < this.stars.length; i++) {
      const st = this.stars[i];
      st.d += speed * dt * (0.15 + st.d);
      if (st.d > 1.15) { this.stars[i] = this.newStar(0); continue; }
      const len = Math.min(st.d, 0.015 + speed * 0.035 * st.d);
      const r1 = st.d * Rm, r2 = (st.d - len) * Rm;
      g.strokeStyle = st.tint ? this.hexA(A, st.d) : 'rgba(242,242,242,' + Math.min(1, st.d * 1.1).toFixed(3) + ')';
      g.lineWidth = 0.6 + st.d * 1.6;
      g.beginPath();
      g.moveTo(cx + Math.cos(st.a) * r2, cy + Math.sin(st.a) * r2);
      g.lineTo(cx + Math.cos(st.a) * r1, cy + Math.sin(st.a) * r1);
      g.stroke();
    }
    const fl = g.createRadialGradient(cx, cy, 0, cx, cy, 60 + 60 * s.kick);
    fl.addColorStop(0, this.hexA(A, 0.5 * s.kick + 0.1)); fl.addColorStop(1, this.hexA(A, 0));
    g.fillStyle = fl; g.fillRect(cx - 130, cy - 130, 260, 260);
  }
  // 11 NOTE RAIN: columns of note names and frequencies; the chord's columns light up
  m_rain(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    const cw = 14, n = Math.floor(W / cw), NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    if (this.cols.length !== n) {
      this.cols = [];
      for (let i = 0; i < n; i++) {
        const glyphs = [];
        for (let j = 0; j < 16; j++) glyphs.push(Math.random() < 0.6 ? NAMES[Math.floor(Math.random() * 12)] : String(Math.floor(Math.random() * 10)));
        this.cols.push({ y: Math.random() * H, v: 40 + Math.random() * 110, glyphs: glyphs });
      }
    }
    g.font = '12px "JetBrains Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const c = this.cols[i];
      c.y += c.v * dt * (s.playing ? 0.6 + 1.2 * s.level : 0.2);
      if (c.y > H + 16 * 14) c.y = -10;
      const pc = i % 12, lit = s.pcs.indexOf(pc) >= 0 && s.playing;
      for (let j = 0; j < 16; j++) {
        const y = c.y - j * 14;
        if (y < -10 || y > H + 10) continue;
        const a = (1 - j / 16) * (lit ? 1 : 0.45);
        g.fillStyle = j === 0 ? (lit || s.kick > 0.6 ? '#FFFFFF' : 'rgba(242,242,242,0.8)') : (lit ? this.hexA(A, a) : 'rgba(138,138,138,' + a.toFixed(3) + ')');
        g.fillText(c.glyphs[(j + Math.floor(c.y / 14)) % 16], i * cw + cw / 2, y);
      }
    }
  }
  // 12 SKYLINE: the spectrum as an isometric city of light
  m_skyline(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    const nx = 16, ny = 4, sx = W / 30, sy = sx * 0.42;
    const ox = W / 2 - (nx - ny) / 2 * sx, oy = H * 0.92 - (nx + ny) * sy;
    g.strokeStyle = 'rgba(242,242,242,0.06)'; g.lineWidth = 1;
    for (let i = 0; i <= nx; i++) { g.beginPath(); g.moveTo(ox + i * sx, oy + i * sy); g.lineTo(ox + (i - ny) * sx, oy + (i + ny) * sy); g.stroke(); }
    for (let j = 0; j <= ny; j++) { g.beginPath(); g.moveTo(ox - j * sx, oy + j * sy); g.lineTo(ox + (nx - j) * sx, oy + (nx + j) * sy); g.stroke(); }
    const cells = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) cells.push([i, j]);
    cells.sort((p, q) => (p[0] + p[1]) - (q[0] + q[1]));
    cells.forEach((c) => {
      const i = c[0], j = c[1], b = j * nx + i, v = this.spec[Math.min(63, b)];
      const h = 4 + v * 125 * H / 405;
      const x = ox + (i - j) * sx, y = oy + (i + j) * sy;
      const top = [[x, y - h], [x + sx, y + sy - h], [x, y + 2 * sy - h], [x - sx, y + sy - h]];
      g.fillStyle = '#16161B';
      g.beginPath(); g.moveTo(x - sx, y + sy - h); g.lineTo(x, y + 2 * sy - h); g.lineTo(x, y + 2 * sy); g.lineTo(x - sx, y + sy); g.closePath(); g.fill();
      g.fillStyle = '#0E0E12';
      g.beginPath(); g.moveTo(x, y + 2 * sy - h); g.lineTo(x + sx, y + sy - h); g.lineTo(x + sx, y + sy); g.lineTo(x, y + 2 * sy); g.closePath(); g.fill();
      g.fillStyle = v > 0.7 && s.playing ? A : 'rgba(242,242,242,' + (0.35 + 0.6 * v).toFixed(3) + ')';
      g.beginPath(); top.forEach((p, k) => { if (k === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); }); g.closePath(); g.fill();
    });
  }
  // 13 HEX TUNNEL: rotating hexagons rushing toward the viewer, thick where the band is loud
  m_hex(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 0.4);
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.12;
    this.hexZ += dt * (s.playing ? 0.18 + 0.7 * s.level : 0.04);
    const N = 18;
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < N; i++) {
      const z = 1 - ((i / N + this.hexZ) % 1) * 0.96;
      const r = R / z, e = this.spec[Math.floor(i / N * 48)];
      const rot = now / 3000 + z * 1.2;
      g.beginPath();
      for (let k = 0; k <= 6; k++) {
        const a = rot + k * Math.PI / 3;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (k === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      const a = Math.min(1, (1 - z) * 1.4);
      g.strokeStyle = e > 0.6 && s.playing ? this.hexA(A, a) : 'rgba(242,242,242,' + (a * 0.6).toFixed(3) + ')';
      g.lineWidth = 0.8 + e * 4 * (1 - z);
      g.stroke();
    }
  }
  // 14 STRING HARP: 32 strings, each a band, vibrating as standing waves; chord strings glow
  m_harp(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    const n = 32, x0 = W * 0.08, x1 = W * 0.92, y0 = H * 0.12, y1 = H * 0.88;
    for (let k = 0; k < n; k++) {
      const x = x0 + (x1 - x0) * k / (n - 1), e = this.spec[k * 2];
      const lit = s.pcs.indexOf(k % 12) >= 0 && s.playing;
      const ph = Math.sin(now / 1000 * Math.PI * 2 * (3 + k * 0.35));
      g.beginPath();
      for (let j = 0; j <= 24; j++) {
        const u = j / 24, y = y0 + (y1 - y0) * u;
        const dx = Math.sin(Math.PI * u) * e * 16 * ph;
        if (j === 0) g.moveTo(x + dx, y); else g.lineTo(x + dx, y);
      }
      g.strokeStyle = lit ? this.hexA(A, 0.5 + 0.5 * e) : 'rgba(242,242,242,' + (0.18 + 0.6 * e).toFixed(3) + ')';
      g.lineWidth = lit ? 1.6 : 1;
      if (lit) { g.shadowColor = A; g.shadowBlur = 8; }
      g.stroke(); g.shadowBlur = 0;
      g.fillStyle = lit ? A : '#2A2A31';
      g.fillRect(x - 1.5, y0 - 6, 3, 3); g.fillRect(x - 1.5, y1 + 3, 3, 3);
    }
  }
  // 15 BLOOM: rose curves with as many petals as the chord has notes, turning slowly
  m_bloom(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 0.16);
    g.globalCompositeOperation = 'lighter';
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.38;
    const k = s.pcs.length + 2;
    [[1, 0.9, A], [0.72, -0.6, '#F2F2F2'], [0.48, 0.4, A]].forEach((L, li) => {
      g.beginPath();
      for (let j = 0; j <= 360; j++) {
        const th = j / 360 * Math.PI * 2;
        const e = this.spec[Math.floor(j / 360 * 63)];
        const r = R * L[0] * (0.25 + 0.75 * Math.abs(Math.cos(k * th / 2 + now / 3000 * L[1]))) * (0.6 + 0.5 * e) * (1 + 0.08 * s.kick);
        const x = cx + Math.cos(th) * r, y = cy + Math.sin(th) * r;
        if (j === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      g.strokeStyle = this.hexA(L[2], li === 1 ? 0.55 : 0.8); g.lineWidth = 1.2; g.stroke();
      g.fillStyle = this.hexA(L[2], 0.03); g.fill();
    });
  }
  // 16 HALFTONE: a dot screen; rings ripple out on every kick, the spectrum rises as columns
  m_halftone(g, W, H, s, now, dt, A) {
    this.fade(g, W, H, 1);
    if (s.kickHit) this.waves.push({ r: 0, a: 1 });
    const cols = 48, cell = W / cols, rows = Math.floor(H / cell), cx = W / 2, cy = H / 2;
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i]; w.r += 320 * dt * W / 720; w.a *= Math.pow(0.25, dt);
      if (w.a < 0.03) this.waves.splice(i, 1);
    }
    for (let c = 0; c < cols; c++) {
      const e = this.spec[Math.floor(c / cols * 64)];
      for (let r = 0; r < rows; r++) {
        const x = (c + 0.5) * cell, y = (r + 0.5) * cell;
        let v = 0.06;
        const d = Math.hypot(x - cx, y - cy);
        for (let i = 0; i < this.waves.length; i++) v += this.waves[i].a * Math.exp(-Math.pow((d - this.waves[i].r) / 16, 2));
        if ((rows - 1 - r) / rows < e * 0.8) v += 0.5;
        v = Math.min(1, v);
        g.fillStyle = v > 0.8 && s.playing ? A : 'rgba(242,242,242,' + (0.25 + 0.7 * v).toFixed(3) + ')';
        g.beginPath(); g.arc(x, y, cell * 0.46 * v, 0, Math.PI * 2); g.fill();
      }
    }
  }
  renderVals() {
    const w = this.props.width || 720, h = this.props.height || 405;
    const mode = this.props.mode || 'particles';
    const names = { particles: 'Particle field', terrain: 'Spectrum terrain', core: 'Holographic core', hud: 'HUD scopes',
      warp: 'Warp grid', aurora: 'Aurora ribbons', orbits: 'Note orbits', ridges: 'Ridgelines', kaleido: 'Kaleido scope',
      hyper: 'Hyperspace', rain: 'Note rain', skyline: 'Skyline', hex: 'Hex tunnel', harp: 'String harp', bloom: 'Bloom', halftone: 'Halftone' };
    return { w: w, h: h, aria: 'Sweet Melody stage visual: ' + (names[mode] || mode), setCanvas: (el) => { this.canvas = el; } };
  }
}
