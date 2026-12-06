(function () {
  "use strict";

  const root = document.getElementById("healthPage");
  if (!root) return;
  if (typeof echarts === "undefined") return;

  const apiLatest = root.dataset.apiLatest || "/api/health/latest";
  const apiHistory = root.dataset.apiHistory || "/api/health/history";

  const el = (id) => document.getElementById(id);
  const chart = echarts.init(el("chartHealth24h"));

  const COL = {
    teal: "#4c8dff",
    cyan: "#0b57e0",
    red: "#c62828",
    text: "#4c5f7c",
    split: "#e4eaf4",
  };

  function fmtTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return isNaN(d.getTime()) ? String(iso) : d.toLocaleString("zh-CN");
  }

  function esc(v) {
    if (v == null) return "";
    return String(v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function shortTime(iso) {
    if (!iso) return "—";
    return window.PF ? PF.time(iso) : fmtTime(iso);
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

  function riskBadge(risk) {
    const r = String(risk || "—");
    const b = el("badgeRisk");
    const t = el("textRisk");
    if (b) b.textContent = r;
    if (t) t.textContent = r;
    if (!b) return;
    const tone = riskTone(r);
    b.className = "pf-tag pf-tag--" + (tone === "high" ? "high" : tone === "medium" ? "warn" : "ok");
  }

  async function fetchJson(url) {
    const res = await fetch(url, { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  function getUserIdParam() {
    const v = (el("healthUserId")?.value || "").trim();
    if (!v) return "";
    if (!/^\d+$/.test(v)) return "";
    return v;
  }

  function buildUrl(base, params) {
    const u = new URL(base, window.location.origin);
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v === "" || v == null) return;
      u.searchParams.set(k, String(v));
    });
    return u.toString();
  }

  function isValidRow(r) {
    const hr = Number(r.heart_rate);
    const sp = Number(r.spo2);
    return Number.isFinite(hr) && Number.isFinite(sp) && hr > 0 && sp > 0;
  }

  function renderLatest(item) {
    if (!item) {
      el("healthUpdatedAt").textContent = "等待终端上报";
      el("valHr").textContent = "—";
      el("valSpo2").textContent = "—";
      riskBadge("—");
      el("textAlert").textContent = "暂无数据";
      return;
    }
    el("healthUpdatedAt").textContent = "更新于 " + shortTime(item.timestamp || item.created_at);
    el("valHr").textContent = item.heart_rate != null ? String(Math.round(Number(item.heart_rate))) : "—";
    el("valSpo2").textContent = item.spo2 != null ? String(Math.round(Number(item.spo2))) : "—";
    riskBadge(item.risk_level);
    el("textAlert").textContent = item.alert_message || "无异常提示";
  }

  function renderTable(items) {
    const tb = el("tbHealth");
    if (!tb) return;
    const rows = (items || []).slice(-200).reverse();
    if (window.PF) PF.setCount("healthCount", rows.length);
    if (!rows.length) {
      if (window.PF) {
        PF.empty(tb, 6, "暂无测量记录，等待穿戴终端上报数据");
      } else {
        tb.innerHTML = '<tr><td colspan="6"><div class="pf-empty">暂无测量记录</div></td></tr>';
      }
      return;
    }
    tb.innerHTML = rows
      .map((r) => {
        const risk = String(r.risk_level || "未判定");
        const tone = riskTone(risk);
        const valid = isValidRow(r);
        return `<tr${tone === "high" ? ' class="pf-row--high"' : ""}>
          <td>
            <div class="pf-cell-main">${shortTime(r.timestamp || r.created_at)}</div>
            <div class="pf-cell-sub">入库 ${shortTime(r.created_at)}</div>
          </td>
          <td>
            <div class="pf-cell-main"><span class="pf-id">${esc(r.user_id)}</span></div>
            ${valid ? "" : '<div class="pf-cell-sub">读数超出有效范围</div>'}
          </td>
          <td><span class="pf-num">${esc(r.heart_rate)}</span><span class="pf-cell-sub ms-1">次/分</span></td>
          <td><span class="pf-num">${esc(r.spo2)}</span><span class="pf-cell-sub ms-1">百分比</span></td>
          <td><span class="pf-risk pf-risk--${tone}">${esc(risk)}</span></td>
          <td class="pf-cell-sub">${esc((r.alert_message || "").toString().slice(0, 160)) || "—"}</td>
        </tr>`;
      })
      .join("");
  }

  function calcStats(items) {
    const vals = (items || []).map((x) => Number(x.heart_rate)).filter((x) => Number.isFinite(x) && x > 0);
    if (!vals.length) return null;
    const sum = vals.reduce((a, b) => a + b, 0);
    const avg = sum / vals.length;
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const abnormal = vals.filter((x) => x < 60 || x > 100).length;
    return { avg, min, max, abnormal };
  }

  function renderChart(items, filterInvalid) {
    const list = Array.isArray(items) ? items : [];
    const filtered = filterInvalid ? list.filter(isValidRow) : list;
    const hr = filtered
      .filter((r) => r.timestamp || r.created_at)
      .map((r) => [r.timestamp || r.created_at, Number(r.heart_rate)]);
    const sp = filtered
      .filter((r) => r.timestamp || r.created_at)
      .map((r) => [r.timestamp || r.created_at, Number(r.spo2)]);

    const stats = calcStats(filtered);
    el("healthStats").textContent = stats
      ? `心率均值 ${stats.avg.toFixed(1)} 次/分 · 峰值 ${stats.max.toFixed(0)} · 谷值 ${stats.min.toFixed(0)}`
      : "暂无可统计的有效心率数据";
    setStat("statAbnormal", stats ? String(stats.abnormal) : "—");

    chart.setOption({
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "cross" },
      },
      legend: { data: ["心率（次/分）", "血氧（百分比）"], textStyle: { color: COL.text } },
      grid: { left: "4%", right: "4%", top: "12%", bottom: "10%", containLabel: true },
      xAxis: {
        type: "time",
        axisLabel: { color: COL.text },
        splitLine: { show: false },
      },
      yAxis: [
        {
          type: "value",
          name: "次/分",
          min: 40,
          max: 160,
          axisLabel: { color: COL.text },
          splitLine: { lineStyle: { color: COL.split } },
        },
        {
          type: "value",
          name: "百分比",
          min: 70,
          max: 100,
          axisLabel: { color: COL.text },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "心率（次/分）",
          type: "line",
          smooth: true,
          showSymbol: true,
          symbolSize: 6,
          data: hr,
          lineStyle: { width: 2, color: COL.teal },
          areaStyle: { opacity: 0.06, color: COL.teal },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: "rgba(138, 155, 180, 0.55)", type: "dashed" },
            data: [{ yAxis: 60 }, { yAxis: 100 }],
          },
        },
        {
          name: "血氧（百分比）",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          showSymbol: true,
          symbolSize: 6,
          data: sp,
          lineStyle: { width: 2, color: COL.cyan },
          areaStyle: { opacity: 0.04, color: COL.cyan },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: "rgba(138, 155, 180, 0.55)", type: "dashed" },
            data: [{ yAxis: 95 }],
          },
        },
      ],
    });
  }

  async function refreshAll() {
    const uid = getUserIdParam();
    const latestUrl = buildUrl(apiLatest, uid ? { user_id: uid } : {});
    const historyUrl = buildUrl(apiHistory, uid ? { user_id: uid, hours: 24, limit: 2000 } : { hours: 24, limit: 2000 });
    const [latest, history] = await Promise.all([fetchJson(latestUrl), fetchJson(historyUrl)]);
    const rows = history.records || history.items || [];
    renderLatest(latest.record || latest.item || null);
    renderTable(rows);
    renderChart(rows, !!el("toggleInvalid")?.checked);
  }

  el("btnHealthRefresh")?.addEventListener("click", () => refreshAll().catch((e) => alert(e.message || String(e))));
  el("toggleInvalid")?.addEventListener("change", () => refreshAll().catch(() => {}));

  refreshAll().catch((e) => console.error(e));
  setInterval(() => refreshAll().catch(() => {}), 30 * 1000);
  window.addEventListener("resize", () => chart.resize());
})();
