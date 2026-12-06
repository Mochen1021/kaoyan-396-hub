/**
 * 396 经综数学复习台 · GitHub 私有仓库 Contents API 云同步、本地预览加载与透明动态权重引擎
 */

import { idbGet, idbPut, utf8ToBase64, base64ToUtf8, todayDateKey, showToast } from "./utils.js?v=1.11.0";

const LS_GH_CFG = "kaoyan396_gh_config_v1";
const LS_PROGRESS = "kaoyan396_progress_v1";

export function getGhConfig() {
  try {
    const raw = localStorage.getItem(LS_GH_CFG);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    mode: "auto", // 'auto' | 'github' | 'local'
    repo: "Mochen1021/kaoyan-396-data",
    branch: "main",
    token: ""
  };
}

export function saveGhConfig(cfg) {
  localStorage.setItem(LS_GH_CFG, JSON.stringify(cfg));
}

export function createEmptyProgress() {
  return {
    version: "1.7.0",
    updated_at: new Date().toISOString(),
    exam_date: "2026-12-20",
    daily_goal_questions: 15,
    daily_goal_formulas: 8,
    total_study_seconds: 0,
    daily_stats: {},
    question_records: {},
    formula_records: {},
    drill_records: {},
    custom_notes: {},
    saved_drafts: []
  };
}

export function loadLocalProgress() {
  try {
    const raw = localStorage.getItem(LS_PROGRESS);
    if (raw) {
      return { ...createEmptyProgress(), ...JSON.parse(raw) };
    }
  } catch {}
  return createEmptyProgress();
}

export function saveLocalProgress(prog) {
  prog.updated_at = new Date().toISOString();
  localStorage.setItem(LS_PROGRESS, JSON.stringify(prog));
}

/**
 * 模块 4：⚖️ 透明动态权重引擎
 * 权重范围严格限制在 [0.2, 20.0]
 */
export function getQuestionCurrentWeight(q, progress) {
  const rec = progress?.question_records?.[q.q_id];
  if (rec && typeof rec.weight === "number") {
    return Math.min(20.0, Math.max(0.2, Number(rec.weight.toFixed(2))));
  }
  return Math.min(20.0, Math.max(0.2, Number((q.weight || 1.0).toFixed(2))));
}

export function evolveQuestionWeight(q, progress, { isCorrect, timeSpentSec, forgotFormula, manualMastered }) {
  const prevRec = progress.question_records[q.q_id] || {
    attempts: 0,
    correct_count: 0,
    wrong_count: 0,
    consecutive_fast_correct: 0,
    forgot_formula: false,
    starred: false,
    mastered: false,
    weight: q.weight || 1.0,
    last_answer: "",
    last_time_sec: 0,
    updated_at: 0
  };

  let w = typeof prevRec.weight === "number" ? prevRec.weight : (q.weight || 1.0);
  let consec = prevRec.consecutive_fast_correct || 0;

  if (manualMastered) {
    w = 0.3;
    prevRec.mastered = true;
  } else if (!isCorrect) {
    // 重刷做错：weight = min(20, weight * 1.8 + 1.0)
    w = Math.min(20.0, w * 1.8 + 1.0);
    consec = 0;
    prevRec.mastered = false;
  } else if (forgotFormula || timeSpentSec > 180) {
    // 做对但点「忘了公式」或耗时 > 180s：weight = min(20, weight * 1.15)
    w = Math.min(20.0, w * 1.15);
    consec = 0;
  } else {
    // 做对且耗时 <= 180s：首次 * 0.75，连续 2 次及以上 * 0.55
    consec += 1;
    const factor = consec >= 2 ? 0.55 : 0.75;
    w = Math.max(0.2, w * factor);
  }

  w = Number(Math.min(20.0, Math.max(0.2, w)).toFixed(2));
  const nowTs = Date.now();

  progress.question_records[q.q_id] = {
    ...prevRec,
    attempts: (prevRec.attempts || 0) + 1,
    correct_count: (prevRec.correct_count || 0) + (isCorrect ? 1 : 0),
    wrong_count: (prevRec.wrong_count || 0) + (isCorrect ? 0 : 1),
    consecutive_fast_correct: consec,
    forgot_formula: Boolean(forgotFormula || prevRec.forgot_formula),
    weight: w,
    last_time_sec: Math.round(timeSpentSec),
    updated_at: nowTs
  };

  // 更新今日统计
  const dayKey = todayDateKey();
  const dayStat = progress.daily_stats[dayKey] || { practiced: 0, correct: 0, time_sec: 0, drills: 0 };
  dayStat.practiced += 1;
  if (isCorrect) dayStat.correct += 1;
  dayStat.time_sec += Math.round(timeSpentSec);
  progress.daily_stats[dayKey] = dayStat;
  progress.total_study_seconds = (progress.total_study_seconds || 0) + Math.round(timeSpentSec);

  saveLocalProgress(progress);
  return w;
}

