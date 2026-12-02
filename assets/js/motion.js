/* ============================================================
   motion.js — ambient cursor light, nav lens, press ripples, card
   glow, entrance choreography and scroll reveals.
   Purely visual: adds no content and touches no routing/logic.
   ============================================================ */
(function () {
  'use strict';
  if (window.VRMotion) return;

  var root = document.documentElement;
  var reduceMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  function reduced() { return reduceMq.matches; }

  try {

  /* ── 1. cursor-trailing light (two spotlights, different inertia) ── */
  var amb = document.querySelector('.vr-ambient');
  var s1 = amb && amb.querySelector('.vr-spot.s1');
  var s2 = amb && amb.querySelector('.vr-spot.s2');
  var ptr = { x: window.innerWidth * 0.6, y: window.innerHeight * 0.4, seen: false };
  var p1 = { x: ptr.x, y: ptr.y }, p2 = { x: ptr.x, y: ptr.y };
  var spotRaf = 0, spotLast = 0;
  var par = { x: 0, y: 0 };                       // smoothed pointer, -1..1: drives the depth parallax of the lights

  function spotTick(ts) {
    var dt = Math.min(0.05, (ts - (spotLast || ts)) / 1000);
    spotLast = ts;
    var a = 1 - Math.exp(-dt * 5.5), b = 1 - Math.exp(-dt * 2.0);
    p1.x += (ptr.x - p1.x) * a; p1.y += (ptr.y - p1.y) * a;
    p2.x += (ptr.x - p2.x) * b; p2.y += (ptr.y - p2.y) * b;
    var pc = 1 - Math.exp(-dt * 1.5), ptx = (ptr.x / window.innerWidth - 0.5) * 2, pty = (ptr.y / window.innerHeight - 0.5) * 2;
    par.x += (ptx - par.x) * pc; par.y += (pty - par.y) * pc;
    amb.style.setProperty('--par-x', par.x.toFixed(3)); amb.style.setProperty('--par-y', par.y.toFixed(3));
    s1.style.transform = 'translate3d(' + p1.x.toFixed(1) + 'px,' + p1.y.toFixed(1) + 'px,0)';
    s2.style.transform = 'translate3d(' + p2.x.toFixed(1) + 'px,' + p2.y.toFixed(1) + 'px,0)';
    if (Math.abs(ptr.x - p2.x) + Math.abs(ptr.y - p2.y) > 0.4 || Math.abs(ptx - par.x) + Math.abs(pty - par.y) > 0.004) {
      spotRaf = requestAnimationFrame(spotTick);
    } else { spotRaf = 0; spotLast = 0; }
  }

  if (amb && s1 && s2) {
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      ptr.x = e.clientX; ptr.y = e.clientY;
      if (!ptr.seen) {
        ptr.seen = true;
        p1.x = p2.x = ptr.x; p1.y = p2.y = ptr.y;
        amb.classList.add('has-pointer');
      }
      if (!spotRaf && !reduced()) spotRaf = requestAnimationFrame(spotTick);
    }, { passive: true });
  }

  /* ── 2. nav: scrolled state + a lens pill that glides between links ── */
  var nav = document.querySelector('nav');
  var links = document.querySelector('[data-nav-links]');
  if (nav) {
    var onScroll = function () { nav.classList.toggle('is-scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
  if (links) {
    var pill = document.createElement('li');
    pill.className = 'nav-hover';
    pill.setAttribute('aria-hidden', 'true');
    links.insertBefore(pill, links.firstChild);

    var place = function (a) {
      var lr = links.getBoundingClientRect(), ar = a.getBoundingClientRect();
      pill.style.width = ar.width + 'px';
      pill.style.height = ar.height + 'px';
      pill.style.transform = 'translate3d(' + (ar.left - lr.left) + 'px,' + (ar.top - lr.top) + 'px,0)';
    };
    links.addEventListener('pointerover', function (e) {
      if (e.pointerType === 'touch') return;
      var a = e.target.closest ? e.target.closest('.nav-link') : null;
      if (!a) return;
      if (!pill.classList.contains('on')) {      // first entry: appear in place, don't fly in
        pill.style.transition = 'opacity .3s ease';
        place(a);
        void pill.offsetWidth;
        pill.style.transition = '';
      }
      place(a);
      pill.classList.add('on');
    });
    links.addEventListener('pointerleave', function () { pill.classList.remove('on'); });
  }

  /* ── 3. press ripples (delegated) ── */
  var RIPPLE_SEL = '.panel-btn, .vr-chip, .project-link-pill, .btn, .contact-link-item';
  document.addEventListener('pointerdown', function (e) {
    if (reduced() || e.button) return;
    var el = e.target.closest ? e.target.closest(RIPPLE_SEL) : null;
    if (!el) return;
    var r = el.getBoundingClientRect();
    var size = Math.max(r.width, r.height) * 2.4;
    var d = document.createElement('span');
    d.className = 'vr-ripple';
    d.style.width = d.style.height = size + 'px';
    d.style.left = (e.clientX - r.left - size / 2) + 'px';
    d.style.top = (e.clientY - r.top - size / 2) + 'px';
    el.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 900);
  }, { passive: true });

  /* ── 4. light that follows the pointer across cards ── */
  var GLOW_SEL = '.blog-card, .contact-info';
  var glowEl = null, gx = 0, gy = 0, glowRaf = 0;
  document.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch') return;
    var el = e.target.closest ? e.target.closest(GLOW_SEL) : null;
    if (!el) return;
    glowEl = el; gx = e.clientX; gy = e.clientY;
    if (glowRaf) return;
    glowRaf = requestAnimationFrame(function () {
      glowRaf = 0;
      var r = glowEl.getBoundingClientRect();
      glowEl.style.setProperty('--mx', (gx - r.left) + 'px');
      glowEl.style.setProperty('--my', (gy - r.top) + 'px');
    });
  }, { passive: true });

  /* ── 5. entrance choreography + scroll reveals ──
     Hidden states live in CSS (html.vr-js …:not(.vr-in)), so there is no flash;
     this script only flips the state classes — once, on the final DOM. */
  var REVEAL_SEL = '.page-header, .search-system, .blog-card, .contact-info, ' +
                   '.wip-container, .frame-item, .project-cover-full';
  var queue = [], qTimer = 0, io = null;

  function releaseDelay(el) {
    var done = false;
    function fin() { if (done) return; done = true; el.style.removeProperty('--d'); }
    el.addEventListener('transitionend', function h(e) {
      if (e.target !== el || e.propertyName !== 'opacity') return;
      el.removeEventListener('transitionend', h); fin();
    });
    setTimeout(fin, 2200);
  }

  function flush() {
    qTimer = 0;
    var items = queue.splice(0);
    items.sort(function (a, b) {
      return (a.compareDocumentPosition(b) & 4) ? -1 : 1;     // document order
    });
    items.forEach(function (el, i) {
      el.style.setProperty('--d', (Math.min(i, 7) * 80) + 'ms');
      el.classList.add('vr-in');
      releaseDelay(el);
    });
  }

  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        io.unobserve(en.target);
        queue.push(en.target);
      });
      if (queue.length && !qTimer) qTimer = setTimeout(flush, 20);
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });
  }

  function enterHome(h) {
    if (h._vrEntering) return;
    h._vrEntering = true;
    if (reduced()) { h.classList.add('is-in'); return; }
    var fonts = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
    var cap = new Promise(function (r) { setTimeout(r, 900); });
    Promise.race([fonts, cap]).then(function () {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { h.classList.add('is-in'); });
      });
    });
  }

  function scan() {
    var mc = document.getElementById('main-content');
    if (!mc) return;
    var heroes = mc.querySelectorAll('.vr-home');
    for (var i = 0; i < heroes.length; i++) {
      if (!heroes[i].closest('.page-transition-view') && !heroes[i].classList.contains('is-in')) enterHome(heroes[i]);
    }
    var els = mc.querySelectorAll(REVEAL_SEL);
    for (var j = 0; j < els.length; j++) {
      var el = els[j];
      if (el._vrSeen || el.classList.contains('vr-in') || el.closest('.page-transition-view')) continue;
      el._vrSeen = true;
      if (reduced() || !io) el.classList.add('vr-in'); else io.observe(el);
    }
  }

  /* filtering brings cards back with a soft pop instead of snapping in */
  function pop(card) {
    card.classList.add('vr-pop');
    setTimeout(function () { card.classList.remove('vr-pop'); }, 700);
  }

  var scanQueued = false;
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(function () { scanQueued = false; scan(); });
  }

  var main = document.getElementById('main-content');
  if (main) {
    new MutationObserver(function (muts) {
      for (var k = 0; k < muts.length; k++) {
        var m = muts[k];
        if (m.type === 'attributes' && m.target.classList && m.target.classList.contains('blog-card') &&
            /vr-hidden/.test(m.oldValue || '') && !m.target.classList.contains('vr-hidden')) pop(m.target);
      }
      queueScan();
    }).observe(main, { childList: true, subtree: true, attributes: true,
                       attributeFilter: ['class'], attributeOldValue: true });
  }

  window.VRMotion = { refresh: scan };
  scan();

  } catch (err) {
    /* never leave content hidden if anything above fails */
    root.classList.remove('vr-js');
    if (window.console) console.warn('motion.js disabled:', err);
  }
})();
