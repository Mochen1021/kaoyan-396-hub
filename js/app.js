/**
 * 396 经济类联考数学 · 个人大数据三端互通复习台
 * 主应用控制器 (app.js)
 */

import {
  DEFAULT_PWD_HASH,
  sha256Salted,
  escapeHtml,
  renderMathAndMarkdown,
  renderFormulaLatex,
  normalizeSearchText,
  tokenizeNormalizedQuery,
  matchesPreNormalized,
  matchesNormalizedQuery,
  idbClearAll,
  showToast,
  formatSeconds,
  todayDateKey
} from "./utils.js?v=1.11.0";

import {
  getGhConfig,
  saveGhConfig,
  loadLocalProgress,
  saveLocalProgress,
  createEmptyProgress,
  getQuestionCurrentWeight,
  evolveQuestionWeight,
  getFormulaCurrentWeight,
  evolveFormulaWeight,
  isFormulaLookupBoostActive,
  recordFormulaLookupForget,
  mergeProgressObjects,
  syncProgressWithGithub,
  loadAllStudyBundles,
  loadPrivateWebpImageUrl,
  uploadHandwritingDraftWebp
} from "./sync.js?v=1.11.0";

import { ApplePencilCanvasController } from "./canvas.js?v=1.11.0";

import {
  getAiConfig,
  saveAiConfig,
  pushAiConfigToGithub,
  pullAiConfigFromGithub,
  fetchAvailableAiModels,
  callAiCompletion,
  buildQuestionFullContext,
  generateAiVariantQuestion,
  generateAiFormulaDrill
} from "./ai.js?v=1.11.0";

// ==================== 全局运行时状态 ====================
const STATE = {
  unlocked: false,
  theme: localStorage.getItem("kaoyan396_theme") || "auto",
  deviceMode: localStorage.getItem("kaoyan396_device_mode") || "auto",
  activeView: "dashboard",

  // 数据源与全量资产
  activeSource: "none",
  localPrefixUsed: "../dist_private",
  catalog: null,
  books: [],
  allQuestions: [],
  questionMap: new Map(),
  allKps: [],
  formulas: [],
  formulaMap: new Map(),
  drills: [],
  drillCountMap: new Map(),
  weaknessTopics: [],
  weaknessTotalCount: 0,

  // 冷启动与按需 Tab 渲染状态
  renderedTabs: {
    dashboard: false,
    practice: false,
    formulas: false,
    drills: false,
    knowledge: false
  },
  practiceDropdownsReady: false,

  // 三端同步动态进度
  progress: loadLocalProgress(),
  syncDebounceTimer: null,

  // 刷题台状态
  practiceMode: "high_weight", // 'high_weight' | 'filter_all' | 'mock_exam' | 'tag_assault'
  practiceQueue: [],
  currentIndex: 0,
  currentSelectedOption: "",
  currentSubmitted: false,
  currentForgotFormula: false,
  currentViewMode: "text", // 'text' | 'blank_img'
  questionTimerSec: 0,
  questionTimerInterval: null,

  // 35题 65分钟限时模考状态
  mockExamActive: false,
  mockRemainSec: 65 * 60,
  mockTimerInterval: null,
  mockAnswers: {}, // { q_id: { choice, timeSec, isCorrect } }
  mockSubmitted: false,

  // 全量公式库状态（分页懒渲染）
  formulaView: "rank_weight", // 'rank_weight' | 'rank_freq' | 'rank_forget' | 'chapter_tree'
  formulaSubFilter: "ALL",
  formulaCatFilter: "ALL",
  formulaSearchQuery: "",
  formulaFilteredList: [],
  formulaRenderedCount: 0,
  formulaObserver: null,

  // 沉浸式翻卡状态
  flashcardQueue: [],
  flashcardIndex: 0,
  flashcardFlipped: false,

  // 实战辨析工坊状态
  drillTierFilter: "pure_memory", // 'pure_memory' | 'first_step' | 'quick_apply' | 'weakness' | 'ALL'
  drillWeaknessTopic: "ALL",      // 动态真题弱点专题筛选
  drillFocusedFormulaId: "",      // 当点击某张公式卡「⚡ 逐条拆开考我」时锁定该 formula_id
  drillTypeFilter: "ALL",
  drillSubFilter: "ALL",
  drillCatFilter: "ALL",
  drillQueue: [],
  drillIndex: 0,
  drillStreak: 0,
  drillSessionTotal: 0,
  drillSessionCorrect: 0,
  drillCurrentAnswered: false,
  matchLeftSelected: null,
  matchRightSelected: null,
  matchSolvedPairs: new Set(),

  // 讲义知识点与题型融合状态（分页懒渲染）
  kpSubFilter: "ALL",
  kpSrcFilter: "ALL",
  kpSearchQuery: "",
  kpFilteredList: [],
  kpRenderedCount: 0,
  kpObserver: null,

  // AI 题边对话历史
  aiChatHistory: [],
  aiChatQuestionId: null,

  // 图片放大器缩放倍率
  imgZoomScale: 1.0,

  // iPad Pencil 控制器
  pencilCtrl: null
};

// ==================== 1. 初始化入口 ====================
window.addEventListener("DOMContentLoaded", async () => {
  initThemeAndDeviceMode();
  initLockScreen();
  initNavigationAndTopbar();
  initPencilController();
  initPracticeEvents();
  initFormulasAndFlashcardsEvents();
  initDrillsWorkshopEvents();
  initKnowledgeFusionEvents();
  initAiAssistantEvents();
  initSettingsAndSyncEvents();
  initImageViewerEvents();

  // 若已记住解锁状态，直接进入并加载数据
  if (STATE.unlocked) {
    await bootstrapStudyData();
  }
});

// ==================== 2. 主题与设备自适应管理 ====================
function initThemeAndDeviceMode() {
  applyTheme(STATE.theme);
  applyDeviceMode(STATE.deviceMode);

  const themeBtn = document.getElementById("theme-toggle-btn");
  themeBtn?.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = cur === "light" ? "dark" : "light";
    STATE.theme = next;
    localStorage.setItem("kaoyan396_theme", next);
    applyTheme(next);
  });

  const devSelect = document.getElementById("device-mode-select");
  if (devSelect) {
    devSelect.value = STATE.deviceMode;
    devSelect.addEventListener("change", (e) => {
      STATE.deviceMode = e.target.value;
      localStorage.setItem("kaoyan396_device_mode", STATE.deviceMode);
      applyDeviceMode(STATE.deviceMode);
      setTimeout(() => STATE.pencilCtrl?.resizeAll(), 60);
    });
  }

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    if (STATE.deviceMode === "auto") {
      applyDeviceMode("auto");
    }
    if (STATE.activeView === "formulas") {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => adjustFormulaCardsLayout(true), 250);
    }
  });
}

function applyTheme(themePref) {
  let effective = themePref;
  if (effective === "auto") {
    effective = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.setAttribute("data-theme", effective);
  const icon = document.getElementById("theme-icon");
  if (icon) icon.textContent = effective === "dark" ? "🌙" : "☀️";
  const metaColor = document.getElementById("meta-theme-color");
  if (metaColor) metaColor.setAttribute("content", effective === "dark" ? "#0F1218" : "#F8F7F4");
}

function detectActualDevice() {
  const ua = navigator.userAgent || "";
  const isIPad =
    /iPad/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ||
    (window.matchMedia("(pointer: coarse)").matches && window.innerWidth >= 740);
  if (isIPad) return "ipad";
  if (window.innerWidth <= 767 || /iPhone|Android.*Mobile/i.test(ua)) return "mobile";
  return "pc";
}

function applyDeviceMode(modePref) {
  const resolved = modePref === "auto" ? detectActualDevice() : modePref;
  document.documentElement.setAttribute("data-active-device", resolved);
}

// ==================== 3. 启动密码门禁 (加盐 SHA-256) ====================
function initLockScreen() {
  const lockEl = document.getElementById("lock-screen");
  const form = document.getElementById("unlock-form");
  const input = document.getElementById("unlock-pwd-input");
  const rememberEl = document.getElementById("unlock-remember");
  const errEl = document.getElementById("unlock-error");

  const expectedHash = localStorage.getItem("kaoyan396_pwd_hash") || DEFAULT_PWD_HASH;
  const savedToken = localStorage.getItem("kaoyan396_unlocked_hash") || sessionStorage.getItem("kaoyan396_unlocked_hash");

  if (savedToken === expectedHash) {
    STATE.unlocked = true;
    lockEl?.classList.add("hidden");
    lockEl?.setAttribute("aria-hidden", "true");
  }

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pwd = input.value.trim();
    const hash = await sha256Salted(pwd);
    const currentTargetHash = localStorage.getItem("kaoyan396_pwd_hash") || DEFAULT_PWD_HASH;

    if (hash === currentTargetHash) {
      STATE.unlocked = true;
      errEl.textContent = "";
      if (rememberEl.checked) {
        localStorage.setItem("kaoyan396_unlocked_hash", hash);
      } else {
        sessionStorage.setItem("kaoyan396_unlocked_hash", hash);
      }
      lockEl.classList.add("hidden");
      lockEl.setAttribute("aria-hidden", "true");
      showToast("🔓 欢迎回到 396 经综数学个人大数据复习台");
      await bootstrapStudyData();
    } else {
      errEl.textContent = "❌ 解锁密码不正确，请核对后重试";
      input.select();
    }
  });
}

// ==================== 4. 数据加载与自动云同步 ====================
function updateSyncIndicator(state, text) {
  const dot = document.getElementById("sync-dot");
  const lbl = document.getElementById("sync-status-text");
  if (dot) {
    dot.className = `sync-dot ${state}`;
  }
  if (lbl) {
    lbl.textContent = text;
  }
  const ghLog = document.getElementById("gh-sync-log");
  if (ghLog && state === "syncing") {
    ghLog.textContent = `⚡ ${text}`;
  }
}

export function triggerDebouncedCloudSync() {
  if (STATE.syncDebounceTimer) clearTimeout(STATE.syncDebounceTimer);
  STATE.syncDebounceTimer = setTimeout(async () => {
    const cfg = getGhConfig();
    if (cfg.repo && cfg.token) {
      const res = await syncProgressWithGithub(STATE.progress, updateSyncIndicator);
      if (res.ok) {
        STATE.progress = res.progress;
        renderDashboardView();
      }
    }
  }, 2500);
}

async function bootstrapStudyData() {
  updateSyncIndicator("syncing", "正在加载题库...");
  const result = await loadAllStudyBundles(updateSyncIndicator);
  const banner = document.getElementById("datasource-banner");

  if (!result.ok) {
    banner?.classList.remove("hidden");
    return;
  }

  banner?.classList.add("hidden");
  STATE.activeSource = result.activeSource;
  STATE.localPrefixUsed = result.localPrefixUsed;
  STATE.catalog = result.catalog;
  STATE.books = result.books;
  STATE.formulas = result.formulas;
  STATE.drills = result.drills;

  // 聚合全库题目、知识点、公式哈希、微练习计数哈希与归一化搜索索引（一次性 O(N) 预建）
  STATE.allQuestions = [];
  STATE.questionMap.clear();
  STATE.allKps = [];
  STATE.formulaMap.clear();
  STATE.drillCountMap.clear();

  for (const pkg of STATE.books) {
    for (const q of pkg.questions || []) {
      q._normHay = normalizeSearchText(
        `${q.question_code} ${q.subject} ${q.chapter_name} ${q.stem_md} ${(q.topic_tags || []).join(" ")} ${(q.error_tags || []).join(" ")}`
      );
      STATE.allQuestions.push(q);
      STATE.questionMap.set(q.q_id, q);
    }
    for (const kp of pkg.knowledge_points || []) {
      kp._normHay = normalizeSearchText(
        `${kp.title} ${kp.subject} ${kp.chapter_name} ${kp.content_md} ${kp.blue_notes} ${kp.purple_notes} ${kp.red_notes}`
      );
      STATE.allKps.push(kp);
    }
  }

  for (const f of STATE.formulas) {
    f._normHay = normalizeSearchText(
      `${f.name} ${f.subject} ${f.chapter_name} ${f.section_name} ${f.latex} ${f.symbol_glossary_md} ${f.conditions_md} ${f.common_traps_md} ${f.counterexamples_md}`
    );
    STATE.formulaMap.set(f.formula_id, f);
  }

  const weaknessMap = new Map();
  let weaknessTotal = 0;
  for (const d of STATE.drills) {
    if (d.formula_id) {
      STATE.drillCountMap.set(d.formula_id, (STATE.drillCountMap.get(d.formula_id) || 0) + 1);
    }
    const wt = String(d.weakness_topic || "").trim();
    if (wt) {
      weaknessTotal += 1;
      weaknessMap.set(wt, (weaknessMap.get(wt) || 0) + 1);
    }
  }
  STATE.weaknessTotalCount = weaknessTotal;
  STATE.weaknessTopics = Array.from(weaknessMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
    .map(([topic, count]) => ({ topic, count }));

  updateStaticAssetCountersUI();

  // 重置各 Tab 懒渲染标记
  STATE.renderedTabs = {
    dashboard: false,
    practice: false,
    formulas: false,
    drills: false,
    knowledge: false
  };
  STATE.practiceDropdownsReady = false;

  // 若配置了 GitHub 私有库，启动时自动拉取并无损合并一次云端 progress.json
  const ghCfg = getGhConfig();
  if (ghCfg.repo && ghCfg.token) {
    syncProgressWithGithub(STATE.progress, updateSyncIndicator).then((syncRes) => {
      if (syncRes.ok) {
        STATE.progress = syncRes.progress;
        if (STATE.activeView === "dashboard") {
          renderDashboardView();
        }
      }
    });
  }

  // 冷启动优化：仅渲染当前激活的 Tab，切到其他 Tab 时再按需首次渲染！
  const curTab = STATE.activeView || "dashboard";
  if (curTab === "dashboard") {
    renderDashboardView();
    STATE.renderedTabs.dashboard = true;
  } else if (curTab === "practice") {
    populatePracticeFilterDropdowns();
    STATE.practiceDropdownsReady = true;
    buildPracticeQueue("high_weight");
    STATE.renderedTabs.practice = true;
  } else if (curTab === "formulas") {
    renderFormulasLibrary();
    STATE.renderedTabs.formulas = true;
  } else if (curTab === "drills") {
    buildDrillsQueue();
    STATE.renderedTabs.drills = true;
  } else if (curTab === "knowledge") {
    renderKnowledgeFusionList();
    STATE.renderedTabs.knowledge = true;
  }
}

function updateStaticAssetCountersUI() {
  const fTotal = STATE.formulas.length;
  const fFormula = STATE.formulas.filter((f) => f.item_category === "formula").length;
  const fConcept = STATE.formulas.filter((f) => f.item_category === "concept").length;
  const fSymbol = STATE.formulas.filter((f) => f.item_category === "symbol").length;
  const dTotal = STATE.drills.length;

  const fTitle = document.getElementById("formulas-section-title");
  if (fTitle) fTitle.textContent = `📚 全量公式与核心易混概念总库（${fTotal} 条核心记忆资产）`;
  const jumpDrills = document.getElementById("jump-to-drills-btn");
  if (jumpDrills) jumpDrills.textContent = `⚡ 进入实战辨析工坊 (${dTotal}题) →`;
  const subAll = document.getElementById("pill-fsub-all");
  if (subAll) subAll.textContent = `全部学科 (${fTotal})`;
  const catF = document.getElementById("pill-fcat-formula");
  if (catF) catF.textContent = `📐 只看公式 (${fFormula})`;
  const catC = document.getElementById("pill-fcat-concept");
  if (catC) catC.textContent = `🧠 只看易混概念与反例 (${fConcept})`;
  const catS = document.getElementById("pill-fcat-symbol");
  if (catS) catS.textContent = `🔣 特殊符号定义 (${fSymbol})`;

  const dTitle = document.getElementById("drills-section-title");
  if (dTitle) dTitle.textContent = `⚡ 公式与概念实战辨析工坊（${dTotal} 题 · 极速破题）`;
  const weakPool = document.getElementById("stat-weakness-pool");
  if (weakPool) weakPool.textContent = STATE.weaknessTotalCount;
  const weakGroups = document.getElementById("stat-weakness-groups");
  if (weakGroups) weakGroups.textContent = STATE.weaknessTopics.length;
  const weakTabTitle = document.getElementById("tier-title-weakness");
  if (weakTabTitle) weakTabTitle.textContent = `🎯 我的真题弱点特训 (${STATE.weaknessTotalCount})`;
  const weakTabSub = document.getElementById("tier-count-weakness");
  if (weakTabSub) weakTabSub.textContent = `${STATE.weaknessTopics.length} 大真题自查弱点专题`;
}

// ==================== 5. 顶栏与底部导航 ====================
function initNavigationAndTopbar() {
  const switchView = (navKey, opts = {}) => {
    STATE.activeView = navKey;
    document.querySelectorAll(".view-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${navKey}`);
    });
    document.querySelectorAll(".nav-tab, .m-nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-nav") === navKey);
    });

    if (navKey === "dashboard") {
      renderDashboardView();
      STATE.renderedTabs.dashboard = true;
    } else if (navKey === "practice") {
      if (!STATE.practiceDropdownsReady && STATE.allQuestions.length > 0) {
        populatePracticeFilterDropdowns();
        STATE.practiceDropdownsReady = true;
      }
      if (!opts.skipAutoInit && !STATE.renderedTabs.practice && STATE.allQuestions.length > 0) {
        buildPracticeQueue(STATE.practiceMode || "high_weight");
        STATE.renderedTabs.practice = true;
      }
      setTimeout(() => STATE.pencilCtrl?.resizeAll(), 50);
    } else if (navKey === "formulas") {
      if (!opts.skipAutoInit && !STATE.renderedTabs.formulas && STATE.formulas.length > 0) {
        renderFormulasLibrary();
        STATE.renderedTabs.formulas = true;
      } else if (STATE.renderedTabs.formulas) {
        setTimeout(() => adjustFormulaCardsLayout(false), 40);
      }
    } else if (navKey === "drills") {
      if (!opts.skipAutoInit && !STATE.renderedTabs.drills && STATE.drills.length > 0) {
        buildDrillsQueue();
        STATE.renderedTabs.drills = true;
      }
    } else if (navKey === "knowledge") {
      if (!opts.skipAutoInit && !STATE.renderedTabs.knowledge && STATE.allKps.length > 0) {
        renderKnowledgeFusionList();
        STATE.renderedTabs.knowledge = true;
      }
    }
    if (navKey !== "formulas") {
      hideFormulaSelectionPopover();
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.getAttribute("data-nav")));
  });

  document.getElementById("logo-home-btn")?.addEventListener("click", () => switchView("dashboard"));

  document.getElementById("banner-try-local-btn")?.addEventListener("click", async () => {
    const cfg = getGhConfig();
    cfg.mode = "local";
    saveGhConfig(cfg);
    await bootstrapStudyData();
  });

  document.getElementById("banner-open-sync-btn")?.addEventListener("click", () => {
    openModal("modal-settings");
  });

  document.getElementById("sync-status-btn")?.addEventListener("click", async () => {
    const cfg = getGhConfig();
    if (!cfg.repo || !cfg.token) {
      openModal("modal-settings");
      return;
    }
    const res = await syncProgressWithGithub(STATE.progress, updateSyncIndicator);
    if (res.ok) {
      STATE.progress = res.progress;
      renderDashboardView();
      showToast("☁️ 已与 GitHub 私有库完成双向无损同步！");
    } else {
      showToast(`⚠️ 同步未成功: ${res.error || "请检查 Token 配置"}`);
    }
  });

  // 页面切回前台或恢复联网时自动静默同步
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && STATE.unlocked) {
      triggerDebouncedCloudSync();
    }
  });
  window.addEventListener("online", () => {
    if (STATE.unlocked) triggerDebouncedCloudSync();
  });

  window.switchAppView = switchView;
}

// ==================== 6. 模块 1：📊 战况驾驶舱 ====================
function renderDashboardView() {
  const examDateStr = STATE.progress.exam_date || STATE.catalog?.exam_target_date || "2026-12-20";
  const examDate = new Date(`${examDateStr}T08:30:00`);
  const now = new Date();
  const diffDays = Math.max(0, Math.ceil((examDate - now) / (1000 * 3600 * 24)));

  document.getElementById("exam-date-label").textContent = examDateStr;
  document.getElementById("countdown-days-num").textContent = diffDays;
  document.getElementById("topbar-countdown-pill").textContent = `距考研 ${diffDays} 天`;
  document.getElementById("schedule-date-str").textContent = todayDateKey();

  // 今日统计
  const todayStat = STATE.progress.daily_stats?.[todayDateKey()] || { practiced: 0, correct: 0, time_sec: 0 };
  document.getElementById("metric-today-q").textContent = todayStat.practiced || 0;
  const acc = todayStat.practiced > 0 ? Math.round((todayStat.correct / todayStat.practiced) * 100) : null;
  document.getElementById("metric-today-acc").textContent = acc !== null ? `${acc}%` : "--%";

  const totalMin = Math.round((STATE.progress.total_study_seconds || 0) / 60);
  document.getElementById("metric-total-time").textContent =
    totalMin >= 60 ? `${(totalMin / 60).toFixed(1)}h` : `${totalMin}m`;

  // 全局 KPI 数字
  const totalQ = STATE.allQuestions.length || 1754;
  const errQ = STATE.allQuestions.filter((q) => q.had_initial_error).length || 200;
  const purpleQ = STATE.allQuestions.filter((q) => q.had_purple_forget).length || 147;
  const highPool = STATE.allQuestions.filter(
    (q) =>
      (q.had_initial_error || q.had_purple_forget || getQuestionCurrentWeight(q, STATE.progress) >= 2.5) &&
      !STATE.progress.question_records?.[q.q_id]?.mastered
  ).length;

  document.getElementById("kpi-total-q").textContent = totalQ.toLocaleString();
  document.getElementById("kpi-err-q").textContent = errQ.toLocaleString();
  document.getElementById("kpi-purple-q").textContent = purpleQ.toLocaleString();
  document.getElementById("stat-high-weight-pool").textContent = highPool;

  // 渲染三科薄弱点热力图
  const activeSubTab =
    document.querySelector("#heatmap-subject-tabs .pill.active")?.getAttribute("data-subject") || "ALL";
  renderHeatmapGrid(activeSubTab);

  // 渲染书目总览
  renderBooksOverview();
}

