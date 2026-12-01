/**
 * 396 经综数学复习台 · 第四节：iPad Apple Pencil 原生级防误触手写草稿与题面勾画系统 (P0 深度优化版)
 * 核心保证：
 * 1. Safari `stylus` 精准拦截：在 touchstart/touchmove ({ passive: false }) 中遍历 e.touches，
 *    只要存在 t.touchType === 'stylus' 立即 e.preventDefault() 锁死滚屏/选字/放大镜；
 *    纯手指 direct 触摸不拦截，正常放行滚动与点击。
 * 2. 严格区分 Apple Pencil 与手指：仅当 e.pointerType === 'pen'（或开启鼠标测试模式）时绘制。
 * 3. 防地址栏伸缩断触：仅当容器宽度真正变化且当前 !this.activeDrawing 时才重设画布尺寸。
 * 4. 120Hz 增量绘制：pointermove 期间仅增量绘制最新一段二次贝塞尔曲线，零卡顿、零丢点。
 */

export class ApplePencilCanvasController {
  constructor({ scratchCanvas, overlayCanvas, scrollWrap }) {
    this.scratchCanvas = scratchCanvas;
    this.overlayCanvas = overlayCanvas;
    this.scrollWrap = scrollWrap;

    this.color = "#1E293B";
    this.baseWidth = 3.0;
    this.isEraser = false;
    this.allowMouseTest = false;
    this.overlayEnabled = true;

    this.scratchHeight = 760;

    this.strokes = {
      scratch: [],
      overlay: []
    };
    this.redoStack = {
      scratch: [],
      overlay: []
    };

    this.lastDims = {
      scratchW: 0,
      scratchH: 0,
      overlayW: 0,
      overlayH: 0
    };

    this.activeDrawing = null;
    this._initCanvases();
  }

  _initCanvases() {
    if (this.scratchCanvas) {
      this._setupSingleCanvas(this.scratchCanvas, "scratch");
    }
    if (this.overlayCanvas) {
      this._setupSingleCanvas(this.overlayCanvas, "overlay");
    }
    this.resizeAll(true);
    window.addEventListener("resize", () => {
      // 防止 iPad Safari 地址栏伸缩或正在书写时打断笔画
      if (this.activeDrawing) return;
      this.resizeAll(false);
    });
  }

  _shouldAcceptPointer(e) {
    if (e.pointerType === "pen") return true;
    if (this.allowMouseTest && e.pointerType === "mouse" && e.buttons === 1) return true;
    return false;
  }

  _hasStylusTouch(e) {
    if (!e.touches) return false;
    for (let i = 0; i < e.touches.length; i++) {
      if (e.touches[i].touchType === "stylus") {
        return true;
      }
    }
    return false;
  }

  _setupSingleCanvas(canvas, key) {
    const getPos = (e) => {
      const rect = canvas.getBoundingClientRect();
      const pressure = e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.55;
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        p: pressure
      };
    };

    // 1. iPadOS Safari 专属防误翻页/断触拦截：仅锁死 stylus 笔触，纯 direct 手指完全放行
    const stylusTouchGuard = (e) => {
      if (key === "overlay" && !this.overlayEnabled) return;
      if (this._hasStylusTouch(e)) {
        e.preventDefault();
      }
    };
    canvas.addEventListener("touchstart", stylusTouchGuard, { passive: false });
    canvas.addEventListener("touchmove", stylusTouchGuard, { passive: false });

