/**
 * 396 经综数学复习台 · 模块 5：🤖 可插拔 AI 助教引擎
 * 支持 OpenAI 兼容格式 (DeepSeek / 通义千问 / 硅基流动 / 中转站) 与 Google Gemini 原生 API
 * 四大核心场景：
 * 1. 🎲 AI 同考点变式题（练完即走，先严谨推导核验再构造五选一 JSON）
 * 2. 💬 题边追问不会的步骤（携带题干+官方解析+四色笔记）
 * 3. 🔍 跨题深度错因分析（系统性盲区排查与避坑清单）
 * 4. 📈 近期学习成果总结（近7/30天数据汇总与3日规划）
 * + ⚡ 公式辨析工坊实时加练找茬题
 */

import { githubGetFile, githubPutFile, getGhConfig } from "./sync.js?v=1.11.0";
import { utf8ToBase64 } from "./utils.js?v=1.11.0";

const LS_AI_CFG = "kaoyan396_ai_config_v1";

export function getAiConfig() {
  try {
    const raw = localStorage.getItem(LS_AI_CFG);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    provider: "openai", // 'openai' | 'gemini'
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "",
    modelFast: "deepseek-chat",
    modelDeep: "deepseek-reasoner"
  };
}

export function saveAiConfig(cfg) {
  localStorage.setItem(LS_AI_CFG, JSON.stringify(cfg));
}

export async function pushAiConfigToGithub() {
  const ghCfg = getGhConfig();
  if (!ghCfg.repo || !ghCfg.token) {
    throw new Error("请先在「GitHub 私有库同步」中配置私有仓库与 PAT Token");
  }
  const aiCfg = getAiConfig();
  const remote = await githubGetFile("sync/ai.json", ghCfg);
  const sha = remote ? remote.sha : null;
  const b64 = utf8ToBase64(JSON.stringify({ ...aiCfg, updated_at: new Date().toISOString() }, null, 2));
  await githubPutFile("sync/ai.json", b64, "sync(ai): update AI assistant config", sha, ghCfg);
  return true;
}

export async function pullAiConfigFromGithub() {
  const ghCfg = getGhConfig();
  if (!ghCfg.repo || !ghCfg.token) {
    throw new Error("请先配置 GitHub 私有仓库与 Token");
  }
  const remote = await githubGetFile("sync/ai.json", ghCfg);
  if (!remote) {
    throw new Error("私有仓库中尚无 sync/ai.json 配置文件");
  }
  const data = remote.json();
  saveAiConfig(data);
  return data;
}

/**
 * 拉取可用模型列表
 */
export async function fetchAvailableAiModels(cfg = getAiConfig()) {
  if (!cfg.apiKey) throw new Error("请先填写 API Key");
  const base = (cfg.baseUrl || "").replace(/\/+$/, "");

  if (cfg.provider === "gemini") {
    const gemBase = base || "https://generativelanguage.googleapis.com/v1beta";
    const res = await fetch(`${gemBase}/models?key=${encodeURIComponent(cfg.apiKey.trim())}`);
    if (!res.ok) throw new Error(`拉取 Gemini 模型失败 (${res.status})`);
    const data = await res.json();
    return (data.models || [])
      .map((m) => m.name.replace(/^models\//, ""))
      .filter((n) => n.includes("gemini"));
  } else {
    const oaiBase = base || "https://api.openai.com/v1";
    const res = await fetch(`${oaiBase}/models`, {
      headers: { Authorization: `Bearer ${cfg.apiKey.trim()}` }
    });
    if (!res.ok) throw new Error(`拉取模型列表失败 (${res.status})`);
    const data = await res.json();
    return (data.data || []).map((m) => m.id);
  }
}

/**
 * 统一调用大模型接口
 */
export async function callAiCompletion({ messages, useDeepModel = false, jsonMode = false, temperature = 0.4 }) {
  const cfg = getAiConfig();
  if (!cfg.apiKey) {
    throw new Error("尚未配置 AI API Key，请点击右上角 ⚙️ 设置 → 可插拔 AI 助教 填入 Key。");
  }

  const model = (useDeepModel && cfg.modelDeep ? cfg.modelDeep : cfg.modelFast) || "deepseek-chat";
  const base = (cfg.baseUrl || "").replace(/\/+$/, "");

  if (cfg.provider === "gemini") {
    const gemBase = base || "https://generativelanguage.googleapis.com/v1beta";
    const sysMsg = messages.find((m) => m.role === "system");
    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      }));

    const payload = {
      contents,
      generationConfig: {
        temperature
      }
    };
    if (sysMsg) {
      payload.systemInstruction = { parts: [{ text: sysMsg.content }] };
    }
    if (jsonMode) {
      payload.generationConfig.responseMimeType = "application/json";
    }

    const url = `${gemBase}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey.trim())}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini API 请求失败 (${res.status}): ${errText.slice(0, 180)}`);
    }
    const data = await res.json();
    const reply = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    return reply;
  } else {
    const oaiBase = base || "https://api.deepseek.com/v1";
    const payload = {
      model,
      messages,
      temperature
    };
    if (jsonMode) {
      payload.response_format = { type: "json_object" };
    }

    const res = await fetch(`${oaiBase}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey.trim()}`
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`AI API 请求失败 (${res.status}): ${errText.slice(0, 180)}`);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "";
  }
}