function renderHeatmapGrid(subjectFilter = "ALL") {
  const container = document.getElementById("heatmap-container");
  if (!container) return;

  // 按 学科 + 章节名 聚合
  const chapterGroups = new Map();
  for (const q of STATE.allQuestions) {
    if (subjectFilter !== "ALL" && q.subject !== subjectFilter) continue;
    const chName = (q.chapter_name || "综合章节").trim();
    const key = `${q.subject}::${chName}`;
    if (!chapterGroups.has(key)) {
      chapterGroups.set(key, {
        subject: q.subject,
        chapter_name: chName,
        total: 0,
        errCount: 0,
        purpleCount: 0,
        weightSum: 0,
        practiced: 0,
        correct: 0
      });
    }
    const g = chapterGroups.get(key);
    g.total += 1;
    if (q.had_initial_error) g.errCount += 1;
    if (q.had_purple_forget) g.purpleCount += 1;
    g.weightSum += getQuestionCurrentWeight(q, STATE.progress);

    const rec = STATE.progress.question_records?.[q.q_id];
    if (rec && rec.attempts > 0) {
      g.practiced += 1;
      if (rec.correct_count > 0) g.correct += 1;
    }
  }

  const items = Array.from(chapterGroups.values()).sort((a, b) => {
    const avgB = b.weightSum / Math.max(1, b.total);
    const avgA = a.weightSum / Math.max(1, a.total);
    return avgB - avgA;
  });

  container.innerHTML = items
    .map((item) => {
      const avgW = (item.weightSum / Math.max(1, item.total)).toFixed(2);
      const errRate = Math.round(((item.errCount + item.purpleCount * 0.5) / Math.max(1, item.total)) * 100);
      const heatClass = avgW >= 2.2 || item.errCount >= 18 ? "heat-high" : avgW >= 1.55 ? "heat-mid" : "";
      return `
        <div class="heatmap-cell ${heatClass}" data-hm-subject="${escapeHtml(item.subject)}" data-hm-chapter="${escapeHtml(item.chapter_name)}">
          <div class="hm-cell-top">
            <span class="hm-subject-tag">${escapeHtml(item.subject)}</span>
            <span class="hm-weight-tag">⚖️ 均权 ${avgW}</span>
          </div>
          <div class="hm-chapter-title">${escapeHtml(item.chapter_name)}</div>
          <div class="hm-stats-row">
            <span>总计 ${item.total} 题</span>
            <span>🔴 错 ${item.errCount} · 🟣 忘 ${item.purpleCount}</span>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".heatmap-cell").forEach((cell) => {
    cell.addEventListener("click", () => {
      const sub = cell.getAttribute("data-hm-subject");
      const ch = cell.getAttribute("data-hm-chapter");
      window.switchAppView("practice", { skipAutoInit: true });
      setPracticeModeUI("filter_all");
      document.getElementById("pf-book").value = "ALL";
      document.getElementById("pf-subject").value = sub;
      populateChapterDropdown(sub);
      document.getElementById("pf-chapter").value = ch;
      document.getElementById("pf-status").value = "ALL";
      document.getElementById("pf-order").value = "weight_desc";
      buildPracticeQueue("filter_all");
      STATE.renderedTabs.practice = true;
      showToast(`🎯 已切入「${sub} · ${ch}」专项攻坚队列`);
    });
  });
}

function renderBooksOverview() {
  const container = document.getElementById("books-list-container");
  if (!container || !STATE.catalog) return;

  const books = STATE.catalog.books || [];
  container.innerHTML = books
    .map((b) => {
      const pkg = STATE.books.find((p) => p.slug === b.slug);
      const qs = pkg?.questions || [];
      let masteredErr = 0;
      let practicedCount = 0;
      for (const q of qs) {
        const rec = STATE.progress.question_records?.[q.q_id];
        if (rec && rec.attempts > 0) practicedCount++;
        if (q.had_initial_error && rec && (rec.mastered || rec.consecutive_fast_correct >= 1)) {
          masteredErr++;
        }
      }
      const errConquerRate = b.error_count > 0 ? Math.round((masteredErr / b.error_count) * 100) : 100;

      return `
        <div class="book-prog-item" data-book-slug="${escapeHtml(b.slug)}">
          <div class="book-prog-head">
            <h4>${escapeHtml(b.title)}</h4>
            <span class="badge badge-indigo">${b.question_count} 题</span>
          </div>
          <p class="book-prog-desc">${escapeHtml(b.description)}</p>
          <div class="book-prog-badges">
            <span class="badge badge-neutral">🧠 知识点 ${b.kp_count} 条</span>
            <span class="badge badge-red">🔴 红笔错题 ${b.error_count} 道 (已攻克 ${errConquerRate}%)</span>
            <span class="badge badge-purple">🟣 紫笔忘公式 ${b.purple_count} 道</span>
            ${b.pass2_count > 0 ? `<span class="badge badge-blue">🔥 二刷合订记录 ${b.pass2_count} 题</span>` : ""}
            <span class="badge badge-success">复习台已重刷 ${practicedCount} 题</span>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".book-prog-item").forEach((el) => {
    el.addEventListener("click", () => {
      const slug = el.getAttribute("data-book-slug");
      if (slug === "zyx_27_zero" && STATE.allQuestions.filter((q) => q.book_slug === slug).length <= 2) {
        window.switchAppView("knowledge", { skipAutoInit: true });
        document.querySelectorAll("#kp-source-pills .pill").forEach((p) => {
          p.classList.toggle("active", p.getAttribute("data-kpsrc") === "zyx_27_zero");
        });
        STATE.kpSrcFilter = "zyx_27_zero";
        renderKnowledgeFusionList();
        return;
      }
      window.switchAppView("practice", { skipAutoInit: true });
      setPracticeModeUI("filter_all");
      document.getElementById("pf-book").value = slug;
      document.getElementById("pf-subject").value = "ALL";
      populateChapterDropdown("ALL");
      document.getElementById("pf-status").value = "ALL";
      buildPracticeQueue("filter_all");
      STATE.renderedTabs.practice = true;
    });
  });
}

// ==================== 7. 模块 2：🎯 396 沉浸式刷题台 ====================
function initPracticeEvents() {
  // 战况驾驶舱快捷入口绑定
  document.getElementById(" edit-exam-date-btn")?.addEventListener("click", () => {});
  document.getElementById("edit-exam-date-btn")?.addEventListener("click", () => {
    const cur = STATE.progress.exam_date || "2026-12-20";
    const next = prompt("设置 396 考研目标日期 (YYYY-MM-DD)：", cur);
    if (next && /^\d{4}-\d{2}-\d{2}$/.test(next.trim())) {
      STATE.progress.exam_date = next.trim();
      saveLocalProgress(STATE.progress);
      renderDashboardView();
      triggerDebouncedCloudSync();
    }
  });

  document.getElementById("start-daily-err-btn")?.addEventListener("click", () => {
    window.switchAppView("practice", { skipAutoInit: true });
    setPracticeModeUI("high_weight");
    buildPracticeQueue("high_weight", 15);
    STATE.renderedTabs.practice = true;
    showToast("🔥 已为您生成今日必刷 Top 15 高权错题队列！");
  });

  document.getElementById("start-daily-flashcard-btn")?.addEventListener("click", () => {
    openFlashcardModal(8);
  });

  document.getElementById("start-daily-drill-btn")?.addEventListener("click", () => {
    window.switchAppView("drills");
  });

  document.getElementById("start-daily-weakness-btn")?.addEventListener("click", () => {
    STATE.drillFocusedFormulaId = "";
    STATE.drillTierFilter = "weakness";
    STATE.drillWeaknessTopic = "ALL";
    document.querySelectorAll("#drill-tier-tabs .tier-tab").forEach((t) => {
      t.classList.toggle("active", t.getAttribute("data-dtier") === "weakness");
    });
    window.switchAppView("drills", { skipAutoInit: true });
    buildDrillsQueue();
    showToast(`🎯 已直达「我的真题弱点特训」专区（${STATE.weaknessTotalCount} 题 · ${STATE.weaknessTopics.length} 大专题）`);
  });

  document.querySelectorAll("#heatmap-subject-tabs .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#heatmap-subject-tabs .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderHeatmapGrid(btn.getAttribute("data-subject"));
    });
  });

  document.querySelectorAll(".kpi-card[data-quick-mode]").forEach((card) => {
    card.addEventListener("click", () => {
      const m = card.getAttribute("data-quick-mode");
      window.switchAppView("practice", { skipAutoInit: true });
      if (m === "high_weight") {
        setPracticeModeUI("high_weight");
        buildPracticeQueue("high_weight");
      } else if (m === "purple_only") {
        setPracticeModeUI("filter_all");
        document.getElementById("pf-status").value = "purple_only";
        buildPracticeQueue("filter_all");
      } else if (m === "mock_35") {
        setPracticeModeUI("mock_exam");
        startNew396MockPaper();
      } else {
        setPracticeModeUI("filter_all");
        document.getElementById("pf-status").value = "ALL";
        buildPracticeQueue("filter_all");
      }
      STATE.renderedTabs.practice = true;
    });
  });

  // 四大刷题模式切换
  document.querySelectorAll("#practice-mode-tabs .mode-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const mode = tab.getAttribute("data-pmode");
      setPracticeModeUI(mode);
      if (mode === "mock_exam") {
        startNew396MockPaper();
      } else {
        buildPracticeQueue(mode);
      }
    });
  });

  // 学科切换联动章节下拉框
  document.getElementById("pf-subject")?.addEventListener("change", (e) => {
    populateChapterDropdown(e.target.value);
    updateFilterMatchCountPreview();
  });

  ["pf-book", "pf-chapter", "pf-group", "pf-status", "pf-tag", "pf-order"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => updateFilterMatchCountPreview());
  });

  document.getElementById("pf-apply-btn")?.addEventListener("click", () => {
    buildPracticeQueue(STATE.practiceMode);
    document.getElementById("practice-filters-bar")?.classList.remove("filters-open");
    showToast(`✅ 已生成 ${STATE.practiceQueue.length} 道题单`);
  });

  // 一键折叠/展开刷题台多维筛选栏（默认收起，不占屏幕）
  document.getElementById("mobile-toggle-filters-btn")?.addEventListener("click", () => {
    const bar = document.getElementById("practice-filters-bar");
    const isOpen = bar?.classList.toggle("filters-open");
    const badge = document.getElementById("mobile-filter-summary-badge");
    if (badge) badge.textContent = isOpen ? "收起筛选 ▲" : "展开筛选 ▼";
  });

  // 模拟卷控制按钮
  document.getElementById("mock-new-paper-btn")?.addEventListener("click", () => startNew396MockPaper());
  document.getElementById("mock-submit-paper-btn")?.addEventListener("click", () => submit396MockPaper());

  // 题面视图切换：文字公式模式 ↔ 原书纯空白扫描图
  document.getElementById("q-view-text-btn")?.addEventListener("click", () => toggleQuestionStemView("text"));
  document.getElementById("q-view-blank-btn")?.addEventListener("click", () => toggleQuestionStemView("blank_img"));

  document.getElementById("q-blank-zoom-btn")?.addEventListener("click", () => {
    const q = STATE.practiceQueue[STATE.currentIndex];
    if (q && q.blank_img) {
      openHighResImageModal(q.blank_img, `${q.question_code} · 原书纯空白扫描页 (p.${q.book_page || q.pdf_page})`);
    }
  });

  // 非选择题自测展开与自评按钮
  document.getElementById("q-reveal-solution-btn")?.addEventListener("click", () => {
    document.getElementById("q-selfeval-judge")?.classList.remove("hidden");
    const q = STATE.practiceQueue[STATE.currentIndex];
    if (q) renderReviewDrawer(q, null, true);
  });

  document.getElementById("q-selfeval-correct-btn")?.addEventListener("click", () => handleSelfEvalVerdict("correct"));
  document.getElementById("q-selfeval-partial-btn")?.addEventListener("click", () => handleSelfEvalVerdict("partial"));
  document.getElementById("q-selfeval-wrong-btn")?.addEventListener("click", () => handleSelfEvalVerdict("wrong"));

  // 快捷动作条：卡在公式上了 / 收藏 / 已稳掌握
  document.getElementById("q-forgot-formula-btn")?.addEventListener("click", () => toggleForgotFormulaFlag());
  document.getElementById("q-star-btn")?.addEventListener("click", () => toggleStarQuestionFlag());
  document.getElementById("q-mastered-btn")?.addEventListener("click", () => markQuestionAsMastered());

  // 上一题 / 提交判题 / 下一题
  document.getElementById("q-prev-btn")?.addEventListener("click", () => navigateQuestion(-1));
  document.getElementById("q-submit-btn")?.addEventListener("click", () => submitCurrentQuestion());
  document.getElementById("q-next-btn")?.addEventListener("click", () => navigateQuestion(1));

  // 第 2 层折叠切换与追加复盘心得
  document.getElementById("toggle-layer2-btn")?.addEventListener("click", () => {
    const body = document.getElementById("layer2-body");
    body?.classList.toggle("hidden");
  });

  document.getElementById("save-custom-note-btn")?.addEventListener("click", () => saveUserCustomReviewNote());

  // 电脑端完整键盘效率流 (A-E / 1-5, Enter, Space, V, F, M)
  window.addEventListener("keydown", (e) => {
    if (!STATE.unlocked || STATE.activeView !== "practice") return;
    const tag = (e.target?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    // 若有弹窗打开则不拦截
    if (!document.querySelector(".modal-backdrop:not(.hidden)")) {
      const key = e.key.toUpperCase();
      const q = STATE.practiceQueue[STATE.currentIndex];
      if (!q) return;

      const keyToOpt = { A: "A", B: "B", C: "C", D: "D", E: "E", "1": "A", "2": "B", "3": "C", "4": "D", "5": "E" };
      if (keyToOpt[key] && q.is_multiple_choice && !STATE.currentSubmitted) {
        e.preventDefault();
        selectOptionChoice(keyToOpt[key]);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (!STATE.currentSubmitted && q.is_multiple_choice && STATE.currentSelectedOption) {
          submitCurrentQuestion();
        } else {
          navigateQuestion(1);
        }
      } else if (e.key === " ") {
        e.preventDefault();
        const drawer = document.getElementById("review-drawer");
        if (drawer) {
          if (drawer.classList.contains("hidden")) {
            renderReviewDrawer(q, STATE.currentSelectedOption, true);
          } else {
            drawer.classList.add("hidden");
          }
        }
      } else if (key === "V") {
        e.preventDefault();
        toggleQuestionStemView(STATE.currentViewMode === "text" ? "blank_img" : "text");
      } else if (key === "F") {
        e.preventDefault();
        toggleForgotFormulaFlag();
      } else if (key === "M") {
        e.preventDefault();
        markQuestionAsMastered();
      }
    }
  });
}

function setPracticeModeUI(mode) {
  STATE.practiceMode = mode;
  document.querySelectorAll("#practice-mode-tabs .mode-tab").forEach((t) => {
    t.classList.toggle("active", t.getAttribute("data-pmode") === mode);
  });

  const filterBar = document.getElementById("practice-filters-bar");
  const mockBar = document.getElementById("mock-exam-bar");
  const mockReport = document.getElementById("mock-report-card");
  const tagGroup = document.getElementById("pf-tag-group");

  if (mode === "mock_exam") {
    filterBar?.classList.add("hidden");
    mockBar?.classList.remove("hidden");
  } else {
    STATE.mockExamActive = false;
    if (STATE.mockTimerInterval) clearInterval(STATE.mockTimerInterval);
    filterBar?.classList.remove("hidden");
    mockBar?.classList.add("hidden");
    mockReport?.classList.add("hidden");
    if (tagGroup) {
      tagGroup.style.display = mode === "tag_assault" ? "flex" : "none";
    }
    if (mode === "high_weight") {
      document.getElementById("pf-status").value = "error_or_purple";
      document.getElementById("pf-order").value = "weight_desc";
    }
  }
}

function populatePracticeFilterDropdowns() {
  const bookSel = document.getElementById("pf-book");
  if (bookSel && STATE.catalog) {
    bookSel.innerHTML =
      `<option value="ALL">全部书目 (${STATE.allQuestions.length})</option>` +
      (STATE.catalog.books || [])
        .map((b) => `<option value="${escapeHtml(b.slug)}">${escapeHtml(b.short_title)} (${b.question_count})</option>`)
        .join("");
  }

  populateChapterDropdown("ALL");

  // 聚合所有考点 topic_tags 与错因 error_tags
  const tagCounts = new Map();
  for (const q of STATE.allQuestions) {
    for (const t of q.error_tags || []) {
      if (t) tagCounts.set(`[错因] ${t}`, (tagCounts.get(`[错因] ${t}`) || 0) + 1);
    }
    for (const t of q.topic_tags || []) {
      if (t) tagCounts.set(`[考点] ${t}`, (tagCounts.get(`[考点] ${t}`) || 0) + 1);
    }
  }
  const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]);
  const tagSel = document.getElementById("pf-tag");
  if (tagSel) {
    tagSel.innerHTML =
      `<option value="ALL">全部错因与考点标签 (${sortedTags.length})</option>` +
      sortedTags
        .slice(0, 120)
        .map(([t, c]) => `<option value="${escapeHtml(t)}">${escapeHtml(t)} (${c}题)</option>`)
        .join("");
  }
}

function populateChapterDropdown(subjectFilter = "ALL") {
  const chSel = document.getElementById("pf-chapter");
  if (!chSel) return;
  const chSet = new Map();
  for (const q of STATE.allQuestions) {
    if (subjectFilter !== "ALL" && q.subject !== subjectFilter) continue;
    const ch = (q.chapter_name || "综合章节").trim();
    chSet.set(ch, (chSet.get(ch) || 0) + 1);
  }
  chSel.innerHTML =
    `<option value="ALL">全部章节</option>` +
    Array.from(chSet.entries())
      .map(([c, cnt]) => `<option value="${escapeHtml(c)}">${escapeHtml(c)} (${cnt})</option>`)
      .join("");
}

function getFilteredQuestionsList() {
  const book = document.getElementById("pf-book")?.value || "ALL";
  const subject = document.getElementById("pf-subject")?.value || "ALL";
  const chapter = document.getElementById("pf-chapter")?.value || "ALL";
  const group = document.getElementById("pf-group")?.value || "ALL";
  const status = document.getElementById("pf-status")?.value || "ALL";
  const tagVal = document.getElementById("pf-tag")?.value || "ALL";

  return STATE.allQuestions.filter((q) => {
    if (book !== "ALL" && q.book_slug !== book) return false;
    if (subject !== "ALL" && q.subject !== subject) return false;
    if (chapter !== "ALL" && q.chapter_name !== chapter) return false;
    if (group !== "ALL" && !(q.question_group || "").includes(group)) return false;

    const rec = STATE.progress.question_records?.[q.q_id];
    const w = getQuestionCurrentWeight(q, STATE.progress);

    if (status === "error_or_purple") {
      if (!q.had_initial_error && !q.had_purple_forget && w < 2.2) return false;
      if (rec?.mastered) return false;
    } else if (status === "error_only") {
      if (!q.had_initial_error) return false;
    } else if (status === "pass2_error") {
      if (!q.had_pass2_error) return false;
    } else if (status === "purple_only") {
      if (!q.had_purple_forget && !rec?.forgot_formula) return false;
    } else if (status === "pass2_all") {
      if (q.study_pass < 2 && !(q.pass_notes || []).some((n) => n.pass_num >= 2)) return false;
    } else if (status === "unpracticed") {
      if (rec && rec.attempts > 0) return false;
    } else if (status === "starred") {
      if (!rec?.starred) return false;
    } else if (status === "mastered") {
      if (!rec?.mastered) return false;
    }

    if (STATE.practiceMode === "tag_assault" && tagVal !== "ALL") {
      const cleanTag = tagVal.replace(/^\[(错因|考点)\]\s*/, "");
      const hasInErr = (q.error_tags || []).includes(cleanTag);
      const hasInTopic = (q.topic_tags || []).includes(cleanTag);
      if (!hasInErr && !hasInTopic) return false;
    }

    return true;
  });
}

function updateFilterMatchCountPreview() {
  const list = getFilteredQuestionsList();
  const el = document.getElementById("pf-match-count");
  if (el) el.textContent = list.length;
}

