/* ============================================================
   ARC GALLERY — vanilla WebGL2 port of the React <ArcGallery>.

   An endless strip of panels (name above, picture, caption under)
   that glides across a full-screen stage as you scroll, drag or
   throw it. The faster it moves, the more the panel passing the
   centre swells toward you while the rest sink back, and the more
   the pictures split into colour; at rest it eases flat again.
   Pictures drift inside their frames (parallax), panels wipe in
   one after another on mount.

   No React/Tailwind here: the archive is plain JS, so this file
   exposes one global factory:

     var arc = ArcGallery(hostEl, {
       items: [{ image, full?, title, caption?, index? }],
       curve, split, parallax, ratio,         // same knobs as the React props
       accent, ink, mark,                     // name / caption / index colours
       titleFont, captionFont,                // canvas font specs (family only)
       onOpen(i, rect), onHover(i), onCenter(i)
     });
     arc.step(±1); arc.goTo(i); arc.center(); arc.destroy();
   ============================================================ */
(function () {
  "use strict";

  var clamp = function (v, a, b) { return Math.min(b === undefined ? 1 : b, Math.max(a === undefined ? 0 : a, v)); };

  var VERT = [
    "#version 300 es",
    "in vec2 aPos;",
    "uniform vec2 uView;",
    "uniform vec2 uCenter;",
    "uniform vec2 uSize;",
    "uniform float uBend;",
    "uniform float uDist;",
    "uniform float uReveal;",
    "out vec2 vUv;",
    "out float vBack;",
    "void main() {",
    // the panel in screen px from the middle of the screen, y down; while it reveals it rises into place
    "  vec2 p = uCenter + aPos * uSize + vec2(0.0, (1.0 - uReveal) * uSize.y * 0.22);",
    // a soft swell in the middle: panels bulge through the centre, the rest sink back. uBend follows speed.
    "  float nx = p.x / (uView.x * 0.5);",
    "  float g = exp(-pow(nx / 0.5, 2.0));",
    "  float z = uBend * uDist * (0.2 * g - 0.1);",
    "  float s = uDist / (uDist - z);",
    "  gl_Position = vec4(p.x * s / (uView.x * 0.5), -p.y * s / (uView.y * 0.5), 0.0, 1.0);",
    "  vUv = aPos + 0.5;",
    "  vBack = clamp(-z / (uDist * 0.2), 0.0, 1.0);",
    "}",
  ].join("\n");

  var FRAG = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D uText;",
    "uniform sampler2D uPhoto;",
    "uniform vec2 uSize;",
    "uniform vec4 uImg;",
    "uniform float uRadius;",
    "uniform float uPhotoAspect;",
    "uniform float uPar;",
    "uniform float uSplit;",
    "uniform float uReveal;",
    "in vec2 vUv;",
    "in float vBack;",
    "out vec4 o;",
    "vec2 photoUv(vec2 local) {",
    "  float rect = uImg.z / uImg.w;",
    "  vec2 fit = rect > uPhotoAspect ? vec2(1.0, uPhotoAspect / rect) : vec2(rect / uPhotoAspect, 1.0);",
    "  fit /= 1.22; // a little spare picture on each side for the parallax drift",
    "  return (local - 0.5) * fit + 0.5 + vec2(uPar * (1.0 - fit.x) * 0.5, 0.0);",
    "}",
    "void main() {",
    "  float edge = 1.0 - uReveal * 1.12;",
    "  float shown = smoothstep(edge - 0.06, edge + 0.06, vUv.y);",
    "  if (shown <= 0.0) discard;",
    "  vec2 split = vec2(uSplit, 0.0);",
    "  vec4 tc = texture(uText, vUv);",
    "  vec4 text = vec4(texture(uText, vUv + split).r, tc.g, texture(uText, vUv - split).b, tc.a);",
    "  text.a = max(text.a, max(text.r, text.b));",
    "  vec2 px = vUv * uSize;",
    "  vec2 hs = uImg.zw * 0.5;",
    "  vec2 q = abs(px - (uImg.xy + hs)) - hs + uRadius;",
    "  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;",
    "  float inside = 1.0 - smoothstep(-0.75, 0.75, d);",
    "  vec2 local = (px - uImg.xy) / uImg.zw;",
    "  vec2 puv = photoUv(local);",
    "  vec3 photo = vec3(texture(uPhoto, puv + split * 1.4).r, texture(uPhoto, puv).g, texture(uPhoto, puv - split * 1.4).b);",
    "  vec4 col = vec4(photo, 1.0) * inside + text * (1.0 - inside);",
    "  col.rgb *= 1.0 - vBack * 0.3;",
    "  o = col * shown;",
    "}",
  ].join("\n");

  function ArcGallery(host, opts) {
    opts = opts || {};
    var items = opts.items || [];
    var n = items.length;
    var noop = function () {};
    var api = { step: noop, goTo: noop, center: function () { return -1; }, rectOf: function () { return null; }, destroy: noop, ok: false };
    if (!host || !n) return api;

    var curve = opts.curve === undefined ? 1 : opts.curve;
    var splitAmt = opts.split === undefined ? 1 : opts.split;
    var parallax = opts.parallax === undefined ? 1 : opts.parallax;
    var ratio = opts.ratio || 1.48;
    var accent = opts.accent || "#eae6dd";
    var ink = opts.ink || "rgba(234,230,221,0.6)";
    var mark = opts.mark || "#ff4d00";
    var titleFont = opts.titleFont || "sans-serif";
    var captionFont = opts.captionFont || "monospace";
    var titleWeight = opts.titleWeight || 500;
    var captionWeight = opts.captionWeight || 400;
    var placeholder = opts.placeholder || [19, 19, 16];
    var onOpen = opts.onOpen || noop;
    var onHover = opts.onHover || noop;
    var onCenter = opts.onCenter || noop;
    var reducedPref = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var reduced = reducedPref || !!opts.reduceMotion; // the viewer's own setting can turn the effects off too
    var sizeK = opts.size || 1;                        // viewer's photo-size setting (1 = default)
    // no names / captions / numbers on any item: panels are the photo alone, full height
    var bare = items.every(function (it) { return !it.title && !it.caption && !it.index; });

    /* ---- DOM ---- */
    var pane = document.createElement("div");
    pane.className = "arc-pane";
    var el = document.createElement("canvas");
    el.className = "arc-canvas";
    el.setAttribute("aria-hidden", "true");
    pane.appendChild(el);
    // screen-reader / keyboard path: one real button per photo
    var list = document.createElement("ul");
    list.className = "arc-sr";
    items.forEach(function (it, i) {
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = it.label || (bare ? "View photograph " + (i + 1) + " of " + n
        : "Open photograph " + (i + 1) + " — " + it.title + (it.caption ? ". " + it.caption.replace(/\n/g, ", ") : ""));
      b.addEventListener("focus", function () { goTo(i); });
      b.addEventListener("click", function () { goTo(i); onOpen(i, null); });
      li.appendChild(b);
      list.appendChild(li);
    });
    pane.appendChild(list);
    host.appendChild(pane);

    var gl = el.getContext("webgl2", { premultipliedAlpha: true, antialias: true });
    if (!gl) { pane.remove(); return api; }

    /* ---- program + one finely divided plane shared by every panel ---- */
    var shader = function (type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn("ArcGallery shader:", gl.getShaderInfoLog(s));
      return s;
    };
    var vs = shader(gl.VERTEX_SHADER, VERT);
    var fs = shader(gl.FRAGMENT_SHADER, FRAG);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    var SX = 48, SY = 6;
    var verts = [];
    for (var j = 0; j <= SY; j++) for (var i0 = 0; i0 <= SX; i0++) verts.push(i0 / SX - 0.5, j / SY - 0.5);
    var idx = [];
    for (var jj = 0; jj < SY; jj++)
      for (var ii = 0; ii < SX; ii++) {
        var a = jj * (SX + 1) + ii;
        idx.push(a, a + 1, a + SX + 1, a + 1, a + SX + 2, a + SX + 1);
      }
    var vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    var vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    var u = function (name) { return gl.getUniformLocation(prog, name); };
    var U = {
      view: u("uView"), center: u("uCenter"), size: u("uSize"), bend: u("uBend"), dist: u("uDist"),
      split: u("uSplit"), reveal: u("uReveal"), text: u("uText"), photo: u("uPhoto"), img: u("uImg"),
      radius: u("uRadius"), aspect: u("uPhotoAspect"), par: u("uPar"),
    };

    /* ---- textures: text canvas + photo per panel ---- */
    var disposed = false;
    var textures = items.map(function () { return gl.createTexture(); });
    var photos = items.map(function () {
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([placeholder[0], placeholder[1], placeholder[2], 255]));
      return t;
    });
    var aspects = items.map(function () { return 0; });
    var fullAsked = items.map(function () { return false; });
    var level = items.map(function () { return 0; }); // 1 = thumb on the GPU, 2 = full size
    var pending = [];

    var upload = function (i, img, lvl) {
      lvl = lvl || 1;
      if (disposed || !img.complete || !img.naturalWidth || lvl < level[i]) return;
      level[i] = lvl;
      aspects[i] = img.naturalWidth / img.naturalHeight;
      gl.bindTexture(gl.TEXTURE_2D, photos[i]);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    var load = function (src, i, lvl) {
      var img = new Image();
      img.decoding = "async";
      img.addEventListener("load", function () { if (!disposed) { upload(i, img, lvl); wake(); } }, { once: true });
      img.src = src;
      pending.push(img);
      return img;
    };
    // thumbnails first for every panel; the full-size file is fetched only for panels that actually come on screen
    var thumbs = items.map(function (it, i) { return load(it.image, i, 1); });
    var askFull = function (i) {
      if (fullAsked[i] || !items[i].full || items[i].full === items[i].image) return;
      fullAsked[i] = true;
      load(items[i].full, i, 2);
    };

    var W = 0, H = 0, dpr = 1, gap = 0;
    var size = { w: 0, h: 0, img: 0, top: 0, name: 0, cap: 0, wrap: 0 };

    var paint = function (i) {
      if (disposed) return;
      if (bare) {
        gl.bindTexture(gl.TEXTURE_2D, textures[i]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        return;
      }
      var it = items[i];
      var cw = Math.round(size.w * dpr), ch = Math.round(size.h * dpr);
      if (!cw || !ch) return;
      var c = document.createElement("canvas");
      c.width = cw; c.height = ch;
      var g = c.getContext("2d");
      g.textBaseline = "top";
      var name = size.name * dpr;
      g.font = titleWeight + " " + name + "px " + titleFont;
      g.fillStyle = accent;
      g.fillText(it.title, 0, name * 0.08);
      var fsz = size.cap * dpr;
      if ("letterSpacing" in g) g.letterSpacing = (0.08 * fsz).toFixed(1) + "px";
      if (it.index) {
        g.font = captionWeight + " " + fsz + "px " + captionFont;
        g.fillStyle = mark;
        g.textAlign = "right";
        g.fillText(it.index, cw, name * 0.08 + (name - fsz) * 0.55);
        g.textAlign = "left";
      }
      var top = size.top * dpr, ih = size.img * dpr;
      if (it.caption) {
        g.font = captionWeight + " " + fsz + "px " + captionFont;
        g.fillStyle = ink;
        var y = top + ih + fsz * 1.1;
        var lines = 0;
        it.caption.split("\n").forEach(function (para) {
          var line = "";
          para.split(" ").forEach(function (word) {
            var test = line ? line + " " + word : word;
            if (g.measureText(test).width > size.wrap * dpr && line) {
              if (lines < 3) g.fillText(line, 0, y);
              lines++; line = word; y += fsz * 1.35;
            } else line = test;
          });
          if (line) { if (lines < 3) g.fillText(line, 0, y); lines++; y += fsz * 1.35; }
        });
      }
      gl.bindTexture(gl.TEXTURE_2D, textures[i]);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    var paintAll = function () { for (var i = 0; i < n; i++) paint(i); };

    var layout = function () {
      W = pane.clientWidth;
      H = pane.clientHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      el.width = Math.round(W * dpr);
      el.height = Math.round(H * dpr);
      var phone = W < 640;
      // a tablet held upright gets the phone's large single panel, not a laptop's small row
      var upright = !phone && W < 1024 && H > W;
      var w;
      if (bare) {
        w = phone ? Math.min(W * 0.72, 360) : upright ? Math.min(W * 0.58, 520) : Math.min(W * 0.3, 560, H * 0.6 * ratio);
        w = Math.min(w * sizeK, W * 0.92, H * 0.72 * ratio);
        size = { w: w, h: w / ratio, img: w / ratio, top: 0, name: 0, cap: 0, wrap: 0 };
        gap = phone ? 14 : upright ? 18 : 22;
        paintAll();
        return;
      }
      w = (phone ? Math.min(W * 0.78, 380)
        : upright ? Math.min(W * 0.62, 540)
        : Math.min(W * 0.34, 580, (H * 0.6) / (0.044 * 1.6 + 1 / ratio + 0.026 * 5.15))) * sizeK;
      var name = Math.max(w * 0.044, 15);
      var cap = Math.max(w * 0.026, 10.5);
      var wrap = w * 0.94;
      var top = name * 1.6;
      var img = w / ratio;
      size = { w: w, h: top + img + cap * (1.1 + 1.35 * 3), img: img, top: top, name: name, cap: cap, wrap: wrap };
      gap = phone ? 14 : upright ? 18 : 22;
      paintAll();
    };

    /* ---- motion state ---- */
    var raf = 0, then = performance.now(), started = false, running = false, visible = true;
    var pos = { x: 0, v: 0 };   // where the strip is, in panels, on a soft spring
    var bend = { x: 0, v: 0 };
    var drag = { off: 0, vel: 0, down: false, x: 0, t: 0, v: 0, moved: 0, id: -1 };
    var born = Infinity;
    var ptr = { tx: 0, ty: 0, inside: false };
    var hovered = -1, lastHover = -2, lastCenter = -1;
    var hits = [];
    var cyOf = function () { return bare ? 0 : H * 0.075; };

    var frame = function () {
      var now = performance.now();
      var dt = Math.min(0.05, (now - then) / 1000);
      then = now;

      var stepPx = size.w + gap;
      if (!drag.down) {
        drag.off += drag.vel * dt;
        drag.vel *= Math.exp(-dt * 2.2);
      }
      var goal = drag.off;
      if (!started) { pos.x = goal; started = true; }
      var sub = Math.max(1, Math.ceil(dt / 0.008));
      for (var q = 0; q < sub; q++) {
        var h = dt / sub;
        pos.v += (34 * (goal - pos.x) - 2 * Math.sqrt(34) * 0.95 * pos.v) * h;
        pos.x += pos.v * h;
        var target = reduced ? 0 : Math.min(1.4, Math.abs(pos.v) * 0.55) * curve;
        bend.v += (28 * (target - bend.x) - 2 * Math.sqrt(28) * 0.8 * bend.v) * h;
        bend.x += bend.v * h;
      }
      var spl = reduced ? 0 : clamp(pos.v * 0.0022, -0.008, 0.008) * splitAmt;

      gl.viewport(0, 0, el.width, el.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.uniform2f(U.view, W, H);
      gl.uniform2f(U.size, size.w, size.h);
      gl.uniform1f(U.bend, bend.x);
      gl.uniform1f(U.dist, Math.max(900, W * 1.1));
      gl.uniform1f(U.split, spl);
      gl.uniform1i(U.text, 0);
      gl.uniform1i(U.photo, 1);
      gl.uniform4f(U.img, 0, size.top, size.w, size.img);
      gl.uniform1f(U.radius, 6);
      var cy = cyOf();
      hovered = -1;
      hits.length = 0;
      var since = reduced ? 99 : (performance.now() - born) / 1000;
      var base = Math.floor(pos.x);
      var reach = Math.ceil((W / 2 + size.w) / stepPx) + 1;
      for (var k = base - reach; k <= base + reach; k++) {
        var i = ((k % n) + n) % n;
        var x = (k - pos.x) * stepPx;
        if (Math.abs(x) > W / 2 + size.w) continue;
        // panels reveal one after another left → right, each wiping up from the bottom as it rises
        var t = clamp((since - 0.15 - ((x + W / 2) / W) * 0.45) / 1.1);
        var rv = 1 - Math.pow(1 - t, 3);
        if (rv <= 0) continue;
        if (since > 1.6 && Math.abs(x) < W / 2 + size.w * 0.5) askFull(i);
        gl.uniform1f(U.reveal, rv);
        gl.uniform1f(U.par, reduced ? 0 : clamp(x / (W * 0.5), -1.4, 1.4) * parallax);
        gl.uniform1f(U.aspect, aspects[i] || ratio);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, photos[i]);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, textures[i]);
        gl.uniform2f(U.center, x, cy);
        hits.push({ x: x, i: i });
        gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
        var ptop = cy - size.h / 2 + size.top;
        if (ptr.inside && !drag.down && Math.abs(ptr.tx - x) < size.w / 2 && ptr.ty > ptop && ptr.ty < ptop + size.img) hovered = i;
      }

      if (hovered !== lastHover) { lastHover = hovered; el.style.cursor = hovered >= 0 ? "pointer" : ""; onHover(hovered, ptr.inside); }
      var c = ((Math.round(pos.x) % n) + n) % n;
      if (c !== lastCenter) { lastCenter = c; onCenter(c); }

      // rest once the reveal is done and the strip and swell have settled; wheel / pointer / resize wake it
      var moving = (isFinite(since) && since < 2) || Math.abs(goal - pos.x) > 1e-4 || Math.abs(pos.v) > 1e-3 ||
        bend.x > 1e-3 || Math.abs(bend.v) > 1e-3 || drag.down || Math.abs(drag.vel) > 1e-3;
      if (visible && moving && !disposed) raf = requestAnimationFrame(frame);
      else running = false;
    };

    var wake = function () {
      if (running || !visible || disposed) return;
      running = true;
      then = performance.now();
      raf = requestAnimationFrame(frame);
    };

    var io = new IntersectionObserver(function (e) { visible = e[0].isIntersecting; wake(); }, { rootMargin: "100px" });
    io.observe(pane);

    layout();
    // the reveal starts once the type and the first screenful of pictures are ready (capped, so it can't hang)
    var firstFew = thumbs.slice(0, Math.min(n, 6)).concat(thumbs.slice(Math.max(6, n - 3)));
    var fontsReady = document.fonts && document.fonts.load
      ? Promise.all([
          document.fonts.load(titleWeight + " 20px " + titleFont),
          document.fonts.load(captionWeight + " 12px " + captionFont),
        ]).catch(function () {})
      : Promise.resolve();
    var go = false;
    var start = function () {
      if (go || disposed) return;
      go = true;
      paintAll();
      thumbs.forEach(function (img, i) { upload(i, img); });
      born = performance.now();
      wake();
    };
    Promise.all([fontsReady].concat(firstFew.map(function (img) {
      return img.decode ? img.decode().catch(function () {}) : Promise.resolve();
    }))).then(start);
    var startCap = setTimeout(start, 1400); // wall-clock failsafe

    var timer = 0;
    var ro = new ResizeObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(function () { layout(); wake(); }, 80);
    });
    ro.observe(pane);
    wake();

    /* ---- input ---- */
    var local = function (e) {
      var b = pane.getBoundingClientRect();
      return { x: e.clientX - b.left - b.width / 2, y: e.clientY - b.top - b.height / 2 };
    };
    var onMove = function (e) {
      if (e.pointerType === "touch") return;
      var p = local(e);
      ptr.tx = p.x; ptr.ty = p.y; ptr.inside = true;
      wake();
    };
    var onLeave = function () { ptr.inside = false; lastHover = -2; wake(); }; // re-entry re-announces hover
    var onDown = function (e) {
      if (e.button !== 0) return;
      drag.down = true; drag.id = e.pointerId; drag.x = e.clientX; drag.t = performance.now();
      drag.v = 0; drag.vel = 0; drag.moved = 0;
      wake();
    };
    var onDrag = function (e) {
      if (!drag.down || e.pointerId !== drag.id) return;
      var now = performance.now();
      var dx = e.clientX - drag.x;
      drag.moved += Math.abs(dx);
      if (drag.moved > 6 && !pane.hasPointerCapture(e.pointerId)) { try { pane.setPointerCapture(e.pointerId); } catch (err) {} }
      var step = Math.max(1, size.w + gap);
      drag.off -= dx / step;
      var v = -dx / step / Math.max(0.008, (now - drag.t) / 1000);
      drag.v += (v - drag.v) * 0.35;
      drag.x = e.clientX; drag.t = now;
    };
    var onUp = function (e) {
      if (!drag.down || e.pointerId !== drag.id) return;
      drag.down = false;
      drag.vel = reduced ? 0 : clamp(drag.v, -6, 6);
      wake();
    };
    var hitAt = function (p) {
      var top = cyOf() - size.h / 2 + size.top;
      for (var h = 0; h < hits.length; h++) {
        if (Math.abs(p.x - hits[h].x) < size.w / 2 && p.y > top && p.y < top + size.img) return hits[h].i;
      }
      return -1;
    };
    // a click opens the panel under the cursor; a tap (no hover on touch) opens the picture it landed on
    var onClick = function (e) {
      if (drag.moved > 6) return;
      var at = hovered >= 0 ? hovered : hitAt(local(e));
      if (at >= 0) onOpen(at, rectOf(at));
    };
    var onWheel = function (e) {
      e.preventDefault();
      var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? H : 1;
      var d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
      drag.vel = 0;
      drag.off += (d / Math.max(1, size.w + gap)) * 0.9;
      wake();
    };
    pane.addEventListener("wheel", onWheel, { passive: false });
    pane.addEventListener("pointermove", onMove);
    pane.addEventListener("pointerleave", onLeave);
    pane.addEventListener("pointerdown", onDown);
    pane.addEventListener("pointermove", onDrag);
    pane.addEventListener("pointerup", onUp);
    pane.addEventListener("pointercancel", onUp);
    pane.addEventListener("click", onClick);

    /* ---- public ---- */
    function goTo(i) {
      // nearest loop position that shows panel i in the middle
      var k = Math.round(drag.off);
      var cur = ((k % n) + n) % n;
      var d = i - cur;
      if (d > n / 2) d -= n;
      if (d < -n / 2) d += n;
      drag.vel = 0;
      drag.off = k + d;
      wake();
    }
    function rectOf(i) {
      var b = pane.getBoundingClientRect();
      var best = null;
      for (var h = 0; h < hits.length; h++) {
        if (hits[h].i !== i) continue;
        if (!best || Math.abs(hits[h].x) < Math.abs(best.x)) best = hits[h];
      }
      if (!best) return null;
      return {
        left: b.left + b.width / 2 + best.x - size.w / 2,
        top: b.top + b.height / 2 + cyOf() - size.h / 2 + size.top,
        width: size.w,
        height: size.img,
        src: (thumbs[i] && thumbs[i].currentSrc) || items[i].image,
        ratio: aspects[i] || ratio,
        // how the canvas crops the photo right now, so a flight out of the strip starts from the same picture
        zoom: 1.22,
        shift: (function () {
          var par = reduced ? 0 : clamp(best.x / (W * 0.5), -1.4, 1.4) * parallax;
          var frameA = size.w / size.img, photoA = aspects[i] || ratio;
          var fcx = frameA > photoA ? 1 : frameA / photoA; // share of the photo's width a plain cover shows
          var s = par * (1 - fcx / 1.22) * 0.5;
          return -s * 1.22 * size.w / fcx;
        })(),
      };
    }
    // live settings (the FLOW settings panel)
    api.set = function (o) {
      if (!o) return;
      if (o.curve !== undefined) curve = o.curve;
      if (o.split !== undefined) splitAmt = o.split;
      if (o.parallax !== undefined) parallax = o.parallax;
      if (o.reduceMotion !== undefined) {
        reduced = reducedPref || !!o.reduceMotion;
        if (reduced) { drag.vel = 0; bend.x = 0; bend.v = 0; }
      }
      var relayout = false;
      if (o.ratio !== undefined && o.ratio !== ratio) { ratio = o.ratio; relayout = true; }
      if (o.size !== undefined && o.size !== sizeK) { sizeK = o.size; relayout = true; }
      if (relayout) layout();
      wake();
    };
    api.ok = true;
    api.step = function (dir) { goTo(((Math.round(drag.off) + dir) % n + n) % n); };
    api.goTo = goTo;
    api.center = function () { return lastCenter; };
    api.rectOf = rectOf;
    api.pane = pane;
    api.destroy = function () {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      clearTimeout(startCap);
      io.disconnect();
      ro.disconnect();
      pending.forEach(function (img) { img.src = ""; });
      pane.removeEventListener("wheel", onWheel);
      pane.removeEventListener("pointermove", onMove);
      pane.removeEventListener("pointerleave", onLeave);
      pane.removeEventListener("pointerdown", onDown);
      pane.removeEventListener("pointermove", onDrag);
      pane.removeEventListener("pointerup", onUp);
      pane.removeEventListener("pointercancel", onUp);
      pane.removeEventListener("click", onClick);
      textures.forEach(function (t) { gl.deleteTexture(t); });
      photos.forEach(function (t) { gl.deleteTexture(t); });
      gl.deleteBuffer(vbo);
      gl.deleteBuffer(ibo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      // each mount makes a fresh canvas, so give this context back instead of waiting for GC
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      pane.remove();
    };
    return api;
  }

  window.ArcGallery = ArcGallery;
})();