export const LOOKUP_BOOST_WINDOW_MS = 72 * 3600 * 1000;

export function isFormulaLookupBoostActive(rec, now = Date.now()) {
  if (!rec) return false;
  const boost = Number(rec.lookup_boost || 0);
  const ts = Number(rec.last_lookup_at || 0);
  return boost > 0 && ts > 0 && now - ts <= LOOKUP_BOOST_WINDOW_MS;
}

export function getFormulaCurrentWeight(f, progress) {
  const rec = progress?.formula_records?.[f.formula_id];
  if (rec && typeof rec.weight === "number") {
    return Math.min(25.0, Math.max(0.3, Number(rec.weight.toFixed(2))));
  }
  return Number((f.weight || 1.0).toFixed(2));
}

/**
 * 📌 查公式即标忘提权：写入 forgets / last_lookup_at / lookup_boost / lookup_snippets / lookup_drill_ids
 */
export function recordFormulaLookupForget(formulaObj, progress, { snippet = "", matchedDrillId = "" } = {}) {
  const formulaId = formulaObj?.formula_id;
  if (!formulaId) return null;
  if (!progress.formula_records) progress.formula_records = {};

  const now = Date.now();
  const prev = progress.formula_records[formulaId] || {
    reviews: 0,
    forgets: 0,
    streak: 0,
    weight: formulaObj?.weight || 5.0,
    updated_at: 0
  };

  const activeOldBoost = isFormulaLookupBoostActive(prev, now) ? Number(prev.lookup_boost || 0) : 0;
  const nextBoost = Math.min(5, activeOldBoost + 1);
  const baseW = typeof prev.weight === "number" ? prev.weight : (formulaObj?.weight || 5.0);
  const nextW = Number(Math.min(25.0, baseW + 2.0).toFixed(2));

  const cleanSnippet = String(snippet || "").replace(/\s+/g, " ").trim().slice(0, 100);
  const oldSnippets = Array.isArray(prev.lookup_snippets) ? prev.lookup_snippets : [];
  const nextSnippets = cleanSnippet
    ? [cleanSnippet, ...oldSnippets.filter((s) => s !== cleanSnippet)].slice(0, 8)
    : oldSnippets.slice(0, 8);

  const oldDrillIds = Array.isArray(prev.lookup_drill_ids) ? prev.lookup_drill_ids : [];
  const nextDrillIds = matchedDrillId
    ? [matchedDrillId, ...oldDrillIds.filter((id) => id !== matchedDrillId)].slice(0, 8)
    : oldDrillIds.slice(0, 8);

  const nextRec = {
    ...prev,
    forgets: (prev.forgets || 0) + 1,
    streak: 0,
    weight: nextW,
    last_lookup_at: now,
    lookup_boost: nextBoost,
    lookup_correct_streak: 0,
    lookup_snippets: nextSnippets,
    lookup_drill_ids: nextDrillIds,
    updated_at: now
  };

  progress.formula_records[formulaId] = nextRec;
  saveLocalProgress(progress);
  return nextRec;
}