function buildPracticeQueue(mode, limitCount = 0) {
  let list = [];
  if (mode === "high_weight") {
    list = STATE.allQuestions.filter((q) => {
      const rec = STATE.progress.question_records?.[q.q_id];
      if (rec?.mastered) return false;
      return q.had_initial_error || q.had_purple_forget || getQuestionCurrentWeight(q, STATE.progress) >= 2.0;
    });
    // 按动态权重降序（辅以 ±0.35 微量随机抖动防顺序固化）
    list.sort((a, b) => {
      const wa = getQuestionCurrentWeight(a, STATE.progress) + (Math.random() * 0.4 - 0.2);
      const wb = getQuestionCurrentWeight(b, STATE.progress) + (Math.random() * 0.4 - 0.2);
      return wb - wa;
    });
  } else {
    list = getFilteredQuestionsList();
    const order = document.getElementById("pf-order")?.value || "weight_desc";
    if (order === "weight_desc") {
      list.sort((a, b) => {
        const wa = getQuestionCurrentWeight(a, STATE.progress) + (Math.random() * 0.3 - 0.15);
        const wb = getQuestionCurrentWeight(b, STATE.progress) + (Math.random() * 0.3 - 0.15);
        return wb - wa;
      });
    } else if (order === "random") {
      list = [...list].sort(() => Math.random() - 0.5);
    }
  }

  if (limitCount > 0 && list.length > limitCount) {
    list = list.slice(0, limitCount);
  }

  if (list.length === 0 && STATE.allQuestions.length > 0) {
    list = STATE.allQuestions.slice(0, 20);
  }

  STATE.practiceQueue = list;
  STATE.currentIndex = 0;
  updateFilterMatchCountPreview();
  renderCurrentPracticeQuestion();
  renderQuestionSheetSidebar();
}

/**
 * ⏱️ 396 限时真题模拟卷：严格按考纲真实比例抽 35 题（微积分 21 题 + 线性代数 7 题 + 概率论 7 题），65 分钟倒计时
 */
function startNew396MockPaper() {
  const onlyErrors = document.getElementById("mock-only-errors")?.checked;
  const mcPool = STATE.allQuestions.filter((q) => q.is_multiple_choice);

  const pickBySubject = (subjectName, count) => {
    let subList = mcPool.filter((q) => q.subject === subjectName);
    if (onlyErrors) {
      const errPool = subList.filter((q) => q.had_initial_error || q.had_purple_forget);
      if (errPool.length >= count) subList = errPool;
    }
    const shuffled = [...subList].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, count);
  };

  const paper = [
    ...pickBySubject("微积分", 21),
    ...pickBySubject("线性代数", 7),
    ...pickBySubject("概率论", 7)
  ];

  STATE.practiceQueue = paper;
  STATE.currentIndex = 0;
  STATE.mockExamActive = true;
  STATE.mockSubmitted = false;
  STATE.mockAnswers = {};
  STATE.mockRemainSec = 65 * 60;

  document.getElementById("mock-report-card")?.classList.add("hidden");

  if (STATE.mockTimerInterval) clearInterval(STATE.mockTimerInterval);
  const timerEl = document.getElementById("mock-countdown-display");
  STATE.mockTimerInterval = setInterval(() => {
    if (!STATE.mockExamActive || STATE.mockSubmitted) return;
    STATE.mockRemainSec = Math.max(0, STATE.mockRemainSec - 1);
    if (timerEl) timerEl.textContent = formatSeconds(STATE.mockRemainSec);
    if (STATE.mockRemainSec === 0) {
      submit396MockPaper();
    }
  }, 1000);

  renderCurrentPracticeQuestion();
  renderQuestionSheetSidebar();
  showToast("⏱️ 396 仿真模拟卷已生成（微积分21+线代7+概率7），65分钟倒计时开始！");
}

function submit396MockPaper() {
  if (!STATE.mockExamActive) return;
  STATE.mockSubmitted = true;
  if (STATE.mockTimerInterval) clearInterval(STATE.mockTimerInterval);

  const stats = {
    微积分: { total: 0, correct: 0, overtime: 0 },
    线性代数: { total: 0, correct: 0, overtime: 0 },
    概率论: { total: 0, correct: 0, overtime: 0 }
  };

  let totalCorrect = 0;
  for (const q of STATE.practiceQueue) {
    const sub = stats[q.subject] ? q.subject : "微积分";
    stats[sub].total += 1;
    const ansObj = STATE.mockAnswers[q.q_id];
    const isCorr = Boolean(ansObj && ansObj.choice === q.standard_answer);
    if (isCorr) {
      stats[sub].correct += 1;
      totalCorrect += 1;
    }
    if (ansObj && ansObj.timeSec > 180) {
      stats[sub].overtime += 1;
    }
    // 同步演化权重
    if (ansObj) {
      evolveQuestionWeight(q, STATE.progress, {
        isCorrect: isCorr,
        timeSpentSec: ansObj.timeSec || 60,
        forgotFormula: false,
        manualMastered: false
      });
    }
  }

  const score = totalCorrect * 2;
  const maxScore = STATE.practiceQueue.length * 2;
  const usedMin = Math.round((65 * 60 - STATE.mockRemainSec) / 60);

  const reportEl = document.getElementById("mock-report-card");
  if (reportEl) {
    reportEl.classList.remove("hidden");
    reportEl.innerHTML = `
      <div class="card-title-row">
        <h2>🏆 396 经济类联考数学 · 限时模拟卷成绩诊断报告</h2>
        <span class="badge badge-indigo">总得分：${score} / ${maxScore} 分 · 正确率 ${Math.round((totalCorrect / Math.max(1, STATE.practiceQueue.length)) * 100)}% · 用时 ${usedMin} 分钟</span>
      </div>
      <div class="kpi-strip" style="margin-top:0.75rem;margin-bottom:0;">
        ${Object.entries(stats)
          .map(
            ([sub, st]) => `
          <div class="kpi-card">
            <div class="kpi-num">${st.correct} / ${st.total}</div>
            <div class="kpi-title">${sub} (得分率 ${st.total ? Math.round((st.correct / st.total) * 100) : 0}%)</div>
            <div class="kpi-sub">得分 ${st.correct * 2} 分 · 超时题(>180s) ${st.overtime} 道</div>
          </div>
        `
          )
          .join("")}
        <div class="kpi-card kpi-red">
          <div class="kpi-num">${STATE.practiceQueue.length - totalCorrect} 道</div>
          <div class="kpi-title">本卷错题 / 未答</div>
          <div class="kpi-sub">已自动拉高动态权重纳入攻坚池</div>
        </div>
      </div>
    `;
  }

  renderCurrentPracticeQuestion();
  renderQuestionSheetSidebar();
  triggerDebouncedCloudSync();
}

/**
 * 渲染当前题目与交互区
 */
function renderCurrentPracticeQuestion() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;

  // 切题自动清空 iPad 手写草稿与题面勾画 (方案 B)
  STATE.pencilCtrl?.clearAll();

  STATE.currentSelectedOption = "";
  STATE.currentSubmitted = false;
  STATE.currentForgotFormula = false;
  STATE.currentViewMode = "text";

  // 如果是模拟卷模式，恢复该题之前的已选选项
  if (STATE.mockExamActive && STATE.mockAnswers[q.q_id]) {
    STATE.currentSelectedOption = STATE.mockAnswers[q.q_id].choice;
    if (STATE.mockSubmitted) {
      STATE.currentSubmitted = true;
    }
  }

  // 重置并启动单题计时器
  startSingleQuestionTimer();

  const rec = STATE.progress.question_records?.[q.q_id] || {};
  const curWeight = getQuestionCurrentWeight(q, STATE.progress);

  // 1. 顶部元信息条
  document.getElementById("q-index-pill").textContent = `${STATE.currentIndex + 1} / ${STATE.practiceQueue.length}`;
  const bookTitleMap = {
    zyx_27_800: "800题",
    zyx_27_base: "基础讲义",
    zyx_27_qh: "强化讲义",
    zyx_27_zero: "零基础三角"
  };
  document.getElementById("q-book-badge").textContent = bookTitleMap[q.book_slug] || q.book_slug;
  document.getElementById("q-code-badge").textContent = `#${q.question_code}`;
  document.getElementById("q-group-badge").textContent = q.question_group || "核心题组";
  document.getElementById("q-subject-badge").textContent = `${q.subject} · ${q.chapter_name}`;
  document.getElementById("q-weight-badge").textContent = `⚖️ 权重 ${curWeight.toFixed(1)}`;

  // 历史四色标签徽章
  const flags = [];
  if (q.had_pass2_error) {
    flags.push(`<span class="badge badge-red">🔥 二刷顽固死敌</span>`);
  } else if (q.had_initial_error) {
    flags.push(`<span class="badge badge-red">🔴 一刷红笔错题</span>`);
  }
  if (q.had_purple_forget) {
    flags.push(`<span class="badge badge-purple">🟣 紫笔忘公式/启发</span>`);
  }
  if ((q.pass_notes || []).some((n) => n.pass_num >= 2)) {
    flags.push(`<span class="badge badge-blue">📘 含一刷+二刷双轮笔记</span>`);
  }
  document.getElementById("q-history-flags").innerHTML = flags.join(" ");

  // 2. 题干文字公式渲染
  toggleQuestionStemView("text");
  document.getElementById("q-stem-content").innerHTML = renderMathAndMarkdown(q.stem_md);

  // 3. 选项区 vs 非选择题自测区
  const optListEl = document.getElementById("q-options-list");
  const selfEvalEl = document.getElementById("q-selfeval-box");
  const submitBtn = document.getElementById("q-submit-btn");

  if (q.is_multiple_choice) {
    optListEl?.classList.remove("hidden");
    selfEvalEl?.classList.add("hidden");
    submitBtn?.classList.remove("hidden");

    const keys = Object.keys(q.options || {}).filter((k) => String(q.options[k]).trim() !== "");
    optListEl.innerHTML = keys
      .map((k) => {
        const isSel = STATE.currentSelectedOption === k;
        let stateCls = isSel ? "selected" : "";
        if (STATE.currentSubmitted) {
          stateCls += " locked";
          if (k === q.standard_answer) stateCls += " correct";
          else if (isSel && k !== q.standard_answer) stateCls += " wrong";
        }
        return `
          <button type="button" class="option-item ${stateCls}" data-opt-key="${escapeHtml(k)}">
            <span class="option-key">${escapeHtml(k)}</span>
            <div class="option-tex math-prose">${renderFormulaLatex(q.options[k], false)}</div>
          </button>
        `;
      })
      .join("");

    optListEl.querySelectorAll(".option-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (STATE.currentSubmitted) return;
        selectOptionChoice(btn.getAttribute("data-opt-key"));
      });
    });
  } else {
    // 非选择题（如不定积分百题特训 / 综合解答题）
    optListEl?.classList.add("hidden");
    selfEvalEl?.classList.remove("hidden");
    document.getElementById("q-selfeval-judge")?.classList.add("hidden");
    submitBtn?.classList.add("hidden");
  }

  // 4. 快捷标记按钮状态
  updateQuickToggleButtonsUI(q);

  // 5. 未交题前严格隐藏三层复盘抽屉（模拟卷交卷后自动展开）
  const drawer = document.getElementById("review-drawer");
  if (STATE.currentSubmitted) {
    renderReviewDrawer(q, STATE.currentSelectedOption, false);
  } else {
    drawer?.classList.add("hidden");
  }

  // 调整 iPad 透明勾画画布尺寸
  setTimeout(() => STATE.pencilCtrl?.resizeAll(), 40);
  updateQuestionSheetActiveState();
}

function startSingleQuestionTimer() {
  if (STATE.questionTimerInterval) clearInterval(STATE.questionTimerInterval);
  STATE.questionTimerSec = 0;
  const pill = document.getElementById("q-timer-pill");
  const txt = document.getElementById("q-timer-text");
  if (pill) pill.className = "q-timer-pill";
  if (txt) txt.textContent = "00:00";

  STATE.questionTimerInterval = setInterval(() => {
    if (STATE.currentSubmitted) return;
    STATE.questionTimerSec += 1;
    if (txt) txt.textContent = formatSeconds(STATE.questionTimerSec);
    if (pill) {
      if (STATE.questionTimerSec > 180) {
        pill.className = "q-timer-pill timer-overtime";
      } else if (STATE.questionTimerSec > 120) {
        pill.className = "q-timer-pill timer-warn";
      }
    }
  }, 1000);
}

async function toggleQuestionStemView(viewMode) {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;
  STATE.currentViewMode = viewMode;

  document.getElementById("q-view-text-btn")?.classList.toggle("active", viewMode === "text");
  document.getElementById("q-view-blank-btn")?.classList.toggle("active", viewMode === "blank_img");

  const textEl = document.getElementById("q-text-view");
  const imgViewEl = document.getElementById("q-blank-img-view");
  const imgContainer = document.getElementById("q-blank-img-container");

  if (viewMode === "text") {
    textEl?.classList.remove("hidden");
    imgViewEl?.classList.add("hidden");
  } else {
    textEl?.classList.add("hidden");
    imgViewEl?.classList.remove("hidden");
    document.getElementById("q-blank-page-info").textContent = `${q.book_id} · 原书第 ${q.book_page || q.pdf_page} 页 (单页 WebP 按需懒加载)`;

    if (!q.blank_img) {
      imgContainer.innerHTML = `<div class="empty-hint">本题无关联原书空白扫描页</div>`;
      return;
    }

    imgContainer.innerHTML = `<div class="empty-hint">⏳ 正在按需拉取并缓存单页高清 WebP...</div>`;
    try {
      const url = await loadPrivateWebpImageUrl(q.blank_img, STATE);
      imgContainer.innerHTML = `<img src="${url}" alt="原书空白扫描页" title="点击全屏放大查看" />`;
      imgContainer.querySelector("img")?.addEventListener("click", () => {
        openHighResImageModal(q.blank_img, `${q.question_code} · 原书纯空白扫描页`);
      });
      setTimeout(() => STATE.pencilCtrl?.resizeAll(), 80);
    } catch (err) {
      imgContainer.innerHTML = `<div class="empty-hint">⚠️ ${escapeHtml(err.message)}</div>`;
    }
  }
}

function selectOptionChoice(optKey) {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q || STATE.currentSubmitted) return;
  STATE.currentSelectedOption = optKey;

  document.querySelectorAll("#q-options-list .option-item").forEach((btn) => {
    btn.classList.toggle("selected", btn.getAttribute("data-opt-key") === optKey);
  });

  // 若在 35 题限时模拟卷模式下，点选后直接记录到答卷并自动切下一题（交卷时统一判分）
  if (STATE.mockExamActive && !STATE.mockSubmitted) {
    STATE.mockAnswers[q.q_id] = {
      choice: optKey,
      timeSec: STATE.questionTimerSec,
      isCorrect: optKey === q.standard_answer
    };
    updateQuestionSheetActiveState();
  }
}

function submitCurrentQuestion() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q || !q.is_multiple_choice) return;

  if (STATE.mockExamActive && !STATE.mockSubmitted) {
    if (!STATE.currentSelectedOption) {
      showToast("请先选择一个选项 (A-E)");
      return;
    }
    navigateQuestion(1);
    return;
  }

  if (STATE.currentSubmitted) {
    navigateQuestion(1);
    return;
  }

  if (!STATE.currentSelectedOption) {
    showToast("请先选择一个选项 (A–E) 再提交判题");
    return;
  }

  STATE.currentSubmitted = true;
  const isCorrect = STATE.currentSelectedOption === q.standard_answer;

  // 高亮正确与错误选项
  document.querySelectorAll("#q-options-list .option-item").forEach((btn) => {
    const k = btn.getAttribute("data-opt-key");
    btn.classList.add("locked");
    if (k === q.standard_answer) btn.classList.add("correct");
    else if (k === STATE.currentSelectedOption && !isCorrect) btn.classList.add("wrong");
  });

  // 透明动态权重演化
  const newW = evolveQuestionWeight(q, STATE.progress, {
    isCorrect,
    timeSpentSec: STATE.questionTimerSec,
    forgotFormula: STATE.currentForgotFormula,
    manualMastered: false
  });

  document.getElementById("q-weight-badge").textContent = `⚖️ 权重 ${newW.toFixed(1)}`;
  renderReviewDrawer(q, STATE.currentSelectedOption, false);
  updateQuestionSheetActiveState();
  triggerDebouncedCloudSync();
}

function handleSelfEvalVerdict(verdict) {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;
  STATE.currentSubmitted = true;

  const isCorrect = verdict === "correct" || verdict === "partial";
  const forgot = verdict === "partial" || STATE.currentForgotFormula;
  const newW = evolveQuestionWeight(q, STATE.progress, {
    isCorrect,
    timeSpentSec: STATE.questionTimerSec,
    forgotFormula: forgot,
    manualMastered: false
  });

  document.getElementById("q-weight-badge").textContent = `⚖️ 权重 ${newW.toFixed(1)}`;
  showToast(
    verdict === "correct"
      ? `✅ 自评通过！动态权重已更新为 ${newW}`
      : verdict === "partial"
      ? `⚠️ 已记录公式不熟，权重微调至 ${newW}`
      : `🔥 已加入高权错题攻坚队列，权重升至 ${newW}`
  );
  updateQuestionSheetActiveState();
  triggerDebouncedCloudSync();
}

function toggleForgotFormulaFlag() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;
  STATE.currentForgotFormula = !STATE.currentForgotFormula;
  const rec = STATE.progress.question_records[q.q_id] || { weight: q.weight || 1.0 };
  rec.forgot_formula = STATE.currentForgotFormula;
  if (STATE.currentForgotFormula) {
    rec.weight = Number(Math.min(20.0, (rec.weight || q.weight || 1.0) * 1.15).toFixed(2));
  }
  rec.updated_at = Date.now();
  STATE.progress.question_records[q.q_id] = rec;
  saveLocalProgress(STATE.progress);
  updateQuickToggleButtonsUI(q);
  document.getElementById("q-weight-badge").textContent = `⚖️ 权重 ${getQuestionCurrentWeight(q, STATE.progress).toFixed(1)}`;
  showToast(STATE.currentForgotFormula ? "🟣 已标记「卡在公式上了」，权重已上调 15%" : "已取消忘公式标记");
  triggerDebouncedCloudSync();
}

function toggleStarQuestionFlag() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;
  const rec = STATE.progress.question_records[q.q_id] || { weight: q.weight || 1.0 };
  rec.starred = !rec.starred;
  rec.updated_at = Date.now();
  STATE.progress.question_records[q.q_id] = rec;
  saveLocalProgress(STATE.progress);
  updateQuickToggleButtonsUI(q);
  showToast(rec.starred ? "⭐ 已加入收藏夹" : "已取消收藏");
  triggerDebouncedCloudSync();
}

function markQuestionAsMastered() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;
  const newW = evolveQuestionWeight(q, STATE.progress, {
    isCorrect: true,
    timeSpentSec: STATE.questionTimerSec,
    forgotFormula: false,
    manualMastered: true
  });
  updateQuickToggleButtonsUI(q);
  document.getElementById("q-weight-badge").textContent = `⚖️ 权重 ${newW.toFixed(1)}`;
  showToast("✅ 已标记为「已稳掌握」，权重降至 0.3 并移出高权攻坚队列！");
  triggerDebouncedCloudSync();
}

function updateQuickToggleButtonsUI(q) {
  const rec = STATE.progress.question_records?.[q.q_id] || {};
  document
    .getElementById("q-forgot-formula-btn")
    ?.classList.toggle("active-purple", Boolean(STATE.currentForgotFormula || rec.forgot_formula));
  document.getElementById("q-star-btn")?.classList.toggle("active-star", Boolean(rec.starred));
  document.getElementById("q-mastered-btn")?.classList.toggle("active-master", Boolean(rec.mastered));
}

function navigateQuestion(delta) {
  if (!STATE.practiceQueue.length) return;
  const nextIdx = STATE.currentIndex + delta;
  if (nextIdx < 0) {
    showToast("已经是当前题单第一题");
    return;
  }
  if (nextIdx >= STATE.practiceQueue.length) {
    showToast("🎉 恭喜完成当前题单最后一题！");
    return;
  }
  STATE.currentIndex = nextIdx;
  renderCurrentPracticeQuestion();
}

/**
 * 交题后三层复盘抽屉（第 1 层：100% 官方标准解析；第 2 层：多轮历史四色笔记时间轴；第 3 层：按需四色手写原页高清图 & iPad 草稿）
 */
function renderReviewDrawer(q, userChoice, isSelfEvalPreview = false) {
  const drawer = document.getElementById("review-drawer");
  if (!drawer) return;
  drawer.classList.remove("hidden");

  // 顶栏判分摘要
  const verdictBox = document.getElementById("result-verdict-box");
  const curW = getQuestionCurrentWeight(q, STATE.progress);
  if (isSelfEvalPreview || !q.is_multiple_choice) {
    verdictBox.innerHTML = `<span class="badge badge-indigo">📘 解答/特训题标准步骤对照</span> <span>耗时 ${formatSeconds(STATE.questionTimerSec)} · 当前动态权重 <strong>${curW}</strong></span>`;
  } else {
    const isCorr = userChoice === q.standard_answer;
    verdictBox.innerHTML = isCorr
      ? `<span class="badge badge-success">✅ 回答正确 (${escapeHtml(userChoice)})</span> <span>用时 ${formatSeconds(STATE.questionTimerSec)} · 动态权重已演化至 <strong>${curW}</strong></span>`
      : `<span class="badge badge-red">❌ 回答错误 (你选了 ${escapeHtml(userChoice || "未选")}，标准答案 ${escapeHtml(q.standard_answer)})</span> <span>用时 ${formatSeconds(STATE.questionTimerSec)} · 动态权重已提至 <strong>${curW}</strong></span>`;
  }

  // 第 1 层：100% 官方标准答案与完整解析步骤
  document.getElementById("official-verify-badge").textContent = q.answer_verified
    ? "✅ 100% 官方解析册已核验"
    : "📘 标准解析";
  document.getElementById("review-std-answer").innerHTML = renderFormulaLatex(q.standard_answer || "见解析", false);
  document.getElementById("review-user-answer-compare").textContent =
    userChoice && q.is_multiple_choice ? `(你的选择: ${userChoice})` : "";

  const solHtml = q.standard_solution_md
    ? renderMathAndMarkdown(q.standard_solution_md)
    : "请点击下方「查看四色手写原页图」或唤起「题边追问 AI 助教」获取逐步推导。";
  document.getElementById("review-std-solution").innerHTML = solHtml;

  const allTags = [
    ...(q.topic_tags || []).map((t) => `<span class="badge badge-indigo">🏷️ 考点: ${escapeHtml(t)}</span>`),
    ...(q.error_tags || []).map((t) => `<span class="badge badge-red">🚨 错因: ${escapeHtml(t)}</span>`),
    ...(q.forgotten_formulas || []).map(
      (f) => `<span class="badge badge-purple">🟣 曾忘公式: ${renderFormulaLatex(f, false)}</span>`
    )
  ];
  document.getElementById("review-topic-tags").innerHTML = allTags.join(" ");

  // 第 2 层：多轮历史四色笔记时间轴（一刷 / 二刷 / 复习台追加心得）
  renderPassTimeline(q);

  // 第 3 层：当年四色手写原页高清图 & iPad 已存草稿触发器
  renderAnnotatedImageTriggers(q);
}

