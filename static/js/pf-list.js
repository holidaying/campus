/* 全站列表渲染工具：统一「先统计、再列表」的轻量呈现口径。
   依赖 platform.css 的 .pf-* 组件族；所有页面共用，避免各脚本各写一套徽章/按钮。 */
(function () {
  "use strict";

  const RISK = {
    high: { cls: "pf-risk--high", label: "高风险" },
    medium: { cls: "pf-risk--medium", label: "中风险" },
    low: { cls: "pf-risk--low", label: "低风险" },
  };

  const esc = (s) =>
    s == null ? "" : String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // 风险列：小圆点 + 文字，取代整行强调色（厚重的根因）
  function risk(item) {
    const src = item && typeof item === "object" ? item : { risk_level: item };
    const key = String(src.risk_level || "").toLowerCase();
    const r = RISK[key] || RISK.low;
    return `<span class="pf-risk ${r.cls}">${esc(src.risk_level_label || r.label)}</span>`;
  }

  // 行级强调只做 3px 左侧色条，其余交给风险列表达
  function rowClass(level) {
    const s = String(level || "").toLowerCase();
    if (s === "high") return "pf-row--high";
    if (s === "medium") return "pf-row--medium";
    return "";
  }

  function tag(label, tone) {
    return `<span class="pf-tag pf-tag--${tone || "mute"}">${esc(label)}</span>`;
  }

  // 状态词映射：接口没给中文 label 时兜底，页面上不允许出现裸枚举
  const STATUS_CN = {
    open: "待处置",
    pending: "待处置",
    "待处置": "待处置",
    "待处理": "待处置",
    "处置中": "处置中",
    closed: "已闭环",
    done: "已闭环",
    "已完成": "已闭环",
    "已归档": "已归档",
    "已失效": "已失效",
  };

  function statusTag(s) {
    const raw = String(s || "open").trim();
    return STATUS_CN[raw.toLowerCase()] || STATUS_CN[raw] || raw;
  }

  function statusTone(s) {
    const label = statusTag(s);
    if (label === "已闭环" || label === "已归档") return "ok";
    if (label === "处置中") return "info";
    return "warn";
  }

  // 时间压缩为「月-日 时:分」，年份交给筛选条件表达
  function time(s) {
    const t = String(s || "").replace("T", " ").trim();
    if (t.length >= 16) return t.slice(5, 16);
    return t || "—";
  }

  function clip(s, n) {
    const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n) + "…" : t;
  }

  function empty(tbody, colspan, text) {
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="${colspan}"><div class="pf-empty">${esc(text)}</div></td></tr>`;
  }

  function setCount(id, n, unit) {
    const el = document.getElementById(id);
    if (el) el.textContent = `${n} ${unit || "条"}`;
  }

  // 统计条：[{ key, id, unit }] 形式的映射表由页面给出
  function fillStats(stats, map) {
    if (!stats) return;
    (map || []).forEach(([key, id, unit]) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = `${Number(stats[key] || 0)}<span>${unit || "条"}</span>`;
    });
  }

  function statMap(pairs) {
    return pairs;
  }

  window.PF = { esc, risk, rowClass, tag, statusTag, statusTone, time, clip, empty, setCount, fillStats, statMap };
})();
