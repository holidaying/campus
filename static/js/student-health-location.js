(function () {
  function qs(id) {
    return document.getElementById(id);
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function apiGet(url) {
    const bust = url.indexOf("?") >= 0 ? "&" : "?";
    const resp = await fetch(url + bust + "_=" + Date.now(), { credentials: "same-origin", cache: "no-store" });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      const msg = (data && (data.message || (data.error && data.error.message))) || "请求失败";
      throw new Error(msg);
    }
    return data;
  }

  function setText(id, v, empty = "—") {
    const n = qs(id);
    if (!n) return;
    const s = v == null || String(v).trim() === "" ? empty : String(v);
    n.textContent = s;
  }

  function buildLineOption(title, unit, xs, ys) {
    return {
      grid: { left: 42, right: 18, top: 30, bottom: 28 },
      title: { text: title + "（" + unit + "）", left: 8, top: 2, textStyle: { fontSize: 12, color: "#16233a", fontWeight: 700 } },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: xs, axisLabel: { color: "#4c5f7c" }, axisLine: { lineStyle: { color: "#e4eaf4" } } },
      yAxis: { type: "value", axisLabel: { color: "#4c5f7c", formatter: "{value}" }, splitLine: { lineStyle: { color: "#eef2f7" } } },
      series: [{ type: "line", data: ys, smooth: true, showSymbol: false, lineStyle: { width: 2, color: "#1668ff" }, areaStyle: { color: "rgba(22,104,255,0.10)" } }],
    };
  }

  let chartHr = null;
  let chartSpo2 = null;
  let currentRange = "7d";
  let pollTimer = null;
  let heartChartTimer = null;
  let stuHeartEs = null;

  function riskHint(hr, spo2) {
    const h = Number(hr);
    const s = Number(spo2);
    const hrBad = !Number.isNaN(h) && (h < 60 || h > 100);
    const spBad = !Number.isNaN(s) && s < 95;
    if (hrBad || spBad) return "建议关注：指标可能偏离正常范围";
    if (!Number.isNaN(h) || !Number.isNaN(s)) return "状态正常：仅供自我健康了解";
    return "等待数据";
  }

  async function loadLatest() {
    const d = await apiGet("/api/student/health-location/latest");
    const x = (d && (d.data || d)) || {};
    const heart = x.heart || x.health || {};
    const ble = x.ble || {};
    const gps = x.gps || {};

    setText("stuHlHr", heart.heart_rate != null ? heart.heart_rate : "—");
    setText("stuHlSpo2", heart.spo2 != null ? heart.spo2 : "—");
    setText("stuHlMeasuredAt", shortTime(heart.measured_at || heart.timestamp));
    setText("stuHlHrHint", riskHint(heart.heart_rate, heart.spo2));

    setText("stuHlBleStatus", ble.status_text || (ble.zone_text || ble.zone ? "最近定位" : "暂无定位上报"));
    setText("stuHlBleZone", ble.zone_text || ble.zone || "—");
    setText("stuHlBleTs", shortTime(ble.recorded_at || ble.timestamp || ble.create_time));

    setText("stuHlGpsStatus", gps.status_text || (gps.latitude != null ? "最近定位" : "暂无定位上报"));
    setText("stuHlGpsPlace", gps.coarse_place || gps.address || "—");
    setText("stuHlGpsTs", shortTime(gps.recorded_at || gps.timestamp || gps.create_time));
  }

  function shortTime(v) {
    if (v == null || String(v).trim() === "") return "";
    return window.PF ? window.PF.time(v) : String(v).replace("T", " ").slice(0, 16);
  }

  function ensureCharts() {
    const elHr = qs("stuHlChartHr");
    const elSp = qs("stuHlChartSpo2");
    if (elHr && window.echarts && !chartHr) chartHr = echarts.init(elHr);
    if (elSp && window.echarts && !chartSpo2) chartSpo2 = echarts.init(elSp);
  }

  async function loadHistory(range) {
    const r = range || currentRange;
    const d = await apiGet("/api/heart_rate_history?range=" + encodeURIComponent(r));
    const points = Array.isArray(d.points) ? d.points : [];
    const xs = points.map((p) => String(p.t || ""));
    const ysHr = points.map((p) => (p.hr == null ? null : Number(p.hr)));
    const ysSp = points.map((p) => (p.spo2 == null ? null : Number(p.spo2)));

    const trendHint = qs("stuHlTrendHint");
    if (trendHint) {
      const isToday = String(r || "").toLowerCase() === "today";
      if (isToday && !points.length) {
        trendHint.textContent =
          "「今日」仅统计服务器当天 0 点起的采样。若上方「采样时间」是昨天或更早，请先点「近7天」；或校正采集设备/脚本的日期时间。";
        trendHint.classList.remove("d-none");
      } else {
        trendHint.textContent = "";
        trendHint.classList.add("d-none");
      }
    }

    ensureCharts();
    if (chartHr) chartHr.setOption(buildLineOption("心率趋势", "次/分", xs, ysHr), true);
    if (chartSpo2) chartSpo2.setOption(buildLineOption("血氧趋势", "百分比", xs, ysSp), true);

    const st = d.stats || {};
    setText("stuHlStatAvg", st.avg_hr != null ? st.avg_hr : "—");
    setText("stuHlStatMin", st.min_hr != null ? st.min_hr : "—");
    setText("stuHlStatMax", st.max_hr != null ? st.max_hr : "—");
    setText("stuHlStatAbn", st.abnormal_count != null ? st.abnormal_count : "0");
    setText("stuHlStatCount", points.length + " 个采样");
    setText("stuHlStatSpan", "区间：" + (RANGE_CN[String(d.range || r).toLowerCase()] || "今日"));
  }

  const RANGE_CN = { today: "今日", "7d": "近 7 天", "30d": "近 30 天" };

  function setStudentRangeButtons(active) {
    document.querySelectorAll(".stu-hl-range").forEach((btn) => {
      const r = btn.getAttribute("data-range") || "";
      btn.classList.toggle("pf-btn--primary", r === active);
      btn.setAttribute("aria-pressed", r === active ? "true" : "false");
    });
  }

  function bindRangeButtons() {
    document.querySelectorAll(".stu-hl-range").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const r = btn.getAttribute("data-range") || "today";
        currentRange = r;
        setStudentRangeButtons(r);
        scheduleHeartChartPoll();
        try {
          await loadHistory(r);
        } catch (e) {}
      });
    });
  }

  /** 今日视图约 400ms 轮询兜底；入库瞬间由 EventSource 触发刷新。 */
  function getHeartChartPollMs() {
    const r = (currentRange || "today").toLowerCase();
    if (r === "today") return 400;
    if (r === "7d" || r === "7") return 2000;
    return 8000;
  }

  function scheduleHeartChartPoll() {
    if (heartChartTimer) clearInterval(heartChartTimer);
    heartChartTimer = setInterval(() => {
      loadHistory(currentRange).catch(() => {});
    }, getHeartChartPollMs());
  }

  function startPoll() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      loadLatest().catch(() => {});
    }, 1500);
  }

  function closeStuHeartEs() {
    if (!stuHeartEs) return;
    try {
      stuHeartEs.close();
    } catch (e) {}
    stuHeartEs = null;
  }
  function startStuHeartEs() {
    closeStuHeartEs();
    try {
      stuHeartEs = new EventSource("/api/heart_rate/watch");
      stuHeartEs.onmessage = function () {
        loadHistory(currentRange).catch(() => {});
        loadLatest().catch(() => {});
      };
      stuHeartEs.onerror = function () {
        closeStuHeartEs();
        setTimeout(startStuHeartEs, 2000);
      };
    } catch (e) {
      setTimeout(startStuHeartEs, 3000);
    }
  }

  window.addEventListener("resize", () => {
    try {
      chartHr && chartHr.resize();
      chartSpo2 && chartSpo2.resize();
    } catch (e) {}
  });

  document.addEventListener("DOMContentLoaded", () => {
    bindRangeButtons();
    setStudentRangeButtons(currentRange);
    loadLatest().catch(() => {});
    loadHistory(currentRange).catch(() => {});
    startPoll();
    scheduleHeartChartPoll();
    startStuHeartEs();
    window.addEventListener("beforeunload", closeStuHeartEs);
  });
})();