function renderPassTimeline(q) {
  const container = document.getElementById("pass-timeline-container");
  if (!container) return;

  const nodesHtml = [];
  const passList = q.pass_notes || [];

  for (const pn of passList) {
    const passTitle =
      pn.pass_num === 1
        ? "一刷原书记录"
        : pn.pass_num === 2
        ? "二刷合订本 · 强化通关记录"
        : `第 ${pn.pass_num} 轮刷题记录`;
    const badgeCls = pn.pass_num === 2 ? "pass-2" : "";

    const lines = [];
    if (pn.blue_choice || pn.blue_notes) {
      lines.push(`
        <div class="note-line pen-blue">
          <strong>🔵 蓝笔初选与初始思路：</strong>
          <div class="math-prose">${pn.blue_choice ? `[当年选 <b>${escapeHtml(pn.blue_choice)}</b>] ` : ""}${renderMathAndMarkdown(pn.blue_notes || "正常推导")}</div>
        </div>
      `);
    }
    if (pn.purple_notes || (pn.forgotten_formulas && pn.forgotten_formulas.length)) {
      const renderedForgotList = (pn.forgotten_formulas || [])
        .map((ff) => renderFormulaLatex(ff, false))
        .join(" ； ");
      lines.push(`
        <div class="note-line pen-purple">
          <strong>🟣 紫笔老师启发与遗忘公式：</strong>
          <div class="math-prose">${renderMathAndMarkdown(pn.purple_notes || "")} ${
        renderedForgotList ? `<br/>曾忘公式：${renderedForgotList}` : ""
      }</div>
        </div>
      `);
    }
    if (pn.red_notes || pn.had_error || (pn.error_tags && pn.error_tags.length)) {
      lines.push(`
        <div class="note-line pen-red">
          <strong>🔴 红笔错题纠错与错因：</strong>
          <div class="math-prose">${renderMathAndMarkdown(pn.red_notes || (pn.had_error ? "当年本题做错" : ""))} ${
        pn.error_tags?.length ? `（错因标签：${escapeHtml(pn.error_tags.join("、"))}）` : ""
      }</div>
        </div>
      `);
    }
    if (lines.length === 0) {
      lines.push(`<div class="text-muted" style="font-size:0.82rem;">本轮一遍做对，无额外红/紫笔错因批注（可查看下方手写原页图）</div>`);
    }

    nodesHtml.push(`
      <div class="timeline-node">
        <div class="timeline-node-head">
          <span class="pass-badge ${badgeCls}">${escapeHtml(passTitle)} (${escapeHtml(pn.source_book_id)})</span>
          <span class="text-muted" style="font-size:0.76rem;">${pn.had_error ? "🔴 本轮做错" : "✅ 本轮做对"} ${pn.had_purple_forget ? "· 🟣 含紫笔批注" : ""}</span>
        </div>
        <div class="four-color-notes-stack">
          ${lines.join("")}
        </div>
      </div>
    `);
  }

  // 用户在复习台追加的自定义文字复盘笔记
  const customList = STATE.progress.custom_notes?.[q.q_id] || [];
  for (const cn of customList) {
    nodesHtml.push(`
      <div class="timeline-node">
        <div class="timeline-node-head">
          <span class="pass-badge pass-custom">✍️ 复习台重刷追加心得</span>
          <span class="text-muted" style="font-size:0.76rem;">${escapeHtml(cn.created_at || "")}</span>
        </div>
        <div class="four-color-notes-stack">
          <div class="note-line pen-black math-prose">${renderMathAndMarkdown(cn.text)}</div>
        </div>
      </div>
    `);
  }

  if (nodesHtml.length === 0) {
    nodesHtml.push(`<div class="text-muted" style="font-size:0.84rem;">本题当年一刷直接做对，尚无红/紫笔错因记录；您可在下方随手追加一条复盘心得。</div>`);
  }

  container.innerHTML = nodesHtml.join("");
}

function saveUserCustomReviewNote() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  const input = document.getElementById("custom-note-input");
  if (!q || !input) return;
  const text = input.value.trim();
  if (!text) return;

  if (!STATE.progress.custom_notes) STATE.progress.custom_notes = {};
  if (!Array.isArray(STATE.progress.custom_notes[q.q_id])) {
    STATE.progress.custom_notes[q.q_id] = [];
  }
  STATE.progress.custom_notes[q.q_id].push({
    text,
    created_at: new Date().toLocaleString("zh-CN")
  });
  input.value = "";
  saveLocalProgress(STATE.progress);
  renderPassTimeline(q);
  showToast("✍️ 复盘心得已保存并加入三端同步队列！");
  triggerDebouncedCloudSync();
}

function renderAnnotatedImageTriggers(q) {
  const triggerBox = document.getElementById("annotated-img-triggers");
  const previewBox = document.getElementById("annotated-preview-container");
  if (!triggerBox || !previewBox) return;

  previewBox.classList.add("hidden");
  previewBox.innerHTML = "";

  const buttons = [];
  const seenPaths = new Set();

  if (q.annotated_img) {
    seenPaths.add(q.annotated_img);
    buttons.push({
      label: "🖼️ 查看一刷四色手写原页高清图",
      path: q.annotated_img,
      title: `${q.question_code} · 一刷四色手写原页 (p.${q.book_page || q.pdf_page})`
    });
  }

  for (const pn of q.pass_notes || []) {
    if (pn.annotated_img && !seenPaths.has(pn.annotated_img)) {
      seenPaths.add(pn.annotated_img);
      buttons.push({
        label: `🖼️ 查看${pn.pass_num === 2 ? "二刷合订本" : `第${pn.pass_num}轮`}四色手写原页图`,
        path: pn.annotated_img,
        title: `${q.question_code} · 第${pn.pass_num}轮四色手写原页`
      });
    }
  }

  // 用户在 iPad 上保存的本题历史手写草稿
  const drafts = (STATE.progress.saved_drafts || []).filter((d) => d.q_id === q.q_id);
  drafts.forEach((d, idx) => {
    buttons.push({
      label: `✏️ 回看已保存手写草稿 #${idx + 1} (${d.created_at || ""})`,
      path: d.path,
      title: `${q.question_code} · iPad 历史手写草稿 (${d.created_at || ""})`
    });
  });

  if (buttons.length === 0) {
    triggerBox.innerHTML = `<span class="text-muted" style="font-size:0.8rem;">本题暂无四色手写原页图</span>`;
    return;
  }

  triggerBox.innerHTML = buttons
    .map(
      (b, idx) =>
        `<button type="button" class="btn btn-sm ${idx === 0 ? "btn-primary" : "btn-secondary"}" data-ann-path="${escapeHtml(b.path)}" data-ann-title="${escapeHtml(b.title)}">${escapeHtml(b.label)}</button>`
    )
    .join("");

  triggerBox.querySelectorAll("button[data-ann-path]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const path = btn.getAttribute("data-ann-path");
      const title = btn.getAttribute("data-ann-title");
      previewBox.classList.remove("hidden");
      previewBox.innerHTML = `<div class="empty-hint">⏳ 正在按需拉取四色手写原页 WebP...</div>`;
      try {
        const url = await loadPrivateWebpImageUrl(path, STATE);
        previewBox.innerHTML = `
          <div style="margin-bottom:0.45rem;display:flex;justify-content:space-between;align-items:center;">
            <span class="text-muted" style="font-size:0.8rem;">${escapeHtml(title)}（点击图片可全屏无级缩放）</span>
            <button type="button" class="btn btn-xs btn-secondary" id="open-ann-fullscreen-btn">🔍 弹窗大图查看</button>
          </div>
          <img src="${url}" alt="${escapeHtml(title)}" />
        `;
        previewBox.querySelector("img")?.addEventListener("click", () => openHighResImageModal(path, title));
        previewBox
          .querySelector("#open-ann-fullscreen-btn")
          ?.addEventListener("click", () => openHighResImageModal(path, title));
      } catch (err) {
        previewBox.innerHTML = `<div class="empty-hint">⚠️ ${escapeHtml(err.message)}</div>`;
      }
    });
  });
}

function renderQuestionSheetSidebar() {
  const grid = document.getElementById("q-sheet-grid");
  const titleEl = document.getElementById("q-sheet-title");
  if (!grid) return;

  if ( titleEl ) {
    titleEl.textContent = STATE.mockExamActive ? "⏱️ 396 模拟卷答题卡 (35题)" : "📋 当前题单导航";
  }

  grid.innerHTML = STATE.practiceQueue
    .map((q, idx) => {
      return `<button type="button" class="sheet-num-btn" data-q-idx="${idx}" title="${escapeHtml(q.question_code)}">${idx + 1}</button>`;
    })
    .join("");

  grid.querySelectorAll(".sheet-num-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      STATE.currentIndex = Number(btn.getAttribute("data-q-idx"));
      renderCurrentPracticeQuestion();
    });
  });

  updateQuestionSheetActiveState();
}

function updateQuestionSheetActiveState() {
  const grid = document.getElementById("q-sheet-grid");
  const progEl = document.getElementById("q-sheet-progress");
  if (!grid) return;

  let doneCount = 0;
  grid.querySelectorAll(".sheet-num-btn").forEach((btn) => {
    const idx = Number(btn.getAttribute("data-q-idx"));
    const q = STATE.practiceQueue[idx];
    btn.classList.toggle("current", idx === STATE.currentIndex);
    btn.classList.remove("done-correct", "done-wrong");

    if (!q) return;
    if (STATE.mockExamActive) {
      const mAns = STATE.mockAnswers[q.q_id];
      if (mAns) {
        doneCount++;
        if (STATE.mockSubmitted) {
          btn.classList.add(mAns.isCorrect ? "done-correct" : "done-wrong");
        } else {
          btn.classList.add("done-correct");
        }
      }
    } else {
      const rec = STATE.progress.question_records?.[q.q_id];
      if (rec && rec.attempts > 0) {
        doneCount++;
        btn.classList.add(rec.correct_count >= rec.wrong_count ? "done-correct" : "done-wrong");
      }
    }
  });

  if (progEl) {
    progEl.textContent = `${doneCount} / ${STATE.practiceQueue.length}`;
  }
}

// ==================== 8. 第四节：iPad Apple Pencil 控制器初始化 ====================
function initPencilController() {
  const scratchCanvas = document.getElementById("scratchpad-canvas");
  const overlayCanvas = document.getElementById("overlay-ink-canvas");
  const scrollWrap = document.getElementById("scratchpad-scroll-wrap");

  STATE.pencilCtrl = new ApplePencilCanvasController({
    scratchCanvas,
    overlayCanvas,
    scrollWrap
  });

  // 四色快捷画笔切换
  document.querySelectorAll(".pen-color-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".pen-color-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tool-eraser-btn")?.classList.remove("active");
      STATE.pencilCtrl.setColor(btn.getAttribute("data-color"));
    });
  });

  // 笔迹粗细切换
  document.querySelectorAll(".pen-sizes .tool-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".pen-sizes .tool-seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.pencilCtrl.setWidth(btn.getAttribute("data-width"));
    });
  });

  // 橡皮擦 / 撤销 / 重做 / 清屏
  const eraserBtn = document.getElementById("tool-eraser-btn");
  eraserBtn?.addEventListener("click", () => {
    const next = !STATE.pencilCtrl.isEraser;
    STATE.pencilCtrl.setEraser(next);
    eraserBtn.classList.toggle("active", next);
  });

  document.getElementById("tool-undo-btn")?.addEventListener("click", () => STATE.pencilCtrl.undo());
  document.getElementById("tool-redo-btn")?.addEventListener("click", () => STATE.pencilCtrl.redo());
  document.getElementById("tool-clear-btn")?.addEventListener("click", () => {
    STATE.pencilCtrl.clearAll();
    showToast("🗑️ 已清空当前草稿与题面勾画");
  });

  // 允许鼠标测试绘制开关
  document.getElementById("allow-mouse-draw-toggle")?.addEventListener("change", (e) => {
    STATE.pencilCtrl.setAllowMouseTest(e.target.checked);
    const badge = document.getElementById("palm-shield-badge");
    if (badge) {
      badge.textContent = e.target.checked
        ? "🖱️ 电脑鼠标测试 + Pencil 绘制已开启"
        : "🛡️ 掌托防误触已激活 (仅限 Pencil)";
    }
  });

  // 草稿纸背景样式切换
  document.getElementById("scratch-bg-select")?.addEventListener("change", (e) => {
    if (!scrollWrap) return;
    scrollWrap.classList.remove("bg-dots", "bg-grid", "bg-blank");
    scrollWrap.classList.add(`bg-${e.target.value}`);
  });

  // 题面勾画层开关
  document.getElementById("enable-overlay-ink-toggle")?.addEventListener("change", (e) => {
    STATE.pencilCtrl.setOverlayEnabled(e.target.checked);
  });

  // 向下扩充草稿纸高度
  document.getElementById("expand-scratchpad-btn")?.addEventListener("click", () => {
    STATE.pencilCtrl.expandScratchpadHeight(480);
    showToast("➕ 草稿纸高度已向下扩充");
  });

  // 💾 保存本次手写草稿 (方案 B：压缩为轻量化 WebP 上传私有库并挂载到该题时间轴)
  document.getElementById("save-handwriting-draft-btn")?.addEventListener("click", async () => {
    const q = STATE.practiceQueue[STATE.currentIndex];
    if (!q) return;
    if (!STATE.pencilCtrl.hasAnyInk()) {
      showToast("画布上还没有任何手写笔迹哦");
      return;
    }
    const webpDataUrl = STATE.pencilCtrl.exportAsWebpDataUrl(`${q.book_slug} #${q.question_code}`);
    await uploadHandwritingDraftWebp(q.q_id, webpDataUrl, STATE.progress);
    renderAnnotatedImageTriggers(q);
  });
}

// ==================== 9. 模块 3：📚 全量公式与易混概念库 + 沉浸翻卡（分页懒渲染 + 容器委托 + 零回流排布） ====================
const FORMULA_PAGE_SIZE = 24;

function initFormulasAndFlashcardsEvents() {
  document.getElementById("jump-to-drills-btn")?.addEventListener("click", () => {
    window.switchAppView("drills");
  });

  document.getElementById("open-flashcard-modal-btn")?.addEventListener("click", () => {
    openFlashcardModal(15);
  });

  // 全局实时搜索：200ms 防抖 + 中文输入法 compositionstart/compositionend 保护
  const searchInput = document.getElementById("formula-global-search");
  if (searchInput) {
    let formulaSearchTimer = null;
    let formulaImeComposing = false;
    const triggerFormulaSearch = () => {
      clearTimeout(formulaSearchTimer);
      formulaSearchTimer = setTimeout(() => {
        STATE.formulaSearchQuery = searchInput.value.trim();
        renderFormulasLibrary();
        renderGlobalCrossSearchResults(STATE.formulaSearchQuery);
      }, 200);
    };
    searchInput.addEventListener("compositionstart", () => {
      formulaImeComposing = true;
    });
    searchInput.addEventListener("compositionend", () => {
      formulaImeComposing = false;
      triggerFormulaSearch();
    });
    searchInput.addEventListener("input", () => {
      if (formulaImeComposing) return;
      triggerFormulaSearch();
    });
  }

  // 视图切换（综合权重榜 / 800题考频榜 / 最常忘榜 / 章节树分类）
  document.querySelectorAll("#formula-view-tabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#formula-view-tabs .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.formulaView = btn.getAttribute("data-fview");
      renderFormulasLibrary();
    });
  });

  // 学科过滤
  document.querySelectorAll("#formula-subject-pills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#formula-subject-pills .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.formulaSubFilter = btn.getAttribute("data-fsub");
      renderFormulasLibrary();
    });
  });

  // 细分类别过滤（只看公式 / 只看易混概念 / 特殊符号 / 含规范函数图 / 紫笔曾忘）
  document.querySelectorAll("#formula-cat-pills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#formula-cat-pills .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.formulaCatFilter = btn.getAttribute("data-fcat");
      renderFormulasLibrary();
    });
  });

  // 容器级单次事件委托：处理「⚡ 拆开考我」「🎯 刷原题」与规范标尺函数图点击放大
  const formulasContainer = document.getElementById("formulas-list-container");
  if (formulasContainer) {
    formulasContainer.addEventListener("click", (e) => {
      const lookupBtn = e.target.closest("button[data-lookup-formula]");
      if (lookupBtn) {
        const fid = lookupBtn.getAttribute("data-lookup-formula");
        const fObj = STATE.formulaMap.get(fid);
        if (fObj) {
          const cardEl = lookupBtn.closest(".formula-card");
          handleFormulaLookupMark(fObj, { cardEl });
        }
        return;
      }

      const drillBtn = e.target.closest("button[data-drill-formula]");
      if (drillBtn) {
        const fid = drillBtn.getAttribute("data-drill-formula");
        const fObj = STATE.formulaMap.get(fid);
        const count = STATE.drillCountMap.get(fid) || 0;
        if (count > 0) {
          STATE.drillFocusedFormulaId = fid;
          STATE.drillTierFilter = "ALL";
          STATE.drillWeaknessTopic = "ALL";
          document.querySelectorAll("#drill-tier-tabs .tier-tab").forEach((t) => {
            t.classList.toggle("active", t.getAttribute("data-dtier") === "ALL");
          });
          window.switchAppView("drills", { skipAutoInit: true });
          buildDrillsQueue();
          showToast(`⚡ 已将《${fObj?.name || fid}》拆碎为 ${count} 道原子题逐条单考！`);
        }
        return;
      }

      const penBtn = e.target.closest("button[data-penetrate-formula]");
      if (penBtn) {
        const fid = penBtn.getAttribute("data-penetrate-formula");
        const fObj = STATE.formulaMap.get(fid);
        if (!fObj || !fObj.related_q_ids?.length) return;
        const matchedQs = fObj.related_q_ids.map((id) => STATE.questionMap.get(id)).filter(Boolean);
        if (matchedQs.length === 0) {
          showToast("未找到匹配的题目记录");
          return;
        }
        STATE.practiceQueue = matchedQs;
        STATE.currentIndex = 0;
        window.switchAppView("practice", { skipAutoInit: true });
        renderCurrentPracticeQuestion();
        renderQuestionSheetSidebar();
        STATE.renderedTabs.practice = true;
        showToast(`🎯 已穿透加载「${fObj.name}」关联的 ${matchedQs.length} 道 800题/讲义真题！`);
        return;
      }

      const plotImg = e.target.closest("img[data-lazy-plot]");
      if (plotImg && plotImg.src) {
        openHighResImageModal(plotImg.getAttribute("data-lazy-plot"), plotImg.alt || "规范标尺函数图像");
      }
    });

    // 容器级捕获委托：折叠区 <details> 首次展开时再懒渲染 KaTeX
    formulasContainer.addEventListener(
      "toggle",
      (e) => {
        const details = e.target;
        if (!details || details.tagName !== "DETAILS" || !details.open) return;
        const fid = details.getAttribute("data-lazy-details");
        if (!fid) return;
        const body = details.querySelector(".fc-more-body");
        if (!body || body.getAttribute("data-details-rendered") === "1") return;
        const f = STATE.formulaMap.get(fid);
        if (!f) return;
        body.innerHTML =
          (f.conditions_md ? `<div><strong>📌 适用条件：</strong>${renderMathAndMarkdown(f.conditions_md)}</div>` : "") +
          (f.symbol_glossary_md
            ? `<div style="margin-top:0.4rem;"><strong>🔣 符号拆解：</strong>${renderMathAndMarkdown(f.symbol_glossary_md)}</div>`
            : "");
        body.setAttribute("data-details-rendered", "1");
      },
      true
    );
  }

  // 分页「加载更多」按钮 + IntersectionObserver 滚动自动无缝追加
  document.getElementById("formulas-load-more-btn")?.addEventListener("click", () => {
    appendNextFormulasBatch();
  });

  const loadMoreWrap = document.getElementById("formulas-load-more-wrap");
  if (loadMoreWrap && typeof IntersectionObserver !== "undefined") {
    STATE.formulaObserver = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((ent) => ent.isIntersecting) &&
          STATE.activeView === "formulas" &&
          STATE.formulaRenderedCount < STATE.formulaFilteredList.length
        ) {
          appendNextFormulasBatch();
        }
      },
      { rootMargin: "320px 0px" }
    );
    STATE.formulaObserver.observe(loadMoreWrap);
  }

  // 划选公式卡单条公式精准标忘悬浮条
  initFormulaSelectionPopover();

  // 沉浸式翻卡事件
  document.getElementById("flashcard-box")?.addEventListener("click", () => flipCurrentFlashcard());
  document.getElementById("fc-flip-btn")?.addEventListener("click", () => flipCurrentFlashcard());
  document.getElementById("fc-forgot-btn")?.addEventListener("click", () => handleFlashcardFeedback(false));
  document.getElementById("fc-know-btn")?.addEventListener("click", () => handleFlashcardFeedback(true));
}

