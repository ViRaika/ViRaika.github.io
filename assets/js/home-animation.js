/* ============================================================
   home-animation.js — the photon moon (live)
   The moon is a probability density. Out of focus it is a soft, lit sphere;
   the liquid-glass lens resolves it. Inside the lens every photon is a live
   sample of that density (drifting, twinkling, being re-drawn from it), and a
   set of Metropolis walkers keep wandering through it, leaving fading trails
   with pulses travelling along them. The sphere itself is baked once; the
   particles are simulated and drawn every frame, only where the lens is.
   ============================================================ */
(function () {
  if (window.__vrHomeTerrainStop) window.__vrHomeTerrainStop();

  var canvas = document.getElementById('home-canvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d', { alpha: true });
  var home = canvas.closest ? canvas.closest('.vr-home') : null;
  var reduceMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  var reduced = reduceMq.matches;
  var gated = document.documentElement.classList.contains('vr-js');

  var PI = Math.PI, TAU = PI * 2;
  var raf = 0, resizeTimer = 0, paused = false, vis = true, io = null;
  var W = 1, H = 1, DPR = 1;
  var started = !gated, tStart = 0, simT = reduced ? 9 : 0, lastTs = 0;
  var pinned = typeof window.__vrQ === 'number';                  // test hook: pin the quality level
  var quality = pinned ? window.__vrQ : 0, ftSum = 0, ftN = 0;

  /* ── palette: Midnight & Champagne (mirrors the CSS tokens) ── */
  var INK = '21,29,46', PEARL = '253,250,243', CHAMP = '242,222,184', GOLD = '222,182,114', GOLDHI = '255,238,200',
      DUSK = '66,86,118', SLATE = '42,53,73', TEAL = '84,122,140', BLUSH = '226,184,156';

  /* ── helpers ── */
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function sstep(a, b, x) { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }
  function easeOut(x) { x = clamp(x, 0, 1); return 1 - Math.pow(1 - x, 3); }
  function easeOutBack(x) { x = clamp(x, 0, 1); var c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); }
  function seeded(seed) { var s = seed >>> 0; return function () { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return (s >>> 0) / 4294967295; }; }
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(TAU * r()); }
  function mk(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  /* ── the moon's terrain: maria (broad dark seas) and craters, in unit-disc coordinates ── */
  var mrng = seeded(2027), craters = [];
  var maria = [[-0.30, -0.10, 0.30, 0.50], [0.20, -0.32, 0.20, 0.42], [0.32, 0.22, 0.28, 0.46],
               [-0.10, 0.42, 0.18, 0.34], [-0.48, 0.30, 0.12, 0.26], [0.06, 0.02, 0.16, 0.28]];
  for (var ci = 0; ci < 120; ci++) {
    var cr = 0.010 + 0.080 * Math.pow(mrng(), 2.6), ca = mrng() * TAU, cd = Math.sqrt(mrng()) * 0.94;
    craters.push({ x: Math.cos(ca) * cd, y: Math.sin(ca) * cd, r: cr, k: mrng() });
  }
  var LXv = -0.55, LYv = -0.50, LZv = 0.67;                       // key light: upper left, towards the viewer
  (function () { var l = Math.sqrt(LXv * LXv + LYv * LYv + LZv * LZv); LXv /= l; LYv /= l; LZv /= l; })();

  /* ── geometry + layers (rebuilt on resize / quality change) ── */
  var LEVELS = [
    { photons: 8400, walkers: 22, dust: 300, dpr: 2,    G: 440 },
    { photons: 5600, walkers: 16, dust: 220, dpr: 1.5,  G: 360 },
    { photons: 3400, walkers: 11, dust: 150, dpr: 1.25, G: 280 }
  ];
  var MAG = 1.12;                        // lens magnification
  var mcx = 0, mcy = 0, MR = 200, FS = 1, base = null, sharp = null, bx = 0, by = 0, bw = 1, bh = 1;
  var sx0 = 0, sy0 = 0, sw0 = 1, sh0 = 1, sratio = 1, parts = {};

  function layout() {
    var rect = canvas.getBoundingClientRect();
    W = Math.max(1, rect.width); H = Math.max(1, rect.height);
    var lv = LEVELS[quality];
    if (window.innerWidth < 768 && quality === 0) lv = LEVELS[1];   // lighter on phones
    DPR = Math.min(window.devicePixelRatio || 1, lv.dpr);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    mcx = W * 0.5; mcy = H * 0.5;
    MR = clamp(Math.min(W * 0.36, H * 0.37), 100, 320);
    FS = clamp(MR / 300, 0.6, 1.1);                                 // size factor for dots, trails, glows
    var tA = performance.now();
    buildMoon(lv);
    var tB = performance.now();
    buildLife(lv);
    parts.life = Math.round(performance.now() - tB); parts.moon = Math.round(tB - tA);
  }

  /* separable box blur (zero-padded); three passes approximate a Gaussian */
  function boxBlur(a, w, h, r) {
    var tmp = new Float32Array(a.length), x, y, sum, inv = 1 / (2 * r + 1), add, rem;
    for (y = 0; y < h; y++) {
      sum = 0; for (x = -r; x <= r; x++) sum += (x >= 0 && x < w) ? a[y * w + x] : 0;
      for (x = 0; x < w; x++) {
        tmp[y * w + x] = sum * inv;
        add = x + r + 1; rem = x - r;
        sum += (add < w ? a[y * w + add] : 0) - (rem >= 0 ? a[y * w + rem] : 0);
      }
    }
    for (x = 0; x < w; x++) {
      sum = 0; for (y = -r; y <= r; y++) sum += (y >= 0 && y < h) ? tmp[y * w + x] : 0;
      for (y = 0; y < h; y++) {
        a[y * w + x] = sum * inv;
        add = y + r + 1; rem = y - r;
        sum += (add < h ? tmp[add * w + x] : 0) - (rem >= 0 ? tmp[rem * w + x] : 0);
      }
    }
  }

  /* smooth value noise on a 64x64 wrapped lattice (surface grain) */
  var NZ = null;
  function vnoise(u, v, f) {
    var x = (u * 0.5 + 0.5) * f, y = (v * 0.5 + 0.5) * f, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var x0 = xi & 63, x1 = (xi + 1) & 63, y0 = yi & 63, y1 = (yi + 1) & 63;
    var a = NZ[y0 * 64 + x0], b = NZ[y0 * 64 + x1], c = NZ[y1 * 64 + x0], d = NZ[y1 * 64 + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  /* ── the lit sphere, baked once ──
     A heightfield of craters gives the surface relief; every pixel is then lit from the key light with a
     wrapped-Lambert term (soft terminator), cool earthshine on the dark limb, a faint sheen, and maria tint.
     Also returns the "darkness" map — the probability density the photons and walkers sample. */
  var texCv = null, densG = null, Gd = 1;
  var BUMP = 0.30;

  function bakeMoon(G) {
    if (!NZ) { var nr = seeded(515); NZ = new Float32Array(4096); for (var q = 0; q < 4096; q++) NZ[q] = nr(); }
    var n = G * G, hh = new Float32Array(n), i, j, k, c, cx, cy, rp, dep, x0, x1, y0, y1, dx, dy, d, h;

    for (k = 0; k < craters.length; k++) {
      c = craters[k];
      cx = (c.x + 1) * 0.5 * G; cy = (c.y + 1) * 0.5 * G; rp = Math.max(1.5, c.r * 0.5 * G);
      dep = c.r * (0.26 + 0.30 * c.k);
      x0 = Math.max(1, Math.floor(cx - rp * 1.9)); x1 = Math.min(G - 2, Math.ceil(cx + rp * 1.9));
      y0 = Math.max(1, Math.floor(cy - rp * 1.9)); y1 = Math.min(G - 2, Math.ceil(cy + rp * 1.9));
      for (j = y0; j <= y1; j++) {
        for (i = x0; i <= x1; i++) {
          dx = (i + 0.5 - cx) / rp; dy = (j + 0.5 - cy) / rp; d = Math.sqrt(dx * dx + dy * dy);
          h = d < 1 ? -dep * (1 - d * d) : 0;                                   // bowl
          h += dep * 0.42 * Math.exp(-((d - 1.02) * (d - 1.02)) / 0.06);         // raised rim
          hh[j * G + i] += h;
        }
      }
    }

    var rgba = new Uint8ClampedArray(n * 4), dens = new Float32Array(n);
    var hx = LXv, hy = LYv, hz = LZv + 1, hl = Math.sqrt(hx * hx + hy * hy + hz * hz); hx /= hl; hy /= hl; hz /= hl;
    var mn = maria.length, mcut = [], minv = [];
    for (k = 0; k < mn; k++) { mcut.push(9 * maria[k][2] * maria[k][2]); minv.push(1 / (2 * maria[k][2] * maria[k][2])); }
    var kG = G * 0.25 * BUMP, u, v, r2, r, z, gx, gy, zf, nx, ny, nl, dl, w, df, s, cr, cg, cb, ma, m, d2, nzv, alb, rim, cool, sp, hv, lum, p4, outside;

    for (j = 0; j < G; j++) {
      for (i = 0; i < G; i++) {
        u = (i + 0.5) / G * 2 - 1; v = (j + 0.5) / G * 2 - 1;
        r2 = u * u + v * v; outside = r2 > 1;
        if (r2 > 1.09) { dens[j * G + i] = 0; continue; }                          // far corners are never sampled
        if (outside) { r = Math.sqrt(r2); u /= r; v /= r; r2 = 1; }               // extend the limb outward (no dark fringe when scaled)
        z = Math.sqrt(Math.max(0, 1 - r2));
        gx = 0; gy = 0;
        if (!outside && i > 0 && i < G - 1 && j > 0 && j < G - 1) {
          gx = (hh[j * G + i + 1] - hh[j * G + i - 1]) * kG;
          gy = (hh[(j + 1) * G + i] - hh[(j - 1) * G + i]) * kG;
        }
        zf = 0.25 + 0.75 * z;                                                      // relief foreshortens toward the limb
        nx = u - gx * zf; ny = v - gy * zf; nl = Math.sqrt(nx * nx + ny * ny + z * z) || 1;
        dl = (nx * LXv + ny * LYv + z * LZv) / nl;
        w = clamp((dl + 0.20) / 1.20, 0, 1);                                       // wrapped light: the terminator is a soft ramp, not a line
        df = 0.55 * w + 0.45 * (w * w * (3 - 2 * w));

        if (df < 0.28) { s = df / 0.28; cr = 40 + 64 * s; cg = 52 + 68 * s; cb = 78 + 66 * s; }               // midnight shadow
        else if (df < 0.56) { s = (df - 0.28) / 0.28; cr = 104 + 100 * s; cg = 120 + 81 * s; cb = 144 + 54 * s; }   // → steel → warm grey: the terminator turns cool to warm
        else if (df < 0.82) { s = (df - 0.56) / 0.26; cr = 204 + 42 * s; cg = 201 + 37 * s; cb = 198 + 24 * s; }   // → pearl
        else { s = (df - 0.82) / 0.18; cr = 246 + 9 * s; cg = 238 + 10 * s; cb = 222 + 11 * s; }                  // → champagne highlight

        ma = 0;
        for (k = 0; k < mn; k++) {
          m = maria[k]; dx = u - m[0]; dy = v - m[1]; d2 = dx * dx + dy * dy;
          if (d2 < mcut[k]) ma += m[3] * Math.exp(-d2 * minv[k]);
        }
        if (ma > 0.8) ma = 0.8;
        nzv = vnoise(u, v, 9) * 0.6 + vnoise(u, v, 27) * 0.4;
        alb = 1 - 0.30 * ma + (nzv - 0.5) * 0.12;
        cr *= alb; cg *= alb; cb *= (alb + 0.06 * ma);

        rim = 1 - z; rim = rim * rim * rim;                                         // atmospheric scatter / earthshine on the limb
        cool = rim * (1 - 0.65 * df) * 0.85;                                        // steel-teal earthshine on the dark limb
        cr += 44 * cool + 34 * rim * df; cg += 72 * cool + 22 * rim * df; cb += 80 * cool + 2 * rim * df;   // …and a thin gold rim-light on the lit limb
        hv = (nx * hx + ny * hy + z * hz) / nl;
        if (hv > 0.82) { sp = Math.pow(hv, 28) * 0.07 * df * 255; cr += sp; cg += sp; cb += sp; }

        p4 = (j * G + i) * 4;
        rgba[p4] = cr; rgba[p4 + 1] = cg; rgba[p4 + 2] = cb; rgba[p4 + 3] = 255;
        lum = (0.3 * Math.min(255, cr) + 0.59 * Math.min(255, cg) + 0.11 * Math.min(255, cb)) / 255;
        dens[j * G + i] = outside ? 0 : clamp((0.95 - lum) / 0.75, 0, 1);
      }
    }
    texCv = mk(G, G);
    var tc = texCv.getContext('2d'), id = tc.createImageData(G, G);
    id.data.set(rgba); tc.putImageData(id, 0, 0);
    densG = dens; Gd = G;
  }

  /* erase everything outside radius R softly (anti-aliased limb — no stroke, no outline) */
  function limbMask(c, cx, cy, R, soft) {
    c.globalCompositeOperation = 'destination-in';
    var g = c.createRadialGradient(cx, cy, Math.max(0, R - soft * 1.4), cx, cy, R + soft * 0.6);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    c.globalCompositeOperation = 'source-over';
  }

  /* what surrounds a floating moon: a soft cast shadow away from the light, a warm glow on the lit side,
     and a cool scatter hugging the dark limb. Coordinates: moon centre (cx,cy), radius R. */
  function atmosphere(c, cx, cy, R) {
    var g, gx, gy;
    gx = cx + 0.17 * R; gy = cy + 0.22 * R;
    g = c.createRadialGradient(gx, gy, 0, gx, gy, R);
    g.addColorStop(0, 'rgba(' + INK + ',0.26)'); g.addColorStop(0.6, 'rgba(' + INK + ',0.11)'); g.addColorStop(1, 'rgba(' + INK + ',0)');
    c.fillStyle = g; c.fillRect(cx - 1.5 * R, cy - 1.5 * R, 3 * R, 3 * R);

    gx = cx - 0.05 * R; gy = cy - 0.06 * R;
    g = c.createRadialGradient(gx, gy, 0, gx, gy, 1.28 * R);
    g.addColorStop(0, 'rgba(255,242,214,0.52)'); g.addColorStop(0.70, 'rgba(255,236,200,0.40)');
    g.addColorStop(0.80, 'rgba(248,224,176,0.31)'); g.addColorStop(0.90, 'rgba(238,208,150,0.13)'); g.addColorStop(1, 'rgba(232,200,140,0)');
    c.fillStyle = g; c.fillRect(cx - 1.5 * R, cy - 1.5 * R, 3 * R, 3 * R);

    gx = cx + 0.04 * R; gy = cy + 0.05 * R;
    g = c.createRadialGradient(gx, gy, R * 0.86, gx, gy, 1.2 * R);
    g.addColorStop(0, 'rgba(' + TEAL + ',0)'); g.addColorStop(0.18, 'rgba(' + TEAL + ',0.20)');
    g.addColorStop(0.50, 'rgba(' + TEAL + ',0.06)'); g.addColorStop(1, 'rgba(' + TEAL + ',0)');
    c.fillStyle = g; c.fillRect(cx - 1.5 * R, cy - 1.5 * R, 3 * R, 3 * R);
  }

  function buildMoon(lv) {
    var G = Math.min(lv.G, Math.max(160, Math.round(MR * 2 * 1.7))), i, k, p, a, q;
    var t0 = performance.now();
    bakeMoon(G);
    parts.bake = Math.round(performance.now() - t0); t0 = performance.now();

    /* 1 — haze: the same sphere, blurred = a moon out of focus (lit side, soft terminator and aura all survive the blur) */
    var half = MR * 1.5; bw = bh = half * 2; bx = mcx - half; by = mcy - half;
    base = mk(bw, bh);
    var bc = base.getContext('2d');
    atmosphere(bc, half, half, MR);
    var hn = Math.max(24, Math.round(bw / 5)), lo = mk(hn, hn), lc = lo.getContext('2d'), rr = hn / 3;
    lc.imageSmoothingQuality = 'high';
    lc.drawImage(texCv, hn / 2 - rr, hn / 2 - rr, rr * 2, rr * 2);
    limbMask(lc, hn / 2, hn / 2, rr, 0.8);
    var id = lc.getImageData(0, 0, hn, hn), dd = id.data, cnt = hn * hn;
    var c0 = new Float32Array(cnt), c1 = new Float32Array(cnt), c2 = new Float32Array(cnt), c3 = new Float32Array(cnt);
    for (p = 0; p < cnt; p++) { a = dd[p * 4 + 3] / 255; c0[p] = dd[p * 4] * a; c1[p] = dd[p * 4 + 1] * a; c2[p] = dd[p * 4 + 2] * a; c3[p] = a; }
    for (k = 0; k < 3; k++) { boxBlur(c0, hn, hn, 2); boxBlur(c1, hn, hn, 2); boxBlur(c2, hn, hn, 2); boxBlur(c3, hn, hn, 2); }
    for (p = 0; p < cnt; p++) {
      a = c3[p]; q = p * 4;
      if (a < 0.003) { dd[q + 3] = 0; continue; }
      dd[q] = c0[p] / a; dd[q + 1] = c1[p] / a; dd[q + 2] = c2[p] / a; dd[q + 3] = 255 * a * 0.95;
    }
    lc.putImageData(id, 0, 0);
    bc.imageSmoothingQuality = 'high'; bc.drawImage(lo, 0, 0, bw, bh);

    parts.haze = Math.round(performance.now() - t0); t0 = performance.now();
    /* 2 — sharp layer: the sphere resolved, with its own shadow + glow (revealed only through the lens) */
    var sh = MR * 1.3; sw0 = sh0 = sh * 2; sx0 = mcx - sh; sy0 = mcy - sh; sratio = DPR;
    sharp = mk(sw0 * sratio, sh0 * sratio);
    var sc = sharp.getContext('2d');
    sc.setTransform(sratio, 0, 0, sratio, -sx0 * sratio, -sy0 * sratio);          // draw in canvas coordinates
    sc.imageSmoothingQuality = 'high';
    atmosphere(sc, mcx, mcy, MR);
    var D = Math.round(2 * MR * sratio), sp = mk(D, D), spc = sp.getContext('2d');
    spc.imageSmoothingQuality = 'high';
    spc.drawImage(texCv, 0, 0, D, D);
    limbMask(spc, D / 2, D / 2, D / 2 - 0.5, 1.0);                                 // ~2px anti-aliased limb
    sc.drawImage(sp, mcx - MR, mcy - MR, 2 * MR, 2 * MR);
    parts.sharp = Math.round(performance.now() - t0);
  }

  /* ── the live field ──
     densD/densP read the baked darkness map: this is the density everything samples.
     Photons: a stateless animation — a particle's place at time t is a pure function of (i, t), so nothing is
     stored per frame. Each lives ~7–19 s: it fades in at a spot drawn from the density, drifts on its own
     velocity, orbits a little, rides a shared slow flow field, twinkles, fades out, and is re-drawn elsewhere
     (so the cloud stays a fair sample of the density forever). */
  function densD(u, v) {
    if (u * u + v * v >= 0.985) return -1;
    var i = ((u + 1) * 0.5 * Gd) | 0, j = ((v + 1) * 0.5 * Gd) | 0;
    return densG[j * Gd + i];
  }
  var PWL = new Float32Array(256);                                   // d^1.35, tabulated
  for (var pw = 0; pw < 256; pw++) PWL[pw] = Math.pow(pw / 255, 1.35);
  function densP(u, v) { var d = densD(u, v); return d < 0 ? 0 : 0.17 + PWL[(d * 255) | 0]; }

  var NP = 0, POOL = 1, poolX = null, poolY = null, poolC = null;
  var pPh, pIl, pAm, pW1, pW2, pP1, pP2, pVx, pVy, pTw, pTp;
  var ND = 0, DPOOL = 1, dpX = null, dpY = null, dPh, dIl, dVx, dVy, dTw, dTp;
  var NW = 0, KT = 56, wX, wY, wD, wH, wN, aX, aY, bX, bY, wVx, wVy, wMv, wPhi, wTau, wSig, wSw, wSp, wSw2, wSp2, wPu1, wPu2, wPs1, wPs2;
  var wr = null, bk = [], bn = new Int32Array(12), MAXV = 3200, glow = null;

  /* a walker arrives at its target, then proposes the next one (Metropolis: accept with min(1, p'/p));
     a rejected proposal is a pause — the dwell count grows the dot, exactly as dwell time should */
  function walkArrive(i) {
    var ax = bX[i], ay = bY[i], bs = i * KT, idx, nx, ny, pa, pn;
    if (wMv[i]) { wVx[i] = ax - aX[i]; wVy[i] = ay - aY[i]; } else { wVx[i] *= 0.35; wVy[i] *= 0.35; }   // keep heading; a rejection sheds momentum
    aX[i] = ax; aY[i] = ay;
    if (wMv[i]) {
      idx = wH[i]; wX[bs + idx] = ax; wY[bs + idx] = ay; wD[bs + idx] = 0;
      wH[i] = (idx + 1) % KT; if (wN[i] < KT) wN[i]++;
    } else {
      idx = (wH[i] - 1 + KT) % KT; if (wD[bs + idx] < 250) wD[bs + idx]++;
    }
    nx = ax + wVx[i] * 0.72 + gauss(wr) * wSig[i] * 0.62; ny = ay + wVy[i] * 0.72 + gauss(wr) * wSig[i] * 0.62;
    pa = densP(ax, ay); pn = densP(nx, ny);
    if (pn > 0 && (pa <= 0 || wr() < pn / pa)) { bX[i] = nx; bY[i] = ny; wMv[i] = 1; }
    else { bX[i] = ax; bY[i] = ay; wMv[i] = 0; }
  }

  function buildLife(lv) {
    var rnd = seeded(91), i, k, n, tries, x, y, p, d, a, life;
    var f32 = function (m) { return new Float32Array(m); };

    NP = lv.photons; POOL = Math.round(NP * 1.7);
    poolX = f32(POOL); poolY = f32(POOL); poolC = new Uint8Array(POOL);
    n = 0; tries = 0;
    while (n < POOL && tries++ < POOL * 40) {
      x = rnd() * 2 - 1; y = rnd() * 2 - 1; p = densP(x, y);
      if (p > 0 && rnd() * 1.08 < p) { d = densD(x, y); poolX[n] = x; poolY[n] = y; poolC[n] = d < 0.30 ? 0 : d < 0.62 ? 1 : 2; n++; }
    }
    POOL = Math.max(1, n);
    pPh = f32(NP); pIl = f32(NP); pAm = f32(NP); pW1 = f32(NP); pW2 = f32(NP); pP1 = f32(NP); pP2 = f32(NP);
    pVx = f32(NP); pVy = f32(NP); pTw = f32(NP); pTp = f32(NP);
    for (i = 0; i < NP; i++) {
      life = 7 + 12 * rnd(); pIl[i] = 1 / life; pPh[i] = rnd() * life;
      pAm[i] = 0.008 + 0.020 * rnd(); pW1[i] = 0.5 + 1.2 * rnd(); pW2[i] = 0.8 + 1.6 * rnd(); pP1[i] = rnd() * TAU; pP2[i] = rnd() * TAU;
      a = rnd() * TAU; p = 0.003 + 0.006 * rnd(); pVx[i] = Math.cos(a) * p; pVy[i] = Math.sin(a) * p;
      pTw[i] = 0.6 + 1.6 * rnd(); pTp[i] = rnd() * TAU;
    }

    /* far photons: sparse, faint, drifting slowly across the whole hero (px relative to the moon's centre) */
    ND = lv.dust; DPOOL = ND * 2; dpX = f32(DPOOL); dpY = f32(DPOOL);
    n = 0; tries = 0;
    while (n < DPOOL && tries++ < DPOOL * 40) {
      if (rnd() < 0.55) { a = rnd() * TAU; d = MR * (0.9 + 0.3 * -Math.log(1 - rnd() * 0.97)); x = Math.cos(a) * d; y = Math.sin(a) * d; }
      else { x = (rnd() - 0.5) * W; y = (rnd() - 0.5) * H; }
      if (Math.abs(x) < W * 0.5 && Math.abs(y) < H * 0.5) { dpX[n] = x; dpY[n] = y; n++; }
    }
    DPOOL = Math.max(1, n);
    dPh = f32(ND); dIl = f32(ND); dVx = f32(ND); dVy = f32(ND); dTw = f32(ND); dTp = f32(ND);
    for (i = 0; i < ND; i++) {
      life = 12 + 16 * rnd(); dIl[i] = 1 / life; dPh[i] = rnd() * life;
      a = rnd() * TAU; p = 2 + 5 * rnd(); dVx[i] = Math.cos(a) * p; dVy[i] = Math.sin(a) * p;
      dTw[i] = 0.4 + 1.2 * rnd(); dTp[i] = rnd() * TAU;
    }

    /* Metropolis walkers: each keeps its last KT vertices (a ring) and an eased head between two states */
    wr = seeded(777); NW = lv.walkers;
    wX = f32(NW * KT); wY = f32(NW * KT); wD = new Uint8Array(NW * KT); wH = new Int16Array(NW); wN = new Int16Array(NW);
    aX = f32(NW); aY = f32(NW); bX = f32(NW); bY = f32(NW); wVx = f32(NW); wVy = f32(NW); wMv = new Uint8Array(NW);
    wPhi = f32(NW); wTau = f32(NW); wSig = f32(NW); wSw = f32(NW); wSp = f32(NW); wSw2 = f32(NW); wSp2 = f32(NW);
    wPu1 = f32(NW); wPu2 = f32(NW); wPs1 = f32(NW); wPs2 = f32(NW);
    for (i = 0; i < NW; i++) {
      tries = 0;
      do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; p = densP(x, y); } while (!(p > 0 && rnd() * 1.08 < p) && tries++ < 400);
      if (!(p > 0)) { x = 0.1; y = 0.1; }
      aX[i] = bX[i] = x; aY[i] = bY[i] = y; wMv[i] = 1;
      wPhi[i] = rnd(); wTau[i] = 0.09 + 0.08 * rnd(); wSig[i] = 0.022 + 0.018 * rnd();
      wSw[i] = 0.25 + 0.35 * rnd(); wSp[i] = rnd() * TAU; wSw2[i] = 0.7 + 0.8 * rnd(); wSp2[i] = rnd() * TAU;
      wPu1[i] = rnd(); wPu2[i] = rnd(); wPs1[i] = 0.10 + 0.14 * rnd(); wPs2[i] = 0.07 + 0.12 * rnd();
      for (k = 0; k < KT * 3; k++) walkArrive(i);                                 // burn-in: start with full, settled trails
    }

    for (i = 0; i < 12; i++) bk[i] = f32(MAXV * 2);

    glow = mk(48, 48);                                                             // soft moving highlight sprite
    var gc = glow.getContext('2d'), gg = gc.createRadialGradient(24, 24, 0, 24, 24, 24);
    gg.addColorStop(0, 'rgba(255,251,238,1)'); gg.addColorStop(0.18, 'rgba(255,238,200,0.95)');
    gg.addColorStop(0.42, 'rgba(232,192,120,0.55)'); gg.addColorStop(0.75, 'rgba(206,152,84,0.16)'); gg.addColorStop(1, 'rgba(206,152,84,0)');
    gc.fillStyle = gg; gc.fillRect(0, 0, 48, 48);
  }

  /* ── interaction state ── */
  var ptr = { x: 0, y: 0, seen: false, last: -1e9, touch: false };
  var follow = 0, camX = 0, camY = 0;
  var lens = { x: 0, y: 0, vx: 0, vy: 0, init: false, pulse: 0, pv: 0, ang: -2.2 };
  var ripples = [];
  var MOX = 0, MOY = 0, OX = 0, OY = 0, DUX = 0, DUY = 0, cleaned = false, buildMs = 0;

  /* ── liquid-glass lens ── */
  var MORPH = [[0.045, 2, 0.19, 0.0], [0.025, 3, 0.13, 1.7], [0.012, 5, 0.09, 3.1]];

  function lensPath(c, x, y, rx, ry, k, t, stretch, ang) {
    var ca = Math.cos(ang), sa = Math.sin(ang), sp = 1 + stretch, sq = 1 / Math.sqrt(sp);
    c.beginPath();
    for (var i = 0; i <= 96; i++) {
      var a = i / 96 * TAU, d = 0;
      for (var m = 0; m < 3; m++) d += MORPH[m][0] * Math.sin(MORPH[m][1] * a + t * MORPH[m][2] * 3 + MORPH[m][3]);
      var lx = rx * k * (1 + d) * Math.cos(a), ly = ry * k * (1 + d) * Math.sin(a);
      var ux = (lx * ca + ly * sa) * sp, uy = (-lx * sa + ly * ca) * sq;
      var px = x + ux * ca - uy * sa, py = y + ux * sa + uy * ca;
      if (i) c.lineTo(px, py); else c.moveTo(px, py);
    }
    c.closePath();
  }

  function updateLens(dt, t, el) {
    var restX = mcx + Math.min(W * 0.06, MR * 0.15), restY = mcy - Math.min(H * 0.04, MR * 0.08);   // idle drift is sized by the moon, not the page
    var ax = Math.min(W * 0.15, MR * 0.40), ay = Math.min(H * 0.10, MR * 0.28);
    var idleX = restX + ax * Math.sin(t * 0.23 + 1.2) + ax * 0.33 * Math.sin(t * 0.61);
    var idleY = restY + ay * Math.sin(t * 0.31) + ay * 0.35 * Math.sin(t * 0.77 + 2);
    var want = (ptr.seen && (ptr.touch || performance.now() - ptr.last < 3200)) ? 1 : 0;
    follow += (want - follow) * (1 - Math.exp(-dt * 2.2));
    var tx = idleX, ty = idleY;
    if (ptr.seen) {
      var ox = Math.max(0, -ptr.x, ptr.x - W), oy = Math.max(0, -ptr.y, ptr.y - H);
      var kk = 0.95 - 0.58 * sstep(0, 260, Math.sqrt(ox * ox + oy * oy));   // gentler pull when the cursor is over the text
      var px = restX + (ptr.x - restX) * kk, py = restY + (ptr.y - restY) * kk;
      tx = idleX + (px - idleX) * follow; ty = idleY + (py - idleY) * follow;
    }
    tx = clamp(tx, W * 0.16, W * 0.88); ty = clamp(ty, H * 0.18, H * 0.82);
    if (!lens.init) { lens.x = tx; lens.y = ty; lens.init = true; }

    var steps = Math.max(1, Math.ceil(dt / 0.008)), h = dt / steps;     // sub-stepped spring: stable at any frame rate
    for (var s = 0; s < steps; s++) {
      lens.vx += ((tx - lens.x) * 70 - lens.vx * 12.5) * h;
      lens.vy += ((ty - lens.y) * 70 - lens.vy * 12.5) * h;
      lens.x += lens.vx * h; lens.y += lens.vy * h;
      lens.pv += (-lens.pulse * 130 - lens.pv * 9) * h;
      lens.pulse += lens.pv * h;
    }
    var sp = Math.sqrt(lens.vx * lens.vx + lens.vy * lens.vy);
    if (sp > 25) {
      var want2 = Math.atan2(lens.vy, lens.vx), d = want2 - lens.ang;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      lens.ang += d * (1 - Math.exp(-dt * 9));
    }

    var tcx = ptr.seen ? clamp((ptr.x - mcx) / (W * 0.6), -1, 1) : 0;
    var tcy = ptr.seen ? clamp((ptr.y - mcy) / (H * 0.6), -1, 1) : 0;
    camX += (tcx * follow - camX) * (1 - Math.exp(-dt * 2.4));
    camY += (tcy * follow - camY) * (1 - Math.exp(-dt * 2.4));
  }
  function lensR() { return clamp(Math.min(W, H) * 0.17, W < 768 ? 50 : 70, 118); }
  function ry0() { return lensR() * 0.97; }

  function lensGeom(el) {
    var sc = easeOutBack((el - 0.95) / 0.95) * (1 + lens.pulse * 0.10);
    var sp = Math.sqrt(lens.vx * lens.vx + lens.vy * lens.vy);
    return { x: lens.x, y: lens.y, rx: lensR() * 1.08, ry: ry0(), sc: Math.max(0, sc),
             str: clamp(sp * 0.00055, 0, 0.26), ang: lens.ang };
  }

  /* depth: the moon floats (slow bob), drifts against the cursor, and the far specks drift the other way —
     the glass sits nearest, so what you see through it shifts a little more */
  function depthOffsets(t) {
    MOX = (Math.sin(t * 0.19) * 2.6 + Math.sin(t * 0.11 + 1.3) * 1.6) * FS - camX * 5;
    MOY = (Math.sin(t * 0.16 + 0.8) * 3.6 + Math.sin(t * 0.09) * 1.8) * FS - camY * 3.5;
    OX = MOX - camX * 4; OY = MOY - camY * 3;
    DUX = -camX * 9 + MOX * 0.5; DUY = -camY * 6 + MOY * 0.5;
  }

  /* a soft contact shadow under the glass */
  function lensShadow(L) {
    if (L.sc < 0.01) return;
    ctx.save();
    ctx.translate(L.x + L.rx * 0.10 * L.sc, L.y + L.ry * 0.92 * L.sc);
    ctx.scale(1, 0.30);
    var sg = ctx.createRadialGradient(0, 0, 0, 0, 0, L.rx * 1.05 * L.sc);
    sg.addColorStop(0, 'rgba(' + INK + ',0.24)'); sg.addColorStop(1, 'rgba(' + INK + ',0)');
    ctx.fillStyle = sg; ctx.fillRect(-L.rx * 1.3 * L.sc, -L.rx * 1.3 * L.sc, L.rx * 2.6 * L.sc, L.rx * 2.6 * L.sc);
    ctx.restore();
  }

  /* the resolved moon, magnified a touch and shifted a touch (parallax) as seen through the glass */
  function blitSharp(L) {
    var a = L.rx * L.sc * 1.55, b = L.ry * L.sc * 1.55;
    var qx = L.x - a / MAG - OX, qy = L.y - b / MAG - OY, qw = 2 * a / MAG, qh = 2 * b / MAG;
    var x0 = Math.max(qx, sx0), y0 = Math.max(qy, sy0), x1 = Math.min(qx + qw, sx0 + sw0), y1 = Math.min(qy + qh, sy0 + sh0);
    if (x1 <= x0 || y1 <= y0) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sharp, (x0 - sx0) * sratio, (y0 - sy0) * sratio, (x1 - x0) * sratio, (y1 - y0) * sratio,
                  L.x + (x0 + OX - L.x) * MAG, L.y + (y0 + OY - L.y) * MAG, (x1 - x0) * MAG, (y1 - y0) * MAG);
  }

  /* ── the live field, drawn through the lens ── */
  /* photons by local tone: ink where the moon is lit, luminous champagne where it falls into shadow */
  var SZ = [1.35, 1.8, 2.15], AL = [0.52, 0.64, 0.88], PCOL = ['32,44,66', '21,29,46', '255,243,214'];
  /* walker trails: a gold filament over a thin midnight underlay, so the line reads on pearl and on shadow alike */
  var WB = 6, BSTR = [], BUNDER = [], BFILL = [], BFILLU = [], i0;
  for (i0 = 0; i0 < WB; i0++) {
    var ba = 0.10 + 0.84 * Math.pow((i0 + 1) / WB, 1.25);
    BSTR.push('rgba(236,196,124,' + ba.toFixed(3) + ')');   BUNDER.push('rgba(' + INK + ',' + (ba * 0.40).toFixed(3) + ')');
    BFILL.push('rgba(250,214,150,' + Math.min(0.95, ba * 1.05).toFixed(3) + ')'); BFILLU.push('rgba(' + INK + ',' + (ba * 0.42).toFixed(3) + ')');
  }
  var sxA = new Float32Array(KT + 2), syA = new Float32Array(KT + 2), dwA = new Uint8Array(KT + 2);

  function updateWalkers(dt, t) {
    for (var i = 0; i < NW; i++) {
      var spd = 0.78 + 0.22 * Math.sin(t * wSw[i] + wSp[i]) + 0.10 * Math.sin(t * wSw2[i] + wSp2[i]);   // pace breathes
      wPhi[i] += dt * spd / wTau[i];
      var guard = 0;
      while (wPhi[i] >= 1 && guard++ < 4) { wPhi[i] -= 1; walkArrive(i); }
    }
  }

  function drawPhotons(L, t) {
    var SCm = MR * MAG, bxm = L.x + (mcx + OX - L.x) * MAG, bym = L.y + (mcy + OY - L.y) * MAG;
    var lux = (L.x - OX - mcx) / MR, luy = (L.y - OY - mcy) / MR;
    var Ru = Math.max(L.rx, L.ry) * L.sc * 1.12 / MAG / MR + 0.16;
    var i, k, c, b, n, x, gen, env, h, hx, hy, a0, A, dr, px, py, idx, il, arr;
    for (i = 0; i < 12; i++) bn[i] = 0;
    for (i = 0; i < NP; i++) {
      il = pIl[i]; x = (t + pPh[i]) * il; gen = x | 0; env = x - gen;
      h = Math.imul(i + 1, 0x9E3779B1) ^ Math.imul(gen + 0x7F4A7C15, 0x85EBCA6B);
      h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D); h ^= h >>> 12;
      idx = (h >>> 0) % POOL; hx = poolX[idx]; hy = poolY[idx];
      if (hx - lux > Ru || lux - hx > Ru || hy - luy > Ru || luy - hy > Ru) continue;      // only what the glass can see
      a0 = Math.sin(PI * env);
      A = a0 * Math.sqrt(a0) * (0.72 + 0.28 * Math.sin(t * pTw[i] + pTp[i]));
      if (A < 0.07) continue;
      dr = (env - 0.5) / il;
      px = hx + pVx[i] * dr + pAm[i] * Math.sin(pW1[i] * t + pP1[i]) + 0.016 * Math.sin(3.1 * hy + 0.33 * t + 1.3) + 0.010 * Math.sin(5.3 * hx - 0.27 * t);
      py = hy + pVy[i] * dr + pAm[i] * Math.cos(pW2[i] * t + pP2[i]) + 0.016 * Math.sin(2.7 * hx + 0.29 * t) + 0.010 * Math.sin(4.7 * hy + 0.36 * t + 2);
      k = poolC[idx] * 4 + (A > 0.8 ? 3 : A > 0.55 ? 2 : A > 0.3 ? 1 : 0);
      n = bn[k];
      if (n < MAXV) { arr = bk[k]; arr[n * 2] = bxm + px * SCm; arr[n * 2 + 1] = bym + py * SCm; bn[k] = n + 1; }
    }
    ctx.lineCap = 'round';
    for (c = 0; c < 3; c++) {
      for (b = 0; b < 4; b++) {
        k = c * 4 + b; n = bn[k]; if (!n) continue;
        arr = bk[k]; ctx.beginPath();
        for (i = 0; i < n; i++) { ctx.moveTo(arr[i * 2], arr[i * 2 + 1]); ctx.lineTo(arr[i * 2] + 0.01, arr[i * 2 + 1]); }
        ctx.lineWidth = SZ[c] * FS * MAG * (0.80 + 0.07 * b);
        ctx.strokeStyle = 'rgba(' + PCOL[c] + ',' + (AL[c] * (b + 1) / 4).toFixed(3) + ')';
        ctx.stroke();
      }
    }
  }

  function drawWalkers(L, t, ca) {
    var SCm = MR * MAG, bxm = L.x + (mcx + OX - L.x) * MAG, bym = L.y + (mcy + OY - L.y) * MAG;
    var lux = (L.x - OX - mcx) / MR, luy = (L.y - OY - mcy) / MR;
    var Ru = Math.max(L.rx, L.ry) * L.sc * 1.12 / MAG / MR + 0.34;
    var i, k, b, m, n, st, bs, idx, seg, k0, k1, he, hxu, hyu, p, u, pos, fr, qx, qy, ge, r, ew;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (i = 0; i < NW; i++) {
      he = wMv[i] ? (0.45 * wPhi[i] + 0.55 * wPhi[i] * wPhi[i] * (3 - 2 * wPhi[i])) : 0;      // eased head: accelerates out of a vertex, settles into the next
      hxu = aX[i] + (bX[i] - aX[i]) * he; hyu = aY[i] + (bY[i] - aY[i]) * he;
      if (hxu - lux > Ru || lux - hxu > Ru || hyu - luy > Ru || luy - hyu > Ru) continue;
      n = wN[i]; st = (wH[i] - n + KT) % KT; bs = i * KT;
      for (k = 0; k < n; k++) { idx = bs + (st + k) % KT; sxA[k] = bxm + wX[idx] * SCm; syA[k] = bym + wY[idx] * SCm; dwA[k] = wD[idx]; }
      sxA[n] = bxm + hxu * SCm; syA[n] = bym + hyu * SCm; dwA[n] = 0;
      m = n + 1; seg = m - 1;
      if (seg < 2) continue;

      for (b = 0; b < WB; b++) {                                                                   // the trail, fading with age, as a smooth curve
        k0 = Math.floor(b * seg / WB); k1 = Math.floor((b + 1) * seg / WB); if (k1 <= k0) continue;
        ctx.beginPath(); ctx.moveTo(sxA[k0], syA[k0]);
        for (k = k0 + 1; k < k1; k++) ctx.quadraticCurveTo(sxA[k], syA[k], (sxA[k] + sxA[k + 1]) * 0.5, (syA[k] + syA[k + 1]) * 0.5);
        ctx.lineTo(sxA[k1], syA[k1]);
        ctx.lineWidth = (1.5 + 0.9 * (b + 1) / WB) * FS * MAG; ctx.strokeStyle = BUNDER[b]; ctx.stroke();
        ctx.lineWidth = (0.60 + 0.55 * (b + 1) / WB) * FS * MAG; ctx.strokeStyle = BSTR[b]; ctx.stroke();
        ctx.beginPath();                                                                           // vertex dots: bigger where the chain dwelt
        for (k = k0; k <= k1; k++) {
          r = (0.95 + 0.5 * Math.min(3, dwA[k])) * FS * MAG * (0.55 + 0.45 * (b + 1) / WB);
          ctx.moveTo(sxA[k] + r * 1.4, syA[k]); ctx.arc(sxA[k], syA[k], r * 1.4, 0, TAU);
        }
        ctx.fillStyle = BFILLU[b]; ctx.fill();
        ctx.beginPath();
        for (k = k0; k <= k1; k++) {
          r = (0.95 + 0.5 * Math.min(3, dwA[k])) * FS * MAG * (0.55 + 0.45 * (b + 1) / WB);
          ctx.moveTo(sxA[k] + r, syA[k]); ctx.arc(sxA[k], syA[k], r, 0, TAU);
        }
        ctx.fillStyle = BFILL[b]; ctx.fill();
      }

      for (p = 0; p < 2; p++) {                                                                    // pulses travelling tail → head along the trajectory
        u = (p ? wPu2[i] + t * wPs2[i] : wPu1[i] + t * wPs1[i]); u -= Math.floor(u);
        pos = u * seg; k = Math.floor(pos); fr = pos - k; if (k >= seg) { k = seg - 1; fr = 1; }
        qx = sxA[k] + (sxA[k + 1] - sxA[k]) * fr; qy = syA[k] + (syA[k + 1] - syA[k]) * fr;
        ew = Math.sin(PI * u);
        ctx.globalAlpha = ca * ew * 0.9; r = (9 + 5 * ew) * FS * MAG;
        ctx.drawImage(glow, qx - r, qy - r, r * 2, r * 2);
      }
      ctx.globalAlpha = ca * 0.9; r = 11.5 * FS * MAG;                                              // the walker itself: a bright head
      ctx.drawImage(glow, sxA[n] - r, syA[n] - r, r * 2, r * 2);
      ctx.globalAlpha = ca;
      ctx.beginPath(); ctx.arc(sxA[n], syA[n], 2.5 * FS * MAG, 0, TAU);                              // a thin midnight ring, then a warm-white core
      ctx.strokeStyle = 'rgba(' + INK + ',0.55)'; ctx.lineWidth = 0.9 * FS * MAG; ctx.stroke();
      ctx.beginPath(); ctx.arc(sxA[n], syA[n], 1.6 * FS * MAG, 0, TAU); ctx.fillStyle = 'rgba(255,248,230,0.97)'; ctx.fill();
    }
    ctx.globalAlpha = ca;
  }

  /* far photons: drawn across the whole hero (not magnified), a few faint drifting specks */
  function drawDust(t, a) {
    if (a <= 0.01) return;
    var i, x, gen, env, h, idx, a0, A, dr, px, py, k, n, arr, il, b;
    for (i = 0; i < 3; i++) bn[i] = 0;
    for (i = 0; i < ND; i++) {
      il = dIl[i]; x = (t + dPh[i]) * il; gen = x | 0; env = x - gen;
      h = Math.imul(i + 7, 0x85EBCA6B) ^ Math.imul(gen + 0x1B873593, 0x9E3779B1);
      h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D); h ^= h >>> 12;
      idx = (h >>> 0) % DPOOL;
      a0 = Math.sin(PI * env);
      A = Math.pow(a0, 1.3) * (0.7 + 0.3 * Math.sin(t * dTw[i] + dTp[i]));
      if (A < 0.08) continue;
      dr = (env - 0.5) / il;
      px = mcx + dpX[idx] + dVx[i] * dr + 3 * Math.sin(t * 0.37 + dTp[i]) + 8 * Math.sin(dpY[idx] * 0.011 + t * 0.21) + DUX;
      py = mcy + dpY[idx] + dVy[i] * dr + 3 * Math.cos(t * 0.31 + dTp[i]) + 8 * Math.sin(dpX[idx] * 0.011 - t * 0.19 + 1.7) + DUY;
      k = A > 0.66 ? 2 : A > 0.33 ? 1 : 0; n = bn[k];
      if (n < MAXV) { arr = bk[k]; arr[n * 2] = px; arr[n * 2 + 1] = py; bn[k] = n + 1; }
    }
    ctx.lineCap = 'round'; ctx.lineWidth = 1.5 * FS;
    for (k = 0; k < 3; k++) {
      n = bn[k]; if (!n) continue;
      arr = bk[k]; ctx.beginPath();
      for (i = 0; i < n; i++) { ctx.moveTo(arr[i * 2], arr[i * 2 + 1]); ctx.lineTo(arr[i * 2] + 0.01, arr[i * 2 + 1]); }
      ctx.strokeStyle = 'rgba(52,66,92,' + (0.18 + 0.16 * k).toFixed(3) * a + ')';
      ctx.stroke();
    }
  }

  /* the glass itself */
  function lensBody(t, L, el) {
    if (L.sc < 0.01) return;
    var x = L.x, y = L.y, rx = L.rx * L.sc, ry = L.ry * L.sc, c = ctx;

    c.save();                                                      // body tint
    lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang);
    var bg = c.createRadialGradient(x - rx * 0.35, y - ry * 0.42, 0, x, y, rx * 1.1);
    bg.addColorStop(0, 'rgba(' + PEARL + ',0.62)'); bg.addColorStop(0.55, 'rgba(' + PEARL + ',0.16)');
    bg.addColorStop(1, 'rgba(' + DUSK + ',0.30)');
    c.fillStyle = bg; c.fill();
    c.restore();

    var ca = easeOut((el - 1.1) / 0.9);
    c.save();                                                      // the resolved moon + the live field, clipped to the glass
    lensPath(c, x, y, rx, ry, 0.985, t, L.str, L.ang); c.clip();
    c.globalAlpha = ca;
    blitSharp(L);
    if (ca > 0.01) { drawPhotons(L, t); drawWalkers(L, t, ca); }
    c.restore();

    c.save();                                                      // thickness: soft frost at the edge
    lensPath(c, x, y, rx, ry, 0.99, t, L.str, L.ang); c.clip();
    var fg = c.createRadialGradient(x, y, rx * 0.5, x, y, rx * 1.02);
    fg.addColorStop(0, 'rgba(' + PEARL + ',0)'); fg.addColorStop(0.75, 'rgba(' + PEARL + ',0.14)');
    fg.addColorStop(1, 'rgba(' + DUSK + ',0.32)');
    c.fillStyle = fg; c.fillRect(x - rx * 1.2, y - ry * 1.2, rx * 2.4, ry * 2.4);
    c.restore();

    var lightA = -2.3 + clamp(lens.vx * 0.0007, -0.5, 0.5);
    c.save();                                                      // rim: halo, dispersion, conic light
    lensPath(c, x, y, rx, ry, 1.014, t, L.str, L.ang);
    c.strokeStyle = 'rgba(' + PEARL + ',0.30)'; c.lineWidth = 7; c.stroke();
    c.restore();
    [[-0.9, 'rgba(' + TEAL + ',0.42)'], [0.9, 'rgba(' + GOLD + ',0.50)']].forEach(function (d) {
      c.save(); c.translate(d[0], d[0] * 0.6);
      lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang);
      c.strokeStyle = d[1]; c.lineWidth = 1.3; c.stroke(); c.restore();
    });
    c.save();
    lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang);
    if (c.createConicGradient) {
      var cg = c.createConicGradient(lightA - 0.5, x, y);
      cg.addColorStop(0.00, 'rgba(255,255,255,0.10)'); cg.addColorStop(0.07, 'rgba(255,255,255,0.98)');
      cg.addColorStop(0.16, 'rgba(255,255,255,0.12)'); cg.addColorStop(0.45, 'rgba(' + DUSK + ',0.34)');
      cg.addColorStop(0.58, 'rgba(' + GOLDHI + ',0.92)'); cg.addColorStop(0.68, 'rgba(255,255,255,0.10)');
      cg.addColorStop(1.00, 'rgba(255,255,255,0.10)');
      c.strokeStyle = cg;
    } else { c.strokeStyle = 'rgba(' + PEARL + ',0.8)'; }
    c.lineWidth = 2.1; c.stroke();
    c.restore();

    c.save();                                                      // inner rim + specular
    lensPath(c, x, y, rx, ry, 0.95, t, L.str, L.ang);
    c.strokeStyle = 'rgba(' + INK + ',0.09)'; c.lineWidth = 1; c.stroke();
    lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang); c.clip();
    c.translate(x - rx * 0.40, y - ry * 0.44); c.rotate(-0.6); c.scale(1, 0.55);
    var sg = c.createRadialGradient(0, 0, 0, 0, 0, rx * 0.48);
    sg.addColorStop(0, 'rgba(255,255,255,0.72)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = sg; c.fillRect(-rx, -rx, rx * 2, rx * 2);
    c.restore();
  }

  /* ── the haze moon (one prebuilt layer, floating) + click rings ──
     Inside the glass the haze is erased in proportion to how far the resolved moon has faded in,
     so the lens shows the sharp sphere instead of sharp-on-blurred. */
  function drawMoon(el, L, t) {
    var a = easeOut(el / 1.9), sc = 0.955 + 0.045 * easeOut(el / 2.6);
    if (a <= 0.001) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(mcx + MOX, mcy + MOY); ctx.scale(sc, sc); ctx.translate(-mcx, -mcy);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, bx, by, bw, bh);
    ctx.restore();

    var ca = easeOut((el - 1.1) / 0.9);
    if (L.sc > 0.01 && ca > 0.01) {
      ctx.save();
      lensPath(ctx, L.x, L.y, L.rx * L.sc, L.ry * L.sc, 0.985, t, L.str, L.ang); ctx.clip();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = a * ca;
      ctx.translate(mcx + MOX, mcy + MOY); ctx.scale(sc, sc); ctx.translate(-mcx, -mcy);
      ctx.drawImage(base, bx, by, bw, bh);
      ctx.restore();
    }
  }

  function drawRipples(t) {
    for (var i = ripples.length - 1; i >= 0; i--) {
      var r = ripples[i], age = t - r.t0;
      if (age > 1.9) { ripples.splice(i, 1); continue; }
      var k = easeOut(age / 1.9), rad = 16 + 240 * k, al = (1 - k) * (1 - k);
      ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, TAU);
      ctx.strokeStyle = 'rgba(' + GOLD + ',' + (al * 0.80).toFixed(3) + ')'; ctx.lineWidth = 0.8 + 2.2 * (1 - k); ctx.stroke();
      ctx.beginPath(); ctx.arc(r.x + 0.8, r.y + 0.8, rad, 0, TAU);
      ctx.strokeStyle = 'rgba(' + INK + ',' + (al * 0.22).toFixed(3) + ')'; ctx.lineWidth = 0.8; ctx.stroke();
    }
  }

  /* ── one frame ── */
  function draw(dt, el) {
    ctx.clearRect(0, 0, W, H);
    if (el < 0) return;
    updateLens(dt, simT, el);
    updateWalkers(dt, simT);
    depthOffsets(simT);
    var L = lensGeom(el);
    drawMoon(el, L, simT);
    drawDust(simT, easeOut((el - 0.5) / 1.8));
    drawRipples(simT);
    lensShadow(L);
    lensBody(simT, L, el);
  }

  function frame(ts) {
    raf = 0;
    if (cleaned) return;
    if (!document.body.contains(canvas)) { cleanup(); return; }
    if (!vis) return;                                    // scrolled out of view: stop; the observer restarts the loop
    var raw = lastTs ? ts - lastTs : 16;
    var dt = lastTs ? Math.min(0.033, raw / 1000) : 0.016;
    lastTs = ts;
    /* real frame interval (includes raster cost): step the quality down if this machine can't keep up */
    if (!paused && started && !reduced && !pinned && quality < 2 && raw < 120) {
      ftSum += raw;
      if (++ftN === 75) {
        if (ftSum / ftN > 27) { quality++; layout(); }
        ftSum = 0; ftN = 0;
      }
    }
    if (!paused) {
      simT += dt;
      if (!started && home && home.classList.contains('is-in')) { started = true; tStart = simT; }
      draw(dt, started ? simT - tStart : -1);
    }
    raf = requestAnimationFrame(frame);
  }

  /* ── input ── */
  function onMove(e) {
    var r = canvas.getBoundingClientRect();
    ptr.x = e.clientX - r.left; ptr.y = e.clientY - r.top;
    ptr.seen = true; ptr.last = performance.now(); ptr.touch = e.pointerType === 'touch';
  }
  function onDown(e) {
    if (e.button) return;
    if (e.target && e.target.closest && e.target.closest('a,button,input,textarea,nav')) return;
    onMove(e);
    if (!started || reduced) return;
    ripples.push({ x: ptr.x, y: ptr.y, t0: simT });
    if (ripples.length > 4) ripples.shift();
    lens.pv += 6.5;                                      // a little squeeze-and-release on the glass
  }
  function onUp(e) { if (e.pointerType === 'touch') { ptr.touch = false; ptr.last = performance.now(); } }
  function onLeave() { ptr.last = -1e9; ptr.touch = false; }
  function onVis() { paused = document.hidden; lastTs = 0; }
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { layout(); if (reduced) staticFrame(); }, 120);
  }

  function staticFrame() { for (var i = 0; i < 3; i++) draw(0.02, 30); }

  function cleanup() {
    cleaned = true;
    cancelAnimationFrame(raf); clearTimeout(resizeTimer);
    if (io) { io.disconnect(); io = null; }
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointerup', onUp);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    document.removeEventListener('visibilitychange', onVis);
    base = sharp = texCv = densG = glow = null;
    if (window.__vrHomeTerrainStop === cleanup) window.__vrHomeTerrainStop = null;
  }

  window.__vrHomeTerrainStop = cleanup;
  window.addEventListener('resize', onResize);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);
  document.addEventListener('visibilitychange', onVis);

  var t0b = performance.now();
  layout();
  buildMs = performance.now() - t0b;
  if (reduced) { started = true; tStart = -30; staticFrame(); }
  else {
    raf = requestAnimationFrame(frame);
    if ('IntersectionObserver' in window) {                // no work at all while the hero is off-screen
      io = new IntersectionObserver(function (es) {
        vis = es[es.length - 1].isIntersecting;
        if (vis && !raf && !cleaned) { lastTs = 0; raf = requestAnimationFrame(frame); }
      });
      io.observe(canvas);
    }
  }

  /* test hook (no effect on the page): lets tooling read the current state */
  window.__vrHeroDebug = function () {
    var he = wMv[0] ? wPhi[0] : 0;
    return { quality: quality, photons: NP, walkers: NW, MR: MR, started: started, simT: simT, ripples: ripples.length, buildMs: Math.round(buildMs), parts: parts,
             lens: [Math.round(lens.x), Math.round(lens.y)], w0: [aX[0] + (bX[0] - aX[0]) * he, aY[0] + (bY[0] - aY[0]) * he], w0n: wN[0], vis: vis };
  };
})();
