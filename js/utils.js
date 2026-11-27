/**
 * 396 经综数学复习台 · 核心工具、密码哈希、KaTeX 容错渲染与 IndexedDB 离线引擎
 */

// 1. 加盐 SHA-256 密码门禁（仅存加盐 SHA-256 哈希，绝不存明文密码）
export const AUTH_SALT = "kaoyan396_argon_v1.7_salt::";
export const DEFAULT_PWD_HASH = "fa425055b2179a4a9d1c6547a8605fd8c4bc09a635af969ad7441df7d72d8edf";

export async function sha256Salted(plainPwd) {
  const raw = AUTH_SALT + String(plainPwd).trim();
  if (window.crypto && window.crypto.subtle) {
    const buf = new TextEncoder().encode(raw);
    const digest = await window.crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // 极简纯 JS 后备 (针对非 HTTPS 局域网 IP 访问环境)
  let h1 = 0xdeadbeef ^ raw.length;
  let h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0, ch; i < raw.length; i++) {
    ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

// 2. HTML 转义与轻量 Markdown + KaTeX 数学公式容错渲染引擎
export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * 将包含 $...$、$$...$$、\begin{aligned}...\end{aligned} 及常用 Markdown 的文本安全渲染为 HTML
 * 任何单条公式语法瑕疵均优雅降级显示源码，绝不白屏崩溃
 */
export function renderMathAndMarkdown(rawText) {
  if (rawText === null || rawText === undefined) return "";
  let text = String(rawText).trim();
  if (!text) return "";

  const mathTokens = [];
  const pushMath = (tex, displayMode) => {
    const id = `@@MATH_TOKEN_${mathTokens.length}@@`;
    mathTokens.push({ id, tex, displayMode });
    return id;
  };

  // A. 提取 $$ ... $$ 块级公式
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => pushMath(tex, true));

  // B. 提取 \[ ... \] 块级公式
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => pushMath(tex, true));

  // C. 提取独立裸露的 \begin{aligned|pmatrix|vmatrix|cases|array|matrix} ... \end{...}
  text = text.replace(
    /\\begin\{(aligned|align\*?|pmatrix|vmatrix|bmatrix|Bmatrix|cases|array|matrix)\}([\s\S]+?)\\end\{\1\}/g,
    (full) => pushMath(full, true)
  );

  // D. 提取 \( ... \) 行内公式
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => pushMath(tex, false));

  // E. 提取 $ ... $ 行内公式 (允许跨度但避免误伤普通货币)
  text = text.replace(/\$([^\$\n]+?)\$/g, (_, tex) => pushMath(tex, false));

  // F. 转义剩余普通文本并做轻量 Markdown 排版
  let safe = escapeHtml(text);
  // 粗体 **...**
  safe = safe.replace(/\*\*([^\*]+?)\*\*/g, "<strong>$1</strong>");
  // 行内代码 `...`
  safe = safe.replace(/`([^`]+?)`/g, "<code>$1</code>");
  // 标题 ### / ####
  safe = safe.replace(/^####\s+(.+)$/gm, "<h5>$1</h5>");
  safe = safe.replace(/^###\s+(.+)$/gm, "<h4>$1</h4>");
  // 换行
  safe = safe.replace(/\n/g, "<br/>");

  // G. 还原并调用 KaTeX 渲染所有数学 Token
  const hasKatex = typeof window.katex !== "undefined";
  for (const item of mathTokens) {
    let rendered = "";
    const cleanTex = item.tex.trim();
    if (hasKatex) {
      try {
        rendered = window.katex.renderToString(cleanTex, {
          displayMode: item.displayMode,
          throwOnError: false,
          strict: false,
          trust: true,
          macros: {
            "\\dd": "\\,\\mathrm{d}",
            "\\e": "\\mathrm{e}",
            "\\R": "\\mathbb{R}",
            "\\N": "\\mathbb{N}",
            "\\Z": "\\mathbb{Z}",
            "\\arccot": "\\operatorname{arccot}",
            "\\arcsinh": "\\operatorname{arcsinh}",
            "\\tr": "\\operatorname{tr}",
            "\\rank": "\\operatorname{rank}",
            "\\Cov": "\\operatorname{Cov}",
            "\\Var": "\\operatorname{Var}"
          }
        });
      } catch (err) {
        rendered = `<code class="katex-error-fallback" title="${escapeHtml(err.message)}">${escapeHtml(cleanTex)}</code>`;
      }
    } else {
      rendered = `<code class="katex-error-fallback">${escapeHtml(cleanTex)}</code>`;
    }
    safe = safe.replace(item.id, () => rendered);
  }

  return safe;
}

// 3. IndexedDB 离线缓存引擎（缓存书目包、公式包与按需加载的单页 WebP Base64/Blob）
const IDB_NAME = "Kaoyan396ReviewHubDB";
const IDB_VERSION = 1;

function openIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("bundles")) {
        db.createObjectStore("bundles", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("images")) {
        db.createObjectStore("images", { keyPath: "path" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet(storeName, key) {
  try {
    const db = await openIDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbPut(storeName, value) {
  try {
    const db = await openIDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const req = tx.objectStore(storeName).put(value);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return false;
  }
}

export async function idbClearAll() {
  try {
    const db = await openIDB();
    await Promise.all(
      ["bundles", "images"].map(
        (s) =>
          new Promise((res) => {
            const tx = db.transaction(s, "readwrite");
            tx.objectStore(s).clear().onsuccess = () => res(true);
          })
      )
    );
    return true;
  } catch {
    return false;
  }
}

// 4. 轻量 Toast 通知
export function showToast(msg, duration = 2600) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, duration);
}

// 5. UTF-8 安全 Base64 编解码（用于 GitHub Contents API）
export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUtf8(b64) {
  const clean = String(b64).replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function todayDateKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