let PENDING_FORMULA_SELECTION = null;

function hideFormulaSelectionPopover() {
  const pop = document.getElementById("formula-selection-popover");
  if (pop) pop.classList.add("hidden");
  PENDING_FORMULA_SELECTION = null;
}

/**
 * 将鼠标划选的 KaTeX 文本转为检索特征，匹配该公式卡下最贴合的原子微练习题
 */
function findBestMatchingSubDrill(formulaId, rawSnippet) {
  const candidates = STATE.drills.filter((d) => d.formula_id === formulaId);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const asciiSnippet = String(rawSnippet || "")
    .replace(/∫/g, " int ")
    .replace(/√/g, " sqrt ")
    .replace(/²/g, "2")
    .replace(/³/g, "3")
    .replace(/π/g, " pi ")
    .replace(/α/g, " alpha ")
    .replace(/∞/g, " infty ")
    .replace(/[−–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  const normFull = normalizeSearchText(asciiSnippet);
  const rawTokens = asciiSnippet
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((t) => t.length >= 2);
  // 提取常见数学函数/关键片段
  const mathKeywords = [
    "arcsin", "arccos", "arctan", "arccot", "sinh", "cosh", "sec", "csc", "tan", "cot", "sin", "cos", "ln", "log", "sqrt", "ax", "ex", "xa"
  ].filter((kw) => normFull.includes(kw));
  const tokens = Array.from(new Set([...rawTokens, ...mathKeywords]));

  let best = candidates[0];
  let bestScore = -1;
  for (const d of candidates) {
    const optText =
      d.options && typeof d.options === "object"
        ? Array.isArray(d.options.pairs)
          ? d.options.pairs.flat().join(" ")
          : Object.values(d.options).join(" ")
        : "";
    const hay = normalizeSearchText(`${d.atomic_tag || ""} ${d.prompt_md || ""} ${d.explanation_md || ""} ${optText}`);
    let score = 0;
    if (normFull.length >= 3 && hay.includes(normFull.slice(0, 18))) {
      score += 12;
    }
    for (const tok of tokens) {
      if (hay.includes(tok)) {
        score += tok.length >= 3 ? 4 : 2;
      }
    }
    if ((d.practice_tier || "pure_memory") === "pure_memory") {
      score += 0.5;
    }
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function handleFormulaLookupMark(fObj, { snippet = "", matchedDrill = null, cardEl = null } = {}) {
  const rec = recordFormulaLookupForget(fObj, STATE.progress, {
    snippet,
    matchedDrillId: matchedDrill?.drill_id || ""
  });
  if (!rec) return;

  // 立即更新卡片上的按钮高亮与错忘计数徽章
  const targetCard =
    cardEl || document.querySelector(`#formulas-list-container .formula-card[data-formula-id="${CSS.escape(fObj.formula_id)}"]`);
  if (targetCard) {
    const btn = targetCard.querySelector("button[data-lookup-formula]");
    if (btn) {
      btn.classList.add("is-boosted");
      btn.textContent = "✅ 已提权 · 稍后优先考你";
    }
    const forgetTotal = (fObj.error_forget_count || 0) + (rec.forgets || 0);
    const badgeRow = targetCard.querySelector(".fc-title-area > div");
    let forgetBadge = targetCard.querySelector("[data-forget-badge]");
    if (forgetBadge) {
      forgetBadge.textContent = `🚨 错忘 ${forgetTotal}`;
    } else if (badgeRow && forgetTotal > 0) {
      badgeRow.insertAdjacentHTML(
        "beforeend",
        `<span class="badge badge-red" data-forget-badge="1">🚨 错忘 ${forgetTotal}</span>`
      );
    }
  }

  // 标记微练习队列待刷新，切过去立刻把刚查过的公式排到前 3-5 题！
  STATE.renderedTabs.drills = false;
  triggerDebouncedCloudSync();

  if (snippet) {
    const targetName = matchedDrill?.atomic_tag ? `${fObj.name} · ${matchedDrill.atomic_tag}` : fObj.name;
    showToast(`📌 已精准标忘提权「${targetName}」· 稍后「⚡ 碎片秒刷」优先考你！`);
  } else {
    showToast(`📌 已提权《${fObj.name}》· 稍后切到「⚡ 碎片秒刷」将优先考你！`);
  }
}

function initFormulaSelectionPopover() {
  const pop = document.getElementById("formula-selection-popover");
  const markBtn = document.getElementById("formula-selection-mark-btn");
  const formulasContainer = document.getElementById("formulas-list-container");
  if (!pop || !markBtn || !formulasContainer) return;

  const inspectSelection = () => {
    if (STATE.activeView !== "formulas") {
      hideFormulaSelectionPopover();
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      hideFormulaSelectionPopover();
      return;
    }
    const rawText = sel.toString().replace(/\s+/g, " ").trim();
    if (!rawText) {
      hideFormulaSelectionPopover();
      return;
    }
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const latexBox = el?.closest(".fc-latex-box");
    const card = latexBox?.closest(".formula-card[data-formula-id]");
    if (!latexBox || !card) {
      hideFormulaSelectionPopover();
      return;
    }

    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      hideFormulaSelectionPopover();
      return;
    }

    PENDING_FORMULA_SELECTION = {
      formulaId: card.getAttribute("data-formula-id"),
      snippet: rawText.slice(0, 100),
      cardEl: card
    };

    pop.classList.remove("hidden");
    const popW = pop.offsetWidth || 230;
    const popH = pop.offsetHeight || 42;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left + rect.width / 2 - popW / 2));
    const top = rect.top > popH + 18 ? rect.top - popH - 10 : Math.min(window.innerHeight - popH - 12, rect.bottom + 10);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  };

  formulasContainer.addEventListener("mouseup", () => setTimeout(inspectSelection, 10));
  formulasContainer.addEventListener("touchend", () => setTimeout(inspectSelection, 40));

  let selTimer = null;
  document.addEventListener("selectionchange", () => {
    if (STATE.activeView !== "formulas") return;
    clearTimeout(selTimer);
    selTimer = setTimeout(inspectSelection, 120);
  });

  // 阻止 mousedown 导致选区提前被清空
  markBtn.addEventListener("mousedown", (e) => {
    e.preventDefault();
  });

  markBtn.addEventListener("click", () => {
    if (!PENDING_FORMULA_SELECTION) return;
    const { formulaId, snippet, cardEl } = PENDING_FORMULA_SELECTION;
    const fObj = STATE.formulaMap.get(formulaId);
    if (fObj) {
      const matchedDrill = findBestMatchingSubDrill(formulaId, snippet);
      handleFormulaLookupMark(fObj, { snippet, matchedDrill, cardEl });
    }
    try {
      window.getSelection()?.removeAllRanges();
    } catch {}
    hideFormulaSelectionPopover();
  });

  document.addEventListener("mousedown", (e) => {
    if (!pop.classList.contains("hidden") && !pop.contains(e.target)) {
      hideFormulaSelectionPopover();
    }
  });
  window.addEventListener("scroll", () => {
    if (!pop.classList.contains("hidden")) hideFormulaSelectionPopover();
  }, { passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideFormulaSelectionPopover();
  });
}

function getFilteredFormulas() {
  const normTerms = tokenizeNormalizedQuery(STATE.formulaSearchQuery);
  return STATE.formulas.filter((f) => {
    if (STATE.formulaSubFilter !== "ALL" && f.subject !== STATE.formulaSubFilter) return false;
    if (STATE.formulaCatFilter === "formula" && f.item_category !== "formula") return false;
    if (STATE.formulaCatFilter === "concept" && f.item_category !== "concept") return false;
    if (STATE.formulaCatFilter === "symbol" && f.item_category !== "symbol") return false;
    if (STATE.formulaCatFilter === "has_plot" && !f.plot_img) return false;
    if (STATE.formulaCatFilter === "high_forget" && f.error_forget_count <= 0 && f.source_type !== "purple_forget") {
      return false;
    }

    if (normTerms.length > 0 && !matchesPreNormalized(f._normHay, normTerms)) {
      return false;
    }
    return true;
  });
}

/**
 * 静态预判公式卡是否应直接跨全行 (.card-wide)：
 * 包含多列矩阵、长 aligned/cases 块、或单行 LaTeX 较长时直接判为宽卡
 */
function shouldFormulaBeWide(f, totalFilteredCount) {
  if (totalFilteredCount === 1) return true;
  const tex = String(f.latex || "");
  if (/\\begin\{(aligned|align\*?|pmatrix|vmatrix|bmatrix|Bmatrix|array|cases)\}/.test(tex)) {
    return true;
  }
  const lines = tex.split(/\\\\|\n/);
  const maxLineLen = Math.max(
    ...lines.map((l) => l.replace(/\\(text|mathrm|left|right|quad|qquad|displaystyle)\b/g, "").length)
  );
  return maxLineLen >= 68;
}

/**
 * 严格两阶段「批量先读后写」自适应排布引擎（0 Layout Thrashing + 增量 data-layout-done 标记）：
 * - 仅测量尚未打 data-layout-done="1" 标记的新卡片（窗口 resize 防抖 250ms 后传入 forceAll=true 才重置重测）；
 * - Pass 1：一次性读完所有未标 .card-wide 卡片的 scrollWidth > clientWidth + 4 -> 统一批量添加 .card-wide；
 * - Pass 2（下一帧）：一次性读完仍超宽 .katex-display 的目标字号比例 -> 统一批量写入 font-size（下限 0.78em）并标记完成！
 */
function adjustFormulaCardsLayout(forceAll = false) {
  const container = document.getElementById("formulas-list-container");
  if (!container || STATE.activeView !== "formulas") return;

  if (forceAll) {
    const doneCards = container.querySelectorAll('.formula-card[data-layout-done="1"]');
    doneCards.forEach((card) => {
      card.removeAttribute("data-layout-done");
      if (card.getAttribute("data-auto-wide") === "1") {
        card.classList.remove("card-wide");
        card.removeAttribute("data-auto-wide");
      }
      card.querySelectorAll(".fc-latex-box .katex").forEach((kt) => {
        kt.style.fontSize = "";
      });
    });
  }

  requestAnimationFrame(() => {
    const pendingCards = Array.from(container.querySelectorAll('.formula-card:not([data-layout-done="1"])'));
    if (pendingCards.length === 0) return;

    // Pass 1 · 读阶段：集中读取所有非宽卡是否溢出
    const toWiden = [];
    for (let i = 0; i < pendingCards.length; i++) {
      const card = pendingCards[i];
      if (card.classList.contains("card-wide")) continue;
      const box = card.querySelector(".fc-latex-box");
      if (!box) continue;
      const kd = box.querySelector(".katex-display") || box;
      if (box.scrollWidth > box.clientWidth + 4 || kd.scrollWidth > kd.clientWidth + 4) {
        toWiden.push(card);
      }
    }

    // Pass 1 · 写阶段：统一批量升级为 .card-wide
    for (let i = 0; i < toWiden.length; i++) {
      toWiden[i].classList.add("card-wide");
      toWiden[i].setAttribute("data-auto-wide", "1");
    }

    // Pass 2（下一帧等待跨行重排生效）：集中读 -> 集中写字号缩放并打 data-layout-done="1"
    requestAnimationFrame(() => {
      const fontWrites = [];

      for (let i = 0; i < pendingCards.length; i++) {
        const card = pendingCards[i];
        const box = card.querySelector(".fc-latex-box");
        if (!box) continue;
        const availW = box.clientWidth - 8;
        if (availW <= 60) continue;

        const displays = box.querySelectorAll(".katex-display");
        if (displays.length > 0) {
          for (let j = 0; j < displays.length; j++) {
            const disp = displays[j];
            const kt = disp.querySelector(".katex");
            if (!kt) continue;
            const sw = Math.max(disp.scrollWidth, kt.scrollWidth);
            if (sw > availW + 2) {
              const ratio = availW / sw;
              const scaledEm = Math.max(0.78, Number((1.15 * ratio).toFixed(3)));
              fontWrites.push({ el: kt, em: scaledEm });
            }
          }
        } else if (box.scrollWidth > box.clientWidth + 2) {
          const kt = box.querySelector(".katex");
          if (kt) {
            const ratio = availW / box.scrollWidth;
            const scaledEm = Math.max(0.78, Number((1.1 * ratio).toFixed(3)));
            fontWrites.push({ el: kt, em: scaledEm });
          }
        }
      }

      // Pass 2 · 写阶段：一次性批量写入微缩字号与完成标记
      for (let i = 0; i < fontWrites.length; i++) {
        fontWrites[i].el.style.setProperty("font-size", `${fontWrites[i].em}em`, "important");
      }
      for (let i = 0; i < pendingCards.length; i++) {
        pendingCards[i].setAttribute("data-layout-done", "1");
      }
    });
  });
}

function hydrateLazyFormulaPlots(container) {
  container.querySelectorAll("img[data-lazy-plot]:not([data-plot-loaded])").forEach(async (imgEl) => {
    imgEl.setAttribute("data-plot-loaded", "1");
    const rel = imgEl.getAttribute("data-lazy-plot");
    try {
      const url = await loadPrivateWebpImageUrl(rel, STATE);
      imgEl.src = url;
    } catch {}
  });
}

function updateFormulasLoadMoreUI() {
  const wrap = document.getElementById("formulas-load-more-wrap");
  const btn = document.getElementById("formulas-load-more-btn");
  if (!wrap || !btn) return;
  const remain = STATE.formulaFilteredList.length - STATE.formulaRenderedCount;
  if (remain > 0) {
    wrap.classList.remove("hidden");
    btn.textContent = `加载更多公式（剩余 ${remain} 张）`;
  } else {
    wrap.classList.add("hidden");
  }
}

function appendNextFormulasBatch() {
  const container = document.getElementById("formulas-list-container");
  if (!container) return;
  const total = STATE.formulaFilteredList.length;
  if (STATE.formulaRenderedCount >= total) {
    updateFormulasLoadMoreUI();
    return;
  }

  const start = STATE.formulaRenderedCount;
  const end = Math.min(total, start + FORMULA_PAGE_SIZE);
  const slice = STATE.formulaFilteredList.slice(start, end);
  const html = slice.map((f) => renderSingleFormulaCardHtml(f, total)).join("");

  container.insertAdjacentHTML("beforeend", html);
  STATE.formulaRenderedCount = end;

  hydrateLazyFormulaPlots(container);
  updateFormulasLoadMoreUI();
  adjustFormulaCardsLayout(false);
}

function renderFormulasLibrary() {
  const container = document.getElementById("formulas-list-container");
  if (!container) return;

  STATE.renderedTabs.formulas = true;

  const list = getFilteredFormulas();
  if (STATE.formulaView === "rank_weight") {
    list.sort((a, b) => getFormulaCurrentWeight(b, STATE.progress) - getFormulaCurrentWeight(a, STATE.progress));
  } else if (STATE.formulaView === "rank_freq") {
    list.sort((a, b) => (b.freq_in_800 || 0) - (a.freq_in_800 || 0));
  } else if (STATE.formulaView === "rank_forget") {
    list.sort((a, b) => {
      const fb = (b.error_forget_count || 0) + (STATE.progress.formula_records?.[b.formula_id]?.forgets || 0) * 2;
      const fa = (a.error_forget_count || 0) + (STATE.progress.formula_records?.[a.formula_id]?.forgets || 0) * 2;
      return fb - fa;
    });
  } else if (STATE.formulaView === "chapter_tree") {
    list.sort((a, b) => `${a.subject}_${a.chapter_name}`.localeCompare(`${b.subject}_${b.chapter_name}`, "zh-CN"));
  }

  STATE.formulaFilteredList = list;
  STATE.formulaRenderedCount = 0;

  if (list.length === 0) {
    container.innerHTML = `<div class="card empty-hint" style="grid-column:1/-1;">没有找到匹配的公式或易混概念条目</div>`;
    updateFormulasLoadMoreUI();
    return;
  }

  container.innerHTML = "";
  appendNextFormulasBatch();
}

function renderSingleFormulaCardHtml(f, totalFilteredCount = 2) {
  const catMap = {
    formula: { label: "📐 核心公式", cls: "cat-formula", badge: "badge-indigo" },
    concept: { label: "🧠 易混概念辨析", cls: "cat-concept", badge: "badge-purple" },
    symbol: { label: "🔣 特殊符号定义", cls: "cat-symbol", badge: "badge-neutral" }
  };
  const catInfo = catMap[f.item_category] || catMap.formula;
  const fRec = STATE.progress.formula_records?.[f.formula_id];
  const isLookupBoosted = isFormulaLookupBoostActive(fRec);
  const forgetCnt = (f.error_forget_count || 0) + (fRec?.forgets || 0);
  const relCount = (f.related_q_ids || []).length;
  const atomicDrillCount = STATE.drillCountMap.get(f.formula_id) || 0;
  const wideCls = shouldFormulaBeWide(f, totalFilteredCount) ? "card-wide" : "";

  return `
    <article class="formula-card ${catInfo.cls} ${wideCls}" data-formula-id="${escapeHtml(f.formula_id)}">
      <div class="fc-card-head">
        <div class="fc-title-area">
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;align-items:center;">
            <span class="badge ${catInfo.badge}">${catInfo.label}</span>
            <span class="badge badge-neutral">${escapeHtml(f.subject)} · ${escapeHtml(f.chapter_name)}</span>
            <span class="badge badge-indigo">🔥 考频 ${f.freq_in_800 || 0}</span>
            ${forgetCnt > 0 ? `<span class="badge badge-red" data-forget-badge="1">🚨 错忘 ${forgetCnt}</span>` : ""}
          </div>
          <h3 class="fc-big-title">${escapeHtml(f.name)}</h3>
        </div>
        <div class="fc-data-badges">
          <button type="button" class="btn btn-sm btn-lookup-forget ${isLookupBoosted ? "is-boosted" : ""}" data-lookup-formula="${escapeHtml(f.formula_id)}">${
            isLookupBoosted ? "✅ 已提权 · 稍后优先考你" : "📌 刚查过/没想起"
          }</button>
          ${
            atomicDrillCount > 0
              ? `<button type="button" class="btn btn-sm btn-primary atomic-quiz-me-btn" data-drill-formula="${escapeHtml(f.formula_id)}">⚡ 拆开考我 (${atomicDrillCount}题)</button>`
              : ""
          }
          ${
            relCount > 0
              ? `<button type="button" class="btn btn-sm btn-secondary" data-penetrate-formula="${escapeHtml(f.formula_id)}">🎯 刷原题 (${relCount})</button>`
              : ""
          }
        </div>
      </div>

      <!-- 核心大公式直接醒目展示 -->
      <div class="fc-latex-box math-prose">${renderFormulaLatex(f.latex, true)}</div>

      ${
        f.plot_img
          ? `<div class="fc-plot-box">
               <img data-lazy-plot="${escapeHtml(f.plot_img)}" alt="${escapeHtml(f.name)} 规范标尺函数图" />
             </div>`
          : ""
      }

      ${
        f.common_traps_md
          ? `<div class="fc-detail-row row-trap math-prose"><strong>⚠️ 避坑重点：</strong>${renderMathAndMarkdown(f.common_traps_md)}</div>`
          : ""
      }
      ${
        f.counterexamples_md
          ? `<div class="fc-detail-row row-counter math-prose"><strong>⚡ 秒杀反例：</strong>${renderMathAndMarkdown(f.counterexamples_md)}</div>`
          : ""
      }

      ${
        f.conditions_md || f.symbol_glossary_md
          ? `<details class="fc-more-details" data-lazy-details="${escapeHtml(f.formula_id)}">
               <summary>📖 展开适用条件与符号说明</summary>
               <div class="fc-more-body math-prose" data-details-rendered="0"></div>
             </details>`
          : ""
      }
    </article>
  `;
}

function renderGlobalCrossSearchResults(query) {
  const box = document.getElementById("global-search-cross-results");
  if (!box) return;
  const normTerms = tokenizeNormalizedQuery(query);
  if (!query || normTerms.join("").length < 2) {
    box.classList.add("hidden");
    return;
  }

  const matchedKps = [];
  for (let i = 0; i < STATE.allKps.length && matchedKps.length < 6; i++) {
    if (matchesPreNormalized(STATE.allKps[i]._normHay, normTerms)) {
      matchedKps.push(STATE.allKps[i]);
    }
  }
  const matchedQs = [];
  for (let i = 0; i < STATE.allQuestions.length && matchedQs.length < 12; i++) {
    if (matchesPreNormalized(STATE.allQuestions[i]._normHay, normTerms)) {
      matchedQs.push(STATE.allQuestions[i]);
    }
  }

  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="card-title-row">
      <h3>🌐 全局跨库检索「${escapeHtml(query)}」关联资产</h3>
      <div style="display:flex;gap:0.5rem;">
        <span class="badge badge-indigo">匹配讲义知识点 ${matchedKps.length}+ 条</span>
        <span class="badge badge-red">匹配题库原题 ${matchedQs.length}+ 道</span>
        ${
          matchedQs.length > 0
            ? `<button type="button" id="cross-search-practice-btn" class="btn btn-xs btn-primary">一键开刷这 ${matchedQs.length} 道关联题 →</button>`
            : ""
        }
      </div>
    </div>
    ${
      matchedKps.length > 0
        ? `<div style="display:flex;flex-wrap:wrap;gap:0.45rem;margin-top:0.4rem;">
            ${matchedKps
              .map(
                (k) =>
                  `<span class="badge badge-neutral">📘 [${escapeHtml(k.book_slug)}] ${escapeHtml(k.title)}</span>`
              )
              .join("")}
           </div>`
        : ""
    }
  `;

  document.getElementById("cross-search-practice-btn")?.addEventListener("click", () => {
    STATE.practiceQueue = matchedQs;
    STATE.currentIndex = 0;
    window.switchAppView("practice", { skipAutoInit: true });
    renderCurrentPracticeQuestion();
    renderQuestionSheetSidebar();
    STATE.renderedTabs.practice = true;
  });
}

// 沉浸式翻卡模式
function openFlashcardModal(count = 10) {
  const sorted = [...STATE.formulas].sort(
    (a, b) => getFormulaCurrentWeight(b, STATE.progress) - getFormulaCurrentWeight(a, STATE.progress)
  );
  STATE.flashcardQueue = sorted.slice(0, count);
  STATE.flashcardIndex = 0;
  STATE.flashcardFlipped = false;
  openModal("modal-flashcard");
  renderCurrentFlashcard();
}

async function renderCurrentFlashcard() {
  const f = STATE.flashcardQueue[STATE.flashcardIndex];
  if (!f) {
    closeModal("modal-flashcard");
    showToast("🎉 今日遗忘公式与概念闪卡已全部过完！");
    return;
  }

  STATE.flashcardFlipped = false;
  document.getElementById("fc-progress-text").textContent = `${STATE.flashcardIndex + 1} / ${STATE.flashcardQueue.length}`;
  document.getElementById("fc-front")?.classList.remove("hidden");
  document.getElementById("fc-back")?.classList.add("hidden");

  document.getElementById("fc-badges").innerHTML = `
    <span class="badge badge-indigo">${escapeHtml(f.subject)} · ${escapeHtml(f.chapter_name)}</span>
    <span class="badge badge-red">🔥 800题考频 ${f.freq_in_800 || 0}</span>
  `;
  document.getElementById("fc-name").textContent = f.name;
  document.getElementById("fc-latex").innerHTML = renderFormulaLatex(f.latex, true);

  const plotWrap = document.getElementById("fc-plot-wrap");
  if (f.plot_img && plotWrap) {
    plotWrap.classList.remove("hidden");
    try {
      const url = await loadPrivateWebpImageUrl(f.plot_img, STATE);
      plotWrap.innerHTML = `<img src="${url}" style="max-width:100%;max-height:190px;border-radius:8px;" alt="规范函数图" />`;
    } catch {
      plotWrap.classList.add("hidden");
    }
  } else if (plotWrap) {
    plotWrap.classList.add("hidden");
  }

  document.getElementById("fc-details").innerHTML = `
    ${f.conditions_md ? `<p><strong>📌 条件：</strong>${renderMathAndMarkdown(f.conditions_md)}</p>` : ""}
    ${f.common_traps_md ? `<p style="color:var(--status-warn-fg);"><strong>⚠️ 易混陷阱：</strong>${renderMathAndMarkdown(f.common_traps_md)}</p>` : ""}
    ${f.counterexamples_md ? `<p style="color:var(--pen-red-fg);"><strong>⚡ 经典反例：</strong>${renderMathAndMarkdown(f.counterexamples_md)}</p>` : ""}
  `;
}

function flipCurrentFlashcard() {
  STATE.flashcardFlipped = !STATE.flashcardFlipped;
  document.getElementById("fc-front")?.classList.toggle("hidden", STATE.flashcardFlipped);
  document.getElementById("fc-back")?.classList.toggle("hidden", !STATE.flashcardFlipped);
}

function handleFlashcardFeedback(remembered) {
  const f = STATE.flashcardQueue[STATE.flashcardIndex];
  if (!f) return;
  evolveFormulaWeight(f.formula_id, f.weight, STATE.progress, remembered);
  if (!remembered) {
    // 答忘回炉：追加到当前队列末尾
    STATE.flashcardQueue.push(f);
    showToast("⚠️ 已提权并加入本轮末尾回炉重记");
  }
  STATE.flashcardIndex += 1;
  renderCurrentFlashcard();
  if (STATE.activeView === "formulas") {
    renderFormulasLibrary();
  } else {
    STATE.renderedTabs.formulas = false;
  }
  triggerDebouncedCloudSync();
}

// ==================== 10. 模块 3.3：⚡ 公式与概念实战辨析工坊 + 🎯 我的真题弱点特训 ====================
function initDrillsWorkshopEvents() {
  // 四轨模式切换栏 (⚡ 碎片秒刷 / 💡 破题第一思路 / 🧮 公式代入小计算 / 🎯 我的真题弱点特训)
  document.querySelectorAll("#drill-tier-tabs .tier-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#drill-tier-tabs .tier-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const nextTier = tab.getAttribute("data-dtier");
      STATE.drillTierFilter = nextTier;
      if (nextTier === "weakness") {
        STATE.drillFocusedFormulaId = "";
      } else {
        STATE.drillWeaknessTopic = "ALL";
      }
      buildDrillsQueue();
    });
  });

  // 动态真题弱点专题子胶囊栏：单次容器委托
  document.getElementById("drill-weakness-topics-bar")?.addEventListener("click", (e) => {
    const pill = e.target.closest(".weakness-topic-pill[data-wtopic]");
    if (!pill) return;
    STATE.drillWeaknessTopic = pill.getAttribute("data-wtopic");
    buildDrillsQueue();
  });

  // 退出单张公式大表拆碎专项
  document.getElementById("drill-exit-focused-btn")?.addEventListener("click", () => {
    STATE.drillFocusedFormulaId = "";
    if (STATE.drillTierFilter === "ALL") {
      STATE.drillTierFilter = "pure_memory";
      document.querySelectorAll("#drill-tier-tabs .tier-tab").forEach((t) => {
        t.classList.toggle("active", t.getAttribute("data-dtier") === "pure_memory");
      });
    }
    buildDrillsQueue();
    showToast("已恢复全库微练习抽题");
  });

  document.querySelectorAll("#drill-type-pills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#drill-type-pills .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.drillTypeFilter = btn.getAttribute("data-dtype");
      buildDrillsQueue();
    });
  });

  document.getElementById("drill-subject-select")?.addEventListener("change", (e) => {
    STATE.drillSubFilter = e.target.value;
    buildDrillsQueue();
  });

  document.getElementById("drill-cat-select")?.addEventListener("change", (e) => {
    STATE.drillCatFilter = e.target.value;
    buildDrillsQueue();
  });

  document.getElementById("drill-prev-btn")?.addEventListener("click", () => {
    if (STATE.drillIndex > 0) {
      STATE.drillIndex--;
      renderCurrentDrillItem();
    }
  });

  document.getElementById("drill-next-btn")?.addEventListener("click", () => {
    if (STATE.drillIndex < STATE.drillQueue.length - 1) {
      STATE.drillIndex++;
      renderCurrentDrillItem();
    } else {
      buildDrillsQueue();
      showToast("🔄 已为您重新洗牌新一轮实战辨析题！");
    }
  });

  document.getElementById("drill-view-formula-btn")?.addEventListener("click", () => {
    const d = STATE.drillQueue[STATE.drillIndex];
    if (!d) return;
    const f = STATE.formulaMap.get(d.formula_id);
    window.switchAppView("formulas", { skipAutoInit: true });
    if (f) {
      const searchEl = document.getElementById("formula-global-search");
      if (searchEl) {
        searchEl.value = f.name;
        STATE.formulaSearchQuery = f.name;
      }
      renderFormulasLibrary();
    } else if (!STATE.renderedTabs.formulas) {
      renderFormulasLibrary();
    }
  });

  // 🎲 让 AI 针对最常混的概念/公式实时再出一组找茬题
  document.getElementById("drill-ai-generate-btn")?.addEventListener("click", async () => {
    const btn = document.getElementById("drill-ai-generate-btn");
    const origText = btn.textContent;
    try {
      btn.disabled = true;
      btn.textContent = "⏳ AI 正在针对薄弱点命题...";
      const weakFormulas = [...STATE.formulas].sort(
        (a, b) => getFormulaCurrentWeight(b, STATE.progress) - getFormulaCurrentWeight(a, STATE.progress)
      );
      const newDrill = await generateAiFormulaDrill(weakFormulas);
      const aiDrillItem = {
        drill_id: `ai_drill_${Date.now()}`,
        formula_id: weakFormulas[0]?.formula_id || "",
        item_category: "concept",
        subject: newDrill.subject || "微积分",
        chapter_name: newDrill.chapter_name || "AI 实时针对性辨析",
        drill_type: "error_spot",
        prompt_md: newDrill.prompt_md,
        options: newDrill.options,
        correct_answer: newDrill.correct_answer,
        explanation_md: newDrill.explanation_md,
        trap_highlight_md: newDrill.trap_highlight_md,
        counterexample_md: newDrill.counterexample_md
      };
      STATE.drillQueue.splice(STATE.drillIndex, 0, aiDrillItem);
      renderCurrentDrillItem();
      showToast("🎲 AI 新鲜辨析题已就绪！");
    } catch (err) {
      showToast(`⚠️ ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  });
}

