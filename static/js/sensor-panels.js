(function () {
  "use strict";

  const C = {
    blue: "#1668ff",
    cyan: "#4c8dff",
    red: "#c62828",
    text: "#4c5f7c",
  };

  const el = (id) => document.getElementById(id);
  if (!el("chartEnv") || !el("chartSec") || !el("chartHealth")) return;
  if (typeof echarts === "undefined") return;

  const chartEnv = echarts.init(el("chartEnv"));
  const chartSec = echarts.init(el("chartSec"));
  const chartHealth = echarts.init(el("chartHealth"));

  async function getJson(url) {
    const r = await fetch(url, { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  function fmtTime(t) {
    const d = new Date(t);
    return isNaN(d.getTime()) ? String(t || "") : d.toLocaleString("zh-CN");
  }

  // 列表时间统一压缩为「月-日 时:分」，与全站轻量口径一致
  function shortTime(t) {
    return window.PF ? window.PF.time(t) : String(t || "");
  }

  function renderList(tbodyId, countId, rows, colspan, rowHtml, total) {
    const box = el(tbodyId);
    if (!box) return;
    if (window.PF) window.PF.setCount(countId, total == null ? rows.length : total, "条");
    if (!rows.length) {
      if (window.PF) window.PF.empty(box, colspan, "暂无上报记录，终端联网后自动写入");
      else box.innerHTML = "";
      return;
    }
    box.innerHTML = rows.map(rowHtml).join("");
  }

  const recent = (items) => items.slice(-12).reverse();

  function drawEnv(items) {
    const x = items.map((i) => i.create_time);
    const temp = items.map((i) => i.temp);
    const humi = items.map((i) => i.humi);

    const last = items[items.length - 1];
    el("envTemp").textContent = last && last.temp != null ? Number(last.temp).toFixed(1) : "—";
    el("envHumi").textContent = last && last.humi != null ? Number(last.humi).toFixed(0) : "—";

    chartEnv.setOption({
      color: [C.blue, C.cyan],
      tooltip: { trigger: "axis" },
      legend: { data: ["温度", "湿度"], textStyle: { color: C.text } },
      grid: { left: "4%", right: "4%", top: "16%", bottom: "6%", containLabel: true },
      xAxis: { type: "category", data: x, axisLabel: { formatter: (v) => fmtTime(v).slice(5, 16) } },
      yAxis: [{ type: "value", name: "℃" }, { type: "value", name: "%" }],
      series: [
        { name: "温度", type: "line", smooth: true, data: temp, symbol: "circle", symbolSize: 6 },
        { name: "湿度", type: "line", smooth: true, yAxisIndex: 1, data: humi, symbol: "circle", symbolSize: 6 },
      ],
    });

    renderList("tbEnv", "env-count", recent(items), 3, (r) => {
      const temp = r.temp == null ? "—" : `${Number(r.temp).toFixed(1)} ℃`;
      const humi = r.humi == null ? "—" : `${Number(r.humi).toFixed(0)} %`;
      return `<tr><td class="text-nowrap"><span class="pf-cell-main fw-normal text-muted small">${shortTime(r.create_time)}</span></td><td><span class="pf-num">${temp}</span></td><td><span class="pf-num">${humi}</span></td></tr>`;
    }, items.length);
  }

  function drawSec(items) {
    const x = items.map((i) => i.create_time);
    const human = items.map((i) => i.human);
    const last = items[items.length - 1];
    el("secHuman").textContent = last ? (Number(last.human) === 1 ? "有人" : "无人") : "—";

    chartSec.setOption({
      color: [C.blue],
      tooltip: { trigger: "axis" },
      grid: { left: "4%", right: "4%", top: "10%", bottom: "6%", containLabel: true },
      xAxis: { type: "category", data: x, axisLabel: { formatter: (v) => fmtTime(v).slice(5, 16) } },
      yAxis: { type: "value", min: 0, max: 1, interval: 1 },
      series: [{ name: "人体检测", type: "line", smooth: true, step: "end", data: human, symbolSize: 6 }],
    });

    renderList("tbSec", "sec-count", recent(items), 2, (r) => {
      const on = Number(r.human) === 1;
      const tag = window.PF ? window.PF.tag(on ? "检测有人" : "区域无人", on ? "warn" : "ok") : on ? "有人" : "无人";
      return `<tr><td class="text-nowrap"><span class="pf-cell-main fw-normal text-muted small">${shortTime(r.create_time)}</span></td><td>${tag}</td></tr>`;
    }, items.length);
  }

  function drawHealth(items) {
    const x = items.map((i) => i.create_time);
    const hr = items.map((i) => i.heart_rate);
    const spo2 = items.map((i) => i.spo2);

    const last = items[items.length - 1];
    el("hlHr").textContent = last && last.heart_rate != null ? String(last.heart_rate) : "—";
    el("hlSpo2").textContent = last && last.spo2 != null ? String(last.spo2) : "—";

    chartHealth.setOption({
      color: [C.blue, C.cyan],
      tooltip: { trigger: "axis" },
      legend: { data: ["心率", "血氧"], textStyle: { color: C.text } },
      grid: { left: "4%", right: "4%", top: "16%", bottom: "6%", containLabel: true },
      xAxis: { type: "category", data: x, axisLabel: { formatter: (v) => fmtTime(v).slice(5, 16) } },
      yAxis: [{ type: "value", name: "次/分" }, { type: "value", name: "百分比" }],
      series: [
        { name: "心率", type: "line", smooth: true, data: hr, symbolSize: 6 },
        { name: "血氧", type: "line", smooth: true, yAxisIndex: 1, data: spo2, symbolSize: 6 },
      ],
    });

    renderList("tbHealth", "health-count", recent(items), 3, (r) => {
      const hr = r.heart_rate == null ? null : Number(r.heart_rate);
      const warn = hr != null && (hr > 110 || hr < 50);
      const hrText = hr == null ? "—" : `${hr} 次/分`;
      const spo2 = r.spo2 == null ? "—" : `${r.spo2} %`;
      const cls = warn ? " pf-row--high" : "";
      return `<tr class="${cls.trim()}"><td class="text-nowrap"><span class="pf-cell-main fw-normal text-muted small">${shortTime(r.create_time)}</span></td><td><span class="pf-num">${hrText}</span>${warn ? '<span class="pf-cell-sub">心率异常，建议复检</span>' : ""}</td><td><span class="pf-num">${spo2}</span></td></tr>`;
    }, items.length);
  }

  async function refresh() {
    const [env, sec, health] = await Promise.all([
      getJson("/api/sensor/history?device_type=dht11&limit=300"),
      getJson("/api/sensor/history?device_type=hc_sr501&limit=300"),
      getJson("/api/sensor/history?device_type=max30102&limit=300"),
    ]);
    drawEnv(env.items || []);
    drawSec(sec.items || []);
    drawHealth(health.items || []);
  }

  const refreshBtn = el("sensor-refresh");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      refreshBtn.disabled = true;
      refresh()
        .catch(() => {})
        .finally(() => {
          refreshBtn.disabled = false;
        });
    });
  }

  refresh().catch(console.error);
  setInterval(() => refresh().catch(() => {}), 30000);

  window.addEventListener("resize", () => {
    chartEnv.resize();
    chartSec.resize();
    chartHealth.resize();
  });
})();

