/* ============================================================
   PHANTOM GALLERY — vanilla port of the React <PhantomGallery>
   (Cue Foundations · cue129), for the archive's SCATTER mode.

   Infinite draggable image grid on a dark stage. A cursor
   spotlight brightens the local area; everything else sits in
   shadow. The grid bends on a horizontal 3D arc (cells yaw, shrink
   and fade toward the edges) and drifts against the pointer
   (parallax). Drag + throw with inertia; press-and-hold zooms out.
   Click a cell: it lifts out of its slot, lands in the centre at
   ~1.5x and types its caption in a monospaced typewriter with a
   blinking caret, while the pointer tilts it in 3D. Click anywhere
   to send it back.

   Added for the archive (on top of the original):
     · trackpad / wheel pans, pinch (ctrl+wheel or two fingers) zooms
     · zoom API for the HUD, arrow-key panning, Esc to close focus
     · only the cells on screen exist, and the loop rests when idle

     var pg = PhantomGallery(hostEl, {
       items: [{ thumb, src, title, tag, desc }],
       hoverColor, onCenter(i), onCursor(label|null), onZoom(z)
     });
     pg.setZoom(z); pg.zoom(); pg.pan(dx, dy); pg.close(); pg.focused(); pg.destroy();
   ============================================================ */