function renderWeaknessTopicPills() {
  const bar = document.getElementById("drill-weakness-topics-bar");
  if (!bar) return;

  if (STATE.drillTierFilter !== "weakness") {
    bar.classList.add("hidden");
    return;
  }

  bar.classList.remove("hidden");
  const pillsHtml = [
    `<button type="button" class="weakness-topic-pill ${STATE.drillWeaknessTopic === "ALL" ? "active" : ""}" data-wtopic="ALL">🎯 全部弱点 (${STATE.weaknessTotalCount})</button>`,
    ...STATE.weaknessTopics.map(
      (item) =>
        `<button type="button" class="weakness-topic-pill ${STATE.drillWeaknessTopic === item.topic ? "active" : ""}" data-wtopic="${escapeHtml(
          item.topic
        )}">${escapeHtml(item.topic)} (${item.count})</button>`
    )
  ];
  bar.innerHTML = pillsHtml.join("");
}

function buildDrillsQueue() {
  STATE.renderedTabs.drills = true;

  const formulaWeightMap = new Map();
  for (const f of STATE.formulas) {
    formulaWeightMap.set(f.formula_id, getFormulaCurrentWeight(f, STATE.progress));
  }

  // 更新四轨模式题量统计与动态弱点专题栏
  let pureTotal = 0;
  let firstTotal = 0;
  let applyTotal = 0;
  for (const d of STATE.drills) {
    const t = d.practice_tier || "pure_memory";
    if (t === "pure_memory") pureTotal++;
    else if (t === "first_step") firstTotal++;
    else if (t === "quick_apply") applyTotal++;
  }
  const pureEl = document.getElementById("tier-count-pure");
  const firstEl = document.getElementById("tier-count-first");
  const applyEl = document.getElementById("tier-count-apply");
  const weakTitleEl = document.getElementById("tier-title-weakness");
  const weakSubEl = document.getElementById("tier-count-weakness");
  if (pureEl) pureEl.textContent = `${pureTotal} 题 · 纯公式/口诀/概念`;
  if (firstEl) firstEl.textContent = `${firstTotal} 题 · 错题/紫笔 5秒定武器`;
  if (applyEl) applyEl.textContent = `${applyTotal} 题 · 带具体数轻量应用`;
  if (weakTitleEl) weakTitleEl.textContent = `🎯 我的真题弱点特训 (${STATE.weaknessTotalCount})`;
  if (weakSubEl) weakSubEl.textContent = `${STATE.weaknessTopics.length} 大真题自查弱点专题`;

  renderWeaknessTopicPills();

  const focusedBar = document.getElementById("drill-focused-formula-bar");
  const focusedTitle = document.getElementById("drill-focused-formula-title");
  if (STATE.drillFocusedFormulaId) {
    const fObj = STATE.formulaMap.get(STATE.drillFocusedFormulaId);
    focusedBar?.classList.remove("hidden");
    if (focusedTitle) {
      focusedTitle.textContent = `${fObj?.name || STATE.drillFocusedFormulaId}（共拆解 ${
        STATE.drillCountMap.get(STATE.drillFocusedFormulaId) || 0
      } 道原子题）`;
    }
  } else {
    focusedBar?.classList.add("hidden");
  }

  const matchesCoreFilters = (d, includeType = true) => {
    if (STATE.drillFocusedFormulaId && d.formula_id !== STATE.drillFocusedFormulaId) return false;
    if (STATE.drillTierFilter === "weakness") {
      const wt = String(d.weakness_topic || "").trim();
      if (!wt) return false;
      if (STATE.drillWeaknessTopic !== "ALL" && wt !== STATE.drillWeaknessTopic) return false;
    } else if (STATE.drillTierFilter !== "ALL") {
      const tier = d.practice_tier || "pure_memory";
      if (tier !== STATE.drillTierFilter) return false;
    }
    if (includeType && STATE.drillTypeFilter !== "ALL" && d.drill_type !== STATE.drillTypeFilter) return false;
    if (STATE.drillSubFilter !== "ALL" && d.subject !== STATE.drillSubFilter) return false;
    if (STATE.drillCatFilter === "formula" && d.item_category === "concept") return false;
    if (STATE.drillCatFilter === "concept" && d.item_category !== "concept") return false;
    return true;
  };

  let list = STATE.drills.filter((d) => matchesCoreFilters(d, true));

  // 若当前题型在当前轨道/弱点专题下无匹配题，自动放宽题型筛选
  if (list.length === 0 && STATE.drillTypeFilter !== "ALL") {
    STATE.drillTypeFilter = "ALL";
    document.querySelectorAll("#drill-type-pills .pill").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-dtype") === "ALL");
    });
    list = STATE.drills.filter((d) => matchesCoreFilters(d, false));
  }

  // 按关联公式的综合权重 + 72小时内「📌 刚查过/标忘」临时超高提权优先排序
  const nowTs = Date.now();
  const scoreMap = new Map();
  for (const d of list) {
    let score = (formulaWeightMap.get(d.formula_id) || 5.0) + Math.random() * 3.0;
    const rec = STATE.progress.formula_records?.[d.formula_id];
    if (isFormulaLookupBoostActive(rec, nowTs)) {
      const boostLvl = Number(rec.lookup_boost || 1);
      score += 50 * boostLvl;
      if ((d.practice_tier || "pure_memory") === "pure_memory") {
        score += 12;
      }
      if (Array.isArray(rec.lookup_drill_ids) && rec.lookup_drill_ids.includes(d.drill_id)) {
        score += 45;
      }
    }
    scoreMap.set(d.drill_id, score);
  }
  list.sort((a, b) => (scoreMap.get(b.drill_id) || 0) - (scoreMap.get(a.drill_id) || 0));

  STATE.drillQueue = list;
  STATE.drillIndex = 0;
  renderCurrentDrillItem();
}

function renderCurrentDrillItem() {
  const d = STATE.drillQueue[STATE.drillIndex];
  const area = document.getElementById("drill-interactive-area");
  const fbBox = document.getElementById("drill-feedback-box");
  if (!area) return;
  if (!d) {
    document.getElementById("drill-prompt-box").innerHTML = `<div class="empty-hint">当前筛选条件下暂无微练习题，请切换顶部双轨模式或筛选条件。</div>`;
    area.innerHTML = "";
    fbBox?.classList.add("hidden");
    return;
  }

  STATE.drillCurrentAnswered = false;
  fbBox?.classList.add("hidden");

  const typeNames = {
    error_spot: "🔍 公式与概念找茬单选",
    fill_choice: "🧩 关键项/关键条件挖空点选",
    true_false: "⚡ 易错结论火眼金睛 (正误+亮反例)",
    match_pair: "🔗 概念-公式/等价条件速配连连看"
  };

  // 三轨模式徽章 + 原子级细分标签 atomic_tag 小徽章
  const tierBadge = document.getElementById("drill-tier-badge");
  if (tierBadge) {
    if (d.practice_tier === "first_step") {
      tierBadge.textContent = "💡 破题第一思路";
      tierBadge.className = "badge badge-purple";
    } else if (d.practice_tier === "quick_apply") {
      tierBadge.textContent = "🧮 公式代入小计算";
      tierBadge.className = "badge badge-blue";
    } else {
      tierBadge.textContent = "⚡ 碎片秒刷";
      tierBadge.className = "badge badge-indigo";
    }
  }

  // 隐藏上一题的原题穿透按钮
  document.getElementById("drill-source-q-action")?.classList.add("hidden");

  // 📌 「刚才查过 · 优先巩固」提权徽章
  const lookupBadge = document.getElementById("drill-lookup-badge");
  if (lookupBadge) {
    const fRec = STATE.progress.formula_records?.[d.formula_id];
    if (isFormulaLookupBoostActive(fRec)) {
      lookupBadge.classList.remove("hidden");
      lookupBadge.textContent =
        fRec.lookup_correct_streak === 1 ? "📌 刚才查过 · 再对1次降权" : "📌 刚才查过 · 优先巩固";
    } else {
      lookupBadge.classList.add("hidden");
    }
  }

  // 真题弱点专题专属徽章
  const weakBadge = document.getElementById("drill-weakness-badge");
  if (weakBadge) {
    const wt = String(d.weakness_topic || "").trim();
    if (wt) {
      weakBadge.classList.remove("hidden");
      weakBadge.textContent = `🎯 ${wt}`;
    } else {
      weakBadge.classList.add("hidden");
    }
  }

  const atomicBadge = document.getElementById("drill-atomic-tag-badge");
  if (atomicBadge) {
    if (d.atomic_tag) {
      atomicBadge.classList.remove("hidden");
      atomicBadge.textContent = `🏷️ ${d.atomic_tag}`;
    } else {
      atomicBadge.classList.add("hidden");
    }
  }

  document.getElementById("drill-type-badge").textContent = typeNames[d.drill_type] || d.drill_type;
  document.getElementById("drill-subject-badge").textContent = `${d.subject} · ${d.chapter_name}`;
  document.getElementById("drill-cat-badge").textContent =
    d.item_category === "concept" ? "🧠 易混概念辨析" : "📐 核心公式与符号";
  document.getElementById("drill-progress-label").textContent = `${STATE.drillIndex + 1} / ${STATE.drillQueue.length}`;

  document.getElementById("drill-prompt-box").innerHTML = renderMathAndMarkdown(d.prompt_md);

  // 如果是速配连连看 match_pair
  if (d.drill_type === "match_pair") {
    renderMatchPairDrill(d, area);
    return;
  }

  // 动态适配 2 选 1 (仅有 A/B) 与 4 选 1 (A/B/C/D)，彻底过滤掉空的选项按钮！
  const rawOpts = d.options || {};
  const validEntries = Object.entries(rawOpts).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== ""
  );
  const isTwoChoice = validEntries.length === 2;

  area.innerHTML = `
    <div class="q-options-list ${isTwoChoice ? "two-choice-grid" : ""}">
      ${validEntries
        .map(
          ([k, val]) => `
        <button type="button" class="option-item" data-drill-opt="${escapeHtml(k)}">
          <span class="option-key">${escapeHtml(k)}</span>
          <div class="option-tex math-prose">${renderFormulaLatex(val, false)}</div>
        </button>
      `
        )
        .join("")}
    </div>
  `;

  area.querySelectorAll(".option-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (STATE.drillCurrentAnswered) return;
      STATE.drillCurrentAnswered = true;
      const picked = btn.getAttribute("data-drill-opt");
      const isCorrect = picked === d.correct_answer;

      area.querySelectorAll(".option-item").forEach((b) => {
        const key = b.getAttribute("data-drill-opt");
        b.classList.add("locked");
        if (key === d.correct_answer) b.classList.add("correct");
        else if (key === picked && !isCorrect) b.classList.add("wrong");
      });

      recordDrillOutcome(d, isCorrect);
    });
  });
}

function renderMatchPairDrill(d, area) {
  const pairs = d.options?.pairs || [];
  STATE.matchLeftSelected = null;
  STATE.matchRightSelected = null;
  STATE.matchSolvedPairs = new Set();

  const leftItems = pairs.map((p, idx) => ({ idx, text: p[0] }));
  const rightItems = pairs
    .map((p, idx) => ({ idx, text: p[1] }))
    .sort(() => Math.random() - 0.5);

  area.innerHTML = `
    <div class="match-pair-grid">
      <div class="match-col" id="match-col-left">
        ${leftItems
          .map(
            (item) =>
              `<button type="button" class="match-card-btn math-prose" data-m-side="left" data-m-idx="${item.idx}">${renderFormulaLatex(item.text, false)}</button>`
          )
          .join("")}
      </div>
      <div class="match-col" id="match-col-right">
        ${rightItems
          .map(
            (item) =>
              `<button type="button" class="match-card-btn math-prose" data-m-side="right" data-m-idx="${item.idx}">${renderFormulaLatex(item.text, false)}</button>`
          )
          .join("")}
      </div>
    </div>
  `;

  let hadMistake = false;

  const checkMatch = () => {
    if (STATE.matchLeftSelected === null || STATE.matchRightSelected === null) return;
    const lBtn = area.querySelector(`[data-m-side="left"][data-m-idx="${STATE.matchLeftSelected}"]`);
    const rBtn = area.querySelector(`[data-m-side="right"][data-m-idx="${STATE.matchRightSelected}"]`);

    if (STATE.matchLeftSelected === STATE.matchRightSelected) {
      lBtn?.classList.remove("selected");
      rBtn?.classList.remove("selected");
      lBtn?.classList.add("matched");
      rBtn?.classList.add("matched");
      STATE.matchSolvedPairs.add(STATE.matchLeftSelected);
      STATE.matchLeftSelected = null;
      STATE.matchRightSelected = null;

      if (STATE.matchSolvedPairs.size === pairs.length) {
        STATE.drillCurrentAnswered = true;
        recordDrillOutcome(d, !hadMistake);
      }
    } else {
      hadMistake = true;
      lBtn?.classList.add("shake-wrong");
      rBtn?.classList.add("shake-wrong");
      setTimeout(() => {
        lBtn?.classList.remove("shake-wrong", "selected");
        rBtn?.classList.remove("shake-wrong", "selected");
      }, 450);
      STATE.matchLeftSelected = null;
      STATE.matchRightSelected = null;
    }
  };

  area.querySelectorAll(".match-card-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const side = btn.getAttribute("data-m-side");
      const idx = Number(btn.getAttribute("data-m-idx"));
      if (STATE.matchSolvedPairs.has(idx)) return;

      if (side === "left") {
        area.querySelectorAll(`[data-m-side="left"]`).forEach((b) => b.classList.remove("selected"));
        btn.classList.add("selected");
        STATE.matchLeftSelected = idx;
      } else {
        area.querySelectorAll(`[data-m-side="right"]`).forEach((b) => b.classList.remove("selected"));
        btn.classList.add("selected");
        STATE.matchRightSelected = idx;
      }
      checkMatch();
    });
  });
}

