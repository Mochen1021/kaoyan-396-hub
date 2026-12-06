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

// 2. HTML 转义与 KaTeX 数学公式渲染引擎
export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const KATEX_MACROS = {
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
};

/**
 * 规范化偶发的双重转义反斜杠与 KaTeX 不支持的特殊写法：
 * - 修复 `\\frac`、`\\cos`、`\\circ`、`\\_` 等双重转义
 * - 修复 `\text{[___]}` 与 `\text{\_\_\_}` 在 KaTeX `\text{}` 内遇到未转义下划线报错的问题
 * - 修复 `\reflectbox{$\ddots$}` 在 KaTeX 中报错的问题
 */
function normalizeEscapedLatex(tex) {
  let s = String(tex ?? "").trim();
  if (!s) return "";

  // 1. 修复双重转义的常见 LaTeX 命令（保留矩阵换行 \\）
  s = s.replace(
    /\\\\(frac|dfa?c|int|sum|prod|lim|sqrt|text|mathrm|mathbf|mathbb|mathcal|operatorname|begin|end|left|right|partial|infty|alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|varphi|Phi|omega|Delta|Sigma|Omega|implies|iff|leftrightarrow|Rightarrow|Leftarrow|to|mapsto|cdot|times|div|pm|mp|leqslant|geqslant|leq|geq|le|ge|neq|ne|approx|equiv|sim|propto|in|notin|subset|subseteq|cup|cap|emptyset|forall|exists|nabla|ln|log|exp|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|arccot|quad|qquad|overline|bar|hat|tilde|vec|dots|cdots|ldots|vdots|ddots|circ|mid)\b/g,
    "\\$1"
  );
  s = s.replace(/\\\\([\{\}_])/g, "\\$1");

  // 2. 修复 \reflectbox{$\ddots$} -> \iddots / \ddots
  s = s.replace(/\\reflectbox\s*\{\s*\$?\\ddots\$?\s*\}/g, "\\ddots");

  // 3. 修复 \text{...} 内部包含裸下划线 _ 或 \\_ 导致 KaTeX ParseError 的问题（如挖空题 \text{[___]} 或 \text{\_\_\_}）
  s = s.replace(/\\text\s*\{([^{}]*)\}/g, (full, inner) => {
    if (inner.includes("_")) {
      const safeInner = inner.replace(/\\*_/g, "\\_");
      return `\\text{${safeInner}}`;
    }
    return full;
  });

  return s;
}

// KaTeX 渲染结果内存缓存（避免重复调用 katex.renderToString 造成主线程卡顿）
const KATEX_CACHE = new Map();
const KATEX_CACHE_MAX = 8000;

/**
 * 调用 KaTeX 渲染纯 LaTeX 字符串，内置内存缓存与容错自适应
 */
function katexRenderSafe(rawTex, displayMode = false) {
  const cleanTex = normalizeEscapedLatex(rawTex);
  if (!cleanTex) return "";
  const cacheKey = `${displayMode ? 1 : 0}:${cleanTex}`;
  const cached = KATEX_CACHE.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const katexObj = typeof window !== "undefined" ? window.katex : globalThis.katex;
  if (katexObj && typeof katexObj.renderToString === "function") {
    try {
      const html = katexObj.renderToString(cleanTex, {
        displayMode: Boolean(displayMode),
        throwOnError: false,
        strict: false,
        trust: true,
        macros: KATEX_MACROS
      });
      if (KATEX_CACHE.size >= KATEX_CACHE_MAX) {
        KATEX_CACHE.clear();
      }
      KATEX_CACHE.set(cacheKey, html);
      return html;
    } catch (err) {
      return `<code class="katex-error-fallback" title="${escapeHtml(err.message)}">${escapeHtml(cleanTex)}</code>`;
    }
  }
  return `<code class="katex-error-fallback">${escapeHtml(cleanTex)}</code>`;
}

