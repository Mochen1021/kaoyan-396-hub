/**
 * 396 经综数学复习台 · 第四节：iPad Apple Pencil 原生级防误触手写草稿与题面勾画系统
 * 核心保证：
 * - 严格监听 Pointer Events (`pointerdown` / `pointermove` / `pointerup`)
 * - 默认仅当 `e.pointerType === 'pen'`（Apple Pencil）时触发绘制
 * - 当 `e.pointerType === 'touch'`（手指/掌托）时直接忽略绘制并放行浏览器默认滚动/点击/缩放行为
 * - 采用二次贝塞尔曲线平滑插值 + `e.pressure` 动态笔锋压感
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

    // 独立保存两个画布的矢量笔画栈，支持丝滑撤销/重做与按笔画擦除
    this.strokes = {
      scratch: [],
      overlay: []
    };
    this.redoStack = {
      scratch: [],
      overlay: []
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
    this.resizeAll();
    window.addEventListener("resize", () => this.resizeAll());
  }

  _shouldAcceptPointer(e) {
    // 严格防误触：Apple Pencil 恒为 'pen'
    if (e.pointerType === "pen") return true;
    // 若开启了电脑端鼠标测试开关，则允许 'mouse'
    if (this.allowMouseTest && e.pointerType === "mouse" && e.buttons === 1) return true;
    // 'touch'（手指与手掌掌托）一律忽略绘制，放行滚动与点击！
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
      this._redrawCanvas(key);
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!this.activeDrawing || this.activeDrawing.pointerId !== e.pointerId || this.activeDrawing.key !== key) {
        return;
      }
      if (!this._shouldAcceptPointer(e)) return;

      e.preventDefault();
      // 支持高刷新率 getCoalescedEvents (Apple Pencil 120Hz/240Hz 采样)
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
        if (dist >= 1.2) {
          stroke.points.push(pt);
        }
      }
      this._redrawCanvas(key);
    });

    const endHandler = (e) => {
      if (this.activeDrawing && this.activeDrawing.pointerId === e.pointerId && this.activeDrawing.key === key) {
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {}
        this.activeDrawing = null;
        this._redrawCanvas(key);
      }
    };

    canvas.addEventListener("pointerup", endHandler);
    canvas.addEventListener("pointercancel", endHandler);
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

      // 二次贝塞尔曲线平滑插值 + 压感动态线宽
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

  resizeAll() {
    const dpr = window.devicePixelRatio || 1;
    if (this.scratchCanvas && this.scrollWrap) {
      const w = Math.max(300, this.scrollWrap.clientWidth || 460);
      const h = this.scratchHeight;
      this.scratchCanvas.style.width = `${w}px`;
      this.scratchCanvas.style.height = `${h}px`;
      this.scratchCanvas.width = Math.floor(w * dpr);
      this.scratchCanvas.height = Math.floor(h * dpr);
      this._redrawCanvas("scratch");
    }

    if (this.overlayCanvas) {
      const parent = this.overlayCanvas.parentElement;
      if (parent) {
        const w = Math.max(240, parent.clientWidth || 500);
        const h = Math.max(100, parent.clientHeight || 220);
        this.overlayCanvas.width = Math.floor(w * dpr);
        this.overlayCanvas.height = Math.floor(h * dpr);
        this._redrawCanvas("overlay");
      }
    }
  }

  expandScratchpadHeight(delta = 420) {
    this.scratchHeight += delta;
    this.resizeAll();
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
    // 优先撤销最近有笔迹的画布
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

  /**
   * 方案 B：切下一题或点清屏时自动清空草稿与题面勾画
   */
  clearAll() {
    this.strokes.scratch = [];
    this.strokes.overlay = [];
    this.redoStack.scratch = [];
    this.redoStack.overlay = [];
    this.scratchHeight = 760;
    this.resizeAll();
  }

  hasAnyInk() {
    return this.strokes.scratch.length > 0 || this.strokes.overlay.length > 0;
  }

  /**
   * 将当前手写草稿（含题面勾画）导出为轻量化 WebP DataURL (quality=0.8)
   */
  exportAsWebpDataUrl(questionMetaText = "") {
    const outCanvas = document.createElement("canvas");
    const w = 960;
    const h = Math.max(640, this.scratchHeight);
    outCanvas.width = w;
    outCanvas.height = h;
    const ctx = outCanvas.getContext("2d");

    // 温润学术纸感底色
    ctx.fillStyle = "#FCFBF9";
    ctx.fillRect(0, 0, w, h);

    // 顶部题号水印条
    ctx.fillStyle = "#2B4C7E";
    ctx.font = "bold 18px Inter, sans-serif";
    ctx.fillText(`396 经综数学手写演算草稿 · ${questionMetaText} · ${new Date().toLocaleString("zh-CN")}`, 24, 34);

    ctx.strokeStyle = "#E4E1D8";
    ctx.beginPath();
    ctx.moveTo(24, 48);
    ctx.lineTo(w - 24, 48);
    ctx.stroke();

    // 绘制草稿画布内容
    if (this.scratchCanvas && this.strokes.scratch.length > 0) {
      ctx.drawImage(this.scratchCanvas, 0, 56, w, h - 60);
    } else if (this.overlayCanvas && this.strokes.overlay.length > 0) {
      ctx.drawImage(this.overlayCanvas, 0, 56, w, Math.min(h - 60, 480));
    }

    return outCanvas.toDataURL("image/webp", 0.8);
  }
}