export function evolveFormulaWeight(formulaId, baseWeight, progress, isCorrect, drillId = "") {
  if (!progress.formula_records) progress.formula_records = {};
  const now = Date.now();
  const prev = progress.formula_records[formulaId] || {
    reviews: 0,
    forgets: 0,
    streak: 0,
    weight: baseWeight || 5.0,
    updated_at: 0
  };
  let w = typeof prev.weight === "number" ? prev.weight : (baseWeight || 5.0);
  let streak = prev.streak || 0;
  let forgets = prev.forgets || 0;

  let lookupBoost = Number(prev.lookup_boost || 0);
  let lastLookupAt = Number(prev.last_lookup_at || 0);
  let lookupCorrectStreak = Number(prev.lookup_correct_streak || 0);
  let lookupDrillIds = Array.isArray(prev.lookup_drill_ids) ? [...prev.lookup_drill_ids] : [];
  const wasBoosted = isFormulaLookupBoostActive(prev, now);

  if (!isCorrect) {
    w = Math.min(25.0, w * 1.45 + 1.5);
    streak = 0;
    forgets += 1;
    if (wasBoosted) {
      lookupCorrectStreak = 0;
      lastLookupAt = now;
    }
  } else {
    streak += 1;
    w = Math.max(0.4, w * (streak >= 2 ? 0.72 : 0.85));
    if (wasBoosted) {
      lookupCorrectStreak += 1;
      if (lookupCorrectStreak >= 2) {
        // 连续答对 2 次：自动递减/清零 lookup_boost 恢复正常权重
        lookupBoost = Math.max(0, lookupBoost - 1);
        lookupCorrectStreak = 0;
        if (drillId) {
          lookupDrillIds = lookupDrillIds.filter((id) => id !== drillId);
        }
        if (lookupBoost === 0) {
          lookupDrillIds = [];
        }
      }
    }
  }

  progress.formula_records[formulaId] = {
    ...prev,
    reviews: (prev.reviews || 0) + 1,
    forgets,
    streak,
    weight: Number(w.toFixed(2)),
    last_lookup_at: lastLookupAt,
    lookup_boost: lookupBoost,
    lookup_correct_streak: lookupCorrectStreak,
    lookup_drill_ids: lookupDrillIds,
    updated_at: now
  };

  const dayKey = todayDateKey();
  const dayStat = progress.daily_stats[dayKey] || { practiced: 0, correct: 0, time_sec: 0, drills: 0 };
  dayStat.drills = (dayStat.drills || 0) + 1;
  progress.daily_stats[dayKey] = dayStat;

  saveLocalProgress(progress);
  return Number(w.toFixed(2));
}

/**
 * 防冲突无损合并两个 progress.json 对象（按条目 updated_at 时间戳与集合并集）
 */