function recordDrillOutcome(d, isCorrect) {
  STATE.drillSessionTotal += 1;
  if (isCorrect) {
    STATE.drillSessionCorrect += 1;
    STATE.drillStreak += 1;
  } else {
    STATE.drillStreak = 0;
    // 答错立刻加入本轮末尾回炉重考
    STATE.drillQueue.push(d);
  }

  document.getElementById("drill-streak-num").textContent = STATE.drillStreak;
  document.getElementById("drill-session-acc").textContent = `${Math.round(
    (STATE.drillSessionCorrect / STATE.drillSessionTotal) * 100
  )}%`;

  // 实战反馈反哺公式权重 + 「查公式即标忘」连对 2 次自动降权闭环
  const fObj = STATE.formulaMap.get(d.formula_id);
  const wasLookupBoosted = isFormulaLookupBoostActive(STATE.progress.formula_records?.[d.formula_id]);
  const newW = evolveFormulaWeight(d.formula_id, fObj?.weight || 5.0, STATE.progress, isCorrect, d.drill_id);
  const afterRec = STATE.progress.formula_records?.[d.formula_id];
  const stillLookupBoosted = isFormulaLookupBoostActive(afterRec);

  let lookupClosureNote = "";
  if (wasLookupBoosted && isCorrect) {
    const lookupBadge = document.getElementById("drill-lookup-badge");
    if (!stillLookupBoosted) {
      STATE.renderedTabs.formulas = false;
      lookupBadge?.classList.add("hidden");
      lookupClosureNote = " · 🎉 刚才查过的公式已连对 2 次，优先提权已清零恢复正常权重！";
      showToast("🎉 已连续答对 2 次，刚才查过的公式已恢复正常权重！");
    } else if (afterRec?.lookup_correct_streak === 1) {
      if (lookupBadge) lookupBadge.textContent = "📌 刚才查过 · 再对1次降权";
      lookupClosureNote = " · 📌 优先巩固进度 1/2（再连对 1 次恢复正常权重）";
    }
  }

  // 展示秒判反馈与一秒击穿反例高亮
  const fbBox = document.getElementById("drill-feedback-box");
  if (fbBox) {
    fbBox.classList.remove("hidden");
    const titleEl = document.getElementById("drill-verdict-title");
    titleEl.innerHTML = isCorrect
      ? `<span style="color:var(--status-success-fg);">✅ 秒判正确！连击 Streak ${STATE.drillStreak} · 关联条目权重已降至 ${newW}${lookupClosureNote}</span>`
      : `<span style="color:var(--pen-red-fg);">❌ 踩中陷阱！正确答案：${escapeHtml(d.correct_answer)} · 已大幅提权至 ${newW} 并排入本轮末尾回炉</span>`;

    const trapEl = document.getElementById("drill-trap-highlight");
    if (d.trap_highlight_md) {
      trapEl.classList.remove("hidden");
      trapEl.innerHTML = `🚨 <strong>核心陷阱定位：</strong>${renderMathAndMarkdown(d.trap_highlight_md)}`;
    } else {
      trapEl.classList.add("hidden");
    }

    const counterEl = document.getElementById("drill-counterexample");
    if (d.counterexample_md) {
      counterEl.classList.remove("hidden");
      counterEl.innerHTML = `⚡ <strong>一秒击穿经典反例：</strong>${renderMathAndMarkdown(d.counterexample_md)}`;
    } else {
      counterEl.classList.add("hidden");
    }

    document.getElementById("drill-explanation").innerHTML = `💡 <strong>完整辨析：</strong>${renderMathAndMarkdown(
      d.explanation_md
    )}`;

    // 若该题关联原题 source_q_id（如 💡 破题第一思路），展示「🔍 查看原题完整解析与四色手写图」穿透按钮
    const sqWrap = document.getElementById("drill-source-q-action");
    const sqBtn = document.getElementById("drill-open-source-q-btn");
    if (sqWrap && sqBtn) {
      if (d.source_q_id && STATE.questionMap.has(d.source_q_id)) {
        sqWrap.classList.remove("hidden");
        sqBtn.onclick = () => openSourceQuestionModal(d.source_q_id);
      } else {
        sqWrap.classList.add("hidden");
      }
    }
  }

  triggerDebouncedCloudSync();
}

/**
 * 🔍 破题第一思路 -> 原题完整解析与四色手写图弹窗（关闭后无损回到当前微练习进度）
 */
function openSourceQuestionModal(qId) {
  const q = STATE.questionMap.get(qId);
  if (!q) {
    showToast("未在题库中找到对应原题");
    return;
  }

  openModal("modal-source-question");
  const bookTitleMap = {
    zyx_27_800: "800题",
    zyx_27_base: "基础讲义",
    zyx_27_qh: "强化讲义",
    zyx_27_zero: "零基础三角"
  };
  const titleStr = `${bookTitleMap[q.book_slug] || q.book_slug} · #${q.question_code} (${q.subject} · ${q.chapter_name})`;
  document.getElementById("sq-modal-title").textContent = `🔍 原题复盘：${titleStr}`;

  const optsHtml = q.is_multiple_choice
    ? `<div class="q-options-list" style="margin-top:0.85rem;">
         ${Object.entries(q.options || {})
           .filter(([, v]) => String(v).trim() !== "")
           .map(
             ([k, v]) => `
           <div class="option-item locked ${k === q.standard_answer ? "correct" : ""}">
             <span class="option-key">${escapeHtml(k)}</span>
             <div class="option-tex math-prose">${renderFormulaLatex(v, false)}</div>
           </div>`
           )
           .join("")}
       </div>`
    : "";

  // 多轮四色笔记
  const passNodesHtml = (q.pass_notes || [])
    .map((pn) => {
      const passTitle = pn.pass_num === 1 ? "一刷原书记录" : pn.pass_num === 2 ? "二刷合订本记录" : `第${pn.pass_num}轮`;
      const lines = [];
      if (pn.blue_choice || pn.blue_notes) {
        lines.push(
          `<div class="note-line pen-blue"><strong>🔵 蓝笔初选与思路：</strong><div class="math-prose">${
            pn.blue_choice ? `[初选 <b>${escapeHtml(pn.blue_choice)}</b>] ` : ""
          }${renderMathAndMarkdown(pn.blue_notes || "")}</div></div>`
        );
      }
      if (pn.purple_notes || pn.forgotten_formulas?.length) {
        const ffStr = (pn.forgotten_formulas || []).map((x) => renderFormulaLatex(x, false)).join(" ； ");
        lines.push(
          `<div class="note-line pen-purple"><strong>🟣 紫笔启发与忘公式：</strong><div class="math-prose">${renderMathAndMarkdown(
            pn.purple_notes || ""
          )}${ffStr ? `<br/>曾忘公式：${ffStr}` : ""}</div></div>`
        );
      }
      if (pn.red_notes || pn.had_error) {
        lines.push(
          `<div class="note-line pen-red"><strong>🔴 红笔错因：</strong><div class="math-prose">${renderMathAndMarkdown(
            pn.red_notes || "当年本题做错"
          )}</div></div>`
        );
      }
      return `
        <div class="timeline-node" style="margin-bottom:0.65rem;">
          <div class="timeline-node-head">
            <span class="pass-badge ${pn.pass_num === 2 ? "pass-2" : ""}">${escapeHtml(passTitle)}</span>
          </div>
          <div class="four-color-notes-stack">${lines.join("") || '<span class="text-muted">无额外红/紫笔批注</span>'}</div>
        </div>
      `;
    })
    .join("");

  // 收集原页高清图触发器
  const imgBtns = [];
  const seen = new Set();
  if (q.annotated_img) {
    seen.add(q.annotated_img);
    imgBtns.push({ label: "🖼️ 查看一刷四色手写原页图", path: q.annotated_img, title: `${titleStr} · 一刷四色手写原页` });
  }
  for (const pn of q.pass_notes || []) {
    if (pn.annotated_img && !seen.has(pn.annotated_img)) {
      seen.add(pn.annotated_img);
      imgBtns.push({
        label: `🖼️ 查看${pn.pass_num === 2 ? "二刷" : `第${pn.pass_num}轮`}四色手写原页图`,
        path: pn.annotated_img,
        title: `${titleStr} · 第${pn.pass_num}轮四色手写原页`
      });
    }
  }
  if (q.blank_img && !seen.has(q.blank_img)) {
    imgBtns.push({ label: "📄 查看纯空白原书扫描页", path: q.blank_img, title: `${titleStr} · 空白原页` });
  }

  const body = document.getElementById("sq-modal-body");
  body.innerHTML = `
    <div class="q-stem-content math-prose" style="background:var(--bg-elevated);padding:1rem 1.2rem;border-radius:12px;">
      ${renderMathAndMarkdown(q.stem_md)}
    </div>
    ${optsHtml}
    <div style="margin-top:1rem;">
      <div class="official-answer-line">
        <span>✅ 100% 官方标准答案：</span>
        <strong class="std-answer-pill math-prose">${renderFormulaLatex(q.standard_answer || "见解析", false)}</strong>
      </div>
      <div class="official-solution-content math-prose">${renderMathAndMarkdown(q.standard_solution_md || "请查看下方手写原页图")}</div>
    </div>
    ${
      passNodesHtml
        ? `<div style="margin-top:1.1rem;">
             <h4 style="margin-bottom:0.55rem;">🎨 多轮历史四色笔记时间轴</h4>
             ${passNodesHtml}
           </div>`
        : ""
    }
    ${
      imgBtns.length
        ? `<div style="margin-top:1rem;display:flex;flex-wrap:wrap;gap:0.5rem;">
             ${imgBtns
               .map(
                 (b, i) =>
                   `<button type="button" class="btn btn-sm ${i === 0 ? "btn-primary" : "btn-secondary"}" data-sq-img="${escapeHtml(
                     b.path
                   )}" data-sq-title="${escapeHtml(b.title)}">${escapeHtml(b.label)}</button>`
               )
               .join("")}
           </div>
           <div id="sq-inline-img-preview" class="annotated-preview-container hidden" style="margin-top:0.85rem;"></div>`
        : ""
    }
  `;

  body.querySelectorAll("button[data-sq-img]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const p = btn.getAttribute("data-sq-img");
      const t = btn.getAttribute("data-sq-title");
      const preview = document.getElementById("sq-inline-img-preview");
      preview.classList.remove("hidden");
      preview.innerHTML = `<div class="empty-hint">⏳ 正在按需拉取高清 WebP 原页...</div>`;
      try {
        const url = await loadPrivateWebpImageUrl(p, STATE);
        preview.innerHTML = `<img src="${url}" alt="${escapeHtml(t)}" title="点击全屏放大" style="max-width:100%;border-radius:8px;cursor:zoom-in;" />`;
        preview.querySelector("img")?.addEventListener("click", () => openHighResImageModal(p, t));
      } catch (err) {
        preview.innerHTML = `<div class="empty-hint">⚠️ ${escapeHtml(err.message)}</div>`;
      }
    });
  });

  const jumpBtn = document.getElementById("sq-jump-practice-btn");
  if (jumpBtn) {
    jumpBtn.onclick = () => {
      closeModal("modal-source-question");
      STATE.practiceQueue = [q];
      STATE.currentIndex = 0;
      window.switchAppView("practice", { skipAutoInit: true });
      renderCurrentPracticeQuestion();
      renderQuestionSheetSidebar();
      STATE.renderedTabs.practice = true;
      showToast(`🎯 已载入原题 #${q.question_code}`);
    };
  }
}

// ==================== 11. 模块 5：🧭 基础详解 × 强化 `[强化归纳]` 题型方法融合（分页懒渲染 + 200ms 防抖） ====================
const KP_PAGE_SIZE = 20;

function initKnowledgeFusionEvents() {
  document.querySelectorAll("#kp-subject-pills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#kp-subject-pills .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.kpSubFilter = btn.getAttribute("data-kpsub");
      renderKnowledgeFusionList();
    });
  });

  document.querySelectorAll("#kp-source-pills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#kp-source-pills .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.kpSrcFilter = btn.getAttribute("data-kpsrc");
      renderKnowledgeFusionList();
    });
  });

  // 搜索框 200ms 防抖 + 中文 IME 组合输入保护
  const kpSearchInput = document.getElementById("kp-search-input");
  if (kpSearchInput) {
    let kpSearchTimer = null;
    let kpImeComposing = false;
    const triggerKpSearch = () => {
      clearTimeout(kpSearchTimer);
      kpSearchTimer = setTimeout(() => {
        STATE.kpSearchQuery = kpSearchInput.value.trim();
        renderKnowledgeFusionList();
      }, 200);
    };
    kpSearchInput.addEventListener("compositionstart", () => {
      kpImeComposing = true;
    });
    kpSearchInput.addEventListener("compositionend", () => {
      kpImeComposing = false;
      triggerKpSearch();
    });
    kpSearchInput.addEventListener("input", () => {
      if (kpImeComposing) return;
      triggerKpSearch();
    });
  }

  // 知识点容器单次图片点击委托
  document.getElementById("kp-list-container")?.addEventListener("click", (e) => {
    const img = e.target.closest("img[data-lazy-kp-plot]");
    if (img && img.src) {
      openHighResImageModal(img.getAttribute("data-lazy-kp-plot"), img.alt || "规范标尺函数图");
    }
  });

  // 知识点分页「加载更多」按钮 + IntersectionObserver 自动追加
  document.getElementById("kp-load-more-btn")?.addEventListener("click", () => {
    appendNextKpBatch();
  });

  const kpLoadWrap = document.getElementById("kp-load-more-wrap");
  if (kpLoadWrap && typeof IntersectionObserver !== "undefined") {
    STATE.kpObserver = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((ent) => ent.isIntersecting) &&
          STATE.activeView === "knowledge" &&
          STATE.kpRenderedCount < STATE.kpFilteredList.length
        ) {
          appendNextKpBatch();
        }
      },
      { rootMargin: "320px 0px" }
    );
    STATE.kpObserver.observe(kpLoadWrap);
  }
}

function hydrateLazyKpPlots(container) {
  container.querySelectorAll("img[data-lazy-kp-plot]:not([data-plot-loaded])").forEach(async (imgEl) => {
    imgEl.setAttribute("data-plot-loaded", "1");
    const rel = imgEl.getAttribute("data-lazy-kp-plot");
    try {
      const url = await loadPrivateWebpImageUrl(rel, STATE);
      imgEl.src = url;
    } catch {}
  });
}

function updateKpLoadMoreUI() {
  const wrap = document.getElementById("kp-load-more-wrap");
  const btn = document.getElementById("kp-load-more-btn");
  if (!wrap || !btn) return;
  const remain = STATE.kpFilteredList.length - STATE.kpRenderedCount;
  if (remain > 0) {
    wrap.classList.remove("hidden");
    btn.textContent = `加载更多知识点（剩余 ${remain} 条）`;
  } else {
    wrap.classList.add("hidden");
  }
}

function renderSingleKpCardHtml(kp) {
  const isQh = kp.book_slug === "zyx_27_qh" || kp.title.includes("[强化归纳");
  const srcBadge = isQh
    ? `<span class="badge badge-purple">⚡ 强化讲义 · 题型方法框架</span>`
    : kp.book_slug === "zyx_27_zero"
    ? `<span class="badge badge-indigo">📐 零基础三角与初等函数专项</span>`
    : `<span class="badge badge-blue">📖 基础讲义 · 定理与推导详解</span>`;

  return `
    <article class="kp-card ${isQh ? "kp-qh" : "kp-base"}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;">
        ${srcBadge}
        <span class="text-muted" style="font-size:0.76rem;">${escapeHtml(kp.subject)} · ${escapeHtml(kp.chapter_name)} (p.${kp.book_page || kp.pdf_page})</span>
      </div>
      <h3 style="font-size:0.98rem;">${escapeHtml(kp.title)}</h3>
      ${
        kp.plot_img
          ? `<div class="fc-plot-box">
               <img data-lazy-kp-plot="${escapeHtml(kp.plot_img)}" alt="${escapeHtml(kp.title)}" />
               <div class="text-muted" style="font-size:0.74rem;">📈 规范标尺高清函数图像（点击全屏放大）</div>
             </div>`
          : ""
      }
      <div class="kp-content-body math-prose">${renderMathAndMarkdown(kp.content_md)}</div>
      ${
        kp.formulas && kp.formulas.length > 0
          ? `<div class="fc-latex-box math-prose" style="font-size:0.9rem;">
               <div class="text-muted" style="font-size:0.75rem;margin-bottom:0.35rem;">📐 本节核心公式速览：</div>
               <div style="display:flex;flex-direction:column;gap:0.35rem;">
                 ${kp.formulas.slice(0, 8).map((fm) => `<div>${renderFormulaLatex(fm, false)}</div>`).join("")}
               </div>
             </div>`
          : ""
      }
      ${
        kp.purple_notes
          ? `<div class="note-line pen-purple math-prose"><strong>🟣 紫笔重点/公式：</strong><div>${renderMathAndMarkdown(kp.purple_notes)}</div></div>`
          : ""
      }
      ${
        kp.red_notes
          ? `<div class="note-line pen-red math-prose"><strong>🔴 红框重点/警示：</strong><div>${renderMathAndMarkdown(kp.red_notes)}</div></div>`
          : ""
      }
      ${
        kp.blue_notes
          ? `<div class="note-line pen-blue math-prose"><strong>🔵 手写补充笔记：</strong><div>${renderMathAndMarkdown(kp.blue_notes)}</div></div>`
          : ""
      }
    </article>
  `;
}

function appendNextKpBatch() {
  const container = document.getElementById("kp-list-container");
  if (!container) return;
  const total = STATE.kpFilteredList.length;
  if (STATE.kpRenderedCount >= total) {
    updateKpLoadMoreUI();
    return;
  }

  const start = STATE.kpRenderedCount;
  const end = Math.min(total, start + KP_PAGE_SIZE);
  const html = STATE.kpFilteredList.slice(start, end).map(renderSingleKpCardHtml).join("");

  container.insertAdjacentHTML("beforeend", html);
  STATE.kpRenderedCount = end;

  hydrateLazyKpPlots(container);
  updateKpLoadMoreUI();
}

function renderKnowledgeFusionList() {
  const container = document.getElementById("kp-list-container");
  if (!container) return;

  STATE.renderedTabs.knowledge = true;

  const normTerms = tokenizeNormalizedQuery(STATE.kpSearchQuery);
  const filtered = STATE.allKps.filter((kp) => {
    if (STATE.kpSubFilter !== "ALL" && kp.subject !== STATE.kpSubFilter) return false;
    if (STATE.kpSrcFilter === "zyx_27_base" && kp.book_slug !== "zyx_27_base") return false;
    if (STATE.kpSrcFilter === "zyx_27_qh" && kp.book_slug !== "zyx_27_qh") return false;
    if (STATE.kpSrcFilter === "zyx_27_zero" && kp.book_slug !== "zyx_27_zero") return false;
    if (STATE.kpSrcFilter === "notes_only" && !kp.blue_notes && !kp.purple_notes && !kp.red_notes) return false;

    if (normTerms.length > 0 && !matchesPreNormalized(kp._normHay, normTerms)) {
      return false;
    }
    return true;
  });

  STATE.kpFilteredList = filtered;
  STATE.kpRenderedCount = 0;

  if (filtered.length === 0) {
    container.innerHTML = `<div class="card empty-hint" style="grid-column:1/-1;">没有找到匹配的讲义知识点或题型方法</div>`;
    updateKpLoadMoreUI();
    return;
  }

  container.innerHTML = "";
  appendNextKpBatch();
}

// ==================== 12. 模块 5：🤖 可插拔 AI 助教四大场景 ====================
function initAiAssistantEvents() {
  // 场景 1：🎲 AI 同考点变式题（练完即走）
  document.getElementById("btn-ai-variant")?.addEventListener("click", () => triggerAiVariantModal());
  document.getElementById("regen-ai-variant-btn")?.addEventListener("click", () => triggerAiVariantModal());

  // 场景 2：💬 题边追问不会的步骤
  document.getElementById("btn-ai-ask-step")?.addEventListener("click", () => openAiStepChatDrawer());
  document.getElementById("close-ai-chat-btn")?.addEventListener("click", () => {
    document.getElementById("drawer-ai-chat")?.classList.add("hidden");
  });

  document.querySelectorAll("#ai-quick-chips .quick-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const promptText = chip.getAttribute("data-prompt");
      sendAiStepQuestion(promptText);
    });
  });

  document.getElementById("ai-chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("ai-chat-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    sendAiStepQuestion(text);
  });

  // 场景 3：🔍 跨题深度错因诊断
  document.getElementById("run-ai-diagnosis-btn")?.addEventListener("click", () => runCrossQuestionAiDiagnosis());

  // 场景 4：📈 近期学习成果总结
  document.getElementById("run-ai-summary-btn")?.addEventListener("click", () => runRecentStudyAiSummary());
}

