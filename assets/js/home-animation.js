/* ============================================================
   home-animation.js — living moon-haze terrain
   A drifting Gaussian-mixture surface (probability density) drawn as
   perspective ridgelines, with a spring-driven liquid-glass lens that
   magnifies the underlying mesh. Cursor raises a swell, clicks send a
   ripple. Everything is vector / gradient — no blur filters.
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
  var raf = 0, resizeTimer = 0, paused = false;
  var W = 1, H = 1, DPR = 1;
  var started = !gated, tStart = 0, simT = reduced ? 9 : 0, lastTs = 0;
  var quality = 0, ftSum = 0, ftN = 0;

  /* ── palette (Moon haze + atmosphere) ── */
  var INK = '35,40,54', PEARL = '253,250,243', CHAMP = '240,223,192',
      DUSK = '118,134,170', SLATE = '58,64,78', BLUSH = '227,198,184';

  /* ── helpers ── */
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function sstep(a, b, x) { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }
  function easeOut(x) { x = clamp(x, 0, 1); return 1 - Math.pow(1 - x, 3); }
  function easeOutBack(x) { x = clamp(x, 0, 1); var c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); }
  function seeded(seed) { var s = seed >>> 0; return function () { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return (s >>> 0) / 4294967295; }; }

  /* ── the terrain: a mixture of drifting Gaussians ── */
  var rng = seeded(137), peaks = [];
  [[0.50, 0.46, 1.00, 0.14], [0.28, 0.35, 0.62, 0.10], [0.70, 0.30, 0.48, 0.09], [0.65, 0.65, 0.55, 0.11],
   [0.32, 0.68, 0.40, 0.08], [0.82, 0.52, 0.30, 0.07], [0.18, 0.55, 0.28, 0.07]].forEach(function (a) {
    peaks.push({ x: a[0], z: a[1], amp: a[2], sig: a[3], main: 1 });
  });
  for (var pi = 0; pi < 10; pi++) {
    peaks.push({ x: 0.08 + rng() * 0.84, z: 0.08 + rng() * 0.84, amp: 0.10 + rng() * 0.16, sig: 0.04 + rng() * 0.05, main: 0 });
  }
  peaks.forEach(function (p) {
    var k = p.main ? 0.55 : 1;
    p.ph = rng() * TAU; p.pa = rng() * TAU;
    p.fx = 0.07 + rng() * 0.09; p.fz = 0.06 + rng() * 0.08; p.fa = 0.22 + rng() * 0.3;
    p.ax = (0.035 + rng() * 0.05) * k; p.az = (0.03 + rng() * 0.045) * k;
  });
  var NP = peaks.length;
  var pkX = new Float32Array(NP), pkZ = new Float32Array(NP), pkA = new Float32Array(NP), pkI = new Float32Array(NP);

  /* ── geometry (set in layout()) ── */
  var zNear = 1, zFar = 3.4, sFar = zNear / zFar;
  var cx, cy, Wt, spanY, yH, K, peakPx, R, N;
  var U, ENV, PX, PY, RB, ROWS_S;           // sample tables + projected points
  var actF = new Float32Array(NP), actX = new Float32Array(NP), actI = new Float32Array(NP);
  var LEVELS = [{ rows: 58, samples: 124, dpr: 2 }, { rows: 46, samples: 96, dpr: 1.5 }, { rows: 36, samples: 72, dpr: 1.25 }];

  function layout() {
    var rect = canvas.getBoundingClientRect();
    W = Math.max(1, rect.width); H = Math.max(1, rect.height);
    var lv = LEVELS[quality];
    if (window.innerWidth < 768 && quality === 0) lv = LEVELS[1];   // lighter on phones
    R = lv.rows; N = lv.samples;
    DPR = Math.min(window.devicePixelRatio || 1, lv.dpr);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    var narrow = W < 520;
    Wt = Math.min(W * (narrow ? 1.04 : 0.98), 840);
    spanY = Math.min(H * (narrow ? 0.46 : 0.50), 450);
    cx = W * 0.5; cy = H * 0.5;
    var yNear = cy + spanY * 0.58;
    K = spanY / (1 - sFar);
    yH = yNear - K;
    peakPx = spanY * 0.64;

    U = new Float32Array(N + 1); ENV = new Float32Array(N + 1);
    for (var i = 0; i <= N; i++) { U[i] = i / N; ENV[i] = Math.pow(Math.sin(PI * U[i]), 0.6); }
    PX = new Float32Array(R * (N + 1)); PY = new Float32Array(R * (N + 1));
    RB = new Float32Array(R); ROWS_S = new Float32Array(R);
  }

  /* screen → terrain coordinates (inverse of the baseline projection) */
  function toTerrain(px, py) {
    var s = clamp((py - yH) / K, sFar, 1);
    var z = zNear / s;
    return { u: clamp((px - cx) / (Wt * s) + 0.5, 0.02, 0.98), v: clamp((z - zFar) / (zNear - zFar), 0.02, 0.98) };
  }

  /* ── interaction state ── */
  var ptr = { x: 0, y: 0, seen: false, last: -1e9, touch: false };
  var follow = 0, camX = 0, camY = 0;
  var lens = { x: 0, y: 0, vx: 0, vy: 0, init: false, pulse: 0, pv: 0, ang: -2.2 };
  var bump = { u: 0.5, v: 0.5, amp: 0 };
  var ripples = [];

  function updateRipples(t) {
    for (var i = ripples.length - 1; i >= 0; i--) {
      var r = ripples[i], age = t - r.t0;
      if (age > 4.6) { ripples.splice(i, 1); continue; }
      r.rad = age * 0.30;
      r.amp = 0.30 * Math.exp(-age * 0.85) / (1 + r.rad * 2.5);
      r.inv = 1 / (2 * 0.05 * 0.05); r.k = 30;
    }
  }

  /* ── evaluate the surface and project every row ── */
  function computeRows(t, ampScale) {
    var stride = N + 1, p, i, j, a, r;
    for (p = 0; p < NP; p++) {
      var q = peaks[p];
      pkX[p] = q.x + q.ax * Math.sin(t * q.fx + q.ph);
      pkZ[p] = q.z + q.az * Math.sin(t * q.fz + q.ph * 1.7);
      pkA[p] = q.amp * (1 + 0.14 * Math.sin(t * q.fa + q.pa));
      pkI[p] = 1 / (2 * q.sig * q.sig);
    }
    var sway = Math.sin(t * 0.13) * 7, swayY = Math.sin(t * 0.1 + 1) * 3;
    var bumpInv = 1 / (2 * 0.085 * 0.085), nr = ripples.length;

    for (j = 0; j < R; j++) {
      var v = j / (R - 1), z = zFar + (zNear - zFar) * v, s = zNear / z;
      var yb = yH + K * s, halfW = Wt * 0.5 * s;
      var sx = (camX * 40 + sway) * s, sy = (camY * 14 + swayY) * s;
      RB[j] = yb + sy; ROWS_S[j] = s;

      var na = 0;
      for (p = 0; p < NP; p++) {
        var dz = v - pkZ[p], e = dz * dz * pkI[p];
        if (e < 9) { actF[na] = pkA[p] * Math.exp(-e); actX[na] = pkX[p]; actI[na] = pkI[p]; na++; }
      }
      var dzb = v - bump.v, rowB = bump.amp * Math.exp(-dzb * dzb * bumpInv);
      var base = j * stride, k = peakPx * s * ampScale;

      for (i = 0; i <= N; i++) {
        var u = U[i], h = 0;
        for (a = 0; a < na; a++) { var dx = u - actX[a]; h += actF[a] * Math.exp(-dx * dx * actI[a]); }
        /* low, slow swell keeps every line gently alive even where there is no peak */
        h += 0.05 + 0.045 * (Math.sin(u * 6.1 + v * 2.3 - t * 0.42) * 0.55 +
                             Math.sin(u * 10.7 - v * 3.9 + t * 0.31 + 1.7) * 0.30 +
                             Math.sin(u * 3.2 + v * 7.4 + t * 0.23 + 0.6) * 0.25);
        if (rowB > 0.002) { var dxb = u - bump.u; h += rowB * Math.exp(-dxb * dxb * bumpInv); }
        for (r = 0; r < nr; r++) {
          var rp = ripples[r], dxr = u - rp.u, dzr = (v - rp.v) * 0.8;
          var xx = Math.sqrt(dxr * dxr + dzr * dzr) - rp.rad;
          h += rp.amp * Math.exp(-xx * xx * rp.inv) * Math.cos(xx * rp.k);
        }
        h *= ENV[i];
        h = h < 0 ? h * 0.6 : 1 - Math.exp(-1.25 * h);          // soft ceiling, rounded crests
        PX[base + i] = cx + (u - 0.5) * 2 * halfW + sx;
        PY[base + i] = yb + sy - h * k;
      }
    }
  }

  /* ── ridgelines: erase what a nearer ridge hides, veil it, draw its line ── */
  var STOPS = [[102, 118, 156], [58, 64, 78], [140, 124, 104], [58, 64, 78], [102, 118, 156]];
  var TAPER = 0.2, GS = 12;

  /* flowing colour at screen-x (period = Wt*1.5), sampled into a per-row gradient whose
     alpha tapers to 0 at both ends, so the far ridgelines dissolve instead of ending in a vertical cut */
  function rowGradient(xa, xb, x0, period) {
    var g = ctx.createLinearGradient(xa, 0, xb, 0);
    for (var k = 0; k <= GS; k++) {
      var f = k / GS, x = xa + (xb - xa) * f;
      var ph = (((x - x0) / period) % 1 + 1) % 1 * 4, ii = Math.floor(ph), ff = ph - ii;
      var c0 = STOPS[ii], c1 = STOPS[ii + 1];
      var e = sstep(0, TAPER, f) * sstep(0, TAPER, 1 - f);
      g.addColorStop(f, 'rgba(' + Math.round(c0[0] + (c1[0] - c0[0]) * ff) + ',' + Math.round(c0[1] + (c1[1] - c0[1]) * ff) + ',' +
        Math.round(c0[2] + (c1[2] - c0[2]) * ff) + ',' + e.toFixed(3) + ')');
    }
    return g;
  }

  function drawRows(t, el) {
    var stride = N + 1, j, i;
    var period = Wt * 1.5, x0 = cx - Wt * 0.5 - ((t * 16) % period);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    for (j = 0; j < R; j++) {
      var v = j / (R - 1), s = ROWS_S[j];
      var vis = clamp((el - 0.12 - v * 0.7) / 0.9, 0, 1);
      if (vis <= 0.003) continue;
      vis = easeOut(vis);
      var ra = (0.17 + 0.76 * Math.pow(v, 0.85)) * vis;
      var base = j * stride, floor = RB[j] + 1.5;

      ctx.beginPath();
      ctx.moveTo(PX[base], PY[base]);
      for (i = 1; i <= N; i++) ctx.lineTo(PX[base + i], PY[base + i]);
      ctx.lineTo(PX[base + N], floor); ctx.lineTo(PX[base], floor); ctx.closePath();
      ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = 1; ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      /* veil fades toward the row's baseline, so no hard-edged pale band remains under a ridge */
      var vg = ctx.createLinearGradient(0, floor - peakPx * s * 1.08 - 4, 0, floor);
      vg.addColorStop(0, 'rgba(' + PEARL + ',1)'); vg.addColorStop(0.62, 'rgba(' + PEARL + ',0.72)'); vg.addColorStop(1, 'rgba(' + PEARL + ',0.08)');
      ctx.globalAlpha = ra * 0.6; ctx.fillStyle = vg; ctx.fill();

      ctx.beginPath();
      ctx.moveTo(PX[base], PY[base]);
      for (i = 1; i <= N; i++) ctx.lineTo(PX[base + i], PY[base + i]);
      ctx.globalAlpha = ra; ctx.lineWidth = 0.7 + 0.9 * s;
      ctx.strokeStyle = rowGradient(PX[base], PX[base + N], x0, period); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /* dissolve the terrain's outer edge so it floats in the haze (radius grows on entrance) */
  function applyMask(el) {
    var rv = 0.22 + 0.78 * easeOut(el / 2.4);
    var rx = Wt * 0.56 * rv, ry = Math.min(H * 0.5, spanY * 1.2) * rv;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.translate(cx, cy + spanY * 0.02);
    ctx.scale(1, ry / rx);
    var g = ctx.createRadialGradient(0, 0, rx * 0.30, 0, 0, rx);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.5, 'rgba(0,0,0,0.78)');
    g.addColorStop(0.8, 'rgba(0,0,0,0.22)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(-6000, -6000, 12000, 12000);
    ctx.restore();

    /* nearest rows dissolve downward: no flat bottom edge */
    var yNear = cy + spanY * 0.58, y1 = yNear - spanY * 0.46, y2 = yNear + 4;
    var lg = ctx.createLinearGradient(0, y1, 0, y2);
    lg.addColorStop(0, 'rgba(0,0,0,1)'); lg.addColorStop(0.4, 'rgba(0,0,0,0.72)');
    lg.addColorStop(0.75, 'rgba(0,0,0,0.22)'); lg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save(); ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  /* soft moon-glow behind everything (destination-over keeps lines on top).
     The radius always fits inside the canvas, so the gradient reaches 0 before any edge. */
  function drawHalo(t, el) {
    var ha = easeOut(el / 1.8);
    var gx = cx + W * 0.04, gy = cy - H * 0.06;
    var fit = Math.min(gx, W - gx, gy, H - gy);
    var rg = fit * 0.97 * (1 + 0.025 * Math.sin(t * 0.4));
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    var g = ctx.createRadialGradient(gx, gy, 0, gx, gy, rg);
    var st = [[0, 0.92, PEARL], [0.22, 0.62, PEARL], [0.45, 0.34, CHAMP], [0.68, 0.14, CHAMP], [0.86, 0.045, DUSK], [1, 0, DUSK]];
    for (var i = 0; i < st.length; i++) g.addColorStop(st[i][0], 'rgba(' + st[i][2] + ',' + (st[i][1] * ha).toFixed(3) + ')');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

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
    var restX = W * 0.56, restY = H * 0.46;
    var idleX = restX + W * 0.15 * Math.sin(t * 0.23 + 1.2) + W * 0.05 * Math.sin(t * 0.61);
    var idleY = restY + H * 0.10 * Math.sin(t * 0.31) + H * 0.035 * Math.sin(t * 0.77 + 2);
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

    var tcx = ptr.seen ? clamp((ptr.x - cx) / (W * 0.6), -1, 1) : 0;
    var tcy = ptr.seen ? clamp((ptr.y - cy) / (H * 0.6), -1, 1) : 0;
    camX += (tcx * follow - camX) * (1 - Math.exp(-dt * 2.4));
    camY += (tcy * follow - camY) * (1 - Math.exp(-dt * 2.4));

    var bt = toTerrain(lens.x, lens.y + ry0() * 0.55), bk = 1 - Math.exp(-dt * 6);
    bump.u += (bt.u - bump.u) * bk; bump.v += (bt.v - bump.v) * bk;
    bump.amp += ((0.18 + 0.34 * follow) * easeOut(el / 2) - bump.amp) * (1 - Math.exp(-dt * 3));
  }
  function lensR() { return clamp(Math.min(W, H) * 0.15, 64, 104); }
  function ry0() { return lensR() * 0.97; }

  function lensGeom(el) {
    var sc = easeOutBack((el - 0.95) / 0.95) * (1 + lens.pulse * 0.10);
    var sp = Math.sqrt(lens.vx * lens.vx + lens.vy * lens.vy);
    return { x: lens.x, y: lens.y, rx: lensR() * 1.08, ry: ry0(), sc: Math.max(0, sc),
             str: clamp(sp * 0.00055, 0, 0.26), ang: lens.ang };
  }

  /* before the halo: cast a shadow, then knock the lines out from under the glass */
  function lensKnock(t, L) {
    if (L.sc < 0.01) return;
    ctx.save();
    ctx.translate(L.x + L.rx * 0.10 * L.sc, L.y + L.ry * 0.92 * L.sc);
    ctx.scale(1, 0.30);
    var sg = ctx.createRadialGradient(0, 0, 0, 0, 0, L.rx * 1.05 * L.sc);
    sg.addColorStop(0, 'rgba(' + INK + ',0.26)'); sg.addColorStop(1, 'rgba(' + INK + ',0)');
    ctx.fillStyle = sg; ctx.fillRect(-L.rx * 1.3 * L.sc, -L.rx * 1.3 * L.sc, L.rx * 2.6 * L.sc, L.rx * 2.6 * L.sc);
    ctx.restore();
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = 0.97;
    lensPath(ctx, L.x, L.y, L.rx * L.sc, L.ry * L.sc, 1, t, L.str, L.ang); ctx.fill();
    ctx.restore();
  }

  /* the magnified wireframe seen through the glass */
  function drawMesh(L, M) {
    var stride = N + 1, j, i;
    var vx = L.rx * L.sc * 1.2 / M, vy = L.ry * L.sc * 1.2 / M;
    var jA = R, jB = -1;
    for (j = 0; j < R; j++) {
      if (RB[j] >= L.y - vy && RB[j] - peakPx * ROWS_S[j] <= L.y + vy) { if (j < jA) jA = j; if (j > jB) jB = j; }
    }
    if (jB < jA) return;
    var mid = (jA + jB) >> 1, mb = mid * stride, i0 = 0, i1 = N;
    for (i = 0; i <= N; i++) { if (PX[mb + i] >= L.x - vx - 30) { i0 = Math.max(0, i - 1); break; } }
    for (i = N; i >= 0; i--) { if (PX[mb + i] <= L.x + vx + 30) { i1 = Math.min(N, i + 1); break; } }

    ctx.lineJoin = 'round';
    for (j = jA; j <= jB; j++) {                                   // rows
      var b = j * stride, v = j / (R - 1);
      ctx.beginPath(); ctx.moveTo(PX[b + i0], PY[b + i0]);
      for (i = i0 + 1; i <= i1; i++) ctx.lineTo(PX[b + i], PY[b + i]);
      ctx.strokeStyle = 'rgba(' + SLATE + ',' + (0.30 + 0.45 * v).toFixed(3) + ')';
      ctx.lineWidth = 0.75; ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(' + SLATE + ',0.26)'; ctx.lineWidth = 0.6;
    for (i = i0; i <= i1; i += 3) {                                // columns
      ctx.beginPath(); ctx.moveTo(PX[jA * stride + i], PY[jA * stride + i]);
      for (j = jA + 1; j <= jB; j++) ctx.lineTo(PX[j * stride + i], PY[j * stride + i]);
      ctx.stroke();
    }
  }

  /* after the halo: the glass itself */
  function lensBody(t, L) {
    if (L.sc < 0.01) return;
    var x = L.x, y = L.y, rx = L.rx * L.sc, ry = L.ry * L.sc, c = ctx;

    c.save();                                                      // body tint
    lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang);
    var bg = c.createRadialGradient(x - rx * 0.35, y - ry * 0.42, 0, x, y, rx * 1.1);
    bg.addColorStop(0, 'rgba(' + PEARL + ',0.62)'); bg.addColorStop(0.55, 'rgba(' + PEARL + ',0.16)');
    bg.addColorStop(1, 'rgba(' + DUSK + ',0.26)');
    c.fillStyle = bg; c.fill();
    c.restore();

    c.save();                                                      // magnified mesh, clipped to the glass
    lensPath(c, x, y, rx, ry, 0.985, t, L.str, L.ang); c.clip();
    var M = 1.55;
    c.translate(x, y); c.scale(M, M); c.translate(-x, -y);
    drawMesh(L, M);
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
    [[-0.9, 'rgba(' + DUSK + ',0.34)'], [0.9, 'rgba(' + BLUSH + ',0.40)']].forEach(function (d) {
      c.save(); c.translate(d[0], d[0] * 0.6);
      lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang);
      c.strokeStyle = d[1]; c.lineWidth = 1.3; c.stroke(); c.restore();
    });
    c.save();
    lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang);
    if (c.createConicGradient) {
      var cg = c.createConicGradient(lightA - 0.5, x, y);
      cg.addColorStop(0.00, 'rgba(255,255,255,0.10)'); cg.addColorStop(0.07, 'rgba(255,255,255,0.98)');
      cg.addColorStop(0.16, 'rgba(255,255,255,0.12)'); cg.addColorStop(0.45, 'rgba(' + DUSK + ',0.30)');
      cg.addColorStop(0.58, 'rgba(' + CHAMP + ',0.85)'); cg.addColorStop(0.68, 'rgba(255,255,255,0.10)');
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

  /* ── one frame ── */
  function draw(dt, el) {
    ctx.clearRect(0, 0, W, H);
    if (el < 0) return;
    updateLens(dt, simT, el);
    updateRipples(simT);
    var L = lensGeom(el);
    computeRows(simT, easeOut((el - 0.1) / 2.4) * (1 + 0.03 * Math.sin(simT * 0.5)));
    drawRows(simT, el);
    applyMask(el);
    lensKnock(simT, L);
    drawHalo(simT, el);
    lensBody(simT, L);
  }

  function frame(ts) {
    if (!document.body.contains(canvas)) { cleanup(); return; }
    var raw = lastTs ? ts - lastTs : 16;
    var dt = lastTs ? Math.min(0.033, raw / 1000) : 0.016;
    lastTs = ts;
    /* real frame interval (includes raster cost): step the quality down if this machine can't keep up */
    if (!paused && started && !reduced && quality < 2 && raw < 120) {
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
    var tp = toTerrain(ptr.x, ptr.y);
    ripples.push({ u: tp.u, v: tp.v, t0: simT, rad: 0, amp: 0.3, inv: 1 / (2 * 0.05 * 0.05), k: 30 });
    if (ripples.length > 5) ripples.shift();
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
    cancelAnimationFrame(raf); clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointerup', onUp);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    document.removeEventListener('visibilitychange', onVis);
    if (window.__vrHomeTerrainStop === cleanup) window.__vrHomeTerrainStop = null;
  }

  window.__vrHomeTerrainStop = cleanup;
  window.addEventListener('resize', onResize);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);
  document.addEventListener('visibilitychange', onVis);

  layout();
  if (reduced) { started = true; tStart = -30; staticFrame(); }
  else raf = requestAnimationFrame(frame);

  /* test hook (no effect on the page): lets tooling read the current state */
  window.__vrHeroDebug = function () { return { quality: quality, R: R, N: N, started: started, simT: simT, ripples: ripples.length }; };
})();
