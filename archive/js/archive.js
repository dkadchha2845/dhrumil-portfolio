/* ============================================================
   PHOTOGRAPHY ARCHIVE — Interactive Digital Exhibition
   GSAP + ScrollTrigger + Lenis (globals, no modules).

   Five viewing modes driven by one mode registry:
     vertical   FLOW    — masonry, Lenis scroll, staggered reveals
     horizontal REEL    — drag/wheel filmstrip w/ momentum + skew
     grid       GRID    — explorer w/ 3D tilt + sibling dim
     circular   ORBIT   — wheel: drag/scroll rotate, inertia, snap-to-focus
     floating   SCATTER — infinite canvas: pan/zoom/drag, depth parallax

   Mode switches morph items in place (manual FLIP: viewport-space
   deltas), so layouts flow into each other — no flashing.
   Overlays follow the site's hardening rules: every close/finish
   has a wall-clock failsafe, never only a GSAP onComplete.
   ============================================================ */
(function () {
  "use strict";

  if (!window.gsap) return; // inline failsafe in HTML will reveal the page
  gsap.registerPlugin(ScrollTrigger);

  var REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var TOUCH = window.matchMedia("(hover: none)").matches;
  var clamp = gsap.utils.clamp;

  /* ---------- DOM ---------- */
  var $ = function (s, p) { return (p || document).querySelector(s); };
  var $$ = function (s, p) { return Array.prototype.slice.call((p || document).querySelectorAll(s)); };

  var gallery      = $("#gallery");
  var wrapper      = $("#galleryWrapper");
  var orbitRing    = $("#orbitRing");
  var entrance     = $("#archiveEntrance");
  var entranceNum  = $("#entranceCount");
  var entranceBar  = $("#entranceBar");
  var header       = $("#archiveHeader");
  var headerMode   = $("#headerMode");
  var modeSelector = $("#modeSelector");
  var counterBox   = $("#archiveCounter");
  var counterCurr  = $("#counterCurrent");
  var counterTotal = $("#counterTotal");
  var hintEl       = $("#galleryHint");
  var zoomHud      = $("#zoomHud");
  var zoomVal      = $("#zoomVal");
  var orbitCaption = $("#orbitCaption");
  var orbitTitle   = $("#orbitCaptionTitle");
  var orbitMeta    = $("#orbitCaptionMeta");

  /* ---------- state ---------- */
  var images = [];
  var items = [];
  var mode = "circular";
  var switching = false;
  var booted = false;
  var lastDragAt = 0;     // wall-clock of last drag > threshold (click suppression)
  var counterIdx = -1;

  var wasDrag = function () { return performance.now() - lastDragAt < 220; };

  /* ------------------------------------------------------------
     Lenis smooth scroll (same wiring as the homepage)
  ------------------------------------------------------------ */
  var lenis = null;
  if (window.Lenis && !REDUCED) {
    lenis = new Lenis({ lerp: 0.1, smoothWheel: true });
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add(function (t) { lenis.raf(t * 1000); });
    gsap.ticker.lagSmoothing(0);
    window.__lenis = lenis;
  }
  function scrollTop(immediate) {
    if (lenis) lenis.scrollTo(0, { immediate: immediate !== false, force: true });
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------
     Manifest
  ------------------------------------------------------------ */
  function loadImages() {
    return fetch("/data/images.json", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () {
        // folder convention fallback: /images/archive/pNNN.jpg
        return Array.from({ length: 60 }, function (_, i) {
          var f = "p" + String(i + 1).padStart(3, "0") + ".jpg";
          return {
            src: "/images/archive/" + f,
            thumb: "/images/archive/thumb/" + f,
            filename: f, category: "Archive",
            meta: { title: "Frame " + String(i + 1).padStart(2, "0"), camera: "", settings: "" },
            orient: "portrait",
          };
        });
      })
      .then(function (list) {
        images = list;
        counterTotal.textContent = String(images.length).padStart(2, "0");
      });
  }

  /* ------------------------------------------------------------
     Render
  ------------------------------------------------------------ */
  function renderGallery() {
    var frag = document.createDocumentFragment();
    images.forEach(function (img, i) {
      var el = document.createElement("figure");
      el.className = "gallery-item";
      el.dataset.index = i;
      el.dataset.orient = img.orient || "portrait";
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", "View photograph " + (i + 1) + " of " + images.length);
      el.innerHTML =
        '<div class="gallery-item__media"><img src="' + (img.thumb || img.src) + '" alt="" loading="lazy" decoding="async"/></div>' +
        '<div class="gallery-item__glass"></div>';

      var im = el.querySelector("img");
      var loaded = function () { el.classList.add("is-loaded"); };
      if (im.complete && im.naturalWidth > 0) loaded();
      else { im.addEventListener("load", loaded, { once: true }); im.addEventListener("error", loaded, { once: true }); }

      el.addEventListener("click", function () {
        if (switching || wasDrag()) return;
        MODES[mode].onItemClick ? MODES[mode].onItemClick(i, el) : openLightbox(i, el);
      });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openLightbox(i, el); }
      });

      frag.appendChild(el);
    });
    wrapper.appendChild(frag);
    items = $$(".gallery-item", wrapper);
  }

  /* ------------------------------------------------------------
     Entrance — a single contact frame, dead centre. Real thumbnail
     preloads drive the counter; while they land, the frame flicks
     through them like a loupe running down a contact sheet, slow at
     first and quickening as the archive fills. Done: the labels drop
     away, the last photo develops in, and the frame flies straight onto
     that photo's place in the gallery (the wheel's focused frame).
     Wall-clock capped so it can never hang the page.
  ------------------------------------------------------------ */
  function runEntrance(onOpen) {
    var quick = false;
    try {
      quick = sessionStorage.getItem("dk-wipe") === "archive";
      sessionStorage.removeItem("dk-wipe");
    } catch (e) {}

    var frame = $("#entFrame");
    var idxEl = $("#entIdx");
    var rows = $$(".ent-row, .ent-bar", entrance);
    var pad2 = function (n) { return String(n).padStart(2, "0"); };

    var total = Math.min(14, images.length);
    var done = 0;
    var target = 0;   // real progress 0..1
    var shown = { p: 0 };
    var opened = false;
    var pool = [];    // indices whose thumbs have arrived, in load order

    for (var i = 0; i < total; i++) {
      (function (k) {
        var im = new Image();
        var counted = false;
        var fin = function (ok) {
          if (counted) return;
          counted = true;
          done++; target = done / total;
          if (ok) pool.push(k);
        };
        im.onload = function () { fin(true); };
        im.onerror = function () { fin(false); };
        im.src = images[k].thumb || images[k].src;
        if (im.complete && im.naturalWidth) fin(true);
      })(i);
    }

    // first frame: on a hand-off from the homepage it is already on screen; otherwise it develops in
    if (!quick && !REDUCED) {
      gsap.fromTo(frame, { clipPath: "inset(100% 0% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.9, ease: "expo.out" });
      gsap.fromTo(rows, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.7, ease: "power3.out", stagger: 0.06, delay: 0.25 });
    } else if (!REDUCED) {
      gsap.fromTo($$(".ent-row--bottom, .ent-bar", entrance), { opacity: 0 }, { opacity: 1, duration: 0.4 });
    }

    // the flick: each photo wipes up over the last; the interval tightens as progress rises
    var cursor = 0, flickTimer = 0, stack = [frame.querySelector("img")];
    function flick() {
      if (opened || !pool.length) { if (!opened) flickTimer = setTimeout(flick, 120); return; }
      var k = pool[cursor % pool.length];
      cursor++;
      var img = document.createElement("img");
      img.alt = "";
      img.src = images[k].thumb || images[k].src;
      frame.appendChild(img);
      stack.push(img);
      while (stack.length > 3) stack.shift().remove();
      if (idxEl) idxEl.textContent = "A·" + pad2(k + 1);
      var gapMs = 300 - 220 * shown.p; // 300ms → 80ms
      if (!REDUCED) {
        gsap.fromTo(img, { clipPath: "inset(100% 0% 0% 0%)", scale: 1.16 },
          { clipPath: "inset(0% 0% 0% 0%)", scale: 1, duration: Math.max(0.28, gapMs / 1000 * 1.9), ease: "expo.out" });
      }
      flickTimer = setTimeout(flick, gapMs);
    }
    flickTimer = setTimeout(flick, quick ? 120 : 520);

    var minTime = quick ? 1100 : 1700;
    var t0 = performance.now();

    var tick = function () {
      var elapsed = (performance.now() - t0) / minTime;
      shown.p += (Math.min(target, elapsed) - shown.p) * 0.12;
      var n = Math.round(shown.p * images.length);
      entranceNum.textContent = pad2(Math.min(n, images.length)) + " / " + images.length;
      if (entranceBar) entranceBar.style.transform = "scaleX(" + shown.p + ")";
      if (shown.p > 0.995 && elapsed >= 1) open();
    };
    gsap.ticker.add(tick);

    function open() {
      if (opened) return;
      opened = true;
      clearTimeout(flickTimer);
      gsap.ticker.remove(tick);
      if (entranceBar) entranceBar.style.transform = "scaleX(1)";
      entranceNum.textContent = images.length + " / " + images.length;

      var finished = false;
      var finish = function () {
        if (finished) return;
        finished = true;
        entrance.style.display = "none";
        gsap.set(entrance, { clearProps: "opacity,backgroundColor" });
      };
      // plain dissolve: reduced motion, or no frame on screen to land on
      var dissolve = function () {
        gsap.to(entrance, { opacity: 0, duration: REDUCED ? 0.01 : 0.7, ease: "power2.out" });
        setTimeout(finish, REDUCED ? 60 : 760);
      };

      if (REDUCED) { onOpen(); dissolve(); return; }

      // 1. the last photo to develop in the frame is the one the gallery will hold in focus
      var landIdx = 0;
      var last = document.createElement("img");
      last.alt = "";
      last.src = images[landIdx].thumb || images[landIdx].src;
      frame.appendChild(last);
      stack.push(last);
      while (stack.length > 3) stack.shift().remove();
      if (idxEl) idxEl.textContent = "A·" + pad2(landIdx + 1);
      gsap.fromTo(last, { clipPath: "inset(100% 0% 0% 0%)", scale: 1.16 },
        { clipPath: "inset(0% 0% 0% 0%)", scale: 1, duration: 0.6, ease: "expo.out" });
      gsap.to(rows, { opacity: 0, y: -6, duration: 0.3, ease: "power2.in", stagger: 0.03, delay: 0.2 });

      // 2. the gallery builds underneath, and the frame flies straight onto that photo's place
      //    in it (tracking it live, since the wheel is already turning), so nothing is ever cut
      setTimeout(function () {
        onOpen();
        var el = mode === "circular" ? items[MODES.circular.focusIdx || landIdx] : null;
        if (!el || !el.offsetWidth) { dissolve(); return; }

        gsap.killTweensOf(el, "opacity");
        gsap.set(el, { opacity: 0 });
        var fr = frame.getBoundingClientRect();
        var from = { cx: fr.left + fr.width / 2, cy: fr.top + fr.height / 2, w: fr.width, h: fr.height };
        gsap.set(frame, { left: from.cx, top: from.cy, width: from.w, height: from.h, xPercent: -50, yPercent: -50, x: 0, y: 0, rotation: 0 });
        var liveTarget = function () {
          var bb = el.getBoundingClientRect();
          var sc = gsap.getProperty(el, "scale") || 1;
          return { cx: bb.left + bb.width / 2, cy: bb.top + bb.height / 2, w: el.offsetWidth * sc, h: el.offsetHeight * sc, rot: gsap.getProperty(el, "rotationZ") || 0 };
        };
        var lerp = function (a, b, t) { return a + (b - a) * t; };
        var landed = false;
        var land = function () {
          if (landed) return;
          landed = true;
          gsap.killTweensOf(el, "opacity");
          gsap.set(el, { opacity: 1 });
          finish();
        };
        var pr = { t: 0 };
        gsap.to(entrance, { backgroundColor: "rgba(8, 8, 7, 0)", duration: 1.0, ease: "power2.inOut" });
        gsap.to(stack, { scale: 1.05, duration: 1.05, ease: "expo.inOut" });
        gsap.to(pr, {
          t: 1, duration: 1.05, ease: "expo.inOut",
          onUpdate: function () {
            var k = pr.t, to = liveTarget();
            gsap.set(frame, {
              left: lerp(from.cx, to.cx, k), top: lerp(from.cy, to.cy, k),
              width: lerp(from.w, to.w, k), height: lerp(from.h, to.h, k),
              rotation: to.rot * k, borderRadius: lerp(2, 4, k),
            });
          },
          onComplete: land,
        });
        setTimeout(land, 1500); // wall-clock failsafe
      }, 520);
    }
    // absolute cap — open even if some thumbs never load
    setTimeout(open, quick ? 2600 : 3600);
  }

  /* ------------------------------------------------------------
     Custom cursor (quickTo — one tween pair, not one per event)
  ------------------------------------------------------------ */
  function setupCursor() {
    var cursor = $("#cursor");
    if (!cursor || TOUCH) return;
    var xTo = gsap.quickTo(cursor, "x", { duration: 0.35, ease: "power3.out" });
    var yTo = gsap.quickTo(cursor, "y", { duration: 0.35, ease: "power3.out" });
    var label = $("#cursorLabel");
    document.addEventListener("mousemove", function (e) { xTo(e.clientX); yTo(e.clientY); });
    document.addEventListener("mouseover", function (e) {
      var t = e.target;
      var item = t.closest && t.closest(".gallery-item");
      if (item) {
        label.textContent = "VIEW";
        cursor.classList.add("is-label");
        return;
      }
      if (t.closest && t.closest("[data-hover]")) { cursor.classList.add("is-link"); return; }
      var gal = t.closest && t.closest(".gallery");
      if (gal && MODES[mode].dragHint) { label.textContent = "DRAG"; cursor.classList.add("is-label"); }
    });
    document.addEventListener("mouseout", function (e) {
      var t = e.target;
      if (t.closest && (t.closest(".gallery-item") || t.closest(".gallery"))) cursor.classList.remove("is-label");
      if (t.closest && t.closest("[data-hover]")) cursor.classList.remove("is-link");
    });
  }

  /* ------------------------------------------------------------
     HUD helpers
  ------------------------------------------------------------ */
  var hintTween = null;
  function showHint(text) {
    if (!hintEl) return;
    hintEl.textContent = text;
    if (hintTween) hintTween.kill();
    hintTween = gsap.timeline()
      .to(hintEl, { opacity: 1, duration: 0.5 })
      .to(hintEl, { opacity: 0, duration: 0.8 }, "+=3.2");
  }
  function setCounter(i) {
    if (i === counterIdx || i < 0 || i >= images.length) return;
    counterIdx = i;
    counterCurr.textContent = String(i + 1).padStart(2, "0");
  }

  /* ------------------------------------------------------------
     Shared pointer-drag engine.
     onMove receives raw dx/dy since last event; suppresses the
     click that ends a real drag (lastDragAt).
  ------------------------------------------------------------ */
  function makeDrag(el, opts) {
    var down = false, sx = 0, sy = 0, lx = 0, ly = 0, moved = 0, id = null;
    var pointers = {};

    function pdown(e) {
      if (e.button !== undefined && e.button !== 0) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (Object.keys(pointers).length === 2 && opts.onPinchStart) {
        down = false; el.classList.remove("is-dragging");
        opts.onPinchStart(pinchDist());
        return;
      }
      down = true; id = e.pointerId;
      sx = lx = e.clientX; sy = ly = e.clientY; moved = 0;
      el.classList.add("is-dragging");
      if (opts.onStart) opts.onStart(e);
      // capture only once it is really a drag — capturing on press retargets the
      // click to the gallery, so a plain click on a photo never reached it
    }
    function pmove(e) {
      if (pointers[e.pointerId]) pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (Object.keys(pointers).length === 2 && opts.onPinch) { opts.onPinch(pinchDist()); return; }
      if (!down || e.pointerId !== id) return;
      var dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      moved = Math.max(moved, Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy));
      if (moved > 8) {
        lastDragAt = performance.now();
        if (!el.hasPointerCapture(e.pointerId)) { try { el.setPointerCapture(e.pointerId); } catch (err) {} }
      }
      opts.onMove(dx, dy, e);
    }
    function pup(e) {
      delete pointers[e.pointerId];
      if (Object.keys(pointers).length < 2 && opts.onPinchEnd) opts.onPinchEnd();
      if (!down || e.pointerId !== id) return;
      down = false;
      el.classList.remove("is-dragging");
      if (moved > 8) lastDragAt = performance.now();
      if (opts.onEnd) opts.onEnd();
    }
    function pinchDist() {
      var k = Object.keys(pointers);
      var a = pointers[k[0]], b = pointers[k[1]];
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    el.addEventListener("pointerdown", pdown);
    el.addEventListener("pointermove", pmove);
    el.addEventListener("pointerup", pup);
    el.addEventListener("pointercancel", pup);
    return function () {
      el.removeEventListener("pointerdown", pdown);
      el.removeEventListener("pointermove", pmove);
      el.removeEventListener("pointerup", pup);
      el.removeEventListener("pointercancel", pup);
      el.classList.remove("is-dragging");
    };
  }

  /* ------------------------------------------------------------
     Delegated 3D tilt (FLOW + GRID)
  ------------------------------------------------------------ */
  function makeTilt(maxDeg) {
    if (TOUCH || REDUCED) return function () {};
    var active = null;
    function quick(el) {
      if (!el.__tilt) {
        gsap.set(el, { transformPerspective: 800 });
        el.__tilt = {
          rx: gsap.quickTo(el, "rotationX", { duration: 0.6, ease: "power3.out" }),
          ry: gsap.quickTo(el, "rotationY", { duration: 0.6, ease: "power3.out" }),
        };
      }
      return el.__tilt;
    }
    function move(e) {
      if (switching) return;
      var item = e.target.closest && e.target.closest(".gallery-item");
      if (item !== active && active) { var q0 = quick(active); q0.rx(0); q0.ry(0); }
      active = item;
      if (!item) return;
      var r = item.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5;
      var py = (e.clientY - r.top) / r.height - 0.5;
      var q = quick(item);
      q.rx(-py * maxDeg); q.ry(px * maxDeg);
    }
    function leave() {
      if (active) { var q = quick(active); q.rx(0); q.ry(0); active = null; }
    }
    wrapper.addEventListener("mousemove", move);
    wrapper.addEventListener("mouseleave", leave);
    return function () {
      wrapper.removeEventListener("mousemove", move);
      wrapper.removeEventListener("mouseleave", leave);
      leave();
    };
  }

  /* ------------------------------------------------------------
     Scroll-mode counter (item nearest viewport centre)
  ------------------------------------------------------------ */
  function makeScrollCounter() {
    var t = 0;
    var handler = function () {
      var now = performance.now();
      if (now - t < 140) return;
      t = now;
      var mid = window.innerHeight / 2, best = -1, bd = Infinity;
      for (var i = 0; i < items.length; i++) {
        var r = items[i].getBoundingClientRect();
        if (r.bottom < -60 || r.top > window.innerHeight + 60) continue;
        var d = Math.abs(r.top + r.height / 2 - mid);
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0) setCounter(best);
    };
    if (lenis) { lenis.on("scroll", handler); }
    else window.addEventListener("scroll", handler, { passive: true });
    handler();
    return function () {
      if (lenis) lenis.off("scroll", handler);
      else window.removeEventListener("scroll", handler);
    };
  }

  /* ------------------------------------------------------------
     Reveal batches (FLOW + GRID) — reveal once, remember per item
  ------------------------------------------------------------ */
  function makeReveals(fromVars) {
    var unseen = items.filter(function (el) { return !el.dataset.seen; });
    if (!unseen.length) return [];
    unseen.forEach(function (el) { gsap.set(el, { opacity: 0 }); });
    return ScrollTrigger.batch(unseen, {
      start: "top 97%",
      once: true,
      batchMax: 10,
      onEnter: function (batch) {
        batch.forEach(function (el) { el.dataset.seen = "1"; });
        gsap.fromTo(batch, fromVars, {
          opacity: 1, y: 0, scale: 1, rotationZ: 0,
          duration: REDUCED ? 0.01 : 1.05,
          ease: "power3.out",
          stagger: 0.08,
          overwrite: "auto",
          clearProps: "rotationZ",
        });
      },
    });
  }

  /* ============================================================
     MODE REGISTRY
     layout(): position items instantly, return per-item finals
     mount():  bind interaction; unmount(): cleanup listeners/STs
     ============================================================ */
  var MODES = {};

  /* ================== FLOW (WebGL arc strip) ==================
     An endless strip drawn by js/arc-gallery.js on one canvas: scroll,
     drag or throw it; it swells and splits into colour with speed and
     eases flat at rest. The DOM frames stay hidden underneath so the
     other modes can still morph out of / into this one. Without WebGL2
     it falls back to the old scrolling masonry. */
  function cursorLabel(text) {
    var c = $("#cursor"), l = $("#cursorLabel");
    if (!c || TOUCH) return;
    if (text) { l.textContent = text; c.classList.add("is-label"); }
    else c.classList.remove("is-label");
  }

  /* FLOW view settings — the strip's curve / split / parallax / ratio knobs,
     plus photo size and a reduce-motion switch, saved per viewer. */
  var flowView = (function () {
    var KEY = "dk-flow-view";
    var DEF = { curve: 1, split: 1, parallax: 1, size: 1, ratio: 1, reduceMotion: false };
    var root = $("#flowSettings"), btn = $("#flowSettingsBtn"), panel = $("#flowSettingsPanel");
    var f = {
      curve: $("#fsCurve"), split: $("#fsSplit"), parallax: $("#fsParallax"), size: $("#fsSize"), motion: $("#fsMotion"),
    };
    var out = { curve: $("#fsCurveVal"), split: $("#fsSplitVal"), parallax: $("#fsParallaxVal"), size: $("#fsSizeVal") };
    var ratios = $$('input[name="fsRatio"]');
    var hint = $("#fsMotionHint");
    var resetBtn = $("#fsReset");

    function load() {
      var v = {};
      try { v = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { v = {}; }
      var o = {};
      Object.keys(DEF).forEach(function (k) { o[k] = typeof v[k] === typeof DEF[k] ? v[k] : DEF[k]; });
      if (REDUCED) o.reduceMotion = true; // the device setting wins
      return o;
    }
    function save(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} }
    function read() {
      var r = 1;
      ratios.forEach(function (x) { if (x.checked) r = parseFloat(x.value); });
      return {
        curve: parseFloat(f.curve.value), split: parseFloat(f.split.value), parallax: parseFloat(f.parallax.value),
        size: parseFloat(f.size.value), ratio: r, reduceMotion: f.motion.checked,
      };
    }
    function paint(o) {
      f.curve.value = o.curve; f.split.value = o.split; f.parallax.value = o.parallax; f.size.value = o.size;
      f.motion.checked = o.reduceMotion;
      ratios.forEach(function (x) { x.checked = Math.abs(parseFloat(x.value) - o.ratio) < 0.01; });
      out.curve.textContent = Number(o.curve).toFixed(1);
      out.split.textContent = Number(o.split).toFixed(1);
      out.parallax.textContent = Number(o.parallax).toFixed(1);
      out.size.textContent = Math.round(o.size * 100) + "%";
      [f.curve, f.split, f.parallax].forEach(function (x) { x.disabled = o.reduceMotion; });
      root.classList.toggle("is-calm", o.reduceMotion);
      f.motion.disabled = REDUCED;
      if (hint) hint.textContent = REDUCED ? "On — set by your device." : "No bend, split, drift or throw.";
    }
    function setOpen(on) {
      panel.hidden = !on;
      btn.setAttribute("aria-expanded", on ? "true" : "false");
      root.classList.toggle("is-open", on);
      if (on && !REDUCED) gsap.fromTo(panel, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.35, ease: "power3.out" });
    }

    function mount(arc) {
      paint(load());
      root.classList.add("is-visible");
      var onInput = function () { var v = read(); paint(v); arc.set(v); save(v); };
      var onBtn = function () { setOpen(panel.hidden); };
      var onReset = function () {
        var d = Object.assign({}, DEF, { reduceMotion: REDUCED });
        paint(d); arc.set(d); save(d);
      };
      var onKey = function (e) {
        if (e.key === "Escape" && !panel.hidden) { e.stopPropagation(); setOpen(false); btn.focus(); }
      };
      var onDoc = function (e) { if (!panel.hidden && !root.contains(e.target)) setOpen(false); };
      panel.addEventListener("input", onInput);
      panel.addEventListener("change", onInput);
      btn.addEventListener("click", onBtn);
      resetBtn.addEventListener("click", onReset);
      root.addEventListener("keydown", onKey);
      document.addEventListener("pointerdown", onDoc);
      return function () {
        panel.removeEventListener("input", onInput);
        panel.removeEventListener("change", onInput);
        btn.removeEventListener("click", onBtn);
        resetBtn.removeEventListener("click", onReset);
        root.removeEventListener("keydown", onKey);
        document.removeEventListener("pointerdown", onDoc);
        setOpen(false);
        root.classList.remove("is-visible");
      };
    }
    return { load: load, mount: mount };
  })();

  MODES.vertical = {
    label: "FLOW", scroll: false, dragHint: true, canvas: true,
    hint: "SCROLL OR DRAG · CLICK TO VIEW",
    arc: null,
    layout: function () { return null; },
    mount: function () {
      var self = this;
      var cleanups = [];
      if (lenis) lenis.stop();
      document.body.classList.add("is-fixed-mode");

      var stage = document.createElement("div");
      stage.className = "arc-stage";
      gallery.appendChild(stage);

      var view = flowView.load();
      // photos only: no names, numbers or camera lines on the panels
      var arc = window.ArcGallery ? window.ArcGallery(stage, {
        items: images.map(function (im, i) {
          return { image: im.thumb || im.src, full: im.src, label: "View photograph " + (i + 1) + " of " + images.length };
        }),
        curve: view.curve,
        split: view.split,
        parallax: view.parallax,
        ratio: view.ratio,
        size: view.size,
        reduceMotion: view.reduceMotion,
        placeholder: [19, 19, 16],
        onOpen: function (i, rect) { if (!switching) openLightbox(i, null, rect); },
        onHover: function (i, inside) { if (inside) cursorLabel(i >= 0 ? "VIEW" : "DRAG"); },
        onCenter: function (i) { setCounter(i); },
      }) : null;

      if (!arc || !arc.ok) {
        // no WebGL2 — the classic scrolling masonry
        stage.remove();
        self.scroll = true;
        gallery.classList.add("is-arc-fallback");
        document.body.classList.remove("is-fixed-mode");
        if (lenis) lenis.start();
        items.forEach(function (el) { delete el.dataset.seen; });
        var sts = makeReveals({ opacity: 0, y: 76, rotationZ: function () { return gsap.utils.random(-1.6, 1.6); } });
        cleanups.push(function () { sts.forEach(function (st) { st.kill(); }); });
        cleanups.push(makeTilt(3.5));
        cleanups.push(makeScrollCounter());
        cleanups.push(function () { gallery.classList.remove("is-arc-fallback"); self.scroll = false; });
        ScrollTrigger.refresh();
        return cleanups;
      }
      self.arc = arc;
      cleanups.push(flowView.mount(arc));

      var keys = function (e) {
        if (xlbOpen || switching) return;
        if (e.target && e.target.closest && e.target.closest(".flow-settings")) return; // arrows belong to the sliders there
        if (e.key === "ArrowRight") { e.preventDefault(); arc.step(1); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); arc.step(-1); }
      };
      window.addEventListener("keydown", keys);
      cleanups.push(function () { window.removeEventListener("keydown", keys); });

      cleanups.push(function () {
        self.arc = null;
        cursorLabel(null);
        // fade the strip out, then free the GL context (wall-clock, never a tween callback)
        gsap.to(stage, { opacity: 0, duration: REDUCED ? 0.01 : 0.35, ease: "power2.out" });
        setTimeout(function () { arc.destroy(); stage.remove(); }, REDUCED ? 30 : 400);
      });
      return cleanups;
    },
    onLightboxClose: function (i) { if (this.arc) this.arc.goTo(i); },
  };


  /* ================== ORBIT (circular wheel) ================== */
  MODES.circular = {
    label: "ORBIT", scroll: false, dragHint: true,
    hint: "DRAG TO ROTATE · PINCH TO ZOOM",
    geo: null,
    state: { rot: 0, tz: 1, z: 1 },
    layout: function () {
      var W = window.innerWidth;
      var H = gallery.offsetHeight || (window.innerHeight - 96);
      var iw = items[0] ? items[0].offsetWidth || 160 : 160;
      var ih = items[0] ? items[0].offsetHeight || iw * 4 / 3 : 213;
      var gap = 40;
      
      var need = (items.length * (iw + gap)) / (2 * Math.PI);
      var largeR = Math.max(need, H * 0.9);
      var smallR = Math.min(W, H) * 0.30;
      var step = 360 / items.length;
      
      this.geo = { largeR: largeR, smallR: smallR, step: step, W: W, H: H, iw: iw, ih: ih };
      
      var focus = this.focusIdx || 0;
      this.state.rot = -focus * step;

      if (orbitRing) orbitRing.style.display = "block";
      this.place(false, true); 
      return items.map(function (el) {
        return { x: gsap.getProperty(el, "x"), y: gsap.getProperty(el, "y"), rot: gsap.getProperty(el, "rotationZ"), scale: gsap.getProperty(el, "scale") };
      });
    },
    place: function (withFocusFx, forceAll) {
      var g = this.geo, rot = this.state.rot, step = g.step;
      var tz = this.state.z; // smooth interpolated zoom
      
      // Interpolate radius and center Y based on zoom
      // tz=1 -> zoomed in (largeR, cy below screen)
      // tz=0.3 -> zoomed out (smallR, cy center of screen)
      var t = (tz - 0.3) / 0.7;
      var galleryTop = gallery.getBoundingClientRect().top || 96;
      var trueCenterY = (window.innerHeight / 2) - galleryTop;
      
      var currentR = g.smallR + (g.largeR - g.smallR) * t;
      var cyLarge = trueCenterY + g.largeR; // Focused item at true center
      var cySmall = trueCenterY; // Wheel centered at true center
      var currentCy = cySmall + (cyLarge - cySmall) * t;
      var cx = g.W / 2;
      
      var baseScale = tz;

      var best = 0, bd = Infinity;
      for (var i = 0; i < items.length; i++) {
        var deg = i * step + rot; // 0 = focused (top of wheel)
        var norm = ((deg % 360) + 540) % 360 - 180; // -180..180
        var ad = Math.abs(norm);
        if (ad < bd) { bd = ad; best = i; }
        
        // When zoomed in, cull back half of circle. When zoomed out, show all.
        var vis = (ad < 100) || (tz < 0.6) || forceAll;
        items[i].style.visibility = vis ? "" : "hidden";
        if (!vis) continue; 
        
        var ang = (deg - 90) * Math.PI / 180; // -90 is top of wheel
        var x = cx + Math.cos(ang) * currentR - g.iw / 2;
        var y = currentCy + Math.sin(ang) * currentR - g.ih / 2;
        
        var focusT = (withFocusFx && tz > 0.8) ? clamp(0, 1, 1 - ad / (step * 1.4)) : 0;
        var isHov = items[i].classList.contains("is-hovered");
        items[i]._hov = items[i]._hov || 0;
        items[i]._hov += ((isHov ? 1 : 0) - items[i]._hov) * 0.15;
        
        gsap.set(items[i], {
          x: x, y: y, z: 0,
          rotationY: 0,
          rotationZ: deg, // Rotate in 2D
          scale: (baseScale + focusT * 0.12) + items[i]._hov * 0.1 * baseScale,
          zIndex: Math.round(100 - ad + items[i]._hov * 50),
        });
        items[i].classList.toggle("is-focus", withFocusFx && ad < step * 0.55 && tz > 0.8);
      }
      // Rotate the background ring to match the wheel (only visible when zoomed out)
      if (orbitRing) {
        gsap.set(orbitRing, { 
          x: cx - g.largeR, y: currentCy - g.largeR, 
          width: g.largeR * 2, height: g.largeR * 2,
          rotation: rot,
          scale: currentR / g.largeR
        });
      }
      return best;
    },
    setFocusCaption: function (i, animate) {
      if (i === this.focusIdx) return;
      this.focusIdx = i;
      setCounter(i);
      // photos speak for themselves: no title / camera caption under the wheel
    },
    mount: function () {
      var self = this;
      var cleanups = [];
      if (lenis) lenis.stop();
      document.body.classList.add("is-fixed-mode");
      if (zoomHud) zoomHud.classList.add("is-visible");
      self.focusIdx = undefined;

      if (orbitRing) gsap.to(orbitRing, { opacity: 0.15, duration: 0.8 });
      var focus = self.place(true);
      self.setFocusCaption(focus, true);

      var velocity = 0, coasting = false, pinchZ0 = 1, pinchD0 = 0;
      var degPerPx = 180 / (Math.PI * self.geo.largeR); // base drag sensitivity

      var autoSpeed = -0.06;
      var tickFn = function () {
        if (typeof xlbOpen !== 'undefined' && xlbOpen) return;
        
        // Smooth zoom interpolation
        self.state.z += (self.state.tz - self.state.z) * 0.12;
        
        if (coasting) {
          self.state.rot += velocity;
          velocity *= 0.94;
          if (Math.abs(velocity) < 0.02) coasting = false;
        } else {
          // Cinematic continuous rotation
          self.state.rot += autoSpeed;
        }
        
        self.setFocusCaption(self.place(true), false);
      };
      gsap.ticker.add(tickFn);
      cleanups.push(function () { gsap.ticker.remove(tickFn); });

      function setZoom(z) {
        self.state.tz = clamp(0.3, 1.0, z);
        if (zoomVal) zoomVal.textContent = Math.round(self.state.tz * 100) + "%";
      }
      self.setZoom = setZoom;
      setZoom(1); // default zoomed in

      var lastDx = 0;
      var killDrag = makeDrag(gallery, {
        onStart: function () { velocity = 0; lastDx = 0; coasting = false; },
        onMove: function (dx, dy) {
          self.state.rot += dx * degPerPx * (1 / self.state.z); 
          lastDx = dx;
          self.setFocusCaption(self.place(true), true);
        },
        onEnd: function () {
          velocity = clamp(-3.2, 3.2, lastDx * degPerPx * 1.6 * (1 / self.state.z));
          if (Math.abs(velocity) > 0.04 && !REDUCED) coasting = true;
        },
        onPinchStart: function (d) { coasting = false; pinchD0 = d; pinchZ0 = self.state.tz; },
        onPinch: function (d) { if (pinchD0 > 0) setZoom(pinchZ0 * (d / pinchD0)); },
        onPinchEnd: function () { pinchD0 = 0; },
      });
      cleanups.push(killDrag);

      var wheel = function (e) {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) { setZoom(self.state.tz * (1 - e.deltaY * 0.0035)); return; }
        var d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        self.state.rot -= clamp(-26, 26, d * 0.045 * (1 / self.state.z));
        self.setFocusCaption(self.place(true), false);
        velocity = clamp(-1, 1, -d * 0.02 * (1 / self.state.z));
        coasting = true;
      };
      gallery.addEventListener("wheel", wheel, { passive: false });
      cleanups.push(function () { gallery.removeEventListener("wheel", wheel); });

      var keys = function (e) {
        if (xlbOpen || switching) return;
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        var dir = e.key === "ArrowRight" ? 1 : -1;
        var g = self.geo;
        gsap.to(self.state, {
          rot: (Math.round(self.state.rot / g.step) - dir) * g.step,
          duration: 0.65, ease: "power3.out", overwrite: true,
          onUpdate: function () { self.setFocusCaption(self.place(true), true); },
        });
      };
      window.addEventListener("keydown", keys);
      cleanups.push(function () { window.removeEventListener("keydown", keys); });

      var dbl = function (e) {
        if (e.target.closest && e.target.closest(".gallery-item")) return;
        var cur = self.state.tz > 0.6 ? 0.3 : 1;
        setZoom(cur);
      };
      gallery.addEventListener("dblclick", dbl);
      cleanups.push(function () { gallery.removeEventListener("dblclick", dbl); });

      var zin = $("#zoomIn"), zout = $("#zoomOut");
      var zi = function () { setZoom(self.state.tz + 0.2); }, zo = function () { setZoom(self.state.tz - 0.2); };
      if (zin) zin.addEventListener("click", zi);
      if (zout) zout.addEventListener("click", zo);
      cleanups.push(function () {
        if (zin) zin.removeEventListener("click", zi);
        if (zout) zout.removeEventListener("click", zo);
      });

      var onResize = function () { self.layout(); self.setFocusCaption(self.place(true), false); };
      window.addEventListener("resize", onResize);
      cleanups.push(function () { window.removeEventListener("resize", onResize); });

      cleanups.push(function () {
        if (zoomHud) zoomHud.classList.remove("is-visible");
        orbitCaption.classList.remove("is-visible");
        if (orbitRing) gsap.to(orbitRing, { opacity: 0, duration: 0.3 });
        items.forEach(function (el) { el.classList.remove("is-focus"); el.style.visibility = ""; });
      });
      return cleanups;
    },
  };

  /* ================== SCATTER (Phantom infinite grid) ==================
     js/phantom-gallery.js: an endless grid on a dark stage with a cursor
     spotlight, a horizontal 3D arc, pointer parallax, drag + throw with
     inertia, press-and-hold zoom-out, and a click-to-focus card that types
     its caption. Trackpad two-finger scroll pans, pinch zooms; the zoom
     HUD, arrow keys, +/- and Esc work too. The DOM frames stay hidden
     underneath so the other modes can morph out of / into this one. */
  MODES.floating = {
    label: "SCATTER", scroll: false, dragHint: false, canvas: true,
    hint: "DRAG · THROW · HOLD TO ZOOM OUT · CLICK TO FOCUS",
    pg: null,
    layout: function () { return null; },
    mount: function () {
      var self = this;
      var cleanups = [];
      if (lenis) lenis.stop();
      document.body.classList.add("is-fixed-mode");
      if (!window.PhantomGallery) return cleanups;

      var pad2 = function (n) { return String(n).padStart(2, "0"); };
      var pg = window.PhantomGallery(gallery, {
        items: images.map(function (im, i) {
          return {
            thumb: im.thumb || im.src,
            src: im.src,
            title: "Frame " + pad2(i + 1),
            tag: "/ " + pad2(images.length),
            desc: "",
          };
        }),
        hoverColor: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ff4d00",
        onCenter: function (i) { setCounter(i); },
        onCursor: function (label) { cursorLabel(label); },
        onZoom: function (z) { if (zoomVal) zoomVal.textContent = Math.round(z * 100) + "%"; },
        // a click opens the same viewer as Orbit and Flow, flying out of the clicked tile
        onOpen: function (i, thumbEl) {
          if (xlbOpen || switching) return;
          var r = thumbEl.getBoundingClientRect();
          var src = images[i].thumb || images[i].src;
          var go = function (ratio) {
            openLightbox(i, null, { left: r.left, top: r.top, width: r.width, height: r.height, src: src, ratio: ratio });
          };
          // the viewer sizes the photo by its true shape; the tile is a square crop of it
          var probe = new Image();
          probe.src = src;
          if (probe.complete && probe.naturalWidth) go(probe.naturalWidth / probe.naturalHeight);
          else {
            var done = false;
            var fire = function () { if (done) return; done = true; go(probe.naturalWidth ? probe.naturalWidth / probe.naturalHeight : 0.75); };
            probe.onload = probe.onerror = fire;
            setTimeout(fire, 400);
          }
        },
      });
      self.pg = pg;
      if (zoomVal) zoomVal.textContent = "100%";
      if (zoomHud) zoomHud.classList.add("is-visible");
      gsap.fromTo(pg.root, { opacity: 0 }, { opacity: 1, duration: REDUCED ? 0.01 : 0.7, ease: "power2.out" });

      var zin = $("#zoomIn"), zout = $("#zoomOut");
      var zi = function () { pg.setZoom(pg.zoom() + 0.2); }, zo = function () { pg.setZoom(pg.zoom() - 0.2); };
      if (zin) zin.addEventListener("click", zi);
      if (zout) zout.addEventListener("click", zo);

      var keys = function (e) {
        if (xlbOpen || switching) return;
        if (e.key === "Escape") { pg.close(); return; }
        var step = pg.cell();
        if (e.key === "ArrowRight") pg.pan(-step, 0);
        else if (e.key === "ArrowLeft") pg.pan(step, 0);
        else if (e.key === "ArrowDown") pg.pan(0, -step);
        else if (e.key === "ArrowUp") pg.pan(0, step);
        else if (e.key === "+" || e.key === "=") pg.setZoom(pg.zoom() + 0.15);
        else if (e.key === "-") pg.setZoom(pg.zoom() - 0.15);
        else return;
        e.preventDefault();
      };
      window.addEventListener("keydown", keys);

      cleanups.push(function () {
        self.pg = null;
        window.removeEventListener("keydown", keys);
        if (zin) zin.removeEventListener("click", zi);
        if (zout) zout.removeEventListener("click", zo);
        if (zoomHud) zoomHud.classList.remove("is-visible");
        cursorLabel(null);
        pg.close();
        gsap.to(pg.root, { opacity: 0, duration: REDUCED ? 0.01 : 0.35, ease: "power2.out" });
        setTimeout(function () { pg.destroy(); }, REDUCED ? 30 : 400); // wall-clock, never a tween callback
      });
      return cleanups;
    },
  };

  /* ------------------------------------------------------------
     Mode switching — manual FLIP in viewport space.
     Items morph from where they visually are to where the next
     layout puts them. No flashing, ever.
  ------------------------------------------------------------ */
  var modeCleanups = [];

  function unmountCurrent() {
    modeCleanups.forEach(function (fn) { try { fn(); } catch (e) {} });
    modeCleanups = [];
  }

  function mountCurrent() {
    modeCleanups = MODES[mode].mount() || [];
    showHint(MODES[mode].hint);
    headerMode.textContent = MODES[mode].label;
  }

  function switchMode(next, instant) {
    if (switching || next === mode || !MODES[next]) return;
    switching = true;
    gallery.classList.add("is-switching");

    $$(".mode-btn").forEach(function (b) {
      var on = b.dataset.mode === next;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });

    // Into a canvas-drawn mode (FLOW): the DOM frames fade where they are and the
    // strip draws its own wipe-in reveal — nothing to morph toward.
    if (MODES[next].canvas) {
      unmountCurrent();
      gsap.killTweensOf(items);
      var quick = REDUCED || instant;
      var done = false;
      var enter = function () {
        if (done) return;
        done = true;
        mode = next;
        gallery.dataset.mode = next;
        scrollTop(true);
        items.forEach(function (el) {
          el.style.visibility = ""; el.style.filter = "";
          el.classList.remove("is-focus", "is-hovered");
        });
        gsap.set(items, { clearProps: "transform,zIndex", opacity: 0 });
        gsap.set(wrapper, { clearProps: "transform" });
        MODES[next].layout();
        gallery.classList.remove("is-switching");
        mountCurrent();
        switching = false;
      };
      gsap.to(items, { opacity: 0, duration: quick ? 0.01 : 0.38, ease: "power2.in", stagger: { amount: quick ? 0 : 0.12 }, onComplete: enter });
      setTimeout(enter, quick ? 120 : 800); // wall-clock finish, per house rules
      return;
    }

    // 1 — capture current visual state (viewport space)
    var vh = window.innerHeight;
    var before = items.map(function (el) {
      var r = el.getBoundingClientRect();
      var cs = getComputedStyle(el);
      return {
        r: r,
        rot: gsap.getProperty(el, "rotation") || 0,
        vis: r.bottom > -100 && r.top < vh + 100 && r.right > -100 && r.left < window.innerWidth + 100 &&
             cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.03,
      };
    });

    unmountCurrent();
    gsap.killTweensOf(items);

    // 2 — jump to the new layout instantly
    mode = next;
    gallery.dataset.mode = next;
    scrollTop(true);
    items.forEach(function (el) {
      el.style.visibility = ""; el.style.filter = "";
      el.classList.remove("is-focus", "is-hovered");
    });
    gsap.set(items, { clearProps: "transform,opacity,zIndex" });
    gsap.set(wrapper, { clearProps: "transform" });
    var finals = MODES[next].layout() || items.map(function () { return null; });

    // 3 — morph every visible frame from old rect → new rect
    var reduced = REDUCED || instant;
    var tl = gsap.timeline();
    items.forEach(function (el, i) {
      var b = before[i];
      var a = el.getBoundingClientRect();
      var f = finals[i] || { x: 0, y: 0, rot: 0, scale: 1 };
      var aVis = a.bottom > -100 && a.top < vh + 100 && a.right > -100 && a.left < window.innerWidth + 100;

      if (!b.vis && !aVis) { gsap.set(el, { opacity: 1 }); return; } // scroll-mode reveals re-hide unseen ones on mount
      if (!b.vis) {
        el.dataset.seen = "1";
        tl.fromTo(el, { opacity: 0, scale: f.scale * 0.86 },
          { opacity: 1, scale: f.scale, duration: reduced ? 0.01 : 0.75, ease: "power3.out", immediateRender: true },
          reduced ? 0 : 0.28 + (i % 14) * 0.028);
        return;
      }
      el.style.visibility = ""; // fly even if the target layout culls this slot — the mode re-culls on mount
      var dx = (b.r.left + b.r.width / 2) - (a.left + a.width / 2);
      var dy = (b.r.top + b.r.height / 2) - (a.top + a.height / 2);
      var s = a.width > 0 ? b.r.width / a.width : 1;
      tl.fromTo(el,
        { x: f.x + dx, y: f.y + dy, rotation: b.rot, scale: f.scale * s, opacity: 1 },
        { x: f.x, y: f.y, rotation: f.rot, scale: f.scale, duration: reduced ? 0.01 : 1.05, ease: "expo.inOut", immediateRender: true },
        reduced ? 0 : i * 0.0055);
    });

    // 4 — hand over to the new mode (wall-clock finish, per house rules)
    var finished = false;
    var finish = function () {
      if (finished) return;
      finished = true;
      gallery.classList.remove("is-switching");
      mountCurrent();
      switching = false;
    };
    tl.eventCallback("onComplete", finish);
    setTimeout(finish, reduced ? 120 : 1900);
  }

  function setupModeSelector() {
    $$(".mode-btn").forEach(function (btn) {
      btn.addEventListener("click", function () { switchMode(btn.dataset.mode); });
    });
  }

  /* ------------------------------------------------------------
     Header scroll state
  ------------------------------------------------------------ */
  function setupHeaderScroll() {
    var apply = function (y) { header.classList.toggle("is-scrolled", y > 60); };
    if (lenis) lenis.on("scroll", function (l) { apply(l.scroll || 0); });
    else window.addEventListener("scroll", function () { apply(window.scrollY); }, { passive: true });
  }

  /* ------------------------------------------------------------
     LIGHTBOX (.xlb) — clone flight from the clicked frame
  ------------------------------------------------------------ */
  var xlb = $("#xlb");
  var xlbBg = $("#xlbBg");
  var xlbImg = $("#xlbImg");
  var xlbTitle = $("#xlbTitle");
  var xlbInfo = $("#xlbInfo");
  var xlbStage = $("#xlbStage");
  var xlbHeader = $(".xlb__header");
  var xlbCounter = $("#xlbCounter");
  var xlbStrip = $("#xlbStrip");
  var xlbTrack = $("#xlbTrack");
  var xlbLens = $("#xlbLens");
  var xlbAmbient = $("#xlbAmbient");
  var xlbAmbImgs = xlbAmbient ? $$("img", xlbAmbient) : [];
  var xlbAmbAt = 0;
  var xlbThumbs = [];
  var xlbOpen = false;
  var xlbIdx = -1;


  function fitStageRect(ratio) {
    var maxW = window.innerWidth * (window.innerWidth < 768 ? 0.88 : 0.78);
    var maxH = window.innerHeight - (window.innerWidth < 768 ? 170 : 210);
    var w = maxW, h = w / ratio;
    if (h > maxH) { h = maxH; w = h * ratio; }
    return { w: w, h: h, x: (window.innerWidth - w) / 2, y: 90 + (maxH - h) / 2 };
  }

  // give the viewer's <img> an explicit box for a known ratio (same rules as its CSS), return that box
  function sizeStageImg(ratio) {
    var cs = getComputedStyle(xlbStage);
    var maxW = xlbStage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    // the stage is the photo's whole box (between the top band and the strip band)
    var maxH = (xlbStage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) || window.innerHeight - 210;
    var w = maxW, h = w / ratio;
    if (h > maxH) { h = maxH; w = h * ratio; }
    xlbImg.style.width = w + "px";
    xlbImg.style.height = h + "px";
    return xlbImg.getBoundingClientRect();
  }

  function xlbFill(i) {
    var im = images[i];
    xlbImg.style.width = "";
    xlbImg.style.height = "";
    xlbImg.src = im.src;
    xlbImg.alt = "Photograph " + (i + 1) + " of " + images.length;
    xlbTitle.textContent = "";
    xlbInfo.textContent = "";
    xlbCounter.innerHTML = "<b>" + String(i + 1).padStart(2, "0") + "</b> / " + String(images.length).padStart(2, "0");
    setAmbient(im.thumb || im.src);
  }

  /* ---- ambient light: the current photo, blurred, crossfading behind the glass ---- */
  function setAmbient(src) {
    if (xlbAmbImgs.length < 2) return;
    var cur = xlbAmbImgs[xlbAmbAt];
    if (cur.getAttribute("src") === src && cur.classList.contains("is-on")) return;
    xlbAmbAt = 1 - xlbAmbAt;
    var next = xlbAmbImgs[xlbAmbAt];
    var show = function () { next.classList.add("is-on"); cur.classList.remove("is-on"); };
    next.src = src;
    if (next.decode) next.decode().then(show, show); else show();
  }

  /* ---- the thumbnail strip ---- */
  var lensX = null;
  function buildStrip() {
    if (!xlbTrack || xlbThumbs.length === images.length) return;
    xlbThumbs.forEach(function (n) { xlbTrack.removeChild(n); });
    xlbThumbs = images.map(function (im, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "xlb__thumb";
      b.setAttribute("aria-label", "Photograph " + (i + 1) + " of " + images.length);
      var t = document.createElement("img");
      t.alt = "";
      t.loading = "lazy";
      t.decoding = "async";
      t.draggable = false;
      t.src = im.thumb || im.src;
      b.appendChild(t);
      b.addEventListener("click", function () { goLightbox(i); });
      xlbTrack.appendChild(b);
      return b;
    });
    if (!lensX && !REDUCED) lensX = gsap.quickTo(xlbLens, "x", { duration: 0.65, ease: "back.out(1.5)" });
  }

  // mark the current frame, glide the glass lens onto it, and bring it to the middle of the strip
  function syncStrip(i, instant) {
    if (!xlbThumbs.length) return;
    xlbThumbs.forEach(function (b, k) {
      if (k === i) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    });
    var b = xlbThumbs[i];
    if (!b) return;
    var x = b.offsetLeft - 4;
    if (instant || !lensX) gsap.set(xlbLens, { x: x });
    else lensX(x);
    var left = Math.max(0, b.offsetLeft + b.offsetWidth / 2 - xlbTrack.clientWidth / 2);
    gsap.killTweensOf(xlbTrack, "scrollLeft");
    if (instant || REDUCED) xlbTrack.scrollLeft = left;
    else gsap.to(xlbTrack, { scrollLeft: left, duration: 0.7, ease: "power3.out" });
  }

  function preloadFull(i) {
    var im = new Image();
    im.src = images[((i % images.length) + images.length) % images.length].src;
  }

  // originItem: a DOM frame to fly from; fromRect: {left, top, width, height, src, ratio} when the
  // origin is drawn on a canvas (FLOW) rather than being an <img>.
  function openLightbox(i, originItem, fromRect) {
    if (xlbOpen) return;
    xlbOpen = true;
    xlbIdx = i;
    buildStrip();
    xlbFill(i);
    xlb.classList.add("is-open");
    xlb.setAttribute("aria-hidden", "false");
    document.documentElement.style.overflow = "hidden";
    if (lenis) lenis.stop();
    syncStrip(i, true);

    gsap.killTweensOf([xlbBg, xlbStage, xlbHeader, xlbStrip, xlbAmbient]);
    // the close tween leaves the stage at 0.96 and a cut-short slide can leave it offset:
    // reset so every opening shows the photo at exactly its full size
    gsap.set(xlbStage, { scale: 1, x: 0, y: 0 });
    $$(".xlb-flight").forEach(function (n) { n.remove(); });
    gsap.fromTo(xlbBg, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "power2.out" });
    gsap.fromTo(xlbAmbient, { opacity: 0 }, { opacity: 1, duration: 0.9, ease: "power2.out", delay: 0.2 });
    gsap.to(xlbHeader, { opacity: 1, duration: 0.45, delay: 0.25 });
    gsap.to($$(".xlb__arrow"), { opacity: 1, duration: 0.45, delay: 0.35 });
    gsap.fromTo(xlbStrip, { opacity: 0, y: REDUCED ? 0 : 26 }, { opacity: 1, y: 0, duration: 0.7, ease: "power3.out", delay: 0.4 });

    var thumb = originItem && originItem.querySelector("img");
    if ((thumb || fromRect) && !REDUCED) {
      // where the photo is now (true size, even when the frame is rotated / scaled in Orbit)
      var r, rot = 0;
      if (fromRect) r = fromRect;
      else {
        var bb = thumb.getBoundingClientRect();
        var sc = gsap.getProperty(originItem, "scale") || 1;
        var tw = thumb.offsetWidth * sc, th = thumb.offsetHeight * sc;
        r = { left: bb.left + bb.width / 2 - tw / 2, top: bb.top + bb.height / 2 - th / 2, width: tw, height: th };
        rot = gsap.getProperty(originItem, "rotation") || 0;
      }
      var ratio = fromRect ? fromRect.ratio || r.width / Math.max(r.height, 1)
        : thumb.naturalWidth > 0 ? thumb.naturalWidth / thumb.naturalHeight : r.width / Math.max(r.height, 1);
      // where it will be: size the viewer's image now and measure it, so the flight lands exactly on it
      var fit = sizeStageImg(ratio);

      var clone = document.createElement("div");
      clone.className = "xlb-flight";
      clone.setAttribute("aria-hidden", "true");
      var cimg = document.createElement("img");
      cimg.alt = "";
      cimg.src = fromRect ? fromRect.src : thumb.currentSrc || thumb.src;
      clone.appendChild(cimg);
      gsap.set(clone, { left: r.left, top: r.top, width: r.width, height: r.height, rotation: rot });
      if (fromRect && fromRect.zoom) gsap.set(cimg, { x: fromRect.shift || 0, scale: fromRect.zoom });
      document.body.appendChild(clone);

      gsap.set(xlbStage, { opacity: 0 });
      gsap.to(clone, { left: fit.left, top: fit.top, width: fit.width, height: fit.height, rotation: 0, duration: 0.9, ease: "expo.inOut" });
      gsap.to(cimg, { x: 0, scale: 1, duration: 0.9, ease: "expo.inOut" });

      var settled = false;
      var settle = function () {
        if (settled) return;
        settled = true;
        gsap.to(xlbStage, { opacity: 1, duration: 0.35, ease: "power2.out" });
        gsap.to(clone, { opacity: 0, duration: 0.3, delay: 0.12 });
        setTimeout(function () { clone.remove(); }, 520); // wall-clock, never a tween callback
      };
      var fallback = setTimeout(settle, 1700);
      var ready = xlbImg.decode ? xlbImg.decode().catch(function () {}) : Promise.resolve();
      var t0 = performance.now();
      Promise.resolve(ready).then(function () {
        setTimeout(function () { clearTimeout(fallback); settle(); }, Math.max(0, 920 - (performance.now() - t0)));
      });
    } else {
      gsap.fromTo(xlbStage, { opacity: 0, scale: 0.94, y: 22 }, { opacity: 1, scale: 1, y: 0, duration: 0.65, ease: "power3.out", delay: 0.1 });
    }
    preloadFull(i + 1); preloadFull(i - 1);
  }

  function closeLightbox() {
    if (!xlbOpen) return;
    xlbOpen = false;
    if (MODES[mode].onLightboxClose) MODES[mode].onLightboxClose(xlbIdx);
    $$(".xlb-flight").forEach(function (n) { n.remove(); });
    var finish = function () {
      if (!xlb.classList.contains("is-open")) return;
      xlb.classList.remove("is-open");
      xlb.setAttribute("aria-hidden", "true");
      document.documentElement.style.overflow = "";
      xlbImg.src = "";
      if (lenis && MODES[mode].scroll && booted) lenis.start();
    };
    gsap.killTweensOf([xlbBg, xlbStage, xlbStrip, xlbAmbient]);
    gsap.to(xlbStage, { opacity: 0, scale: 0.96, duration: 0.32, ease: "power2.in" });
    gsap.to([xlbHeader, xlbAmbient].concat($$(".xlb__arrow")), { opacity: 0, duration: 0.25 });
    gsap.to(xlbStrip, { opacity: 0, y: REDUCED ? 0 : 18, duration: 0.3, ease: "power2.in" });
    gsap.to(xlbBg, { opacity: 0, duration: 0.4, delay: 0.08, onComplete: finish });
    setTimeout(finish, 700); // wall-clock failsafe — rAF throttling must never wedge it
  }

  function navLightbox(dir) {
    goLightbox(xlbIdx + dir, dir);
  }

  // jump to any frame; dir (+1 / -1) only sets which way the photo slides
  function goLightbox(target, dir) {
    var n = images.length;
    var idx = ((target % n) + n) % n;
    if (!xlbOpen || idx === xlbIdx) return;
    if (!dir) {
      var d = idx - xlbIdx;
      if (Math.abs(d) > n / 2) d -= Math.sign(d) * n;
      dir = d > 0 ? 1 : -1;
    }
    xlbIdx = idx;
    syncStrip(idx, false);
    gsap.killTweensOf(xlbStage);
    gsap.to(xlbStage, {
      opacity: 0, x: dir * -46, duration: 0.24, ease: "power2.in",
      onComplete: function () {
        xlbFill(idx);
        gsap.fromTo(xlbStage, { opacity: 0, x: dir * 46 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" });
      },
    });
    preloadFull(idx + dir);
  }

  function setupLightbox() {
    $("#xlbClose").addEventListener("click", closeLightbox);
    xlbBg.addEventListener("click", closeLightbox);
    $("#xlbPrev").addEventListener("click", function () { navLightbox(-1); });
    $("#xlbNext").addEventListener("click", function () { navLightbox(1); });
    xlbImg.addEventListener("click", function () { if (xlbImg.src) window.open(xlbImg.src, "_blank"); });

    window.addEventListener("resize", function () {
      xlbImg.style.width = ""; xlbImg.style.height = "";
      if (xlbOpen) syncStrip(xlbIdx, true);
    });

    if (xlbTrack) {
      // a mouse wheel scrolls the strip sideways
      xlbTrack.addEventListener("wheel", function (e) {
        var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (!d) return;
        e.preventDefault();
        gsap.killTweensOf(xlbTrack, "scrollLeft");
        xlbTrack.scrollLeft += d;
      }, { passive: false });
      // drag to scroll with a mouse (touch scrolls natively); a drag never counts as a click
      var dragX = 0, dragLeft = 0, dragging = false, moved = false;
      xlbTrack.addEventListener("pointerdown", function (e) {
        if (e.pointerType !== "mouse" || e.button !== 0) return;
        dragging = true; moved = false;
        dragX = e.clientX; dragLeft = xlbTrack.scrollLeft;
        gsap.killTweensOf(xlbTrack, "scrollLeft");
      });
      window.addEventListener("pointermove", function (e) {
        if (!dragging) return;
        var dx = e.clientX - dragX;
        if (!moved && Math.abs(dx) > 5) { moved = true; xlbTrack.classList.add("is-dragging"); }
        if (moved) xlbTrack.scrollLeft = dragLeft - dx;
      });
      window.addEventListener("pointerup", function () {
        if (!dragging) return;
        dragging = false;
        setTimeout(function () { xlbTrack.classList.toggle("is-dragging", false); }, 0);
      });
    }

    window.addEventListener("keydown", function (e) {
      if (!xlbOpen) return;
      if (e.key === "Escape") closeLightbox();
      else if (e.key === "ArrowRight") navLightbox(1);
      else if (e.key === "ArrowLeft") navLightbox(-1);
      else if (e.key === "Home") goLightbox(0, -1);
      else if (e.key === "End") goLightbox(images.length - 1, 1);
    });

    // swipe
    var tx = 0, ty = 0;
    xlbStage.addEventListener("touchstart", function (e) { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
    xlbStage.addEventListener("touchend", function (e) {
      var dx = e.changedTouches[0].clientX - tx;
      var dy = e.changedTouches[0].clientY - ty;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) navLightbox(dx > 0 ? -1 : 1);
      else if (dy > 80 && Math.abs(dy) > Math.abs(dx)) closeLightbox();
    }, { passive: true });
  }

  /* ------------------------------------------------------------
     Wipe back to the portfolio
  ------------------------------------------------------------ */
  function setupWipeOut() {
    var wipe = $("#wipe");
    $$('a[href="/"], a[href="/index.html"]').forEach(function (a) {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        var go = function () { window.location.href = a.getAttribute("href"); };
        if (REDUCED || !wipe) { go(); return; }
        try { sessionStorage.setItem("dk-wipe", "home"); } catch (err) {}
        wipe.classList.add("is-active");
        gsap.timeline()
          .to(".wipe__panel--top", { y: "0%", duration: 0.65, ease: "power4.inOut" }, 0)
          .to(".wipe__panel--bottom", { y: "0%", duration: 0.65, ease: "power4.inOut" }, 0)
          .to(".wipe__label", { opacity: 1, duration: 0.3 }, 0.3)
          .call(go, null, 0.78);
        setTimeout(go, 1300); // navigation must never be lost to a dead tween
      });
    });
  }

  /* ------------------------------------------------------------
     BOOT
  ------------------------------------------------------------ */
  function init() {
    loadImages().then(function () {
      renderGallery();
      gsap.set(items, { opacity: 0 }); // no flash behind the entrance
      setupCursor();
      setupModeSelector();
      setupLightbox();
      setupHeaderScroll();
      setupWipeOut();

      runEntrance(function () {
        booted = true;
        window.__archiveReady = true;
        if (window.__archiveFailsafe) { clearTimeout(window.__archiveFailsafe); window.__archiveFailsafe = null; }
        // CSS transform is translate(-50%, 24px); tween y only — GSAP keeps the parsed centering x
        gsap.to(modeSelector, { opacity: 1, y: 0, duration: 0.9, ease: "power3.out" });
        gsap.to(counterBox, { opacity: 1, duration: 0.8, delay: 0.25 });
        setCounter(0);
        gallery.dataset.mode = mode;
        MODES[mode].layout();
        mountCurrent();
        if (mode !== "vertical") {
          gsap.to(items, { opacity: 1, duration: 1.2, stagger: 0.02, ease: "power2.out" });
        }
      });
    });
  }

  /* verification / tooling hook */
  window.__archive = {
    switchMode: switchMode,
    openLightbox: openLightbox,
    closeLightbox: closeLightbox,
    get mode() { return mode; },
    get switching() { return switching; },
    get items() { return items; },
    MODES: MODES,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
