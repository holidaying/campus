(function () {
  "use strict";

  const root = document.getElementById("healthAlertsPage");
  if (!root) return;

  const api = root.dataset.api || "/api/health/alerts";

  const el = (id) => document.getElementById(id);

  function fmtTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return isNaN(d.getTime()) ? String(iso) : d.toLocaleString("zh-CN");
  }

  function shortTime(iso) {
    if (!iso) return "—";
    return window.PF ? PF.time(iso) : fmtTime(iso);
  }

  function esc(v) {
    if (v == null) return "";
    return String(v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function riskTone(risk) {
    const r = String(risk || "");
    if (r.includes("高危") || r.includes("危险") || r.includes("重度")) return "high";
    if (r.includes("轻度") || r.includes("警告") || r.includes("注意") || (r.includes("异常") && r !== "正常")) return "medium";
    return "low";
  }

  function setStat(id, value) {
    const node = el(id);
    if (node) node.textContent = value;
  }

  function rowClass(tone) {
    if (!window.PF || !PF.rowClass) return "";
    return PF.rowClass(tone);
  }

  async function fetchJson(url) {
    const res = await fetch(url, { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  function render(list) {
    const items = list || [];
    const empty = el("alertsEmpty");
    const grid = el("alertsGrid");
    const wrap = el("alertsWrap");
    if (!grid || !empty || !wrap) return;

    if (window.PF) PF.setCount("alertCount", items.length);
    const users = new Set(items.map((a) => String(a.user_id ?? ""))).size;
    const streaks = items.map((a) => Number(a.streak_count) || 0);
    setStat("statAlertCount", String(items.length));
    setStat("statUsers", String(users));
    setStat("statStreak", streaks.length ? String(Math.max.apply(null, streaks)) : "0");
    const first = items[0] || {};
    setStat("statAlertTime", items.length ? shortTime(first.triggered_at || first.start_at || first.created_at) : "无预警");

    if (!items.length) {
      empty.classList.remove("d-none");
      wrap.classList.add("d-none");
      grid.innerHTML = "";
      return;
    }

    empty.classList.add("d-none");
    wrap.classList.remove("d-none");

    grid.innerHTML = items
      .map((a) => {
        const uid = a.user_id == null ? "" : String(a.user_id);
        const name = esc(a.display_name || a.real_name || a.username || "");
        const streak = Number(a.streak_count || 0);
        const risk = String(a.latest_risk_level || "—");
        const msg = esc(a.latest_message || "");
        const tone = riskTone(risk);
        const started = shortTime(a.triggered_at || a.start_at || a.created_at);
        return `<tr${rowClass(tone) ? ` class="${rowClass(tone)}"` : ""}>
          <td>
            <div class="pf-cell-main"><span class="pf-id">${esc(uid || "—")}</span></div>
            ${name ? `<div class="pf-cell-sub">${name}</div>` : ""}
          </td>
          <td><span class="pf-risk pf-risk--${tone}">${esc(risk)}</span></td>
          <td><span class="pf-num">${streak}</span> 次</td>
          <td>
            <div class="pf-cell-main">${msg || "终端未返回预警说明"}</div>
            <div class="pf-cell-sub">恢复一次正常读数后自动解除</div>
          </td>
          <td><span class="pf-cell-main">${esc(started)}</span></td>
          <td class="text-end text-nowrap">
            <div class="pf-act-group">
              <a class="pf-act" href="/health/logs${uid ? "?user_id=" + encodeURIComponent(uid) : ""}">测量记录</a>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  }

  async function load() {
    const data = await fetchJson(`${api}?limit=50`);
    render(data.alerts || data.items || []);
  }

  el("btnAlertRefresh")?.addEventListener("click", () => load().catch((e) => alert(e.message || String(e))));
  load().catch(() => render([]));
})();