export function mergeProgressObjects(localP, remoteP) {
  if (!remoteP || typeof remoteP !== "object") return localP;
  const merged = createEmptyProgress();

  merged.exam_date =
    (localP.updated_at || "") >= (remoteP.updated_at || "")
      ? localP.exam_date || "2026-12-20"
      : remoteP.exam_date || "2026-12-20";

  merged.total_study_seconds = Math.max(
    Number(localP.total_study_seconds || 0),
    Number(remoteP.total_study_seconds || 0)
  );

  // 合并 daily_stats
  const allDays = new Set([
    ...Object.keys(localP.daily_stats || {}),
    ...Object.keys(remoteP.daily_stats || {})
  ]);
  for (const d of allDays) {
    const a = localP.daily_stats?.[d] || { practiced: 0, correct: 0, time_sec: 0, drills: 0 };
    const b = remoteP.daily_stats?.[d] || { practiced: 0, correct: 0, time_sec: 0, drills: 0 };
    merged.daily_stats[d] = {
      practiced: Math.max(a.practiced || 0, b.practiced || 0),
      correct: Math.max(a.correct || 0, b.correct || 0),
      time_sec: Math.max(a.time_sec || 0, b.time_sec || 0),
      drills: Math.max(a.drills || 0, b.drills || 0)
    };
  }

  // 按 updated_at 合并 question_records & formula_records
  for (const key of ["question_records", "formula_records", "drill_records"]) {
    const ids = new Set([
      ...Object.keys(localP[key] || {}),
      ...Object.keys(remoteP[key] || {})
    ]);
    for (const id of ids) {
      const a = localP[key]?.[id];
      const b = remoteP[key]?.[id];
      if (a && b) {
        merged[key][id] = (a.updated_at || 0) >= (b.updated_at || 0) ? a : b;
      } else {
        merged[key][id] = a || b;
      }
    }
  }

  // 合并 custom_notes (按笔记文本+时间戳去重并集)
  const noteQids = new Set([
    ...Object.keys(localP.custom_notes || {}),
    ...Object.keys(remoteP.custom_notes || {})
  ]);
  for (const qid of noteQids) {
    const listA = Array.isArray(localP.custom_notes?.[qid]) ? localP.custom_notes[qid] : [];
    const listB = Array.isArray(remoteP.custom_notes?.[qid]) ? remoteP.custom_notes[qid] : [];
    const seen = new Map();
    for (const item of [...listA, ...listB]) {
      if (item && item.text) {
        seen.set(`${item.text}_${item.created_at || ""}`, item);
      }
    }
    merged.custom_notes[qid] = Array.from(seen.values());
  }

  // 合并 saved_drafts
  const draftMap = new Map();
  for (const d of [...(localP.saved_drafts || []), ...(remoteP.saved_drafts || [])]) {
    if (d && d.path) draftMap.set(d.path, d);
  }
  merged.saved_drafts = Array.from(draftMap.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  merged.updated_at = new Date().toISOString();
  return merged;
}

/**
 * GitHub Raw 流极速拉取 JSON 或二进制图片（单次请求直达、享受 HTTP gzip/br 压缩、无 1MB Base64 二次请求开销）
 */
export async function githubGetRawJson(relPath, cfg = getGhConfig()) {
  if (!cfg.repo || !cfg.token) {
    throw new Error("未配置 GitHub 私有仓库名或 PAT Token");
  }
  const cleanPath = relPath.replace(/^\/+/, "");
  const branch = encodeURIComponent(cfg.branch || "main");
  const url = `https://api.github.com/repos/${cfg.repo.trim()}/contents/${cleanPath}?ref=${branch}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github.raw+json",
      Authorization: `Bearer ${cfg.token.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub Raw GET ${cleanPath} 失败 (${res.status}): ${errText.slice(0, 120)}`);
  }
  return await res.json();
}

export async function githubGetRawBlobDataUrl(relPath, cfg = getGhConfig()) {
  const cleanPath = relPath.replace(/^\/+/, "");
  const branch = encodeURIComponent(cfg.branch || "main");
  const url = `https://api.github.com/repos/${cfg.repo.trim()}/contents/${cleanPath}?ref=${branch}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github.raw",
      Authorization: `Bearer ${cfg.token.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (!res.ok) {
    throw new Error(`加载图片失败 (${res.status})`);
  }
  const blob = await res.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * GitHub Contents API 请求封装（用于需要获取远端 SHA 的读写同步，如 sync/progress.json 与 sync/ai.json）
 */
export async function githubGetFile(relPath, cfg = getGhConfig()) {
  if (!cfg.repo || !cfg.token) {
    throw new Error("未配置 GitHub 私有仓库名或 PAT Token");
  }
  const cleanPath = relPath.replace(/^\/+/, "");
  const branch = encodeURIComponent(cfg.branch || "main");
  const url = `https://api.github.com/repos/${cfg.repo.trim()}/contents/${cleanPath}?ref=${branch}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${cfg.token.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28"
    },
    cache: "no-store"
  });

  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub API GET ${cleanPath} 失败 (${res.status}): ${errText.slice(0, 120)}`);
  }

  const meta = await res.json();
  // 如果文件大于 1MB，contents API 的 content 可能为空，需改用 git/blobs API
  if (!meta.content && meta.sha) {
    const blobUrl = `https://api.github.com/repos/${cfg.repo.trim()}/git/blobs/${meta.sha}`;
    const blobRes = await fetch(blobUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${cfg.token.trim()}`,
        "X-GitHub-Api-Version": "2022-11-28"
      }
    });
    if (!blobRes.ok) throw new Error(`GitHub Blob API 失败 (${blobRes.status})`);
    const blobData = await blobRes.json();
    return {
      sha: meta.sha,
      contentBase64: blobData.content,
      text: () => base64ToUtf8(blobData.content),
      json: () => JSON.parse(base64ToUtf8(blobData.content))
    };
  }

  return {
    sha: meta.sha,
    contentBase64: meta.content,
    text: () => base64ToUtf8(meta.content),
    json: () => JSON.parse(base64ToUtf8(meta.content))
  };
}

export async function githubPutFile(relPath, contentBase64, commitMsg, sha = null, cfg = getGhConfig()) {
  const cleanPath = relPath.replace(/^\/+/, "");
  const url = `https://api.github.com/repos/${cfg.repo.trim()}/contents/${cleanPath}`;
  const body = {
    message: commitMsg || `sync: update ${cleanPath}`,
    content: contentBase64.replace(/\s+/g, ""),
    branch: cfg.branch || "main"
  };
  if (sha) body.sha = sha;

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${cfg.token.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text();
    const err = new Error(`GitHub PUT ${cleanPath} 失败 (${res.status}): ${errText.slice(0, 120)}`);
    err.status = res.status;
    throw err;
  }
  return await res.json();
}