/**
 * 构建单题完整四色笔记上下文
 */
export function buildQuestionFullContext(q) {
  const passLines = (q.pass_notes || []).map((n) => {
    const parts = [`[${n.pass_num === 1 ? "一刷" : n.pass_num === 2 ? "二刷" : `第${n.pass_num}轮`}]`];
    if (n.blue_choice) parts.push(`初选:${n.blue_choice}`);
    if (n.blue_notes) parts.push(`蓝笔思路:${n.blue_notes}`);
    if (n.purple_notes) parts.push(`紫笔启发/忘公式:${n.purple_notes}`);
    if (n.red_notes) parts.push(`红笔错因:${n.red_notes}`);
    if (n.error_tags?.length) parts.push(`错因标签:${n.error_tags.join(",")}`);
    return parts.join(" | ");
  });

  return [
    `【题号与来源】${q.book_slug} · ${q.question_code} (${q.subject} - ${q.chapter_name})`,
    `【考点标签】${(q.topic_tags || []).join("、") || "综合"}`,
    `【题干】\n${q.stem_md}`,
    q.is_multiple_choice
      ? `【选项】\n${Object.entries(q.options || {})
          .map(([k, v]) => `${k}. ${v}`)
          .join("\n")}`
      : "",
    `【100%官方标准答案】${q.standard_answer}`,
    `【官方标准解析】\n${q.standard_solution_md}`,
    passLines.length ? `【用户历次四色手写笔记记录】\n${passLines.join("\n")}` : ""
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * 场景 1：🎲 生成同考点 396 五选一变式题（练完即走）
 */
export async function generateAiVariantQuestion(q) {
  const ctx = buildQuestionFullContext(q);
  const sysPrompt = `你是 396 经济类联考数学（微积分、线性代数、概率论）资深命题专家。
请针对用户提供的原题、考点与他当年犯过的四色笔记错因，命制一道**同考点、改换函数/矩阵参数/分布参数并带有针对性干扰项的全新 396 五选一单选题（A–E）**。
【强制要求】：
1. 你必须先在 \`derivation_verification\` 字段中一步步严谨推导并验算新题目的唯一下确答案，确保计算 100% 准确无误，然后再把正确结果放到 A–E 中的某一个选项，并构造其余 4 个针对常见错因的干扰项。
2. 所有数学公式必须使用规范的 LaTeX 语法（行内用 \`$ ... $\`，块级用 \`$$ ... $$\`）。
3. 严格只输出如下 JSON 格式（不要输出多余的前后缀文本）：
{
  "derivation_verification": "命题人内部逐步推导与验算过程",
  "stem_md": "新变式题题干（含 LaTeX 公式）",
  "options": {
    "A": "选项A内容",
    "B": "选项B内容",
    "C": "选项C内容",
    "D": "选项D内容",
    "E": "选项E内容"
  },
  "correct_answer": "A或B或C或D或E",
  "solution_md": "面向考生的清晰标准解析步骤与396考场避坑点拨"
}`;

  const raw = await callAiCompletion({
    messages: [
      { role: "system", content: sysPrompt },
      { role: "user", content: `请基于以下原题及我的四色错因记录生成一道高质量 396 同考点五选一变式题：\n\n${ctx}` }
    ],
    useDeepModel: true,
    jsonMode: false,
    temperature: 0.35
  });

  // 提取 JSON
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("AI 返回格式未能解析为 JSON，请重试。");
  }
  return JSON.parse(match[0]);
}

/**
 * 实战辨析工坊：🎲 让 AI 针对最常混的概念/公式实时出一道找茬单选题
 */
export async function generateAiFormulaDrill(weakFormulas) {
  const sampleText = weakFormulas
    .slice(0, 6)
    .map(
      (f) =>
        `- 【${f.subject} · ${f.name}】公式/定义: ${f.latex} | 易混陷阱: ${f.common_traps_md} | 反例: ${f.counterexamples_md}`
    )
    .join("\n");

  const sysPrompt = `你是 396 经济类联考数学概念与公式辨析教练。请根据用户当前最常记混的公式/易混概念，现场设计一道 10 秒即可作答的「公式与充要条件找茬四选一单选题」。
严格输出如下 JSON 对象：
{
  "subject": "微积分 或 线性代数 或 概率论",
  "chapter_name": "AI 针对性薄弱点加练",
  "prompt_md": "题干（例如：下列关于...的充要条件/公式表述中，完全正确的是 / 有误的是）",
  "options": {
    "A": "选项A (含 $...$ LaTeX)",
    "B": "选项B",
    "C": "选项C",
    "D": "选项D"
  },
  "correct_answer": "A或B或C或D",
  "trap_highlight_md": "一针见血指出易错陷阱在哪个符号或前提条件",
  "counterexample_md": "一秒击穿错误选项的经典反例",
  "explanation_md": "详细辨析说明"
}`;

  const raw = await callAiCompletion({
    messages: [
      { role: "system", content: sysPrompt },
      { role: "user", content: `我的薄弱公式与易混概念清单如下，请为我出一道针对性找茬辨析题：\n${sampleText}` }
    ],
    useDeepModel: false,
    temperature: 0.5
  });

  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("AI 返回格式解析失败");
  return JSON.parse(match[0]);
}
