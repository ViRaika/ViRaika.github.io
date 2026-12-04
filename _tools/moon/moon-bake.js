#!/usr/bin/env node
/* moon-bake.js — offline bake of the Moon's surface for the home hero.
   Builds a height field on the sphere (power-law crater population, rims, ejecta, flat floors, central peaks, rays,
   maria in their real near-side places, regolith roughness), lights it from the hero's key light through the
   Midnight & Champagne ramp, and writes raw RGBA. build-moon-assets.py downsamples that (supersampling) and
   compresses it to the WebP files the page loads. Nothing here runs in the browser.

   usage: node moon-bake.js <G> <out.rgba> [rmin] [minPx]
          G      render size in pixels (2048 → a 1024 asset with 2x supersampling)
          rmin   smallest crater radius, in moon radii   (default 0.0066 at G = 576; ~0.0029 for G = 2048)
          minPx  craters smaller than this many pixels are skipped (default 2)
   Everything is seeded: the same inputs always give the same Moon. */
'use strict';
var fs = require('fs');

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

function sstep(a, b, x) { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }

function seeded(seed) { var s = seed >>> 0; return function () { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return (s >>> 0) / 4294967295; }; }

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

function moonBake(G, P) {
  var tBake0 = Date.now(), parts = {}, SC = G / 576;                  // SC: texel scale — every pixel-sized constant below is written for G = 576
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
  var K = 0.34, rmin = P.rmin || 0.0066, rmax = 0.095, a2 = 1 / (rmin * rmin), b2 = 1 / (rmax * rmax);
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
  var minR = (P.minPx || 2.0) * pxs, c, rr, ir2, age, ext, ext2, dep, hr, iwr, fc, pk, ci, cj, half, i0, i1, j0, j1, dx, dy, dz, r, rr2, s, cav, t, h, kk, dy2, br, wob, ks, ox, oy, big, ejecta, fl;
  for (k = 0; k < craters.length; k++) {
    c = craters[k]; rr = c.r;
    if (rr < minR) break;
    age = c.a; fl = c.f ? 0.55 : 1;
    ext = age < 0.5 ? 2.1 : 1.75; ext2 = ext * ext; ir2 = 1 / (rr * rr);
    fc = clamp((rr - 0.009) / 0.012, 0, 1);                                        // simple bowl → complex (flat floor, wall, peak)
    dep = rr * 0.30 * Math.pow(rr / 0.01, -0.28) * (1 - 0.5 * age) * fl * c.v * (0.42 + 0.58 * sstep(0.005, 0.024, rr));   // small craters are shallower and worn; every crater differs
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
  var Hb = new Float32Array(Hh); boxBlur(Hb, G, G, Math.round(5 * SC));                          // local mean height → cavities read darker, crests lighter
  parts.height = Math.round(Date.now() - tBake0);

  /* 3 — light the surface */
  var rgba = new Uint8ClampedArray(n * 4), lumA = new Float32Array(n);
  var hx = LXv, hy = LYv, hz = LZv + 1, hl = Math.sqrt(hx * hx + hy * hy + hz * hz); hx /= hl; hy /= hl; hz /= hl;
  var l2 = Math.sqrt(LXv * LXv + LYv * LYv), lsx = LXv / l2, lsy = LYv / l2;
  var SHS = [1.7, 2.6, 3.9, 5.8, 8.6, 12.8, 19, 28].map(function (x) { return x * SC; }), SHN = SHS.length, kG = G * 0.25, s2 = pxs;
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
  parts.total = Math.round(Date.now() - tBake0);
  return { rgba: rgba, dens: dens, G: G, Gh: Gh, parts: parts };
}

/* key light: upper left, towards the viewer — must match the hero (LXv, LYv, LZv in home-animation.js) */
var L = [-0.55, -0.50, 0.67], ll = Math.sqrt(L[0] * L[0] + L[1] * L[1] + L[2] * L[2]);
var G = parseInt(process.argv[2], 10), out = process.argv[3];
if (!G || !out) { console.error('usage: node moon-bake.js <G> <out.rgba> [rmin] [minPx]'); process.exit(1); }
var res = moonBake(G, { LX: L[0] / ll, LY: L[1] / ll, LZ: L[2] / ll, maria: MARIA, named: NAMED,
                        rmin: parseFloat(process.argv[4]) || 0, minPx: parseFloat(process.argv[5]) || 0 });
fs.writeFileSync(out, Buffer.from(res.rgba.buffer, res.rgba.byteOffset, res.rgba.length));
console.log('baked ' + G + 'x' + G + ' in ' + res.parts.total + ' ms -> ' + out);