// 常见 LaTeX 数学特征正则（用于智能识别未加 $ 的裸公式）
const BARE_LATEX_FEATURE_RE =
  /\\(frac|dfa?c|int|sum|prod|lim|sqrt|text|mathrm|mathbf|mathbb|mathcal|operatorname|begin|end|left|right|partial|infty|alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|varphi|Phi|omega|Delta|Sigma|Omega|implies|iff|leftrightarrow|Rightarrow|Leftarrow|to|mapsto|cdot|times|div|pm|mp|leqslant|geqslant|leq|geq|le|ge|neq|ne|approx|equiv|sim|propto|in|notin|subset|subseteq|cup|cap|emptyset|forall|exists|nabla|ln|log|exp|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|arccot|quad|qquad|overline|bar|hat|tilde|vec|dots|cdots|ldots|vdots|ddots|circ|mid)\b|[_^]\{|[A-Za-z0-9\)\]]\^[0-9A-Za-z\-\+]|[A-Za-z]_[0-9A-Za-z]|\|[A-Z]\||A\^\*/;

/**
 * 专用公式渲染函数：
 * - 用于渲染 `formulas.latex`、`forgotten_formulas`、`kp.formulas`、微练习选项、题目选项与标准答案等可能为纯裸 LaTeX 的字段
 * - 规则：
 *   1. 若字符串已包含 `$`、`\[`、`\(`，走完整的 `renderMathAndMarkdown()`；
 *   2. 若字符串不含定界符，直接整串调用 `katex.renderToString(..., { displayMode, throwOnError: false, strict: false, trust: true })` 渲染！
 */
export function renderFormulaLatex(rawLatex, displayMode = true) {
  if (rawLatex === null || rawLatex === undefined) return "";
  let text = normalizeEscapedLatex(rawLatex);
  if (!text) return "";

  // 若整串被单个 `$ ... $` 或 `$$ ... $$` 包裹，且内部没有其余 `$`，剥离外层定界符后直接按指定 displayMode 渲染
  if (text.startsWith("$$") && text.endsWith("$$") && text.slice(2, -2).indexOf("$$") === -1) {
    return katexRenderSafe(text.slice(2, -2).trim(), displayMode);
  }
  if (
    text.startsWith("$") &&
    text.endsWith("$") &&
    !text.startsWith("$$") &&
    text.slice(1, -1).indexOf("$") === -1
  ) {
    return katexRenderSafe(text.slice(1, -1).trim(), displayMode);
  }

  // 若包含多段 $...$ 或 \[...\] 或 \(...\)，交给 renderMathAndMarkdown 处理
  if (/\$|\\\[|\\\(/.test(text)) {
    return renderMathAndMarkdown(text);
  }

  // 若是纯中文描述或损坏的非公式占位碎片，按普通文本渲染
  if (
    (!BARE_LATEX_FEATURE_RE.test(text) && /[\u4e00-\u9fa5]{3,}/.test(text) && !/[=<>±×÷]/.test(text)) ||
    /^[,}\]A-E:]+(purple_notes|blue_notes|red_notes)?[:]*$/i.test(text)
  ) {
    return escapeHtml(text);
  }

  // 直接整串调用 KaTeX 渲染
  return katexRenderSafe(text, displayMode);
}

/**
 * 自动将一段不含 `$` 的中英混合文本中的裸 LaTeX 公式片段（如 `圈出 \sin\frac{\pi}{n}，利用 \lim_{n\to\infty}...`）包裹并替换为 KaTeX 占位符
 */
function extractBareLatexSegmentsInProse(str, pushMath) {
  if (!BARE_LATEX_FEATURE_RE.test(str)) return str;

  // 匹配连续的 LaTeX 数学片段：支持最多三层花括号嵌套（如 \frac{2^{\frac{k}{n}}}{1+\frac{1}{nk}}）及内部半角空格，遇到中文汉字或中文全角标点停止
  const BRACE_3 = "\\{[^{}]*(?:\\{[^{}]*(?:\\{[^{}]*\\}[^{}]*)*\\}[^{}]*)*\\}";
  const bareSegmentRegex = new RegExp(
    `(?:[A-Za-z0-9_'’\\)\\]\\|\\+\\-\\*\\/=<>]*\\\\[a-zA-Z,|!;:]+(?:${BRACE_3}|[A-Za-z0-9_'’\\(\\)\\[\\]\\|\\+\\-\\*\\/=<>.,:\\^\\\\ ])*)+`,
    "g"
  );

  return str.replace(bareSegmentRegex, (match) => {
    const trimmed = match.trim();
    if (!trimmed || !BARE_LATEX_FEATURE_RE.test(trimmed)) return match;
    return pushMath(trimmed, false);
  });
}