async function triggerAiVariantModal() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;
  openModal("modal-ai-variant");
  const body = document.getElementById("ai-variant-body");
  document.getElementById("ai-variant-source-label").textContent = `母题：${q.book_slug} #${q.question_code} (${q.subject} · ${q.chapter_name}) · 关闭弹窗即释放，不写主库`;

  body.innerHTML = `<div class="empty-hint">🎲 AI 命题专家正在基于本题考点与您的四色错因严谨推导并验算同考点五选一变式题...</div>`;
  try {
    const vData = await generateAiVariantQuestion(q);
    const opts = vData.options || {};
    body.innerHTML = `
      <div class="q-stem-content math-prose" style="margin-bottom:1rem;font-size:1.06rem;">
        ${renderMathAndMarkdown(vData.stem_md)}
      </div>
      <div class="q-options-list" id="ai-variant-opts">
        ${Object.entries(opts)
          .map(
            ([k, val]) => `
          <button type="button" class="option-item" data-v-opt="${escapeHtml(k)}">
            <span class="option-key">${escapeHtml(k)}</span>
            <div class="option-tex math-prose">${renderFormulaLatex(val, false)}</div>
          </button>
        `
          )
          .join("")}
      </div>
      <div id="ai-variant-solution-box" class="official-solution-content math-prose hidden" style="margin-top:1rem;">
        <div style="margin-bottom:0.5rem;"><strong>✅ 正确答案：${escapeHtml(vData.correct_answer)}</strong></div>
        <div>${renderMathAndMarkdown(vData.solution_md)}</div>
      </div>
    `;

    body.querySelectorAll("#ai-variant-opts .option-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const picked = btn.getAttribute("data-v-opt");
        body.querySelectorAll("#ai-variant-opts .option-item").forEach((b) => {
          const k = b.getAttribute("data-v-opt");
          b.classList.add("locked");
          if (k === vData.correct_answer) b.classList.add("correct");
          else if (k === picked && picked !== vData.correct_answer) b.classList.add("wrong");
        });
        document.getElementById("ai-variant-solution-box")?.classList.remove("hidden");
      });
    });
  } catch (err) {
    body.innerHTML = `<div class="callout callout-info" style="color:var(--pen-red-fg);">⚠️ 变式题生成失败：${escapeHtml(err.message)}</div>`;
  }
}

function openAiStepChatDrawer() {
  const q = STATE.practiceQueue[STATE.currentIndex];
  if (!q) return;
  const drawer = document.getElementById("drawer-ai-chat");
  drawer?.classList.remove("hidden");

  if (STATE.aiChatQuestionId !== q.q_id) {
    STATE.aiChatQuestionId = q.q_id;
    STATE.aiChatHistory = [
      {
        role: "system",
        content: `你是 396 经济类联考数学一对一金牌辅导助教。以下是考生正在复盘的题目完整上下文（含题干、100%官方标准解析与考生历次四色手写笔记）：\n\n${buildQuestionFullContext(
          q
        )}\n\n请用清晰、克制、一针见血的步骤为考生答疑，所有公式使用 $...$ 或 $$...$$ LaTeX 格式。`
      }
    ];
    document.getElementById("ai-chat-context-title").textContent = `当前围绕：${q.book_slug} #${q.question_code} (${q.chapter_name})`;
    document.getElementById("ai-chat-messages").innerHTML = `
      <div class="chat-bubble assistant">👋 我已读取这道题的题干、官方标准步骤以及你当年的四色手写笔记。你可以点击上方快捷芯片，或直接问我任何卡壳的变形步骤！</div>
    `;
  }
}

async function sendAiStepQuestion(userText) {
  const msgContainer = document.getElementById("ai-chat-messages");
  if (!msgContainer) return;

  STATE.aiChatHistory.push({ role: "user", content: userText });
  msgContainer.insertAdjacentHTML(
    "beforeend",
    `<div class="chat-bubble user">${escapeHtml(userText)}</div>`
  );

  const loadingId = `chat-load-${Date.now()}`;
  msgContainer.insertAdjacentHTML(
    "beforeend",
    `<div class="chat-bubble assistant" id="${loadingId}">⏳ 正在推导并拆解步骤...</div>`
  );
  msgContainer.scrollTop = msgContainer.scrollHeight;

  try {
    const reply = await callAiCompletion({
      messages: STATE.aiChatHistory,
      useDeepModel: false,
      temperature: 0.35
    });
    STATE.aiChatHistory.push({ role: "assistant", content: reply });
    const loadEl = document.getElementById(loadingId);
    if (loadEl) loadEl.innerHTML = renderMathAndMarkdown(reply);
  } catch (err) {
    const loadEl = document.getElementById(loadingId);
    if (loadEl) loadEl.innerHTML = `<span style="color:var(--pen-red-fg);">⚠️ ${escapeHtml(err.message)}</span>`;
  }
  msgContainer.scrollTop = msgContainer.scrollHeight;
}

async function runCrossQuestionAiDiagnosis() {
  const scope = document.getElementById("ai-diag-scope")?.value || "top15_weight";
  const outEl = document.getElementById("ai-diagnosis-output");
  if (!outEl) return;

  let sample = [];
  if (scope === "pass2_errors") {
    sample = STATE.allQuestions.filter((q) => q.had_pass2_error);
  } else if (scope === "calc_errors") {
    sample = STATE.allQuestions.filter((q) => q.subject === "微积分" && (q.had_initial_error || q.had_purple_forget));
  } else if (scope === "la_errors") {
    sample = STATE.allQuestions.filter((q) => q.subject === "线性代数" && (q.had_initial_error || q.had_purple_forget));
  } else if (scope === "prob_errors") {
    sample = STATE.allQuestions.filter((q) => q.subject === "概率论" && (q.had_initial_error || q.had_purple_forget));
  } else {
    sample = [...STATE.allQuestions].filter((q) => q.had_initial_error || q.had_purple_forget);
  }

  sample.sort((a, b) => getQuestionCurrentWeight(b, STATE.progress) - getQuestionCurrentWeight(a, STATE.progress));
  const picked = sample.slice(0, 15);

  const summaryLines = picked.map((q, i) => {
    const pNotes = (q.pass_notes || [])
      .map((n) => `[第${n.pass_num}轮] 紫笔:${n.purple_notes || "无"} | 红笔:${n.red_notes || "无"} | 标签:${(n.error_tags || []).join(",")}`)
      .join(" ; ");
    return `${i + 1}. 【${q.subject}·${q.chapter_name}·#${q.question_code}】(权重:${getQuestionCurrentWeight(q, STATE.progress)}) 题干摘要:${q.stem_md.slice(0, 90)} | 四色错因:${pNotes}`;
  });

  outEl.innerHTML = `<div class="empty-hint">🔍 AI 正在深度交叉比对您这 ${picked.length} 道高权错题的红/紫笔手写批注，诊断系统性思维盲区...</div>`;

  try {
    const reply = await callAiCompletion({
      messages: [
        {
          role: "system",
          content:
            "你是 396 经济类联考数学备考诊断专家。请根据用户的多道真实错题与四色手写批注记录，深入诊断他的：1) 系统性知识盲区与概念混淆点；2) 高频计算或条件遗漏低级失误；3) 针对性的考场避坑清单与专项突破建议。使用清晰的 Markdown 与 $...$ LaTeX 公式排版。"
        },
        {
          role: "user",
          content: `以下是我当前最高权重的 ${picked.length} 道代表性错题及四色手写错因记录，请为我生成跨题深度诊断报告：\n\n${summaryLines.join("\n")}`
        }
      ],
      useDeepModel: true,
      temperature: 0.4
    });
    outEl.innerHTML = renderMathAndMarkdown(reply);
  } catch (err) {
    outEl.innerHTML = `<div style="color:var(--pen-red-fg);">⚠️ 诊断生成失败：${escapeHtml(err.message)}</div>`;
  }
}

async function runRecentStudyAiSummary() {
  const days = Number(document.getElementById("ai-summary-period")?.value || 7);
  const outEl = document.getElementById("ai-summary-output");
  if (!outEl) return;

  const dailyEntries = Object.entries(STATE.progress.daily_stats || {}).slice(-days);
  const totalPracticed = dailyEntries.reduce((acc, [, v]) => acc + (v.practiced || 0), 0);
  const totalCorrect = dailyEntries.reduce((acc, [, v]) => acc + (v.correct || 0), 0);
  const totalDrills = dailyEntries.reduce((acc, [, v]) => acc + (v.drills || 0), 0);

  const topWeakFormulas = [...STATE.formulas]
    .sort((a, b) => getFormulaCurrentWeight(b, STATE.progress) - getFormulaCurrentWeight(a, STATE.progress))
    .slice(0, 8)
    .map((f) => `${f.name} (考频:${f.freq_in_800}, 错忘:${f.error_forget_count}, 权重:${getFormulaCurrentWeight(f, STATE.progress)})`);

  outEl.innerHTML = `<div class="empty-hint">📈 AI 正在汇总您近 ${days} 天的刷题表现、错题攻克率与薄弱公式，定制未来 3 天复习规划...</div>`;

  try {
    const reply = await callAiCompletion({
      messages: [
        {
          role: "system",
          content:
            "你是 396 经济类联考数学冲刺规划导师。请基于用户的真实数据生成一份有温度、可执行的阶段学习成果总结，并给出接下来 3 天精确到章节与题型的优先复习清单。"
        },
        {
          role: "user",
          content: `【个人题库总盘】共9册资料 1,754 题（一刷错题200道，二刷合订334题正确率88.3%，紫笔忘公式147道）。
【近 ${days} 天复习台统计】重刷题数：${totalPracticed} 题，正确数：${totalCorrect} 题，实战辨析微练：${totalDrills} 次，累计专注时长：${Math.round((STATE.progress.total_study_seconds || 0) / 60)} 分钟。
【当前最高权重的 Top 8 待强化公式/易混概念】：${topWeakFormulas.join("；")}。
请生成阶段成果总结与未来 3 天攻坚计划。`
        }
      ],
      useDeepModel: true,
      temperature: 0.45
    });
    outEl.innerHTML = renderMathAndMarkdown(reply);
  } catch (err) {
    outEl.innerHTML = `<div style="color:var(--pen-red-fg);">⚠️ 总结生成失败：${escapeHtml(err.message)}</div>`;
  }
}

// ==================== 13. 设置中心与图片无级缩放查看器 ====================
function initSettingsAndSyncEvents() {
  document.getElementById("open-settings-btn")?.addEventListener("click", () => {
    populateSettingsForm();
    openModal("modal-settings");
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
  });

  // 设置标签页切换
  document.querySelectorAll("#settings-tabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#settings-tabs .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const targetId = btn.getAttribute("data-stab");
      document.querySelectorAll(".settings-pane").forEach((pane) => {
        pane.classList.toggle("hidden", pane.id !== targetId);
        pane.classList.toggle("active", pane.id === targetId);
      });
    });
  });

  // Tab 1: GitHub 私有库配置保存
  document.getElementById("btn-save-gh-config")?.addEventListener("click", async () => {
    const cfg = {
      mode: document.getElementById("cfg-data-mode").value,
      repo: document.getElementById("cfg-gh-repo").value.trim(),
      branch: document.getElementById("cfg-gh-branch").value.trim() || "main",
      token: document.getElementById("cfg-gh-token").value.trim()
    };
    saveGhConfig(cfg);
    const logEl = document.getElementById("gh-sync-log");
    logEl.textContent = "⏳ 正在连接并验证数据源...";
    await bootstrapStudyData();
    logEl.textContent = `✅ 数据源已连接 (当前模式: ${STATE.activeSource})`;
    showToast("✅ 数据源配置已保存并生效！");
  });

  document.getElementById("btn-sync-now")?.addEventListener("click", async () => {
    const logEl = document.getElementById("gh-sync-log");
    logEl.textContent = "⏳ 正在与 GitHub 私有仓库双向防冲突合并 progress.json...";
    const res = await syncProgressWithGithub(STATE.progress, updateSyncIndicator);
    if (res.ok) {
      STATE.progress = res.progress;
      renderDashboardView();
      logEl.textContent = `✅ 同步成功！更新时间：${STATE.progress.updated_at}`;
    } else {
      logEl.textContent = `⚠️ 同步失败：${res.error || "请检查仓库名与 PAT 权限"}`;
    }
  });

  document.getElementById("btn-clear-idb-cache")?.addEventListener("click", async () => {
    await idbClearAll();
    showToast("🧹 已清空本地 IndexedDB 缓存，正在重新拉取最新数据...");
    await bootstrapStudyData();
  });

  // Tab 2: 可插拔 AI 助教配置
  document.getElementById("btn-save-ai-config")?.addEventListener("click", () => {
    const cfg = readAiFormValues();
    saveAiConfig(cfg);
    document.getElementById("ai-config-log").textContent = "✅ 本机 AI 配置已保存";
    showToast("🤖 AI 助教配置已保存");
  });

  document.getElementById("btn-fetch-ai-models")?.addEventListener("click", async () => {
    const logEl = document.getElementById("ai-config-log");
    try {
      const cfg = readAiFormValues();
      saveAiConfig(cfg);
      logEl.textContent = "⏳ 正在从接口拉取可用模型列表...";
      const models = await fetchAvailableAiModels(cfg);
      const wrap = document.getElementById("ai-model-dropdown-wrap");
      const sel = document.getElementById("ai-fetched-models-select");
      if (models.length > 0 && wrap && sel) {
        wrap.style.display = "flex";
        sel.innerHTML = models.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
        sel.onchange = () => {
          document.getElementById("cfg-ai-model-fast").value = sel.value;
        };
      }
      logEl.textContent = `✅ 成功拉取到 ${models.length} 个可用模型`;
    } catch (err) {
      logEl.textContent = `⚠️ 拉取失败：${err.message}`;
    }
  });

  document.getElementById("btn-test-ai-conn")?.addEventListener("click", async () => {
    const logEl = document.getElementById("ai-config-log");
    try {
      const cfg = readAiFormValues();
      saveAiConfig(cfg);
      logEl.textContent = "⏳ 正在发送连通性测试请求...";
      const reply = await callAiCompletion({
        messages: [{ role: "user", content: "请仅回复“396 AI助教连通正常！”这几个字。" }],
        useDeepModel: false
      });
      logEl.textContent = `✅ 连通成功！模型回复：${reply.slice(0, 60)}`;
    } catch (err) {
      logEl.textContent = `❌ 连通测试失败：${err.message}`;
    }
  });

  document.getElementById("btn-push-ai-cloud")?.addEventListener("click", async () => {
    const logEl = document.getElementById("ai-config-log");
    try {
      saveAiConfig(readAiFormValues());
      logEl.textContent = "⏳ 正在将 AI 配置同步至私有仓库 sync/ai.json...";
      await pushAiConfigToGithub();
      logEl.textContent = "✅ 已成功同步至私有库 sync/ai.json，其他设备可一键拉取！";
    } catch (err) {
      logEl.textContent = `⚠️ ${err.message}`;
    }
  });

  document.getElementById("btn-pull-ai-cloud")?.addEventListener("click", async () => {
    const logEl = document.getElementById("ai-config-log");
    try {
      logEl.textContent = "⏳ 正在从私有仓库拉取 sync/ai.json...";
      await pullAiConfigFromGithub();
      populateSettingsForm();
      logEl.textContent = "✅ 已从私有仓库恢复 AI 助教配置！";
    } catch (err) {
      logEl.textContent = `⚠️ ${err.message}`;
    }
  });

  // Tab 3: 导出/导入本地进度 JSON & 重置动态权重
  document.getElementById("btn-export-progress-json")?.addEventListener("click", async () => {
    const jsonStr = JSON.stringify(STATE.progress, null, 2);
    const fileName = `kaoyan396_progress_${todayDateKey()}.json`;
    const blob = new Blob([jsonStr], { type: "application/json" });

    if (navigator.canShare && navigator.share) {
      try {
        const file = new File([blob], fileName, { type: "application/json" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title: "396数学复习台进度备份", files: [file] });
          return;
        }
      } catch {}
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    showToast("📤 进度备份 JSON 已导出");
  });

  document.getElementById("input-import-progress-json")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = JSON.parse(text);
      STATE.progress = mergeProgressObjects(STATE.progress, imported);
      saveLocalProgress(STATE.progress);
      renderDashboardView();
      showToast("📥 已无损合并导入的进度数据！");
      triggerDebouncedCloudSync();
    } catch (err) {
      showToast(`⚠️ 导入失败：JSON 格式无效 (${err.message})`);
    }
  });

  document.getElementById("btn-reset-weights")?.addEventListener("click", () => {
    if (!confirm("确定要将所有题目的重刷动态权重重置为原书初始权重吗？（您的自定义复盘笔记与已存草稿会保留）")) {
      return;
    }
    STATE.progress.question_records = {};
    STATE.progress.formula_records = {};
    saveLocalProgress(STATE.progress);
    renderDashboardView();
    renderCurrentPracticeQuestion();
    renderFormulasLibrary();
    showToast("⚖️ 所有动态权重已恢复为初始基准值");
    triggerDebouncedCloudSync();
  });

  // Tab 4: 启动密码门禁管理
  document.getElementById("btn-change-password")?.addEventListener("click", async () => {
    const newPwd = document.getElementById("cfg-new-password")?.value.trim();
    const logEl = document.getElementById("security-config-log");
    if (!newPwd || newPwd.length < 4) {
      logEl.textContent = "⚠️ 请输入至少 4 位的新密码";
      return;
    }
    const newHash = await sha256Salted(newPwd);
    localStorage.setItem("kaoyan396_pwd_hash", newHash);
    localStorage.setItem("kaoyan396_unlocked_hash", newHash);
    document.getElementById("cfg-new-password").value = "";
    logEl.textContent = `✅ 已更新加盐 SHA-256 密码哈希 (${newHash.slice(0, 16)}...)`;
    showToast("🔑 本机启动解锁密码已更新");
  });

  document.getElementById("btn-reset-default-password")?.addEventListener("click", () => {
    localStorage.removeItem("kaoyan396_pwd_hash");
    localStorage.setItem("kaoyan396_unlocked_hash", DEFAULT_PWD_HASH);
    document.getElementById("security-config-log").textContent = "✅ 已恢复为出厂默认解锁密码哈希";
    showToast("已恢复默认解锁密码");
  });

  document.getElementById("btn-lock-now")?.addEventListener("click", () => {
    localStorage.removeItem("kaoyan396_unlocked_hash");
    sessionStorage.removeItem("kaoyan396_unlocked_hash");
    STATE.unlocked = false;
    closeModal("modal-settings");
    const lockEl = document.getElementById("lock-screen");
    lockEl?.classList.remove("hidden");
    lockEl?.setAttribute("aria-hidden", "false");
  });
}

function populateSettingsForm() {
  const gh = getGhConfig();
  document.getElementById("cfg-data-mode").value = gh.mode || "auto";
  document.getElementById("cfg-gh-repo").value = gh.repo || "";
  document.getElementById("cfg-gh-branch").value = gh.branch || "main";
  document.getElementById("cfg-gh-token").value = gh.token || "";

  const ai = getAiConfig();
  document.getElementById("cfg-ai-provider").value = ai.provider || "openai";
  document.getElementById("cfg-ai-baseurl").value = ai.baseUrl || "";
  document.getElementById("cfg-ai-key").value = ai.apiKey || "";
  document.getElementById("cfg-ai-model-fast").value = ai.modelFast || "";
  document.getElementById("cfg-ai-model-deep").value = ai.modelDeep || "";
}

function readAiFormValues() {
  return {
    provider: document.getElementById("cfg-ai-provider").value,
    baseUrl: document.getElementById("cfg-ai-baseurl").value.trim(),
    apiKey: document.getElementById("cfg-ai-key").value.trim(),
    modelFast: document.getElementById("cfg-ai-model-fast").value.trim(),
    modelDeep: document.getElementById("cfg-ai-model-deep").value.trim()
  };
}

// 图片高清查看器弹窗
function initImageViewerEvents() {
  const applyZoom = () => {
    const img = document.getElementById("img-viewer-target");
    const lbl = document.getElementById("img-zoom-level");
    if (img) img.style.transform = `scale(${STATE.imgZoomScale})`;
    if (lbl) lbl.textContent = `${Math.round(STATE.imgZoomScale * 100)}%`;
  };

  document.getElementById("img-zoom-in-btn")?.addEventListener("click", () => {
    STATE.imgZoomScale = Math.min(3.0, Number((STATE.imgZoomScale + 0.25).toFixed(2)));
    applyZoom();
  });
  document.getElementById("img-zoom-out-btn")?.addEventListener("click", () => {
    STATE.imgZoomScale = Math.max(0.5, Number((STATE.imgZoomScale - 0.25).toFixed(2)));
    applyZoom();
  });
  document.getElementById("img-zoom-reset-btn")?.addEventListener("click", () => {
    STATE.imgZoomScale = 1.0;
    applyZoom();
  });
}

async function openHighResImageModal(relPath, title) {
  openModal("modal-image-viewer");
  document.getElementById("img-viewer-title").textContent = title || "高清原页预览";
  const img = document.getElementById("img-viewer-target");
  STATE.imgZoomScale = 1.0;
  if (img) {
    img.style.transform = "scale(1)";
    img.src = "";
  }
  document.getElementById("img-zoom-level").textContent = "100%";

  try {
    const url = await loadPrivateWebpImageUrl(relPath, STATE);
    if (img) img.src = url;
  } catch (err) {
    showToast(`⚠️ 图片加载失败: ${err.message}`);
  }
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) {
    el.classList.remove("hidden");
    el.setAttribute("aria-hidden", "false");
  }
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) {
    el.classList.add("hidden");
    el.setAttribute("aria-hidden", "true");
  }
}