/**
 * 双向防冲突同步 sync/progress.json (GET -> 无损合并 -> PUT，遇 409 自动重试)
 */
export async function syncProgressWithGithub(localProgress, onStatusChange) {
  const cfg = getGhConfig();
  if (!cfg.repo || !cfg.token) {
    return { ok: false, reason: "no_token", progress: localProgress };
  }
  if (onStatusChange) onStatusChange("syncing", "正在同步云端进度...");

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const remoteFile = await githubGetFile("sync/progress.json", cfg);
      let merged = localProgress;
      let sha = null;
      if (remoteFile) {
        sha = remoteFile.sha;
        const remoteJson = remoteFile.json();
        merged = mergeProgressObjects(localProgress, remoteJson);
      }
      saveLocalProgress(merged);
      const b64 = utf8ToBase64(JSON.stringify(merged, null, 2));
      await githubPutFile(
        "sync/progress.json",
        b64,
        `sync(progress): 396 review hub auto-sync [${todayDateKey()}]`,
        sha,
        cfg
      );
      if (onStatusChange) onStatusChange("online", "云端已同步");
      return { ok: true, progress: merged };
    } catch (err) {
      if (err.status === 409 && attempt < 3) {
        continue; // 409 Conflict 自动重新拉取合并重试
      }
      if (onStatusChange) onStatusChange("error", "同步失败");
      return { ok: false, error: err.message, progress: localProgress };
    }
  }
  return { ok: false, progress: localProgress };
}

/**
 * 智能加载题库与公式包（支持 GitHub 私有仓库 + IndexedDB 离线缓存 + 本地 dist_private 预览回退）
 */
