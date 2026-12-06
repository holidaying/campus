(function () {
  function qs(id) {
    return document.getElementById(id);
  }

  async function apiGet(url) {
    const resp = await fetch(url, { credentials: "same-origin", cache: "no-store" });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      const msg = (data && (data.message || (data.error && data.error.message))) || "请求失败";
      throw new Error(msg);
    }
    return data;
  }

  async function apiPost(url, body) {
    const resp = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      const msg = (data && (data.message || (data.error && data.error.message))) || "请求失败";
      throw new Error(msg);
    }
    return data;
  }

  function fmtGps(lat, lng) {
    const a = typeof lat === "number" ? lat : lat == null ? null : Number(lat);
    const b = typeof lng === "number" ? lng : lng == null ? null : Number(lng);
    if (a == null || b == null || Number.isNaN(a) || Number.isNaN(b)) return "—";
    return a.toFixed(5) + ", " + b.toFixed(5);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function shortTime(v) {
    if (v == null || String(v).trim() === "") return "—";
    return window.PF ? window.PF.time(v) : String(v).replace("T", " ").slice(0, 16);
  }

  function setNum(id, v) {
    const el = qs(id);
    if (el) el.textContent = v;
  }

  function renderStats(list) {
    const now = Date.now();
    let day = 0, week = 0, located = 0, last = "";
    list.forEach((it) => {
      const ts = String(it.created_at || "");
      if (ts > last) last = ts;
      const t = Date.parse(ts.replace(" ", "T"));
      if (!Number.isNaN(t)) {
        const age = now - t;
        if (age >= 0 && age <= 86400000) day += 1;
        if (age >= 0 && age <= 7 * 86400000) week += 1;
      }
      if (it.ble_zone_text || it.ble_zone || it.latitude != null) located += 1;
    });
    setNum("seStatTotal", list.length);
    setNum("seStatDay", day);
    setNum("seStatWeek", week);
    setNum("seStatLocated", located);
    setNum("seStatLast", last ? shortTime(last) : "—");
    setNum("studentEmCount", list.length + " 条");
  }

  function renderRows(items) {
    const tb = qs("studentAlarmRows");
    if (!tb) return;
    const list = Array.isArray(items) ? items : [];
    const empty = qs("studentEmEmpty");
    renderStats(list);
    if (!list.length) {
      tb.innerHTML = "";
      if (empty) empty.classList.remove("d-none");
      return;
    }
    if (empty) empty.classList.add("d-none");
    tb.innerHTML = list
      .map((it) => {
        const zone = String(it.ble_zone_text || it.ble_zone || "").trim();
        const gps = fmtGps(it.latitude, it.longitude);
        const loc =
          '<div class="pf-cell-sub text-end">' +
          (zone ? "蓝牙区域：" + esc(zone) : "无蓝牙区域") +
          "</div>" +
          '<div class="pf-cell-sub text-end">' +
          (gps === "—" ? "无卫星坐标" : "卫星坐标：" + esc(gps)) +
          "</div>";
        return (
          "<tr>" +
          '<td><span class="pf-id">#' + esc(it.id != null ? it.id : "—") + "</span></td>" +
          "<td>" + esc(shortTime(it.created_at)) + "</td>" +
          '<td><div class="pf-cell-main">' + esc(it.message || "未填写说明") + "</div></td>" +
          '<td class="text-end text-nowrap">' + loc + "</td>" +
          "</tr>"
        );
      })
      .join("");
  }

  async function loadMine() {
    const data = await apiGet("/api/student/emergency_alarm/mine?limit=20");
    const root = data || {};
    renderRows(root.items || (root.data && root.data.items) || []);
  }

  function setHint(hint, text, tone) {
    if (!hint) return;
    hint.textContent = text;
    hint.classList.remove("text-danger", "text-success");
    if (tone) hint.classList.add(tone);
  }

  async function sendAlarm() {
    const btn = qs("studentAlarmBtn");
    const hint = qs("studentAlarmHint");
    const msgEl = qs("studentAlarmMessage");
    if (btn) btn.disabled = true;
    setHint(hint, "发送中…", "");
    try {
      const message = msgEl ? String(msgEl.value || "").trim() : "";
      const res = await apiPost("/api/student/emergency_alarm", { message });
      const rid = res.id != null ? res.id : res.alarm_id;
      setHint(hint, "已发送，编号 " + String(rid != null ? rid : "—") + "，安保已接收", "text-success");
      if (msgEl) msgEl.value = "";
      await loadMine();
    } catch (e) {
      setHint(hint, "发送失败：" + (e && e.message ? e.message : "请求失败"), "text-danger");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const btn = qs("studentAlarmBtn");
    const refresh = qs("studentAlarmRefresh");
    if (btn) btn.addEventListener("click", () => sendAlarm());
    if (refresh) refresh.addEventListener("click", () => loadMine().catch(() => renderRows([])));
    loadMine().catch(() => renderRows([]));
  });
})();