    // 2. Pointer Events 120Hz 高频增量绘制
    canvas.addEventListener("pointerdown", (e) => {
      if (!this._shouldAcceptPointer(e)) return;
      if (key === "overlay" && !this.overlayEnabled) return;

      e.preventDefault();
      e.stopPropagation();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {}

      const pt = getPos(e);
      if (this.isEraser) {
        this._eraseAtPoint(key, pt.x, pt.y);
        this.activeDrawing = { key, pointerId: e.pointerId, mode: "erase" };
        return;
      }

      const newStroke = {
        color: this.color,
        width: this.baseWidth,
        points: [pt]
      };
      this.strokes[key].push(newStroke);
      this.redoStack[key] = [];
      this.activeDrawing = { key, pointerId: e.pointerId, mode: "draw", stroke: newStroke };
      this._drawSingleDot(key, newStroke, pt);
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!this.activeDrawing || this.activeDrawing.pointerId !== e.pointerId || this.activeDrawing.key !== key) {
        return;
      }
      if (!this._shouldAcceptPointer(e)) return;

      e.preventDefault();
      const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
      const list = events.length > 0 ? events : [e];

      if (this.activeDrawing.mode === "erase") {
        for (const ev of list) {
          const pt = getPos(ev);
          this._eraseAtPoint(key, pt.x, pt.y);
        }
        return;
      }

      const stroke = this.activeDrawing.stroke;
      for (const ev of list) {
        const pt = getPos(ev);
        const last = stroke.points[stroke.points.length - 1];
        const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
        if (dist >= 1.1) {
          stroke.points.push(pt);
          // 增量绘制最新一段二次贝塞尔曲线（不再每帧全量清屏重绘）
          this._drawIncrementalSegment(key, stroke);
        }
      }
    });

    const endHandler = (e) => {
      if (this.activeDrawing && this.activeDrawing.pointerId === e.pointerId && this.activeDrawing.key === key) {
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {}
        this.activeDrawing = null;
      }
    };

    canvas.addEventListener("pointerup", endHandler);
    canvas.addEventListener("pointercancel", endHandler);
  }

  _drawSingleDot(key, stroke, pt) {
    const canvas = key === "scratch" ? this.scratchCanvas : this.overlayCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = stroke.color;
    const r = (stroke.width * (0.65 + pt.p * 0.7)) / 2;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, Math.max(1, r), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawIncrementalSegment(key, stroke) {
    const canvas = key === "scratch" ? this.scratchCanvas : this.overlayCanvas;
    if (!canvas) return;
    const pts = stroke.points;
    const n = pts.length;
    if (n < 2) return;

    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const i = n - 1;
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;
    const prevMidX = i === 1 ? p0.x : (pts[i - 2].x + p0.x) / 2;
    const prevMidY = i === 1 ? p0.y : (pts[i - 2].y + p0.y) / 2;
    const avgPressure = (p0.p + p1.p) / 2;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = stroke.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1.1, stroke.width * (0.65 + avgPressure * 0.75));
    ctx.beginPath();
    ctx.moveTo(prevMidX, prevMidY);
    ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
    ctx.stroke();
    ctx.restore();
  }

  _eraseAtPoint(key, x, y) {
    const threshold = 18;
    const beforeLen = this.strokes[key].length;
    this.strokes[key] = this.strokes[key].filter((st) => {
      return !st.points.some((p) => Math.hypot(p.x - x, p.y - y) <= threshold);
    });
    if (this.strokes[key].length !== beforeLen) {
      this._redrawCanvas(key);
    }
  }

  _redrawCanvas(key) {
    const canvas = key === "scratch" ? this.scratchCanvas : this.overlayCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);

    for (const stroke of this.strokes[key]) {
      const pts = stroke.points;
      if (!pts || pts.length === 0) continue;

      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (pts.length === 1) {
        const r = (stroke.width * (0.65 + pts[0].p * 0.7)) / 2;
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, Math.max(1, r), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const midX = (p0.x + p1.x) / 2;
        const midY = (p0.y + p1.y) / 2;
        const prevMidX = i === 1 ? p0.x : (pts[i - 2].x + p0.x) / 2;
        const prevMidY = i === 1 ? p0.y : (pts[i - 2].y + p0.y) / 2;

        const avgPressure = (p0.p + p1.p) / 2;
        ctx.lineWidth = Math.max(1.1, stroke.width * (0.65 + avgPressure * 0.75));
        ctx.beginPath();
        ctx.moveTo(prevMidX, prevMidY);
        ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  resizeAll(force = false) {
    if (this.activeDrawing) return;
    const dpr = window.devicePixelRatio || 1;

    if (this.scratchCanvas && this.scrollWrap) {
      const w = Math.max(300, this.scrollWrap.clientWidth || 460);
      const h = this.scratchHeight;
      const widthChanged = Math.abs(w - this.lastDims.scratchW) >= 2;
      const heightChanged = Math.abs(h - this.lastDims.scratchH) >= 2;
      if (force || widthChanged || heightChanged) {
        this.lastDims.scratchW = w;
        this.lastDims.scratchH = h;
        this.scratchCanvas.style.width = `${w}px`;
        this.scratchCanvas.style.height = `${h}px`;
        this.scratchCanvas.width = Math.floor(w * dpr);
        this.scratchCanvas.height = Math.floor(h * dpr);
        this._redrawCanvas("scratch");
      }
    }

    if (this.overlayCanvas) {
      const parent = this.overlayCanvas.parentElement;
      if (parent) {
        const w = Math.max(240, parent.clientWidth || 500);
        const h = Math.max(100, parent.clientHeight || 220);
        const widthChanged = Math.abs(w - this.lastDims.overlayW) >= 2;
        const heightChanged = Math.abs(h - this.lastDims.overlayH) >= 8;
        if (force || widthChanged || heightChanged) {
          this.lastDims.overlayW = w;
          this.lastDims.overlayH = h;
          this.overlayCanvas.width = Math.floor(w * dpr);
          this.overlayCanvas.height = Math.floor(h * dpr);
          this._redrawCanvas("overlay");
        }
      }
    }
  }

  expandScratchpadHeight(delta = 420) {
    this.scratchHeight += delta;
    this.resizeAll(true);
  }

  setColor(color) {
    this.color = color;
    this.isEraser = false;
  }

  setWidth(w) {
    this.baseWidth = Number(w) || 3.0;
  }

  setEraser(active) {
    this.isEraser = Boolean(active);
  }

  setAllowMouseTest(allow) {
    this.allowMouseTest = Boolean(allow);
  }

  setOverlayEnabled(enabled) {
    this.overlayEnabled = Boolean(enabled);
    if (this.overlayCanvas) {
      this.overlayCanvas.classList.toggle("disabled", !this.overlayEnabled);
    }
  }

  undo() {
    const target = this.strokes.scratch.length >= this.strokes.overlay.length ? "scratch" : "overlay";
    if (this.strokes[target].length > 0) {
      this.redoStack[target].push(this.strokes[target].pop());
      this._redrawCanvas(target);
    }
  }

  redo() {
    const target = this.redoStack.scratch.length > 0 ? "scratch" : "overlay";
    if (this.redoStack[target].length > 0) {
      this.strokes[target].push(this.redoStack[target].pop());
      this._redrawCanvas(target);
    }
  }

  clearAll() {
    this.strokes.scratch = [];
    this.strokes.overlay = [];
    this.redoStack.scratch = [];
    this.redoStack.overlay = [];
    this.scratchHeight = 760;
    this.resizeAll(true);
  }

  hasAnyInk() {
    return this.strokes.scratch.length > 0 || this.strokes.overlay.length > 0;
  }

  exportAsWebpDataUrl(questionMetaText = "") {
    const outCanvas = document.createElement("canvas");
    const w = 960;
    const h = Math.max(640, this.scratchHeight);
    outCanvas.width = w;
    outCanvas.height = h;
    const ctx = outCanvas.getContext("2d");

    ctx.fillStyle = "#FCFBF9";
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = "#2B4C7E";
    ctx.font = "bold 18px Inter, sans-serif";
    ctx.fillText(`396 经综数学手写演算草稿 · ${questionMetaText} · ${new Date().toLocaleString("zh-CN")}`, 24, 34);

    ctx.strokeStyle = "#E4E1D8";
    ctx.beginPath();
    ctx.moveTo(24, 48);
    ctx.lineTo(w - 24, 48);
    ctx.stroke();

    if (this.scratchCanvas && this.strokes.scratch.length > 0) {
      ctx.drawImage(this.scratchCanvas, 0, 56, w, h - 60);
    } else if (this.overlayCanvas && this.strokes.overlay.length > 0) {
      ctx.drawImage(this.overlayCanvas, 0, 56, w, Math.min(h - 60, 480));
    }

    return outCanvas.toDataURL("image/webp", 0.8);
  }
}
