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
  var started = !gated, tStart = 0, simT = reduced ? 9 : 0, lastTs = 0, ready = false;   // ready: the moon's texture is baked and the layers are built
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

  /* ── the moon's terrain: the real near side, north up (selenographic longitude / latitude in degrees) ──
     Everything lives on the sphere (unit vectors), so craters foreshorten and wrap toward the limb exactly as a
     physical surface would. Maria are a few overlapping basins each, so the coastlines stay organic. */
  var D2R = PI / 180, KM = 1 / 1737.4;
  function sv(lon, lat) { var lo = lon * D2R, la = lat * D2R, cl = Math.cos(la); return [cl * Math.sin(lo), -Math.sin(la), cl * Math.cos(lo)]; }
  var MARIA = [                                                   // [lon, lat, radius°, darkness]
    [-50, 12, 15, 1.0], [-57, 26, 13, 1.0], [-62, 2, 12, 0.95], [-42, 0, 8, 0.9], [-33, 14, 9, 0.9], [-27, -8, 6.5, 0.85],   // Procellarum, Insularum, Cognitum
    [-16, 34, 17.5, 1.0], [-22, 57, 5, 0.65], [-8, 58, 5.5, 0.65], [8, 58, 5, 0.6], [22, 59, 4, 0.55],                      // Imbrium, Frigoris
    [18, 28, 11, 1.0], [24, 10, 9, 1.0], [33, 8, 11, 1.0], [40, 3, 7, 0.9], [3.5, 13, 4.5, 0.85], [0, 0, 3.6, 0.7], [-8, 11, 5.5, 0.85],   // Serenitatis, Tranquillitatis, Vaporum, Medii, Aestuum
    [58, 17, 6.2, 1.0], [62, 15, 4.5, 1.0], [68, 7, 3.4, 0.8],                                                              // Crisium, Undarum
    [52, -3, 6.5, 0.9], [50, -12, 6.8, 0.9], [34, -15, 5.5, 0.95],                                                          // Fecunditatis, Nectaris
    [-16, -21, 11, 0.8], [-39, -24, 6.4, 0.95]                                                                              // Nubium, Humorum
  ];
  var NAMED = [                                                   // [lon, lat, radius km, age 0 fresh…1 old, albedo (− = dark flooded floor), ray reach, flooded]
    [-11.4, -43.3, 42.5, 0.03, 0.40, 0.72, 0],  [-20.1, 9.6, 46, 0.10, 0.32, 0.34, 0],   [-38.0, 8.1, 16, 0.08, 0.32, 0.17, 0],
    [-47.4, 23.7, 20, 0.04, 0.44, 0.15, 0],     [46.9, 16.1, 14, 0.05, 0.46, 0.22, 0],
    [-9.3, 51.6, 50, 0.55, -0.34, 0, 1],        [-68.3, -5.5, 86, 0.90, -0.40, 0, 1],    [-1.9, -9.3, 77, 0.80, -0.14, 0, 1],
    [-3.2, -13.7, 59, 0.60, -0.08, 0, 1],       [-1.9, -17.7, 48, 0.45, 0, 0, 0],        [-14.4, -58.8, 112, 0.85, 0, 0, 0],
    [26.4, -11.4, 50, 0.40, 0.06, 0, 0],        [24.0, -13.2, 49, 0.65, 0, 0, 0],        [23.4, -18.1, 49, 0.70, 0, 0, 0],
    [61.1, -8.9, 66, 0.35, 0.05, 0, 0],         [60.4, -25.1, 88, 0.55, 0, 0, 0],        [29.9, 31.9, 47, 0.70, -0.16, 0, 1],
    [17.4, 50.2, 44, 0.40, 0, 0, 0],            [16.3, 44.3, 33, 0.50, 0, 0, 0],         [-11.3, 14.5, 29, 0.25, 0.14, 0, 0],
    [-4.0, 29.7, 41, 0.85, -0.24, 0, 1],        [-22.2, -20.7, 30, 0.30, 0.12, 0, 0],    [-39.9, -17.6, 55, 0.70, -0.14, 0, 1],
    [-54.6, -44.0, 105, 0.90, -0.18, 0, 1],     [-6.3, -50.5, 97, 0.85, 0, 0, 0],        [-21.8, -49.6, 72, 0.80, 0, 0, 0],
    [-13.5, -29.9, 48, 0.70, -0.14, 0, 1],      [-41.1, -1.1, 63, 0.85, 0, 0, 0]
  ];
  var LXv = -0.55, LYv = -0.50, LZv = 0.67;                       // key light: upper left, towards the viewer
  (function () { var l = Math.sqrt(LXv * LXv + LYv * LYv + LZv * LZv); LXv /= l; LYv /= l; LZv /= l; })();

  /* ── geometry + layers (rebuilt on resize / quality change) ── */
  var LEVELS = [
    { photons: 8400, walkers: 22, dust: 300, dpr: 2,    G: 576 },
    { photons: 5600, walkers: 16, dust: 220, dpr: 1.5,  G: 420 },
    { photons: 3400, walkers: 11, dust: 150, dpr: 1.25, G: 300 }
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
    if (!buildMoon(lv)) { ready = false; return; }                   // the texture is still baking off-thread; layout() runs again when it lands
    var tB = performance.now();
    buildLife(lv);
    parts.life = Math.round(performance.now() - tB); parts.moon = Math.round(tB - tA); ready = true;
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

  /* ── the lunar surface, baked once ──
     A height field is built in sphere space (so every crater foreshortens and wraps toward the limb like a physical
     surface): a power-law population of craters — bowl, raised rim, ejecta, flat floor and central peak on the big
     ones, rims worn by age, later impacts overprinting earlier ones — then regolith roughness and mare wrinkle ridges.
     Each pixel is lit from the key light off that height field (true surface normal, soft cast shadows near the
     terminator), over an albedo map: bright highlands, dark maria in their real near-side places, fresh bright
     craters with rays, flooded dark-floored craters, patchy regolith. The same 576² bake is all that is ever drawn —
     rotation or parallax only moves a finished texture, so nothing here costs anything per frame.
     Also returns the "darkness" map the photons and walkers sample. */
  var texCv = null, densG = null, Gd = 1;
  var cache = window.__vrMoonCache || (window.__vrMoonCache = {});     // the finished bake survives page-to-page navigation

  /* moonBake is self-contained (no DOM, no outer variables) so it can run inside a Web Worker — the page never
     stalls on it — or inline if workers are unavailable. P carries the light and the terrain tables. */
  function moonBake(G, P) {
    var tBake0 = performance.now(), parts = {};
    var PI = Math.PI, TAU = PI * 2, LXv = P.LX, LYv = P.LY, LZv = P.LZ, MARIA = P.maria, NAMED = P.named;
    var EXPO = 0.88, MARE_DARK = 0.32, UND = 0.0030, ROUGH = 0.00034, WRINKLE = 0.0011, KAO = 105;
    var D2R = PI / 180, KM = 1 / 1737.4;
    function sv(lon, lat) { var lo = lon * D2R, la = lat * D2R, cl = Math.cos(la); return [cl * Math.sin(lo), -Math.sin(la), cl * Math.cos(lo)]; }
    var NT = 256, noiseT = null;

  /* periodic 5-octave value noise tile, sampled with smooth interpolation at any scale */
  function ensureNoise() {
    var T = new Float32Array(NT * NT), rn = seeded(515), oct = [4, 8, 16, 32, 64], amp = 1, tot = 0;
    var o, f, lat, i, j, x, y, xi, yi, fx, fy, a, b, c, d, x1, y1, sc, mn = 9, mx = -9, v;
    for (o = 0; o < oct.length; o++) {
      f = oct[o]; lat = new Float32Array(f * f); for (i = 0; i < f * f; i++) lat[i] = rn();
      sc = f / NT;
      for (j = 0; j < NT; j++) {
        y = j * sc; yi = y | 0; fy = y - yi; fy = fy * fy * (3 - 2 * fy); y1 = (yi + 1) % f;
        for (i = 0; i < NT; i++) {
          x = i * sc; xi = x | 0; fx = x - xi; fx = fx * fx * (3 - 2 * fx); x1 = (xi + 1) % f;
          a = lat[yi * f + xi]; b = lat[yi * f + x1]; c = lat[y1 * f + xi]; d = lat[y1 * f + x1];
          T[j * NT + i] += amp * (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy);
        }
      }
      tot += amp; amp *= 0.55;
    }
    for (i = 0; i < T.length; i++) { v = T[i] / tot; T[i] = v; if (v < mn) mn = v; if (v > mx) mx = v; }
    for (i = 0; i < T.length; i++) T[i] = (T[i] - mn) / (mx - mn);                    // 0..1, so ns() − 0.5 is a symmetric ±0.5
    noiseT = T;
  }
  function ns(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, x1, y1, a, b, c, d;
    xi &= 255; yi &= 255; x1 = (xi + 1) & 255; y1 = (yi + 1) & 255;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    a = noiseT[yi * 256 + xi]; b = noiseT[yi * 256 + x1]; c = noiseT[y1 * 256 + xi]; d = noiseT[y1 * 256 + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  /* maria: a smooth union of basins (chord-distance on the sphere); wob warps the coasts when given */
  var MX = [], MY = [], MZ = [], MI = [], MS = [], MC = [], NM = MARIA.length;
  (function () {
    for (var k = 0; k < NM; k++) {
      var m = MARIA[k], v = sv(m[0], m[1]), ch = 2 * Math.sin(m[2] * D2R * 0.5);
      MX.push(v[0]); MY.push(v[1]); MZ.push(v[2]); MI.push(1 / (ch * ch)); MS.push(m[3]); MC.push(3.4 * ch * ch);
    }
  })();
  function mareAt(x, y, z, wob) {
    var M = 0, k, dx, dy, dz, d2, q, m;
    for (k = 0; k < NM; k++) {
      dx = x - MX[k]; dy = y - MY[k]; dz = z - MZ[k]; d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < MC[k]) {
        q = d2 * MI[k] * (1 - wob); m = (1 - q) * 3; m = m < 0 ? 0 : m > 1 ? 1 : m;
        m = m * m * (3 - 2 * m) * MS[k]; M = M + m - M * m;
      }
    }
    return M;
  }
  function buildMareGrid(G) {
    var Gm = Math.max(64, Math.round(G / 3)), a = new Float32Array(Gm * Gm), i, j, u, v, r2, z, q, w, s;
    for (j = 0; j < Gm; j++) {
      v = j / (Gm - 1) * 2 - 1;
      for (i = 0; i < Gm; i++) {
        u = i / (Gm - 1) * 2 - 1; r2 = u * u + v * v;
        if (r2 > 1.1) continue;
        s = r2 > 0.9999 ? 1 / Math.sqrt(r2) : 1; u *= s; v *= s; r2 = Math.min(1, r2 * s * s); z = Math.sqrt(Math.max(0, 1 - r2));
        q = 1 / Math.sqrt(1 + z);
        w = (ns(u * q * 24 + 3, v * q * 24 + 17) - 0.5) * 1.4 + (ns(u * q * 70 + 41, v * q * 70 + 9) - 0.5) * 1.0 + (ns(u * q * 150 + 5, v * q * 150 + 63) - 0.5) * 1.0
          + (ns(u * q * 300 + 71, v * q * 300 + 13) - 0.5) * 1.3 + (ns(u * q * 620 + 17, v * q * 620 + 29) - 0.5) * 0.7;      // coasts: bays and headlands at every scale
        if (w > 0.75) w = 0.75;
        a[j * Gm + i] = mareAt(u, v, z, w);
      }
    }
    return { a: a, n: Gm };
  }
  function mareS(mg, u, v) {
    var Gm = mg.n, x = (u + 1) * 0.5 * (Gm - 1), y = (v + 1) * 0.5 * (Gm - 1), xi = x | 0, yi = y | 0, fx, fy, a = mg.a;
    if (xi < 0) xi = 0; else if (xi > Gm - 2) xi = Gm - 2; if (yi < 0) yi = 0; else if (yi > Gm - 2) yi = Gm - 2;
    fx = x - xi; fy = y - yi;
    var p = a[yi * Gm + xi], q = a[yi * Gm + xi + 1], r = a[(yi + 1) * Gm + xi], s = a[(yi + 1) * Gm + xi + 1];
    return p + (q - p) * fx + (r - p) * fy + (p - q - r + s) * fx * fy;
  }

  /* the crater population: N(>r) ∝ r⁻² (the lunar production slope), fewer in the maria, most worn, a few young and
     bright. Built once per page, sorted large → small so later (smaller) impacts overprint earlier ones. */
  function getCraters() {
    var rg = seeded(4096), list = [], i, N, r, z, ph, s, x, y, M, acc, age, br, fl, nm, v;
    var K = 0.34, rmin = 0.0066, rmax = 0.095, a2 = 1 / (rmin * rmin), b2 = 1 / (rmax * rmax);
    N = Math.round(K * (a2 - b2));
    for (i = 0; i < N; i++) {
      r = 1 / Math.sqrt(a2 - rg() * (a2 - b2));
      z = -0.12 + 1.12 * rg(); ph = rg() * TAU; s = Math.sqrt(1 - z * z); x = s * Math.cos(ph); y = s * Math.sin(ph);
      M = mareAt(x, y, z, 0);
      acc = r < 0.02 ? 1 - 0.82 * M : 1 - 0.45 * M;
      if (rg() > acc) continue;
      age = r > 0.03 ? 0.35 + 0.65 * rg() : Math.pow(rg(), 0.7);
      br = 0;
      if (r < 0.03 && rg() < 0.055) { age = 0.02 + 0.10 * rg(); br = 0.10 + 0.10 * rg(); }
      fl = (r > 0.02 && M > 0.5) ? 1 : 0;
      list.push({ x: x, y: y, z: z, r: r, a: age, b: br, f: fl, ray: 0, v: 0.72 + 0.56 * rg() });
    }
    for (i = 0; i < NAMED.length; i++) {
      nm = NAMED[i]; v = sv(nm[0], nm[1]);
      list.push({ x: v[0], y: v[1], z: v[2], r: nm[2] * KM, a: nm[3], b: nm[4], f: nm[6], ray: nm[5], v: 1 });
    }
    list.sort(function (p, q) { return q.r - p.r; });
    return list;
  }

  /* ray pattern around a young crater: a ring of sharp spikes of random width and strength */
  function getRays() {
    var rg = seeded(77), t = new Float32Array(512), k, c, w, st, i, d, mx = 0;
    for (k = 0; k < 64; k++) {
      c = rg() * 512; w = 0.5 + 2.4 * rg() * rg(); st = 0.35 + 0.65 * rg();
      for (i = -12; i <= 12; i++) { d = i / w; t[(((c | 0) + i) % 512 + 512) % 512] += st * Math.exp(-d * d); }
    }
    for (i = 0; i < 512; i++) if (t[i] > mx) mx = t[i];
    for (i = 0; i < 512; i++) t[i] = Math.pow(t[i] / mx, 1.4);
    return t;
  }

    ensureNoise();
    var craters = getCraters(), rayTab = getRays(), mg = buildMareGrid(G);
    var n = G * G, pxs = 2 / G, i, j, k, idx, u, v, r2, z, q, tx, ty;
    var zz = new Float32Array(n), Hh = new Float32Array(n), Aa = new Float32Array(n), Mp = new Float32Array(n);
    var Su = 70, Sr = G / 3.6;

    /* 0 — sphere coordinates + broad undulation of the terrain */
    for (j = 0; j < G; j++) {
      v = (j + 0.5) * pxs - 1;
      for (i = 0; i < G; i++) {
        u = (i + 0.5) * pxs - 1; r2 = u * u + v * v; idx = j * G + i;
        if (r2 > 1) { zz[idx] = -1; continue; }
        z = Math.sqrt(1 - r2); zz[idx] = z; q = 1 / Math.sqrt(1 + z);
        Hh[idx] = UND * (ns(u * q * Su + 7.3, v * q * Su + 3.1) - 0.5) * 2;
        Mp[idx] = mareS(mg, u, v);
      }
    }

    /* 1 — craters, large → small. r is the distance from the crater centre in crater radii (a chord on the sphere). */
    var minR = 2.0 * pxs, c, rr, ir2, age, ext, ext2, dep, hr, iwr, fc, pk, ci, cj, half, i0, i1, j0, j1, dx, dy, dz, r, rr2, s, cav, t, h, kk, dy2, br, wob, ks, ox, oy, big, ejecta, fl;
    for (k = 0; k < craters.length; k++) {
      c = craters[k]; rr = c.r;
      if (rr < minR) break;
      age = c.a; fl = c.f ? 0.55 : 1;
      ext = age < 0.5 ? 2.1 : 1.75; ext2 = ext * ext; ir2 = 1 / (rr * rr);
      fc = clamp((rr - 0.009) / 0.012, 0, 1);                                        // simple bowl → complex (flat floor, wall, peak)
      dep = rr * 0.30 * Math.pow(rr / 0.01, -0.28) * (1 - 0.5 * age) * fl * c.v * (0.62 + 0.38 * sstep(0.006, 0.022, rr));   // small craters are shallower and worn; every crater differs
      hr = dep * (0.34 - 0.20 * age) * (1 - 0.35 * fc);                              // rim crest height: sharp when fresh, worn when old
      iwr = 1 / (0.10 + 0.14 * age);                                                 // rim width
      pk = fc > 0.35 ? 0.5 * dep * fc * (1 - 0.4 * age) : 0;                         // central peak
      br = c.b; big = rr > 5 * pxs; ks = 30 / rr; ox = k * 13.7; oy = k * 7.9;
      ci = (c.x + 1) / pxs - 0.5; cj = (c.y + 1) / pxs - 0.5; half = ext * rr / pxs + 1.5;
      i0 = Math.max(0, Math.floor(ci - half)); i1 = Math.min(G - 1, Math.ceil(ci + half));
      j0 = Math.max(0, Math.floor(cj - half)); j1 = Math.min(G - 1, Math.ceil(cj + half));
      for (j = j0; j <= j1; j++) {
        v = (j + 0.5) * pxs - 1; dy = v - c.y; dy2 = dy * dy;
        for (i = i0; i <= i1; i++) {
          idx = j * G + i; z = zz[idx]; if (z < 0) continue;
          u = (i + 0.5) * pxs - 1; dx = u - c.x; dz = z - c.z;
          q = (dx * dx + dy2 + dz * dz) * ir2; if (q >= ext2) continue;
          r = Math.sqrt(q);
          if (big) { t = 1 / Math.sqrt(1 + z); wob = (ns(u * t * ks + ox, v * t * ks + oy) - 0.5) * 0.16 * (0.4 + 0.6 * fc); r = r * (1 + wob); }   // out-of-round rims
          if (r < 1) {
            rr2 = r * r;
            if (fc > 0) { s = (r - 0.40) * 1.6667; s = s < 0 ? 0 : s > 1 ? 1 : s; s = s * s * (3 - 2 * s); cav = (1 - fc) * (1 - rr2) + fc * (1 - s); }
            else cav = 1 - rr2;
            h = -dep * cav; t = (1 - r) * iwr; h += hr / (1 + t * t);
            if (pk > 0) { t = r * 7.5; t = 1 / (1 + t * t); h += pk * t * t; }
            kk = r < 0.88 ? 0 : r > 1.04 ? 1 : (r - 0.88) * 6.25; kk = kk * kk * (3 - 2 * kk);   // a later crater erases what was inside it
            Hh[idx] = Hh[idx] * kk + h;
          } else {
            Hh[idx] += hr / (r * r * r) * (1 - q / ext2);                                // ejecta blanket, tapering to nothing
          }
          if (br !== 0) {
            if (br > 0) { if (r < ext) Aa[idx] += br * (r < 1 ? 0.8 + 0.2 * r : Math.exp(-(r - 1) * 1.5)); }
            else if (r < 1) { s = (r - 0.82) * 5.5; s = s < 0 ? 0 : s > 1 ? 1 : s; Aa[idx] += br * (1 - s * s * (3 - 2 * s)); }   // dark flooded floor
          }
        }
      }
    }

    /* 1b — ray systems of the youngest big craters */
    var e1x, e1y, e1z, e2x, e2y, e2z, ux, uy, uz, nl, cx0, cy0, cz0, shift, rext, rext2, d2, dd, pd, ax, ay, az, a1, a2, ang, f, pat, hr0;
    for (k = 0; k < craters.length; k++) {
      c = craters[k]; if (!(c.ray > 0)) continue;
      cx0 = c.x; cy0 = c.y; cz0 = c.z;
      if (Math.abs(cy0) < 0.9) { ux = 0; uy = 1; uz = 0; } else { ux = 1; uy = 0; uz = 0; }
      e1x = uy * cz0 - uz * cy0; e1y = uz * cx0 - ux * cz0; e1z = ux * cy0 - uy * cx0; nl = 1 / Math.sqrt(e1x * e1x + e1y * e1y + e1z * e1z); e1x *= nl; e1y *= nl; e1z *= nl;
      e2x = cy0 * e1z - cz0 * e1y; e2y = cz0 * e1x - cx0 * e1z; e2z = cx0 * e1y - cy0 * e1x;
      shift = (k * 97) & 511; rext = c.ray; rext2 = rext * rext; rr = c.r; hr0 = 1 / (rr * 1.05);
      ci = (cx0 + 1) / pxs - 0.5; cj = (cy0 + 1) / pxs - 0.5; half = rext / pxs + 1.5;
      i0 = Math.max(0, Math.floor(ci - half)); i1 = Math.min(G - 1, Math.ceil(ci + half));
      j0 = Math.max(0, Math.floor(cj - half)); j1 = Math.min(G - 1, Math.ceil(cj + half));
      for (j = j0; j <= j1; j++) {
        v = (j + 0.5) * pxs - 1;
        for (i = i0; i <= i1; i++) {
          idx = j * G + i; z = zz[idx]; if (z < 0) continue;
          u = (i + 0.5) * pxs - 1; dx = u - cx0; dy = v - cy0; dz = z - cz0; d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= rext2 || d2 < rr * rr * 1.1) continue;
          dd = Math.sqrt(d2); pd = u * cx0 + v * cy0 + z * cz0;
          ax = u - pd * cx0; ay = v - pd * cy0; az = z - pd * cz0;
          a1 = ax * e1x + ay * e1y + az * e1z; a2 = ax * e2x + ay * e2y + az * e2z;
          ang = Math.atan2(a2, a1);
          pat = 0.18 + 0.82 * rayTab[(((ang * 81.4873 + 256 + shift) | 0) % 512 + 512) % 512];
          f = (dd - rr) / (rext * 0.42); f = 1 / ((1 + f) * (1 + f));                  // rays thin out with distance
          s = (dd / rext); f *= 1 - s * s;                                              // …and end smoothly
          Aa[idx] += c.b * 0.85 * f * pat;
        }
      }
    }

    /* 2 — regolith roughness, and wrinkle ridges on the maria */
    var M, amp, n1, n2, rg2;
    for (j = 0; j < G; j++) {
      v = (j + 0.5) * pxs - 1;
      for (i = 0; i < G; i++) {
        idx = j * G + i; z = zz[idx]; if (z < 0) continue;
        u = (i + 0.5) * pxs - 1; q = 1 / Math.sqrt(1 + z); tx = u * q; ty = v * q; M = Mp[idx];
        amp = ROUGH * (1 - 0.6 * M);
        n1 = ns(tx * Sr, ty * Sr) - 0.5; n2 = ns(tx * Sr * 2.31 + 11, ty * Sr * 2.31 + 5) - 0.5;
        h = amp * (2.0 * n1 + 1.1 * n2);
        if (M > 0.2) { rg2 = ns(tx * 62 + 5, ty * 62 + 29); rg2 = 1 - Math.abs(2 * rg2 - 1); h += WRINKLE * M * rg2 * rg2 * rg2; }
        Hh[idx] += h;
      }
    }
    var Hb = new Float32Array(Hh); boxBlur(Hb, G, G, 5);                          // local mean height → cavities read darker, crests lighter
    parts.height = Math.round(performance.now() - tBake0);

    /* 3 — light the surface */
    var rgba = new Uint8ClampedArray(n * 4), lumA = new Float32Array(n);
    var hx = LXv, hy = LYv, hz = LZv + 1, hl = Math.sqrt(hx * hx + hy * hy + hz * hz); hx /= hl; hy /= hl; hz /= hl;
    var l2 = Math.sqrt(LXv * LXv + LYv * LYv), lsx = LXv / l2, lsy = LYv / l2;
    var SHS = [1.7, 2.6, 3.9, 5.8, 8.6, 12.8, 19, 28], SHN = SHS.length, kG = G * 0.25, s2 = pxs;
    var Hx, Hy, ga, gb, gx, gy, gz, nx, ny, nz, nlen, dl, w, df, cr, cg, cb, alb, ma, rim, cool, sp, hv, ndl0, tn, sh, hh0, e, sx, sy, sj, si, occ, gm, p4, lum, patchy, grain;
    for (j = 1; j < G - 1; j++) {
      v = (j + 0.5) * pxs - 1;
      for (i = 1; i < G - 1; i++) {
        idx = j * G + i; z = zz[idx]; if (z < 0) continue;
        u = (i + 0.5) * pxs - 1;
        Hx = (Hh[idx + 1] - Hh[idx - 1]) * kG; Hy = (Hh[idx + G] - Hh[idx - G]) * kG;
        if (z > 0.05) {                                                              // tangent-plane gradient of the height field (exact metric of the sphere)
          ga = (1 - u * u) * Hx - u * v * Hy; gb = -u * v * Hx + (1 - v * v) * Hy;
          gx = ga; gy = gb; gz = -(u * ga + v * gb) / z;
        } else { gx = 0; gy = 0; gz = 0; }
        nx = u - gx; ny = v - gy; nz = z - gz; nlen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= nlen; ny /= nlen; nz /= nlen;
        dl = nx * LXv + ny * LYv + nz * LZv;
        w = clamp((dl + 0.20) / 1.20, 0, 1);                                         // wrapped light: the terminator is a soft ramp, not a line
        df = 0.55 * w + 0.45 * (w * w * (3 - 2 * w));

        /* cast shadows: march toward the light across the height field; low sun (near the terminator) casts long ones */
        ndl0 = u * LXv + v * LYv + z * LZv;
        if (ndl0 > 0.03 && ndl0 < 0.62) {
          tn = Math.max(0.09, ndl0 / Math.sqrt(1 - ndl0 * ndl0)); hh0 = Hh[idx]; occ = 0;
          for (k = 0; k < SHN; k++) {
            sx = (i + lsx * SHS[k] + 0.5) | 0; sy = (j + lsy * SHS[k] + 0.5) | 0;
            if (sx < 0 || sy < 0 || sx >= G || sy >= G) break;
            e = Hh[sy * G + sx] - hh0 - SHS[k] * s2 * tn;
            if (e > 0) { e = e / (0.0012 + 0.5 * SHS[k] * s2 * tn * 0.3); if (e > occ) occ = e > 1 ? 1 : e; if (occ >= 1) break; }
          }
          df *= 1 - 0.78 * occ * (0.35 + 0.65 * z);
        }

        gm = Math.sqrt(gx * gx + gy * gy + gz * gz);
        ma = Mp[idx]; q = 1 / Math.sqrt(1 + z); tx = u * q; ty = v * q;
        if (ma > 0.02 && ma < 0.98) {                                                 // ragged coasts: the sea edge breaks up at fine scale
          e = ma * (1 - ma) * 4; ma += ((ns(tx * Sr * 0.55 + 31, ty * Sr * 0.55 + 7) - 0.5) * 2.4 + (ns(tx * Sr * 1.4 + 9, ty * Sr * 1.4 + 51) - 0.5) * 1.0) * e;
          ma = (ma - 0.5) * 2.4 + 0.5; ma = ma < 0 ? 0 : ma > 1 ? 1 : ma; ma = ma * ma * (3 - 2 * ma);
        }
        patchy = (ns(tx * 52 + 20, ty * 52 + 9) - 0.5) * 0.30;
        grain = (ns(tx * Sr * 1.7 + 3, ty * Sr * 1.7 + 8) - 0.5) * 0.14;
        alb = 1 - MARE_DARK * ma + Aa[idx] + patchy * (1 - 0.5 * ma) + grain + (gm > 0.10 ? Math.min(0.40, gm - 0.10) * 0.28 : 0);   // fresh regolith on steep slopes is brighter
        alb = clamp(alb, 0.30, 1.35);

        gm = (Hb[idx] - Hh[idx]) * KAO; gm = gm > 0 ? 1 - (gm > 0.5 ? 0.5 : gm) : 1 + (gm < -0.23 ? 0.14 : -gm * 0.6);
        w = df * alb * EXPO * gm;                                                    // tone = light × albedo × cavity, through the Midnight & Champagne ramp
        if (w > 0.92) { s = (w - 0.92) / 0.08; w = 0.92 + 0.08 * s / (1 + s); }      // soft shoulder: the brightest ground keeps its texture instead of clipping
        if (w < 0.28) { s = w / 0.28; cr = 40 + 64 * s; cg = 52 + 68 * s; cb = 78 + 66 * s; }
        else if (w < 0.56) { s = (w - 0.28) / 0.28; cr = 104 + 100 * s; cg = 120 + 81 * s; cb = 144 + 54 * s; }
        else if (w < 0.82) { s = (w - 0.56) / 0.26; cr = 204 + 42 * s; cg = 201 + 37 * s; cb = 198 + 24 * s; }
        else { s = (w - 0.82) / 0.18; cr = 246 + 9 * s; cg = 238 + 10 * s; cb = 222 + 11 * s; }
        cr *= 1 - 0.02 * ma; cb *= 1 + 0.02 * ma;                                    // maria lean a touch cooler

        rim = 1 - z; rim = rim * rim * rim;                                          // earthshine on the dark limb, a thin gold rim-light on the lit one
        cool = rim * (1 - 0.65 * df) * 0.85;
        cr += 44 * cool + 34 * rim * df; cg += 72 * cool + 22 * rim * df; cb += 80 * cool + 2 * rim * df;
        hv = nx * hx + ny * hy + nz * hz;
        if (hv > 0.82) { sp = Math.pow(hv, 28) * 0.06 * df * 255; cr += sp; cg += sp; cb += sp; }

        p4 = idx * 4;
        rgba[p4] = cr; rgba[p4 + 1] = cg; rgba[p4 + 2] = cb; rgba[p4 + 3] = 255;
        lumA[idx] = (0.3 * Math.min(255, cr) + 0.59 * Math.min(255, cg) + 0.11 * Math.min(255, cb)) / 255;
      }
    }

    /* the ring just outside the limb repeats the limb colour outward (no dark fringe when the sphere is scaled) */
    var rr0 = 1 - 1.4 * pxs, src, sx0, sy0, rad;
    for (j = 0; j < G; j++) {
      v = (j + 0.5) * pxs - 1;
      for (i = 0; i < G; i++) {
        u = (i + 0.5) * pxs - 1; r2 = u * u + v * v; if (r2 <= 1 || r2 > 1.09) continue;
        rad = Math.sqrt(r2); sx0 = ((u / rad * rr0 + 1) / pxs - 0.5 + 0.5) | 0; sy0 = ((v / rad * rr0 + 1) / pxs - 0.5 + 0.5) | 0;
        sx0 = clamp(sx0, 1, G - 2); sy0 = clamp(sy0, 1, G - 2); src = (sy0 * G + sx0) * 4; idx = j * G + i; p4 = idx * 4;
        rgba[p4] = rgba[src]; rgba[p4 + 1] = rgba[src + 1]; rgba[p4 + 2] = rgba[src + 2]; rgba[p4 + 3] = 255; lumA[idx] = lumA[sy0 * G + sx0];
      }
    }

    /* darkness density the photons sample: macro shading, maria and crater shadow, at half resolution and lightly blurred */
    var Gh = G >> 1, dens = new Float32Array(Gh * Gh), l2h = new Float32Array(Gh * Gh), i2, j2;
    for (j = 0; j < Gh; j++) for (i = 0; i < Gh; i++) { i2 = i * 2; j2 = j * 2; l2h[j * Gh + i] = (lumA[j2 * G + i2] + lumA[j2 * G + i2 + 1] + lumA[(j2 + 1) * G + i2] + lumA[(j2 + 1) * G + i2 + 1]) * 0.25; }
    boxBlur(l2h, Gh, Gh, 1); boxBlur(l2h, Gh, Gh, 1);
    for (j = 0; j < Gh; j++) {
      v = (j + 0.5) / Gh * 2 - 1;
      for (i = 0; i < Gh; i++) {
        u = (i + 0.5) / Gh * 2 - 1;
        dens[j * Gh + i] = (u * u + v * v > 1) ? 0 : clamp((0.95 - l2h[j * Gh + i]) / 0.75, 0, 1);
      }
    }
    parts.total = Math.round(performance.now() - tBake0);
    return { rgba: rgba, dens: dens, G: G, Gh: Gh, parts: parts };
  }

  /* ask for the texture: from the page cache, from a worker (off the main thread), or inline as a last resort.
     layout() runs again when a bake lands, and then finds it in the cache. */
  var bakeWorker = null, bakeG = 0;
  function bakeParams() { return { LX: LXv, LY: LYv, LZ: LZv, maria: MARIA, named: NAMED }; }
  function landMoon(res) {
    var tc, id;
    texCv = mk(res.G, res.G); tc = texCv.getContext('2d'); id = tc.createImageData(res.G, res.G);
    id.data.set(res.rgba); tc.putImageData(id, 0, 0);
    cache.tex = texCv; cache.dens = res.dens; cache.Gd = res.Gh; cache.G = res.G; cache.parts = res.parts;
  }
  function needMoon(G, onDone) {
    if (bakeG >= G) return;                                                      // a bake at least this large is already on its way
    bakeG = G;
    var finish = function (res) {
      bakeG = 0; if (bakeWorker) { bakeWorker.terminate(); bakeWorker = null; }
      if (cleaned) return;
      landMoon(res); onDone();
    };
    if (window.Worker && window.Blob && window.URL && URL.createObjectURL) {
      try {
        var src = [seeded, clamp, sstep, boxBlur, moonBake].map(function (f) { return f.toString(); }).join('\n') +
                  '\nonmessage=function(e){var r=moonBake(e.data.G,e.data.P);postMessage(r,[r.rgba.buffer,r.dens.buffer]);};';
        var url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        bakeWorker = new Worker(url);
        bakeWorker.onmessage = function (e) { URL.revokeObjectURL(url); finish(e.data); };
        bakeWorker.onerror = function () {                                       // worker refused to run: bake inline instead
          URL.revokeObjectURL(url); if (bakeWorker) { bakeWorker.terminate(); bakeWorker = null; }
          bakeG = 0; if (!cleaned) { bakeG = G; finish(moonBake(G, bakeParams())); }
        };
        bakeWorker.postMessage({ G: G, P: bakeParams() });
        return;
      } catch (err) { bakeWorker = null; }
    }
    setTimeout(function () { if (!cleaned) finish(moonBake(G, bakeParams())); }, 0);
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
    if (!(cache.tex && cache.G >= G)) { needMoon(G, function () { layout(); if (reduced) { started = true; tStart = -30; staticFrame(); } }); return false; }
    texCv = cache.tex; densG = cache.dens; Gd = cache.Gd;                         // a larger cached bake also serves a lower quality level
    parts.bake = cache.parts ? cache.parts.total : 0; t0 = performance.now();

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
    return true;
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
    if (!ready || !base) return;                       // texture not baked yet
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
    if (!paused && started && ready && !reduced && !pinned && quality < 2 && raw < 120) {
      ftSum += raw;
      if (++ftN === 75) {
        if (ftSum / ftN > 27) { quality++; layout(); }
        ftSum = 0; ftN = 0;
      }
    }
    if (!paused) {
      simT += dt;
      if (!started && ready && home && home.classList.contains('is-in')) { started = true; tStart = simT; }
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

  function staticFrame() { if (!ready) return; for (var i = 0; i < 3; i++) draw(0.02, 30); }

  function cleanup() {
    cleaned = true;
    cancelAnimationFrame(raf); clearTimeout(resizeTimer);
    if (bakeWorker) { bakeWorker.terminate(); bakeWorker = null; }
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
    var he = (wMv && wMv[0]) ? wPhi[0] : 0;
    return { quality: quality, photons: NP, walkers: NW, MR: MR, started: started, simT: simT, ripples: ripples.length, buildMs: Math.round(buildMs), parts: parts,
             lens: [Math.round(lens.x), Math.round(lens.y)], w0: aX ? [aX[0] + (bX[0] - aX[0]) * he, aY[0] + (bY[0] - aY[0]) * he] : null, w0n: wN ? wN[0] : 0, vis: vis, ready: ready };
  };
})();