/**
 * 通用 Markdown + KaTeX 混合渲染函数
 * 严格遵守提取顺序：
 * ① 先预处理反引号包裹的公式（`` `$...$` `` 或 `` `\frac{...}` ``）
 * ② 提取块级 `$$ ... $$`
 * ③ 提取块级 `\[ ... \]`
 * ④ 提取行内 `\( ... \)`
 * ⑤ 提取行内 `$ ... $`（兼容内部含 `\begin{...}...\end{...}` 的跨行公式，且绝不跨过已提取的块级占位符 `\uE000`）
 * ⑥ 提取剩余未被定界符包裹的裸露 `\begin{aligned|align*|pmatrix|vmatrix|bmatrix|Bmatrix|cases|array|matrix}...\end{...}`
 * ⑦ 智能扫描剩余普通文本中未加 `$` 的裸露 LaTeX 表达式（如早年笔记中的 `\frac{...}`、`\lim_{...}`）
 * ⑧ 使用 Unicode 私有区占位符 `\uE000M{i}\uE001`，并在末尾循环还原确保 0 残留
 */
export function renderMathAndMarkdown(rawText) {
  if (rawText === null || rawText === undefined) return "";
  let text = normalizeEscapedLatex(rawText);
  if (!text) return "";

  // 若整段文本不含 $ / \[ / \(，但自身就是一条完整的纯 LaTeX 公式
  if (!/\$|\\\[|\\\(/.test(text) && BARE_LATEX_FEATURE_RE.test(text)) {
    const withoutTextCmd = text.replace(/\\text\s*\{[^}]*\}/g, "");
    if (!/[\u4e00-\u9fa5]/.test(withoutTextCmd)) {
      const isBlock = /\\begin\{(aligned|align\*?|pmatrix|vmatrix|bmatrix|Bmatrix|cases|array|matrix)\}/.test(text);
      return katexRenderSafe(text, isBlock);
    }
  }

  const mathTokens = [];
  const pushMath = (tex, displayMode) => {
    const id = `\uE000M${mathTokens.length}\uE001`;
    mathTokens.push({ id, tex, displayMode });
    return id;
  };

  // 0. 解除反引号对公式的误包裹：
  // 0a. 仅当反引号内部本身不含反引号且整体是一条带 $...$ 的短文本时才剥离外层反引号（严格限制在单个 `...` 内部）
  text = text.replace(/`([^`\n]+?)`/g, (full, codeInner) => {
    if (/\$[^\$]+\$/.test(codeInner)) {
      return codeInner;
    }
    if (BARE_LATEX_FEATURE_RE.test(codeInner) && !/[\u4e00-\u9fa5]/.test(codeInner.replace(/\\text\s*\{[^}]*\}/g, ""))) {
      return pushMath(codeInner, false);
    }
    return full;
  });

  // ① 先提取块级 $$ ... $$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => pushMath(tex, true));

  // ② 再提取块级 \[ ... \]
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => pushMath(tex, true));

  // ③ 再提取行内 \( ... \)
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => pushMath(tex, false));

  // ④ 再提取行内 $ ... $
  // 4a. 优先匹配内部带有 \begin{...}...\end{...} 的可能跨行的 $...$（禁止跨过已提取的 \uE000 占位符）
  text = text.replace(
    /\$((?:[^\$\uE000\uE001]|\\\$)*?\\begin\{[a-zA-Z\*]+\}(?:[^\$\uE000\uE001]|\\\$)*?\\end\{[a-zA-Z\*]+\}(?:[^\$\uE000\uE001]|\\\$)*?)\$/g,
    (_, tex) => pushMath(tex, false)
  );
  // 4b. 再匹配单行内的 $...$（严格禁止跨换行 \n 或跨已提取的 \uE000 占位符，彻底杜绝两个不同行的孤立 $ 吞并中间的块级公式占位符！）
  text = text.replace(/\$([^\$\n\uE000\uE001]+?)\$/g, (full, tex) => {
    const trimmed = tex.trim();
    if (!trimmed) return full;
    return pushMath(trimmed, false);
  });

  // ⑤ 提取剩余未被 $...$ 包裹的裸露 \begin{...}...\end{...} 环境
  text = text.replace(
    /\\begin\{(aligned|align\*?|pmatrix|vmatrix|bmatrix|Bmatrix|cases|array|matrix)\}([\s\S]+?)\\end\{\1\}/g,
    (full) => pushMath(full, true)
  );

  // ⑥ 智能扫描剩余文本中未写 `$` 定界符的裸露 LaTeX 片段（按占位符切分，只处理非占位符的普通文本段）
  if (BARE_LATEX_FEATURE_RE.test(text)) {
    const parts = text.split(/(\uE000M\d+\uE001)/g);
    text = parts
      .map((seg) => (seg.startsWith("\uE000M") ? seg : extractBareLatexSegmentsInProse(seg, pushMath)))
      .join("");
  }

  // F. 转义剩余普通文本并做轻量 Markdown 排版
  let safe = escapeHtml(text);
  // 粗体 **...**
  safe = safe.replace(/\*\*([^\*\n]+?)\*\*/g, "<strong>$1</strong>");
  // 行内代码 `...`
  safe = safe.replace(/`([^`\n]+?)`/g, "<code>$1</code>");
  // 标题 ### / ####
  safe = safe.replace(/^####\s+(.+)$/gm, "<h5>$1</h5>");
  safe = safe.replace(/^###\s+(.+)$/gm, "<h4>$1</h4>");
  // 换行
  safe = safe.replace(/\n/g, "<br/>");

  // G. 循环还原所有私有区占位符（确保 0 残留）
  for (let pass = 0; pass < 3; pass++) {
    if (!safe.includes("\uE000M")) break;
    for (let i = mathTokens.length - 1; i >= 0; i--) {
      const item = mathTokens[i];
      if (safe.includes(item.id)) {
        let rawTex = item.tex;
        if (rawTex.includes("\uE000M")) {
          rawTex = rawTex.replace(/\uE000M(\d+)\uE001/g, (_, idx) => mathTokens[Number(idx)]?.tex || "");
        }
        const rendered = katexRenderSafe(rawTex, item.displayMode);
        safe = safe.split(item.id).join(rendered);
      }
    }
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

/**
 * 全站搜索文本归一化工具函数：
 * 剥离空白字符、$、\mathrm、\text、\operatorname、\mathbf、\mathbb、\mathcal、\left、\right、反斜杠、花括号、常见标点噪声并转小写
 * 例："去 $x$" -> "去x"，"$p$-积分" -> "p积分"，"$\sin x$" -> "sinx"
 */
export function normalizeSearchText(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .toLowerCase()
    .replace(/\\(mathrm|text|operatorname|mathbf|mathbb|mathcal|left|right|displaystyle|quad|qquad|,|;|!)/g, "")
    .replace(/[\$\\\{\}\(\)\[\]\s\-_·•—–,，。、；;：:！!？?'"“”‘’`]/g, "")
    .replace(/华莱士|瓦利斯/g, "华里士")
    .replace(/罗比达|洛比达/g, "洛必达")
    .replace(/莱布尼兹/g, "莱布尼茨")
    .replace(/雅各比/g, "雅可比");
}

/**
 * 将搜索词拆分为归一化词项数组（仅对用户输入运行一次，配合预建 _normHay 索引实现毫秒级子串匹配）
 */
export function tokenizeNormalizedQuery(rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q) return [];
  return q
    .split(/\s+/)
    .map((t) => normalizeSearchText(t))
    .filter(Boolean);
}

/**
 * 基于预计算 _normHay 与已分词 normTerms 的零正则极速匹配
 */
export function matchesPreNormalized(normHay, normTerms) {
  if (!normTerms || normTerms.length === 0) return true;
  if (!normHay) return false;
  for (let i = 0; i < normTerms.length; i++) {
    if (!normHay.includes(normTerms[i])) return false;
  }
  return true;
}

/**
 * 支持多关键词（空格切分，全部命中的 AND 逻辑）的归一化搜索匹配
 */
export function matchesNormalizedQuery(haystack, rawQuery) {
  const terms = tokenizeNormalizedQuery(rawQuery);
  if (terms.length === 0) return true;
  const normHay = normalizeSearchText(haystack);
  return matchesPreNormalized(normHay, terms);
}