(function () {
  "use strict";

  var CFG = {
    cellSize: 200,
    cellPadding: 10,
    gap: 12,
    arcAmount: 0.6,
    arcMaxAngleDeg: 28,
    arcAxis: "horizontal",
    edgeFade: 0.25,
    parallaxEnabled: true,
    parallaxStrength: 0.1,
    parallaxEase: 0.12,
    parallaxWhileDragging: false,
    inertiaEnabled: true,
    throwFriction: 0.92,
    throwVelocityScale: 1,
    throwMinSpeed: 80,
    throwMaxSpeed: 2500,
    zoomValue: 0.7,
    DRAG_THRESHOLD: 4,
    PRESS_ZOOM_DELAY: 120,
    ZOOM_MIN: 0.6,
    ZOOM_MAX: 1.7,
  };

  var clamp = function (v, min, max) { return Math.max(min, Math.min(max, v)); };
  var toRad = function (d) { return d * Math.PI / 180; };

  function computePinnedOffset(prevSize, nextSize, pivot, prevOffset) {
    var worldX = (pivot.x - prevOffset.x) / prevSize;
    var worldY = (pivot.y - prevOffset.y) / prevSize;
    return { x: pivot.x - worldX * nextSize, y: pivot.y - worldY * nextSize };
  }

  function calcArcTransform(cx, cy, vw, vh) {
    var maxAngle = toRad(CFG.arcMaxAngleDeg) * clamp(CFG.arcAmount, 0, 1);
    if (maxAngle === 0) return { z: 0, yaw: 0, pitch: 0, edge: 0 };
    var d, angle, radius;
    if (CFG.arcAxis === "horizontal") {
      d = (cx - vw / 2) / (vw / 2);
      angle = d * maxAngle;
      radius = vw / (2 * Math.sin(Math.max(0.001, maxAngle)));
      return { z: -radius * (Math.cos(angle) - 1), yaw: -(angle * 180) / Math.PI, pitch: 0, edge: Math.min(1, Math.abs(d)) };
    }
    d = (cy - vh / 2) / (vh / 2);
    angle = d * maxAngle;
    radius = vh / (2 * Math.sin(Math.max(0.001, maxAngle)));
    return { z: -radius * (Math.cos(angle) - 1), yaw: 0, pitch: angle * 180 / Math.PI, edge: Math.min(1, Math.abs(d)) };
  }

  function PhantomGallery(host, opts) {
    opts = opts || {};
    var ITEMS = opts.items || [];
    var N = ITEMS.length;
    var noop = function () {};
    var onCenter = opts.onCenter || noop;
    var onCursor = opts.onCursor || noop;
    var onZoom = opts.onZoom || noop;
    // onOpen(index, thumbEl): hand the click to an outside viewer instead of the built-in focus card
    var onOpen = typeof opts.onOpen === "function" ? opts.onOpen : null;
    var REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!host || !N) return { setZoom: noop, zoom: function () { return 1; }, pan: noop, close: noop, focused: function () { return false; }, destroy: noop };

    /* ---------- DOM ---------- */
    var root = document.createElement("div");
    root.className = "pg-root";
    if (opts.hoverColor) root.style.setProperty("--pg-hover", opts.hoverColor);
    root.innerHTML =
      '<div class="pg-stage"><div class="pg-grid"></div></div>' +
      '<div class="pg-dim"></div>' +
      '<div class="pg-spotlight"></div>' +
      '<div class="pg-vignette"></div>' +
      '<div class="pg-focus-layer">' +
        '<div class="pg-focus-dim"></div>' +
        '<div class="pg-focus-card" role="dialog" aria-modal="false" aria-label="Photograph">' +
          '<img class="pg-focus-img" alt="" />' +
          '<div class="pg-cap">' +
            '<div class="pg-cap-head"><span></span><span></span></div>' +
            '<div class="pg-cap-desc"><span></span><span class="pg-caret" hidden></span></div>' +
          "</div>" +
        "</div>" +
      "</div>";
    host.appendChild(root);

    var $ = function (s) { return root.querySelector(s); };
    var stage = $(".pg-stage");
    var grid = $(".pg-grid");
    var spotlightEl = $(".pg-spotlight");
    var focusDim = $(".pg-focus-dim");
    var focusCard = $(".pg-focus-card");
    var focusImg = $(".pg-focus-img");
    var heads = root.querySelectorAll(".pg-cap-head span");
    var focusTitle = heads[0], focusYear = heads[1];
    var focusDesc = $(".pg-cap-desc span");
    var focusCaret = $(".pg-caret");

    /* ---------- motion state ---------- */
    var viewport = { w: stage.clientWidth || window.innerWidth, h: stage.clientHeight || window.innerHeight };
    var baseCell = function () { return viewport.w < 640 ? 150 : CFG.cellSize; };
    var zoom = 1;
    var restSize = function () { return baseCell() * zoom; };
    var currentCellSize = restSize();
    var targetCellSize = currentCellSize;
    // start with frame 01 sitting in the middle of the screen
    var offset = { x: viewport.w / 2 - currentCellSize / 2, y: viewport.h / 2 - currentCellSize / 2 };
    var targetOffset = { x: offset.x, y: offset.y };
    var inertia = { x: 0, y: 0 };
    var velocity = { x: 0, y: 0 };
    var mouseOffset = { x: 0, y: 0 };
    var targetMouseOff = { x: 0, y: 0 };
    var isPressing = false, isDragging = false, inertiaActive = false;
    var pressPos = { x: 0, y: 0 }, startOffset = { x: 0, y: 0 };
    var lastMove = { x: 0, y: 0, t: performance.now() };
    var pressTimer = null;
    var lastTime = performance.now();
    var rafId = 0, running = false, disposed = false;
    var pointers = {};
    var pinch = null;
    var lastCenter = -1;

    /* ---------- cells: only the ones on screen exist ---------- */
    var cache = {};
    var stamp = 0;
    var lastSize = -1;

    function makeCell() {
      var el = document.createElement("div");
      el.className = "pg-cell";
      el.innerHTML = '<div class="pg-thumb"></div><div class="pg-meta"><span class="pg-title"></span><span class="pg-year"></span></div>';
      el._thumb = el.firstChild;
      el._title = el.lastChild.firstChild;
      el._year = el.lastChild.lastChild;
      el._idx = -1;
      el.style.padding = CFG.cellPadding + "px";
      el._thumb.style.marginBottom = CFG.gap + "px";
      grid.appendChild(el);
      return el;
    }

    // which photo a grid slot shows: a true wrap (no mirroring around 0), each row shifted by 8
    var slot = function (gx, gy) { return (((gx + gy * 8) % N) + N) % N; };

    function render() {
      var s = currentCellSize;
      var ox = offset.x + mouseOffset.x + inertia.x;
      var oy = offset.y + mouseOffset.y + inertia.y;
      var startX = Math.floor(-ox / s) - 2;
      var startY = Math.floor(-oy / s) - 2;
      var cols = Math.ceil(viewport.w / s) + 4;
      var rows = Math.ceil(viewport.h / s) + 4;
      var sized = Math.abs(s - lastSize) > 0.01;
      lastSize = s;
      stamp++;

      for (var y = startY; y < startY + rows; y++) {
        for (var x = startX; x < startX + cols; x++) {
          var key = x + "," + y;
          var el = cache[key];
          var fresh = !el;
          if (fresh) el = cache[key] = makeCell();
          el._stamp = stamp;

          var idx = slot(x, y);
          if (el._idx !== idx) {
            var item = ITEMS[idx];
            el._idx = idx;
            el.dataset.index = idx;
            el._thumb.style.backgroundImage = "url(" + item.thumb + ")";
            el._title.textContent = item.title;
            el._year.textContent = item.tag;
          }

          var tileLeft = x * s + ox;
          var tileTop = y * s + oy;
          var a = calcArcTransform(tileLeft + s / 2, tileTop + s / 2, viewport.w, viewport.h);
          var scale = 1 - CFG.edgeFade * (a.edge * a.edge);
          var opacity = 1 - 0.4 * (a.edge * CFG.arcAmount);

          if (sized || fresh) { el.style.width = s + "px"; el.style.height = s + "px"; }
          el.style.transform =
            "translate3d(" + tileLeft.toFixed(2) + "px," + tileTop.toFixed(2) + "px," + a.z.toFixed(2) + "px) rotateY(" +
            a.yaw.toFixed(3) + "deg) rotateX(" + a.pitch.toFixed(3) + "deg) scale(" + scale.toFixed(4) + ")";
          el.style.opacity = opacity.toFixed(3);
        }
      }
      for (var k in cache) {
        if (cache[k]._stamp !== stamp) { cache[k].remove(); delete cache[k]; }
      }

      // the frame nearest the middle of the screen drives the archive counter
      var cgx = Math.floor((viewport.w / 2 - ox) / s);
      var cgy = Math.floor((viewport.h / 2 - oy) / s);
      var ci = slot(cgx, cgy);
      if (ci !== lastCenter) { lastCenter = ci; onCenter(ci); }
    }

    /* ---------- loop (rests when everything has settled) ---------- */
    function tick() {
      var now = performance.now();
      var dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      currentCellSize += (targetCellSize - currentCellSize) * 0.15;
      if (Math.abs(currentCellSize - targetCellSize) < 0.05) currentCellSize = targetCellSize;

      if (!isDragging) {
        offset.x += (targetOffset.x - offset.x) * 0.15;
        offset.y += (targetOffset.y - offset.y) * 0.15;
        if (Math.abs(offset.x - targetOffset.x) < 0.1) offset.x = targetOffset.x;
        if (Math.abs(offset.y - targetOffset.y) < 0.1) offset.y = targetOffset.y;
      }
      if (CFG.inertiaEnabled && inertiaActive) {
        var f = Math.pow(CFG.throwFriction, dt * 60);
        velocity.x *= f; velocity.y *= f;
        if (Math.hypot(velocity.x, velocity.y) < 1) { velocity.x = velocity.y = 0; inertiaActive = false; }
        inertia.x += velocity.x * dt;
        inertia.y += velocity.y * dt;
      }
      var applyPa = CFG.parallaxEnabled && !REDUCED && (CFG.parallaxWhileDragging || !isDragging);
      var paTx = applyPa ? targetMouseOff.x : 0;
      var paTy = applyPa ? targetMouseOff.y : 0;
      mouseOffset.x += (paTx - mouseOffset.x) * CFG.parallaxEase;
      mouseOffset.y += (paTy - mouseOffset.y) * CFG.parallaxEase;
      if (Math.abs(paTx - mouseOffset.x) < 0.02) mouseOffset.x = paTx;
      if (Math.abs(paTy - mouseOffset.y) < 0.02) mouseOffset.y = paTy;

      render();

      var busy = isPressing || isDragging || inertiaActive ||
        offset.x !== targetOffset.x || offset.y !== targetOffset.y ||
        currentCellSize !== targetCellSize ||
        mouseOffset.x !== paTx || mouseOffset.y !== paTy;
      if (busy && !disposed) rafId = requestAnimationFrame(tick);
      else running = false;
    }
    function wake() {
      if (running || disposed) return;
      running = true;
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    }

    /* ---------- spotlight ---------- */
    function updateSpotlight(x, y) {
      var b = root.getBoundingClientRect();
      spotlightEl.style.setProperty("--mx", (x - b.left) + "px");
      spotlightEl.style.setProperty("--my", (y - b.top) + "px");
    }
    updateSpotlight(viewport.w / 2, viewport.h / 2);

    /* ---------- cursor label (the site's round cursor) ---------- */
    var overCell = false;
    function cursorState() {
      onCursor(focusOn ? "CLOSE" : overCell && !isDragging ? "VIEW" : "DRAG");
    }

    /* ---------- pointer: drag, throw, press-hold zoom, pinch ---------- */
    function commitInertiaToBase() {
      offset = { x: offset.x + inertia.x, y: offset.y + inertia.y };
      targetOffset = { x: offset.x, y: offset.y };
      inertia = { x: 0, y: 0 };
      velocity = { x: 0, y: 0 };
      inertiaActive = false;
    }
    function center() { return { x: viewport.w / 2, y: viewport.h / 2 }; }
    function visibleOff() { return { x: offset.x + inertia.x, y: offset.y + inertia.y }; }
    function pinchDist() {
      var k = Object.keys(pointers);
      return Math.hypot(pointers[k[0]].x - pointers[k[1]].x, pointers[k[0]].y - pointers[k[1]].y);
    }

    var onPointerDown = function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (Object.keys(pointers).length === 2) {
        // second finger: stop dragging, pinch-zoom instead
        if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
        isPressing = false; isDragging = false;
        stage.classList.remove("dragging");
        commitInertiaToBase();
        pinch = { d0: pinchDist(), z0: zoom };
        wake();
        return;
      }
      if (inertiaActive || inertia.x !== 0 || inertia.y !== 0) commitInertiaToBase();
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      isPressing = true;
      isDragging = false;
      stage.classList.remove("dragging");
      lastMove = { x: e.clientX, y: e.clientY, t: performance.now() };
      velocity = { x: 0, y: 0 };
      pressPos = { x: e.clientX, y: e.clientY };
      startOffset = { x: offset.x, y: offset.y };

      if (pressTimer) clearTimeout(pressTimer);
      pressTimer = setTimeout(function () {
        if (!isDragging && isPressing && !REDUCED) {
          var newSize = restSize() * CFG.zoomValue;
          targetOffset = computePinnedOffset(currentCellSize, newSize, center(), visibleOff());
          targetCellSize = newSize;
          wake();
        }
      }, CFG.PRESS_ZOOM_DELAY);
      wake();
    };

    var onPointerMove = function (e) {
      updateSpotlight(e.clientX, e.clientY);
      if (pointers[e.pointerId]) pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (pinch && Object.keys(pointers).length === 2) {
        setZoom(pinch.z0 * (pinchDist() / Math.max(1, pinch.d0)));
        return;
      }
      if (isPressing) {
        var now = performance.now();
        var dtm = Math.max(0.001, (now - lastMove.t) / 1000);
        var vx = clamp((e.clientX - lastMove.x) / dtm * CFG.throwVelocityScale, -CFG.throwMaxSpeed, CFG.throwMaxSpeed);
        var vy = clamp((e.clientY - lastMove.y) / dtm * CFG.throwVelocityScale, -CFG.throwMaxSpeed, CFG.throwMaxSpeed);
        velocity.x = vx * 0.6 + velocity.x * 0.4;
        velocity.y = vy * 0.6 + velocity.y * 0.4;
        lastMove = { x: e.clientX, y: e.clientY, t: now };
      }
      if (CFG.parallaxEnabled && !isPressing && !isDragging && e.pointerType !== "touch") {
        var b = stage.getBoundingClientRect();
        targetMouseOff.x = (b.width / 2 - (e.clientX - b.left)) * CFG.parallaxStrength;
        targetMouseOff.y = (b.height / 2 - (e.clientY - b.top)) * CFG.parallaxStrength;
      }
      if (isPressing) {
        var dx = e.clientX - pressPos.x;
        var dy = e.clientY - pressPos.y;
        if (!isDragging && Math.hypot(dx, dy) > CFG.DRAG_THRESHOLD) {
          isDragging = true;
          stage.classList.add("dragging");
          startOffset = { x: offset.x, y: offset.y };
          cursorState();
        }
        if (isDragging) {
          offset.x = startOffset.x + dx;
          offset.y = startOffset.y + dy;
          targetOffset = { x: offset.x, y: offset.y };
        }
      }
      wake();
    };

    var endPress = function (e) {
      delete pointers[e.pointerId];
      if (pinch) {
        if (Object.keys(pointers).length < 2) pinch = null;
        return;
      }
      if (!isPressing) return;
      var wasDragging = isDragging;
      isPressing = false;
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      var speed = Math.hypot(velocity.x, velocity.y);
      // a pointer that stopped before letting go doesn't throw
      if (performance.now() - lastMove.t > 90) speed = 0;
      if (CFG.inertiaEnabled && !REDUCED && wasDragging && speed >= CFG.throwMinSpeed) inertiaActive = true;
      else { inertiaActive = false; inertia = { x: 0, y: 0 }; velocity = { x: 0, y: 0 }; }
      isDragging = false;
      stage.classList.remove("dragging");

      targetOffset = computePinnedOffset(currentCellSize, restSize(), center(), visibleOff());
      targetMouseOff = { x: 0, y: 0 };
      targetCellSize = restSize();
      cursorState();
      wake();

      if (!wasDragging && e.type === "pointerup") handleClick(e);
    };

    var onLeave = function () { targetMouseOff = { x: 0, y: 0 }; overCell = false; wake(); };
    var onOver = function (e) {
      overCell = !!(e.target.closest && e.target.closest(".pg-cell"));
      cursorState();
    };

    /* ---------- trackpad / wheel: two-finger pan, pinch zoom ---------- */
    var onWheel = function (e) {
      e.preventDefault();
      if (focusOn) return;
      if (e.ctrlKey || e.metaKey) { setZoom(zoom * (1 - e.deltaY * 0.0035)); return; }
      if (inertiaActive || inertia.x || inertia.y) commitInertiaToBase();
      var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.h : 1;
      var dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      targetOffset.x -= dx;
      targetOffset.y -= dy;
      wake();
    };

    function setZoom(z) {
      var nz = clamp(z, CFG.ZOOM_MIN, CFG.ZOOM_MAX);
      if (Math.abs(nz - zoom) < 1e-4) return;
      zoom = nz;
      if (inertiaActive || inertia.x || inertia.y) commitInertiaToBase();
      var next = restSize();
      // pin the middle of the screen; measured against where the grid is heading, so zooming mid-glide holds still
      targetOffset = computePinnedOffset(targetCellSize, next, center(), targetOffset);
      targetCellSize = next;
      onZoom(zoom);
      wake();
    }

    /* ---------- focus mode: lift, typewriter, 3D tilt ---------- */
    var focusOn = false;
    var focusCellEl = null;
    var typeTimer = null;
    var openTimer = null;
    var offTimer = null;

    function stopTypewriter() {
      if (typeTimer) { clearTimeout(typeTimer); typeTimer = null; }
      focusCaret.hidden = true;
    }
    function typewriter(snap) {
      stopTypewriter();
      focusTitle.textContent = "";
      focusYear.textContent = "";
      focusDesc.textContent = "";
      if (REDUCED) {
        focusTitle.textContent = snap.title; focusYear.textContent = snap.year; focusDesc.textContent = snap.desc;
        return;
      }
      focusCaret.hidden = false;
      var parts = [
        { el: focusTitle, text: snap.title, speed: 60 },
        { el: focusYear, text: snap.year, speed: 45 },
        { el: focusDesc, text: snap.desc, speed: 22 },
      ];
      var pi = 0, ci = 0;
      var step = function () {
        if (pi >= parts.length) {
          typeTimer = setTimeout(function () { focusCaret.hidden = true; }, 400);
          return;
        }
        var p = parts[pi];
        if (ci < p.text.length) {
          p.el.textContent += p.text[ci++];
          typeTimer = setTimeout(step, p.speed + Math.random() * 20);
        } else {
          pi++; ci = 0;
          typeTimer = setTimeout(step, 180);
        }
      };
      step();
    }

    function computeFinalSize() {
      var w = viewport.w < 640
        ? Math.min(viewport.w * 0.78, 340)
        : Math.min(currentCellSize * 1.5, viewport.w * 0.45);
      return { w: w, h: w * 1.25 };
    }

    function openFocus(cell) {
      var b = root.getBoundingClientRect();
      var rect = cell.getBoundingClientRect();
      var cx = rect.left - b.left + rect.width / 2;
      var cy = rect.top - b.top + rect.height / 2;
      var fin = computeFinalSize();
      var initScale = rect.width / fin.w;
      var item = ITEMS[+cell.dataset.index];
      var snap = { title: item.title, year: item.tag, desc: item.desc };

      // the thumbnail shows at once; the full-size file swaps in when it lands
      focusImg.src = item.thumb;
      var full = new Image();
      full.onload = function () { if (focusOn && focusCellEl === cell) focusImg.src = item.src; };
      full.src = item.src;
      focusImg.alt = item.title;
      focusTitle.textContent = "";
      focusYear.textContent = "";
      focusDesc.textContent = "";

      clearTimeout(offTimer);
      focusCard.style.width = fin.w + "px";
      focusCard.style.height = fin.h + "px";
      focusCard.style.transition = "none";
      focusCard.style.left = cx + "px";
      focusCard.style.top = cy + "px";
      focusCard.style.transform = "translate(-50%, -50%) scale(" + initScale + ")";
      focusCard.style.opacity = "0";
      void focusCard.offsetHeight; // force reflow
      focusCard.style.transition = REDUCED ? "opacity 0.2s ease" :
        "left 0.55s cubic-bezier(0.22, 1, 0.36, 1), " +
        "top 0.55s cubic-bezier(0.22, 1, 0.36, 1), " +
        "transform 0.6s cubic-bezier(0.34, 1.25, 0.64, 1), " +
        "opacity 0.3s ease";
      focusCard.style.opacity = "1";
      focusCard.style.left = viewport.w / 2 + "px";
      focusCard.style.top = viewport.h / 2 + "px";
      focusCard.style.transform = "translate(-50%, -50%) scale(1)";

      focusDim.classList.add("on");
      focusCard.classList.add("on");
      root.classList.add("pg-focused");
      focusOn = true;
      focusCellEl = cell;
      cursorState();

      tiltRX = tiltRY = tiltTX = tiltTY = 0;
      if (!REDUCED) requestAnimationFrame(tiltTick);
      clearTimeout(openTimer);
      openTimer = setTimeout(function () { if (focusOn) typewriter(snap); }, REDUCED ? 0 : 550);
    }

    function closeFocus() {
      if (!focusOn) return;
      stopTypewriter();
      clearTimeout(openTimer);
      var finalW = parseFloat(focusCard.style.width);
      var toLeft, toTop, toScale;
      if (focusCellEl && root.contains(focusCellEl)) {
        var b = root.getBoundingClientRect();
        var rect = focusCellEl.getBoundingClientRect();
        toLeft = rect.left - b.left + rect.width / 2;
        toTop = rect.top - b.top + rect.height / 2;
        toScale = rect.width / finalW;
      } else {
        toLeft = viewport.w / 2;
        toTop = viewport.h / 2;
        toScale = 0.3;
      }
      focusCard.style.left = toLeft + "px";
      focusCard.style.top = toTop + "px";
      focusCard.style.transform = "translate(-50%, -50%) scale(" + toScale + ")";
      focusCard.style.opacity = "0";
      focusDim.classList.remove("on");
      root.classList.remove("pg-focused");
      offTimer = setTimeout(function () { focusCard.classList.remove("on"); }, 450);
      focusOn = false;
      focusCellEl = null;
      cursorState();
    }

    function handleClick(e) {
      if (focusOn) { closeFocus(); return; }
      var hit = document.elementFromPoint(e.clientX, e.clientY);
      var cell = hit && hit.closest && hit.closest(".pg-cell");
      if (!cell || !root.contains(cell)) return;
      if (onOpen) onOpen(+cell.dataset.index, cell._thumb || cell);
      else openFocus(cell);
    }

    var tiltRX = 0, tiltRY = 0, tiltTX = 0, tiltTY = 0;
    function tiltTick() {
      if (!focusOn || disposed) return;
      tiltRX += (tiltTX - tiltRX) * 0.14;
      tiltRY += (tiltTY - tiltRY) * 0.14;
      focusCard.style.transform = "translate(-50%, -50%) rotateX(" + tiltRX + "deg) rotateY(" + tiltRY + "deg) scale(1)";
      requestAnimationFrame(tiltTick);
    }
    var onTiltMove = function (e) {
      if (!focusOn) return;
      var rect = focusCard.getBoundingClientRect();
      var dx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
      var dy = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
      tiltTY = clamp(dx, -1.4, 1.4) * 10;
      tiltTX = -clamp(dy, -1.4, 1.4) * 10;
    };

    /* ---------- wiring ---------- */
    window.addEventListener("mousemove", onTiltMove);
    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", endPress);
    stage.addEventListener("pointercancel", endPress);
    stage.addEventListener("pointerleave", onLeave);
    root.addEventListener("mouseover", onOver);
    root.addEventListener("wheel", onWheel, { passive: false });
    focusCard.addEventListener("click", closeFocus);
    focusDim.addEventListener("click", closeFocus);
    var onDimMove = function (e) { updateSpotlight(e.clientX, e.clientY); };
    focusDim.addEventListener("pointermove", onDimMove);

    var rto = 0;
    var ro = new ResizeObserver(function () {
      clearTimeout(rto);
      rto = setTimeout(function () {
        var w = stage.clientWidth, h = stage.clientHeight;
        if (!w || !h) return;
        var before = restSize();
        targetOffset.x += (w - viewport.w) / 2;
        targetOffset.y += (h - viewport.h) / 2;
        viewport = { w: w, h: h };
        if (restSize() !== before) targetOffset = computePinnedOffset(before, restSize(), center(), targetOffset);
        targetCellSize = restSize();
        wake();
      }, 60);
    });
    ro.observe(stage);

    render();
    wake();

    return {
      setZoom: setZoom,
      zoom: function () { return zoom; },
      pan: function (dx, dy) {
        if (focusOn) return;
        if (inertiaActive || inertia.x || inertia.y) commitInertiaToBase();
        targetOffset.x += dx; targetOffset.y += dy;
        wake();
      },
      cell: function () { return currentCellSize; },
      close: closeFocus,
      focused: function () { return focusOn; },
      root: root,
      destroy: function () {
        if (disposed) return;
        disposed = true;
        cancelAnimationFrame(rafId);
        stopTypewriter();
        clearTimeout(openTimer); clearTimeout(offTimer); clearTimeout(rto);
        if (pressTimer) clearTimeout(pressTimer);
        ro.disconnect();
        window.removeEventListener("mousemove", onTiltMove);
        stage.removeEventListener("pointerdown", onPointerDown);
        stage.removeEventListener("pointermove", onPointerMove);
        stage.removeEventListener("pointerup", endPress);
        stage.removeEventListener("pointercancel", endPress);
        stage.removeEventListener("pointerleave", onLeave);
        root.removeEventListener("mouseover", onOver);
        root.removeEventListener("wheel", onWheel);
        focusDim.removeEventListener("pointermove", onDimMove);
        root.remove();
      },
    };
  }

  window.PhantomGallery = PhantomGallery;
})();