export async function loadAllStudyBundles(onStatusChange) {
  const cfg = getGhConfig();
  const localPrefixes = ["../dist_private", "./dist_private", "/dist_private"];

  // 辅助函数：尝试从本地 dist_private 探测加载
  async function tryFetchLocalJson(relPath) {
    for (const prefix of localPrefixes) {
      try {
        const res = await fetch(`${prefix}/${relPath}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          return { data, prefix };
        }
      } catch {}
    }
    return null;
  }

  let activeSource = "none";
  let localPrefixUsed = "../dist_private";
  let catalog = null;

  // 1. 优先根据配置尝试 GitHub 或 Local (使用极速 Raw 流拉取 catalog.json)
  if (cfg.mode !== "local" && cfg.repo && cfg.token) {
    try {
      if (onStatusChange) onStatusChange("syncing", "连接私有库 (1/7)...");
      const rawCat = await githubGetRawJson("data/catalog.json", cfg);
      if (rawCat) {
        catalog = rawCat;
        activeSource = "github";
        await idbPut("bundles", { key: "catalog", sha: rawCat.generated_at || "v1.7", data: catalog });
      }
    } catch (err) {
      console.warn("GitHub 私有库拉取失败，尝试读取 IndexedDB 离线缓存:", err.message);
    }
  }

  // 2. 若未配 GitHub 或强制本地模式，尝试本地 dist_private 预览
  if (!catalog && cfg.mode !== "github") {
    const loc = await tryFetchLocalJson("data/catalog.json");
    if (loc) {
      catalog = loc.data;
      localPrefixUsed = loc.prefix;
      activeSource = "local";
      await idbPut("bundles", { key: "catalog", sha: "local", data: catalog });
    }
  }

  // 3. 若处于离线状态，从 IndexedDB 恢复缓存
  if (!catalog) {
    const cachedCat = await idbGet("bundles", "catalog");
    if (cachedCat && cachedCat.data) {
      catalog = cachedCat.data;
      activeSource = "idb_offline";
    }
  }

  if (!catalog) {
    if (onStatusChange) onStatusChange("error", "未连接私有库");
    return { ok: false, activeSource: "none" };
  }

  const totalBundles = (catalog.books?.length || 4) + 2;
  let loadedCount = 0;

  // 通用分片加载器（对比 SHA 决定走 IndexedDB 秒开缓存还是通过 Raw 流极速拉取新版本）
  async function loadBundleByMeta(bundleKey, label, relPath, expectedSha) {
    const cached = await idbGet("bundles", bundleKey);
    if (cached && cached.data && (activeSource === "idb_offline" || (expectedSha && cached.sha === expectedSha))) {
      loadedCount++;
      if (onStatusChange) onStatusChange("syncing", `秒读缓存 ${label} (${loadedCount}/${totalBundles})`);
      return cached.data;
    }
    if (activeSource === "github") {
      if (onStatusChange) onStatusChange("syncing", `下载 ${label} (${loadedCount + 1}/${totalBundles})...`);
      const json = await githubGetRawJson(relPath, cfg);
      if (json) {
        loadedCount++;
        if (onStatusChange) onStatusChange("syncing", `已缓存 ${label} (${loadedCount}/${totalBundles})`);
        await idbPut("bundles", { key: bundleKey, sha: expectedSha || "raw", data: json });
        return json;
      }
    } else if (activeSource === "local") {
      const res = await fetch(`${localPrefixUsed}/${relPath}`);
      if (res.ok) {
        const json = await res.json();
        loadedCount++;
        await idbPut("bundles", { key: bundleKey, sha: expectedSha || "local", data: json });
        return json;
      }
    }
    return cached ? cached.data : null;
  }

  // 4. 并行极速加载所有逻辑书目包、全量公式包与实战辨析题包
  const bookPromises = (catalog.books || []).map((b) =>
    loadBundleByMeta(`book_${b.slug}`, b.short_title || b.slug, b.path, b.sha)
  );
  const formulasPromise = loadBundleByMeta(
    "formulas",
    "全量公式库",
    catalog.formulas_bundle?.path || "data/formulas.json",
    catalog.formulas_bundle?.sha
  );
  const drillsPromise = loadBundleByMeta(
    "formula_drills",
    "实战辨析题",
    catalog.formula_drills_bundle?.path || "data/formula_drills.json",
    catalog.formula_drills_bundle?.sha
  );

  const [bookPackages, formulasPkg, drillsPkg] = await Promise.all([
    Promise.all(bookPromises),
    formulasPromise,
    drillsPromise
  ]);

  if (activeSource === "github") {
    if (onStatusChange) onStatusChange("online", "私有库已连接");
  } else if (activeSource === "local") {
    if (onStatusChange) onStatusChange("local", "本地预览模式");
  } else {
    if (onStatusChange) onStatusChange("local", "离线缓存模式");
  }

  return {
    ok: true,
    activeSource,
    localPrefixUsed,
    catalog,
    books: bookPackages.filter(Boolean),
    formulas: formulasPkg?.items || [],
    drills: drillsPkg?.items || []
  };
}

/**
 * 按需懒加载单张 WebP 原书图片或规范标尺函数图（平时文字刷题 0 图片流量，查看后自动缓存至 IndexedDB）
 */
export async function loadPrivateWebpImageUrl(relImgPath, runtimeState) {
  if (!relImgPath) return "";
  const cleanPath = relImgPath.replace(/^\/+/, "");

  // 1. 先查 IndexedDB 缓存
  const cached = await idbGet("images", cleanPath);
  if (cached && cached.dataUrl) {
    return cached.dataUrl;
  }

  // 2. 若当前是本地预览模式，直接返回本地相对路径（或探测加载）
  const cfg = getGhConfig();
  if (runtimeState?.activeSource === "local" || (!cfg.token && runtimeState?.localPrefixUsed)) {
    const prefix = runtimeState?.localPrefixUsed || "../dist_private";
    return `${prefix}/${cleanPath}`;
  }

  // 3. 通过 GitHub Raw 流极速按需拉取该张单页 WebP 并缓存至 IndexedDB
  if (cfg.repo && cfg.token) {
    const dataUrl = await githubGetRawBlobDataUrl(cleanPath, cfg);
    if (dataUrl) {
      await idbPut("images", { path: cleanPath, dataUrl, cached_at: Date.now() });
      return dataUrl;
    }
  }

  throw new Error(`无法加载图片 ${cleanPath}（请确认已配置 GitHub 私有仓库 Token 或开启本地 dist_private 预览）`);
}

/**
 * 上传 iPad 手写草稿 WebP 至私有仓库 sync/drafts/{q_id}_{timestamp}.webp
 */
export async function uploadHandwritingDraftWebp(qId, dataUrlWebp, progress) {
  const ts = Date.now();
  const safeQid = String(qId).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, "_");
  const relPath = `sync/drafts/${safeQid}_${ts}.webp`;
  const b64 = dataUrlWebp.split(",")[1] || "";

  // 先写入本机 IndexedDB，确保无论是否联网立即可回看
  await idbPut("images", { path: relPath, dataUrl: dataUrlWebp, cached_at: ts });

  const draftRecord = {
    q_id: qId,
    path: relPath,
    timestamp: ts,
    created_at: new Date(ts).toLocaleString("zh-CN")
  };
  progress.saved_drafts = [draftRecord, ...(progress.saved_drafts || [])];
  saveLocalProgress(progress);

  const cfg = getGhConfig();
  if (cfg.repo && cfg.token) {
    await githubPutFile(relPath, b64, `draft: save iPad handwriting draft for ${qId}`, null, cfg);
    await syncProgressWithGithub(progress);
    showToast("💾 手写草稿已压缩为 WebP 上传至私有仓库并挂载到本题时间轴！");
  } else {
    showToast("💾 手写草稿已保存在本机缓存并挂载到本题时间轴（绑定 Token 后可同步云端）");
  }
  return draftRecord;
}
