/* ============================================================
   home-animation.js — the photon moon
   The moon is a probability density: every dot is one sampled photon, and a
   Metropolis chain wanders through the same density, leaving a thin trail.
   Outside the lens the moon is only a soft haze; the liquid-glass lens
   resolves it. Every layer is drawn once — each frame is a clipped blit.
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
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(TAU * r()); }
  function mk(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  /* ── the moon's shading on the unit disc: 0 = lit, 1 = shadow, -1 = outside ── */
  var mrng = seeded(2027), craters = [];
  var maria = [[-0.30, -0.10, 0.30, 0.50], [0.20, -0.32, 0.20, 0.42], [0.32, 0.22, 0.28, 0.46],
               [-0.10, 0.42, 0.18, 0.34], [-0.48, 0.30, 0.12, 0.26], [0.06, 0.02, 0.16, 0.28]];
  for (var ci = 0; ci < 48; ci++) {
    var cr = 0.016 + 0.075 * Math.pow(mrng(), 2.3), ca = mrng() * TAU, cd = Math.sqrt(mrng()) * 0.9;
    craters.push({ x: Math.cos(ca) * cd, y: Math.sin(ca) * cd, r: cr, k: 0.3 + 0.35 * mrng() });
  }
  var LXv = -0.52, LYv = -0.47, LZv = 0.71;                       // light from the upper left

  function shade(x, y) {
    var r2 = x * x + y * y;
    if (r2 >= 1) return -1;
    var z = Math.sqrt(1 - r2), lam = x * LXv + y * LYv + z * LZv;
    if (lam < 0) lam = 0;
    var s = 0.04 + 0.62 * Math.pow(1 - lam, 1.9) + 0.22 * r2 * r2 * r2, i, m, d2, c, dx, dy, d, e;
    for (i = 0; i < maria.length; i++) {
      m = maria[i]; dx = x - m[0]; dy = y - m[1]; d2 = dx * dx + dy * dy;
      if (d2 < 9 * m[2] * m[2]) s += m[3] * Math.exp(-d2 / (2 * m[2] * m[2])) * (0.55 + 0.45 * lam);
    }
    for (i = 0; i < craters.length; i++) {
      c = craters[i]; dx = x - c.x; dy = y - c.y;
      if (dx > 2.2 * c.r || dx < -2.2 * c.r || dy > 2.2 * c.r || dy < -2.2 * c.r) continue;
      d = Math.sqrt(dx * dx + dy * dy);
      if (d < c.r) s += c.k * (1 - d / c.r) * 0.9 + 0.04;          // crater floor
      else { e = (d - c.r) / (0.22 * c.r); s -= c.k * 0.55 * Math.exp(-e * e); }   // bright rim
    }
    return s < 0 ? 0 : s > 1 ? 1 : s;
  }

  /* ── geometry + layers (rebuilt on resize / quality change) ── */
  var LEVELS = [{ dots: 13000, chain: 1700, dust: 420, dpr: 2 }, { dots: 9000, chain: 1300, dust: 300, dpr: 1.5 }, { dots: 6000, chain: 1000, dust: 200, dpr: 1.25 }];
  var MAG = 1.12;                        // lens magnification
  var mcx = 0, mcy = 0, MR = 200, base = null, sharp = null, bx = 0, by = 0, bw = 1, bh = 1;
  var sx0 = 0, sy0 = 0, sw0 = 1, sh0 = 1, sratio = 1, dotCount = 0;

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
    buildMoon(lv);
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

  function buildMoon(lv) {
    var rnd = seeded(91), i, k, x, y, s, r, p, px, py, n0, tries, f = clamp(MR / 300, 0.6, 1.1);

    /* 1 — haze: the shading painted small, blurred, then enlarged = a moon out of focus */
    var half = MR * 1.5; bw = bh = half * 2; bx = mcx - half; by = mcy - half;
    var hn = Math.max(16, Math.round(bw / 5)), cnt = hn * hn, tone = new Float32Array(cnt), msk = new Float32Array(cnt);
    for (y = 0; y < hn; y++) {
      for (x = 0; x < hn; x++) {
        s = shade(((x + 0.5) / hn * 2 - 1) * 1.5, ((y + 0.5) / hn * 2 - 1) * 1.5);
        if (s >= 0) { tone[y * hn + x] = Math.min(1, s * 1.08); msk[y * hn + x] = 1; }
      }
    }
    for (k = 0; k < 3; k++) { boxBlur(tone, hn, hn, 3); boxBlur(msk, hn, hn, 3); }
    var lo = mk(hn, hn), lc = lo.getContext('2d'), img = lc.createImageData(hn, hn), d = img.data, q, t, m;
    for (i = 0; i < cnt; i++) {
      m = msk[i]; q = i * 4;
      if (m < 0.004) { d[q + 3] = 0; continue; }
      t = Math.min(1, tone[i] / m);
      d[q] = 253 - 118 * t; d[q + 1] = 250 - 106 * t; d[q + 2] = 243 - 76 * t; d[q + 3] = 240 * Math.min(1, m);
    }
    lc.putImageData(img, 0, 0);
    lc.globalCompositeOperation = 'destination-over';                  // champagne aura behind the disc
    var gg = lc.createRadialGradient(hn / 2, hn / 2, 0, hn / 2, hn / 2, hn / 2);
    gg.addColorStop(0, 'rgba(255,248,232,0.5)'); gg.addColorStop(0.52, 'rgba(240,223,192,0.40)');
    gg.addColorStop(0.78, 'rgba(240,223,192,0.12)'); gg.addColorStop(1, 'rgba(240,223,192,0)');
    lc.fillStyle = gg; lc.fillRect(0, 0, hn, hn);
    base = mk(bw, bh);
    var bc = base.getContext('2d');
    bc.imageSmoothingQuality = 'high'; bc.drawImage(lo, 0, 0, bw, bh);

    bc.lineCap = 'round'; bc.lineWidth = 1.6 * f; bc.strokeStyle = 'rgba(79,84,112,0.28)'; bc.beginPath();   // faint far photons
    n0 = 0; tries = 0;
    var nd = Math.round(lv.dust * f * f * 2);
    while (n0 < nd && tries++ < nd * 40) {
      x = (rnd() * 2 - 1) * 1.5; y = (rnd() * 2 - 1) * 1.5; r = Math.sqrt(x * x + y * y);
      p = r < 1 ? Math.max(0, shade(x, y)) * 0.35 : 0.42 * Math.exp(-(r - 1) * 4.5);
      if (r < 1.5 && rnd() < p) { px = half + x * MR; py = half + y * MR; bc.moveTo(px, py); bc.lineTo(px + 0.01, py); n0++; }
    }
    bc.stroke();

    /* 2 — sharp layer: the same moon, resolved (revealed only through the lens) */
    var sh = MR * 1.3; sw0 = sh0 = sh * 2; sx0 = mcx - sh; sy0 = mcy - sh; sratio = DPR;
    sharp = mk(sw0 * sratio, sh0 * sratio);
    var sc = sharp.getContext('2d');
    sc.setTransform(sratio, 0, 0, sratio, -sx0 * sratio, -sy0 * sratio);       // draw in canvas coordinates
    sc.imageSmoothingQuality = 'high';
    sc.drawImage(base, bx, by, bw, bh);                                         // same aura + tone as outside the glass

    sc.save(); sc.beginPath(); sc.arc(mcx, mcy, MR, 0, TAU); sc.clip();
    var dg = sc.createRadialGradient(mcx - MR * 0.35, mcy - MR * 0.35, 0, mcx, mcy, MR * 1.25);
    dg.addColorStop(0, 'rgb(255,253,247)'); dg.addColorStop(0.62, 'rgb(247,240,226)'); dg.addColorStop(1, 'rgb(228,219,202)');
    sc.fillStyle = dg; sc.fillRect(mcx - MR, mcy - MR, MR * 2, MR * 2);
    sc.globalAlpha = 0.88; sc.drawImage(base, bx, by, bw, bh); sc.globalAlpha = 1;  // the haze's tone under the dots

    /* photons: accepted samples of the shading density (more where the moon is in shadow) */
    var N = Math.round(lv.dots * f * f), pts = [];
    tries = 0;
    while (pts.length < N * 3 && tries++ < N * 18) {
      x = rnd() * 2 - 1; y = rnd() * 2 - 1; s = shade(x, y);
      if (s > 0 && rnd() < s * 1.2) pts.push(x, y, s);
    }
    dotCount = pts.length / 3;
    var cls = [[[], 1.4, 'rgba(79,84,112,0.50)'], [[], 1.9, 'rgba(58,64,78,0.68)'], [[], 2.5, 'rgba(35,40,54,0.82)']];
    for (i = 0; i < pts.length; i += 3) cls[pts[i + 2] < 0.34 ? 0 : pts[i + 2] < 0.62 ? 1 : 2][0].push(mcx + pts[i] * MR, mcy + pts[i + 1] * MR);
    sc.lineCap = 'round';
    cls.forEach(function (c) {
      sc.beginPath();
      for (var j = 0; j < c[0].length; j += 2) { sc.moveTo(c[0][j], c[0][j + 1]); sc.lineTo(c[0][j] + 0.01, c[0][j + 1]); }
      sc.lineWidth = c[1] * f; sc.strokeStyle = c[2]; sc.stroke();
    });

    /* Metropolis chains walk the same density: dwell time = bigger dots, path = the thin trail.
       Several short chains with small steps, started apart, so a trail reads clearly wherever the lens lands */
    var NCH = 7, per = Math.round(lv.chain / NCH * Math.min(1, f * f)), chains = [], ux, uy, us, nx, ny, ns, cv, ang, guard;
    for (var ci = 0; ci < NCH; ci++) {
      guard = 0;
      do { ang = (ci / NCH) * TAU + rnd() * 0.7; r = 0.18 + rnd() * 0.62; ux = Math.cos(ang) * r; uy = Math.sin(ang) * r; } while (shade(ux, uy) < 0 && guard++ < 30);
      us = shade(ux, uy) + 0.1; cv = [[ux, uy, 0]];
      for (k = 0; k < per; k++) {
        nx = ux + gauss(rnd) * 0.034; ny = uy + gauss(rnd) * 0.034; ns = shade(nx, ny);
        if (ns >= 0 && rnd() < (ns + 0.1) / us) { ux = nx; uy = ny; us = ns + 0.1; cv.push([ux, uy, 0]); }
        else cv[cv.length - 1][2]++;
      }
      chains.push(cv);
    }
    sc.lineJoin = 'round'; sc.lineWidth = 0.8 * f; sc.strokeStyle = 'rgba(70,84,146,0.62)';
    chains.forEach(function (cv) {
      sc.beginPath();
      cv.forEach(function (v, j) { var a = mcx + v[0] * MR, b2 = mcy + v[1] * MR; if (j) sc.lineTo(a, b2); else sc.moveTo(a, b2); });
      sc.stroke();
    });
    sc.fillStyle = 'rgba(48,58,108,0.70)';
    chains.forEach(function (cv) {
      cv.forEach(function (v) { sc.beginPath(); sc.arc(mcx + v[0] * MR, mcy + v[1] * MR, (1.1 + Math.min(2.5, v[2] * 0.45)) * f, 0, TAU); sc.fill(); });
    });
    sc.restore();

    sc.beginPath(); n0 = 0; tries = 0;                                          // stray photons just beyond the limb
    nd = Math.round(lv.dust * f * f);
    while (n0 < nd && tries++ < nd * 40) {
      x = (rnd() * 2 - 1) * 1.3; y = (rnd() * 2 - 1) * 1.3; r = Math.sqrt(x * x + y * y);
      if (r > 1.015 && r < 1.3 && rnd() < Math.exp(-(r - 1) * 6.5)) { sc.moveTo(mcx + x * MR, mcy + y * MR); sc.lineTo(mcx + x * MR + 0.01, mcy + y * MR); n0++; }
    }
    sc.lineWidth = 1.5 * f; sc.strokeStyle = 'rgba(79,84,112,0.5)'; sc.stroke();
    sc.beginPath(); sc.arc(mcx, mcy, MR, 0, TAU); sc.lineWidth = 0.9; sc.strokeStyle = 'rgba(58,64,78,0.18)'; sc.stroke();   // crisp limb
  }

  /* ── interaction state ── */
  var ptr = { x: 0, y: 0, seen: false, last: -1e9, touch: false };
  var follow = 0, camX = 0, camY = 0;
  var lens = { x: 0, y: 0, vx: 0, vy: 0, init: false, pulse: 0, pv: 0, ang: -2.2 };
  var ripples = [];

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
    var a = L.rx * L.sc * 1.55, b = L.ry * L.sc * 1.55, ox = camX * -7, oy = camY * -5;
    var qx = L.x - a / MAG - ox, qy = L.y - b / MAG - oy, qw = 2 * a / MAG, qh = 2 * b / MAG;
    var x0 = Math.max(qx, sx0), y0 = Math.max(qy, sy0), x1 = Math.min(qx + qw, sx0 + sw0), y1 = Math.min(qy + qh, sy0 + sh0);
    if (x1 <= x0 || y1 <= y0) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sharp, (x0 - sx0) * sratio, (y0 - sy0) * sratio, (x1 - x0) * sratio, (y1 - y0) * sratio,
                  L.x + (x0 + ox - L.x) * MAG, L.y + (y0 + oy - L.y) * MAG, (x1 - x0) * MAG, (y1 - y0) * MAG);
  }

  /* the glass itself */
  function lensBody(t, L, el) {
    if (L.sc < 0.01) return;
    var x = L.x, y = L.y, rx = L.rx * L.sc, ry = L.ry * L.sc, c = ctx;

    c.save();                                                      // body tint
    lensPath(c, x, y, rx, ry, 1, t, L.str, L.ang);
    var bg = c.createRadialGradient(x - rx * 0.35, y - ry * 0.42, 0, x, y, rx * 1.1);
    bg.addColorStop(0, 'rgba(' + PEARL + ',0.62)'); bg.addColorStop(0.55, 'rgba(' + PEARL + ',0.16)');
    bg.addColorStop(1, 'rgba(' + DUSK + ',0.26)');
    c.fillStyle = bg; c.fill();
    c.restore();

    c.save();                                                      // the resolved moon, clipped to the glass
    lensPath(c, x, y, rx, ry, 0.985, t, L.str, L.ang); c.clip();
    c.globalAlpha = easeOut((el - 1.1) / 0.9);
    blitSharp(L);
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

  /* ── the haze moon (drawn from one prebuilt layer) + click rings ── */
  function drawMoon(el) {
    var a = easeOut(el / 1.9), sc = 0.955 + 0.045 * easeOut(el / 2.6);
    if (a <= 0.001) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(mcx, mcy); ctx.scale(sc, sc); ctx.translate(-mcx, -mcy);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, bx, by, bw, bh);
    ctx.restore();
  }

  function drawRipples(t) {
    for (var i = ripples.length - 1; i >= 0; i--) {
      var r = ripples[i], age = t - r.t0;
      if (age > 1.9) { ripples.splice(i, 1); continue; }
      var k = easeOut(age / 1.9), rad = 16 + 240 * k, al = (1 - k) * (1 - k);
      ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, TAU);
      ctx.strokeStyle = 'rgba(' + PEARL + ',' + (al * 0.85).toFixed(3) + ')'; ctx.lineWidth = 0.8 + 2.2 * (1 - k); ctx.stroke();
      ctx.beginPath(); ctx.arc(r.x + 0.8, r.y + 0.8, rad, 0, TAU);
      ctx.strokeStyle = 'rgba(' + SLATE + ',' + (al * 0.2).toFixed(3) + ')'; ctx.lineWidth = 0.8; ctx.stroke();
    }
  }

  /* ── one frame ── */
  function draw(dt, el) {
    ctx.clearRect(0, 0, W, H);
    if (el < 0) return;
    updateLens(dt, simT, el);
    var L = lensGeom(el);
    drawMoon(el);
    drawRipples(simT);
    lensShadow(L);
    lensBody(simT, L, el);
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
    cancelAnimationFrame(raf); clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointerup', onUp);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    document.removeEventListener('visibilitychange', onVis);
    base = sharp = null;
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
  window.__vrHeroDebug = function () { return { quality: quality, dots: dotCount, MR: MR, started: started, simT: simT, ripples: ripples.length }; };
})();
