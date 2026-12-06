/**
 * 管理员模块：设备 / 用户 / 告警规则 / 审计 / 联动
 * 依赖：Bootstrap 5、ECharts（设备页与告警页）
 */
(function () {
  const PT = typeof window.PAGE_TYPE !== "undefined" ? window.PAGE_TYPE : "";

  async function adminFetch(url, opts) {
    const r = await fetch(url, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(opts && opts.headers) },
      ...opts,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = data.message || data.error || `请求失败 (${r.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function showErr(e) {
    alert(e && e.message ? e.message : String(e));
  }

  function isDeviceOnline(d) {
    if (d.status === "online") return true;
    if (!d.last_seen) return false;
    const t = new Date(String(d.last_seen).replace(" ", "T")).getTime();
    return !Number.isNaN(t) && Date.now() - t < 5 * 60 * 1000;
  }

  let _pieChart;
  let _zoneChart;
  let _healthChart;
  let _ruleTrendChart;

  function renderDeviceCharts(items) {
    if (typeof echarts === "undefined") return;
    const on = items.filter(isDeviceOnline).length;
    const off = items.length - on;

    const pieDom = document.getElementById("admin-chart-device-pie");
    if (pieDom) {
      _pieChart = _pieChart || echarts.init(pieDom);
      _pieChart.setOption({
        color: ["#4c8dff", "#ced4da"],
        tooltip: { trigger: "item" },
        series: [
          {
            type: "pie",
            radius: ["42%", "70%"],
            label: { color: "#16233a" },
            data: [
              { name: "在线", value: on || 0.001 },
              { name: "离线", value: off || 0.001 },
            ],
          },
        ],
      });
    }

    const zoneMap = {};
    items.forEach((d) => {
      const z = d.zone || "未分区";
      if (!zoneMap[z]) zoneMap[z] = { total: 0, on: 0 };
      zoneMap[z].total += 1;
      if (isDeviceOnline(d)) zoneMap[z].on += 1;
    });
    const zones = Object.keys(zoneMap);
    const heatDom = document.getElementById("admin-chart-zone-heat");
    if (heatDom) {
      _zoneChart = _zoneChart || echarts.init(heatDom);
      _zoneChart.setOption({
        tooltip: { trigger: "axis" },
        grid: { left: "12%", right: "8%", top: "8%", bottom: "8%" },
        xAxis: { type: "value", max: 100, axisLabel: { formatter: "{value}%" } },
        yAxis: { type: "category", data: zones, axisLabel: { color: "#4c5f7c" } },
        series: [
          {
            type: "bar",
            data: zones.map((z) => Math.round((zoneMap[z].on / zoneMap[z].total) * 1000) / 10),
            itemStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
                { offset: 0, color: "#a8c8ff" },
                { offset: 1, color: "#0b4fcb" },
              ]),
            },
          },
        ],
      });
    }

    const healthDom = document.getElementById("admin-chart-health");
    if (healthDom) {
      _healthChart = _healthChart || echarts.init(healthDom);
      const score = items.length ? Math.round((on / items.length) * 100) : 0;
      _healthChart.setOption({
        series: [
          {
            type: "gauge",
            min: 0,
            max: 100,
            splitNumber: 10,
            axisLine: { lineStyle: { width: 12, color: [[0.4, "#b45309"], [0.7, "#8f6400"], [1, "#0e7a4a"]] } },
            pointer: { width: 5 },
            detail: { valueAnimation: true, formatter: "{value}", color: "#16233a", fontSize: 22 },
            data: [{ value: score, name: "在线率" }],
          },
        ],
      });
    }
  }

  const DEV_TYPE_CN = { esp32: "AI 视频终端", stm32: "环境传感终端" };
  const DEV_CMD_CN = {
    restart: "重启设备",
    sync: "同步配置",
    calibrate: "传感器校准",
    selftest: "自检上报",
  };
  let _devAll = [];

  function devTypeCn(t) {
    const key = String(t || "").toLowerCase();
    return DEV_TYPE_CN[key] || "通用传感终端";
  }

  function fillDevStats(items) {
    const total = items.length;
    const online = items.filter(isDeviceOnline).length;
    const zones = new Set(items.map((d) => (d.zone || "").trim()).filter(Boolean)).size;
    window.PF.fillStats(
      {
        total: total,
        online: online,
        offline: total - online,
        zones: zones,
        rate: total ? Math.round((online / total) * 100) : 0,
      },
      [
        ["total", "dev-stat-total", "台"],
        ["online", "dev-stat-online", "台"],
        ["offline", "dev-stat-offline", "台"],
        ["zones", "dev-stat-zones", "处"],
        ["rate", "dev-stat-rate", "%"],
      ]
    );
  }

  function syncDevZoneFilter(items) {
    const sel = document.getElementById("dev-filter-zone");
    if (!sel) return;
    const cur = sel.value;
    const zones = [...new Set(items.map((d) => (d.zone || "").trim()).filter(Boolean))].sort();
    sel.innerHTML =
      `<option value="">全部区域</option>` +
      zones.map((z) => `<option value="${escAttr(z)}">${esc(z)}</option>`).join("");
    if (zones.some((z) => z === cur)) sel.value = cur;
  }

  function renderDevTable() {
    const tb = document.getElementById("admin-dev-tbody");
    if (!tb) return;
    const zone = (document.getElementById("dev-filter-zone") || {}).value || "";
    const status = (document.getElementById("dev-filter-status") || {}).value || "";
    const kw = String(((document.getElementById("dev-filter-kw") || {}).value || "")).trim().toLowerCase();
    const rows = _devAll.filter((d) => {
      if (zone && (d.zone || "").trim() !== zone) return false;
      if (status && (isDeviceOnline(d) ? "online" : "offline") !== status) return false;
      if (kw) {
        const hay = `${d.device_id || ""} ${d.name || ""} ${d.location || ""} ${d.zone || ""}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
    pfSetCount("dev-count", rows.length, "台");
    if (!rows.length) {
      pfEmpty(tb, 6, _devAll.length ? "没有符合筛选条件的设备" : "暂无在册设备，请先完成预注册");
      return;
    }
    tb.innerHTML = rows
      .map(
        (d) => `
        <tr>
          <td>
            <div class="pf-cell-main">${esc(d.name || d.device_id)}</div>
            <div class="pf-cell-sub"><span class="pf-id">${esc(d.device_id)}</span></div>
          </td>
          <td>${pfTag(devTypeCn(d.device_type), d.device_type === "esp32" ? "info" : "mute")}</td>
          <td>
            <div class="pf-cell-main">${esc(d.zone || "未分区")}</div>
            <div class="pf-cell-sub">${esc(pfClip(d.location || "未标注位置", 22))}</div>
          </td>
          <td>${isDeviceOnline(d) ? pfTag("在线", "ok") : pfTag("离线", "mute")}</td>
          <td class="pf-cell-sub">${esc(pfTime(d.last_seen))}</td>
          <td class="text-end text-nowrap">
            <span class="pf-act-group">
              <button type="button" class="pf-act" data-dev-cfg="${escAttr(d.device_id)}">配置</button>
              <button type="button" class="pf-act pf-act--warn" data-dev-rst="${escAttr(d.device_id)}">重启</button>
              <button type="button" class="pf-act pf-act--mute" data-dev-del="${escAttr(d.device_id)}">删除</button>
            </span>
          </td>
        </tr>`
      )
      .join("");
    tb.querySelectorAll("[data-dev-cfg]").forEach((btn) =>
      btn.addEventListener("click", () => openDevModal(btn.getAttribute("data-dev-cfg")))
    );
    tb.querySelectorAll("[data-dev-rst]").forEach((btn) =>
      btn.addEventListener("click", () => sendDevCmd(btn.getAttribute("data-dev-rst"), "restart"))
    );
    tb.querySelectorAll("[data-dev-del]").forEach((btn) =>
      btn.addEventListener("click", () => deleteDev(btn.getAttribute("data-dev-del")))
    );
  }

  async function loadDevicesPage() {
    const loading = document.getElementById("admin-dev-loading");
    if (loading) loading.classList.remove("d-none");
    try {
      const data = await adminFetch("/api/admin/devices");
      _devAll = data.items || [];
      renderDeviceCharts(_devAll);
      fillDevStats(_devAll);
      syncDevZoneFilter(_devAll);
      renderDevTable();
    } catch (e) {
      showErr(e);
    } finally {
      if (loading) loading.classList.add("d-none");
    }
  }

  function esc(s) {
    if (s == null) return "";
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function escAttr(s) {
    return esc(s).replace(/"/g, "&quot;");
  }

  async function sendDevCmd(deviceId, command) {
    const cn = DEV_CMD_CN[command] || "远程指令";
    if (!confirm(`确认向设备 ${deviceId} 下发「${cn}」指令？`)) return;
    try {
      await adminFetch("/api/admin/devices/command", {
        method: "POST",
        body: JSON.stringify({ device_id: deviceId, command }),
      });
      alert(`「${cn}」指令已写入待执行队列，设备下次心跳或轮询时生效`);
      loadDevicesPage();
    } catch (e) {
      showErr(e);
    }
  }

  async function deleteDev(deviceId) {
    if (!confirm(`确认删除设备 ${deviceId}？删除后该设备的历史事件仍会保留。`)) return;
    try {
      await adminFetch(`/api/admin/devices?device_id=${encodeURIComponent(deviceId)}`, { method: "DELETE" });
      loadDevicesPage();
    } catch (e) {
      showErr(e);
    }
  }

  function openDevModal(deviceId) {
    document.getElementById("dev-edit-id").value = deviceId;
    document.getElementById("dev-edit-interval").value = "";
    document.getElementById("dev-edit-res").value = "";
    document.getElementById("dev-edit-fps").value = "";
    const m = document.getElementById("devEditModal");
    if (m && window.bootstrap) new bootstrap.Modal(m).show();
  }

  async function saveDevModal() {
    const deviceId = document.getElementById("dev-edit-id").value;
    const config = {};
    const iv = document.getElementById("dev-edit-interval").value;
    const res = document.getElementById("dev-edit-res").value.trim();
    const fps = document.getElementById("dev-edit-fps").value;
    if (iv) config.report_interval_sec = Number(iv);
    if (res) config.camera_resolution = res;
    if (fps) config.camera_fps = Number(fps);
    try {
      await adminFetch("/api/admin/devices", {
        method: "PATCH",
        body: JSON.stringify({ device_id: deviceId, config }),
      });
      const el = document.getElementById("devEditModal");
      if (el && window.bootstrap) bootstrap.Modal.getInstance(el)?.hide();
      loadDevicesPage();
    } catch (e) {
      showErr(e);
    }
  }

  async function addDevice() {
    const body = {
      device_id: document.getElementById("dev-new-id").value.trim(),
      device_type: document.getElementById("dev-new-type").value,
      zone: document.getElementById("dev-new-zone").value.trim(),
      location: document.getElementById("dev-new-loc").value.trim(),
      name: document.getElementById("dev-new-id").value.trim(),
      status: "offline",
    };
    if (!body.device_id) {
      alert("请填写设备 ID");
      return;
    }
    try {
      await adminFetch("/api/admin/devices", { method: "POST", body: JSON.stringify(body) });
      document.getElementById("dev-new-id").value = "";
      loadDevicesPage();
    } catch (e) {
      showErr(e);
    }
  }

  function initDevices() {
    loadDevicesPage();
    setInterval(loadDevicesPage, 10000);
    document.getElementById("dev-btn-refresh")?.addEventListener("click", loadDevicesPage);
    document.getElementById("dev-btn-add")?.addEventListener("click", addDevice);
    document.getElementById("dev-edit-save")?.addEventListener("click", saveDevModal);
    ["dev-filter-zone", "dev-filter-status"].forEach((id) =>
      document.getElementById(id)?.addEventListener("change", renderDevTable)
    );
    document.getElementById("dev-filter-kw")?.addEventListener("input", renderDevTable);
    document.getElementById("dev-filter-reset")?.addEventListener("click", () => {
      const z = document.getElementById("dev-filter-zone");
      const s = document.getElementById("dev-filter-status");
      const k = document.getElementById("dev-filter-kw");
      if (z) z.value = "";
      if (s) s.value = "";
      if (k) k.value = "";
      renderDevTable();
    });
    window.addEventListener("resize", () => {
      _pieChart?.resize();
      _zoneChart?.resize();
      _healthChart?.resize();
    });
  }

  const ROLE_CN = { admin: "管理员", teacher: "教师", security: "安保", student: "学生" };
  const ROLE_TONE = { admin: "high", teacher: "info", security: "warn", student: "ok" };
  const MODULE_CN = {
    home: "总览首页",
    events: "事件记录",
    statistics: "统计分析",
    cockpit: "指挥大屏",
    alerts: "告警调度",
    reports: "教师上报",
    devices: "设备管理",
    users: "用户权限",
    audit: "审计日志",
    vent_room: "学生倾诉室",
    leave: "请假通行证",
    gate_absence: "门禁缺勤",
    risk_voice: "语音风险",
    risk_solitude: "独处监测",
  };
  let _usersAll = [];

  function roleCn(r) {
    return ROLE_CN[String(r || "").toLowerCase()] || "其他角色";
  }

  function listCn(arr, allText, dict) {
    const a = Array.isArray(arr) ? arr : [];
    if (!a.length || a.includes("*")) return allText;
    return a.map((k) => (dict ? MODULE_CN[String(k)] || String(k) : String(k))).join("、");
  }

  function fillUserStats(items) {
    const c = { total: items.length, admin: 0, teacher: 0, security: 0, student: 0 };
    items.forEach((u) => {
      const r = String(u.role || "").toLowerCase();
      if (c[r] != null) c[r] += 1;
    });
    window.PF.fillStats(c, [
      ["total", "user-stat-total", "个"],
      ["admin", "user-stat-admin", "个"],
      ["teacher", "user-stat-teacher", "个"],
      ["security", "user-stat-security", "个"],
      ["student", "user-stat-student", "个"],
    ]);
  }

  function renderUsersTable() {
    const tb = document.getElementById("admin-users-tbody");
    if (!tb) return;
    const role = (document.getElementById("user-filter-role") || {}).value || "";
    const kw = String(((document.getElementById("user-filter-kw") || {}).value || "")).trim().toLowerCase();
    const rows = _usersAll.filter((u) => {
      if (role && String(u.role || "").toLowerCase() !== role) return false;
      if (kw) {
        const hay = `${u.username || ""} ${u.display_name || ""}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
    pfSetCount("user-count", rows.length, "个");
    if (!rows.length) {
      pfEmpty(tb, 5, _usersAll.length ? "没有符合筛选条件的账号" : "暂无账号，请先新建");
      return;
    }
    tb.innerHTML = rows
      .map(
        (u) => `
        <tr>
          <td>
            <div class="pf-cell-main">${esc(u.username)}</div>
            <div class="pf-cell-sub">${esc(pfClip(u.display_name || "未设置显示名", 20))}<span class="pf-id ms-1">#${u.id}</span></div>
          </td>
          <td>${pfTag(roleCn(u.role), ROLE_TONE[String(u.role || "").toLowerCase()] || "mute")}</td>
          <td class="pf-cell-sub">${esc(listCn(u.allowed_modules, "全部模块", true))}</td>
          <td class="pf-cell-sub">${esc(listCn(u.allowed_zones, "全部区域", false))}</td>
          <td class="text-end text-nowrap">
            <span class="pf-act-group">
              <button type="button" class="pf-act" data-u-edit="${u.id}">编辑权限</button>
              <button type="button" class="pf-act pf-act--mute" data-u-del="${u.id}">删除</button>
            </span>
          </td>
        </tr>`
      )
      .join("");
    tb.querySelectorAll("[data-u-edit]").forEach((btn) =>
      btn.addEventListener("click", () => editUser(Number(btn.getAttribute("data-u-edit"))))
    );
    tb.querySelectorAll("[data-u-del]").forEach((btn) =>
      btn.addEventListener("click", () => delUser(Number(btn.getAttribute("data-u-del"))))
    );
  }

  async function loadUsers() {
    try {
      const data = await adminFetch("/api/admin/users");
      _usersAll = data.items || [];
      fillUserStats(_usersAll);
      renderUsersTable();
    } catch (e) {
      showErr(e);
    }
  }

  async function editUser(id) {
    const role = prompt("请输入新角色编号：1 管理员 / 2 教师 / 3 安保 / 4 学生", "2");
    if (!role) return;
    const roleKey = { "1": "admin", "2": "teacher", "3": "security", "4": "student" }[role.trim()];
    if (!roleKey) {
      alert("角色编号无效，请输入 1~4");
      return;
    }
    const pwd = prompt("新密码（留空表示不修改）", "");
    const mods = prompt('可访问模块，格式如 ["*"] 或 ["home","events"]；学生倾诉室需含 "vent_room"', '["*"]');
    const zones = prompt('可访问区域，格式如 ["*"] 或 ["教学楼"]', '["*"]');
    const body = { role: roleKey };
    if (pwd && pwd.trim()) body.password = pwd.trim();
    try {
      if (mods) body.allowed_modules = JSON.parse(mods);
      if (zones) body.allowed_zones = JSON.parse(zones);
    } catch {
      alert("JSON 格式错误");
      return;
    }
    try {
      await adminFetch(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      loadUsers();
    } catch (e) {
      showErr(e);
    }
  }

  async function delUser(id) {
    if (!confirm("确认删除该用户？")) return;
    try {
      await adminFetch(`/api/admin/users/${id}`, { method: "DELETE" });
      loadUsers();
    } catch (e) {
      showErr(e);
    }
  }

  async function createUser() {
    let mods;
    let zones;
    try {
      mods = JSON.parse(document.getElementById("u-new-mods").value || '["*"]');
      zones = JSON.parse(document.getElementById("u-new-zones").value || '["*"]');
    } catch {
      alert("模块/区域 JSON 无效");
      return;
    }
    const body = {
      username: document.getElementById("u-new-name").value.trim(),
      password: document.getElementById("u-new-pwd").value,
      role: document.getElementById("u-new-role").value,
      display_name: document.getElementById("u-new-disp").value.trim(),
      allowed_modules: mods,
      allowed_zones: zones,
    };
    try {
      await adminFetch("/api/admin/users", { method: "POST", body: JSON.stringify(body) });
      document.getElementById("u-new-name").value = "";
      document.getElementById("u-new-pwd").value = "";
      loadUsers();
    } catch (e) {
      showErr(e);
    }
  }

  function initUsers() {
    loadUsers();
    document.getElementById("u-btn-create")?.addEventListener("click", createUser);
    document.getElementById("user-filter-role")?.addEventListener("change", renderUsersTable);
    document.getElementById("user-filter-kw")?.addEventListener("input", renderUsersTable);
    document.getElementById("user-filter-reset")?.addEventListener("click", () => {
      const r = document.getElementById("user-filter-role");
      const k = document.getElementById("user-filter-kw");
      if (r) r.value = "";
      if (k) k.value = "";
      renderUsersTable();
    });
  }

  function buildRuleTrendOption(rows) {
    const dates = [...new Set(rows.map((r) => r.d))].sort();
    const types = [...new Set(rows.map((r) => r.event_type))];
    const colors = ["#0b4fcb", "#4c8dff", "#b45309", "#c62828", "#0e7a4a", "#5e748f"];
    return {
      color: colors,
      tooltip: { trigger: "axis" },
      legend: { type: "scroll", bottom: 0, textStyle: { fontSize: 11 } },
      grid: { left: "3%", right: "4%", bottom: "18%", top: "10%", containLabel: true },
      xAxis: { type: "category", boundaryGap: false, data: dates },
      yAxis: { type: "value", splitLine: { lineStyle: { type: "dashed", opacity: 0.35 } } },
      series: types.map((t) => ({
        name: t,
        type: "line",
        smooth: true,
        symbolSize: 6,
        data: dates.map((d) => {
          const x = rows.find((r) => r.d === d && r.event_type === t);
          return x ? x.c : 0;
        }),
      })),
    };
  }

  async function loadRulesAndMutes() {
    try {
      const [rules, mutes, trend] = await Promise.all([
        adminFetch("/api/admin/rules"),
        adminFetch("/api/admin/mutes"),
        adminFetch("/api/admin/rule-hit-stats?days=7"),
      ]);

      const mt = document.getElementById("admin-mutes-tbody");
      if (mt) {
        mt.innerHTML = (mutes.items || [])
          .map(
            (m) => `
          <tr>
            <td class="ps-3">${m.id}</td>
            <td>${esc(m.device_id || "—")}</td>
            <td>${esc(m.location_substr || "—")}</td>
            <td class="small">${esc(m.until_ts)}</td>
            <td>${esc(m.reason || "—")}</td>
            <td class="text-end pe-3"><button type="button" class="pf-act pf-act--warn" data-mute-del="${m.id}">解除</button></td>
          </tr>`
          )
          .join("");
        mt.querySelectorAll("[data-mute-del]").forEach((btn) =>
          btn.addEventListener("click", () => delMute(Number(btn.getAttribute("data-mute-del"))))
        );
      }

      const rt = document.getElementById("admin-rules-tbody");
      if (rt) {
        rt.innerHTML = (rules.items || [])
          .map(
            (r) => `
          <tr data-metric="${escAttr(r.metric_key)}">
            <td class="ps-3 font-monospace small">${esc(r.metric_key)}</td>
            <td>${esc(r.label)}</td>
            <td><input type="number" step="any" class="form-control form-control-sm rounded-2 rule-med" value="${r.medium_threshold}"></td>
            <td><input type="number" step="any" class="form-control form-control-sm rounded-2 rule-hi" value="${r.high_threshold}"></td>
            <td><input type="checkbox" class="form-check-input rule-en" ${r.enabled ? "checked" : ""}></td>
            <td><input type="checkbox" class="form-check-input rule-pop" ${r.notify_popup ? "checked" : ""}></td>
            <td><input type="checkbox" class="form-check-input rule-sms" ${r.notify_sms ? "checked" : ""}></td>
            <td class="text-end pe-3"><button type="button" class="btn btn-sm btn-primary rounded-2 rule-save">保存</button></td>
          </tr>`
          )
          .join("");
        rt.querySelectorAll("tr[data-metric]").forEach((row) => {
          row.querySelector(".rule-save")?.addEventListener("click", () => saveRuleRow(row));
        });
      }

      const trendDom = document.getElementById("admin-chart-rule-trend");
      if (trendDom && typeof echarts !== "undefined") {
        _ruleTrendChart = _ruleTrendChart || echarts.init(trendDom);
        _ruleTrendChart.setOption(buildRuleTrendOption(trend.series || []));
      }
    } catch (e) {
      showErr(e);
    }
  }

  async function saveRuleRow(row) {
    const metric = row.getAttribute("data-metric");
    const body = {
      medium_threshold: Number(row.querySelector(".rule-med").value),
      high_threshold: Number(row.querySelector(".rule-hi").value),
      enabled: row.querySelector(".rule-en").checked ? 1 : 0,
      notify_popup: row.querySelector(".rule-pop").checked ? 1 : 0,
      notify_sms: row.querySelector(".rule-sms").checked ? 1 : 0,
    };
    try {
      await adminFetch(`/api/admin/rules/${encodeURIComponent(metric)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      alert("已保存");
      loadRulesAndMutes();
    } catch (e) {
      showErr(e);
    }
  }

  async function delMute(id) {
    try {
      await adminFetch(`/api/admin/mutes/${id}`, { method: "DELETE" });
      loadRulesAndMutes();
    } catch (e) {
      showErr(e);
    }
  }

  async function addMute() {
    const body = {
      device_id: document.getElementById("mute-device").value.trim() || null,
      location_substr: document.getElementById("mute-loc").value.trim() || null,
      hours: Number(document.getElementById("mute-hours").value || 24),
      reason: document.getElementById("mute-reason").value.trim(),
    };
    if (!body.device_id && !body.location_substr) {
      alert("请至少填写设备 ID 或地点关键字之一");
      return;
    }
    try {
      await adminFetch("/api/admin/mutes", { method: "POST", body: JSON.stringify(body) });
      document.getElementById("mute-device").value = "";
      document.getElementById("mute-loc").value = "";
      loadRulesAndMutes();
    } catch (e) {
      showErr(e);
    }
  }

  function parseJsonSafe(s, dft) {
    try {
      return JSON.parse(s || "");
    } catch {
      return dft;
    }
  }

  // 轻量列表：统一复用 pf-list.js，页面只保留统计条字段映射
  const PF_STAT_FIELDS = [
    ["pending", "ai-stat-pending", "条"],
    ["high_pending", "ai-stat-high", "条"],
    ["to_push", "ai-stat-push", "条"],
    ["today", "ai-stat-today", "条"],
    ["closed", "ai-stat-closed", "条"],
    ["areas", "ai-stat-areas", "处"],
  ];
  const pfRisk = window.PF.risk;
  const pfRowClass = window.PF.rowClass;
  const pfTag = window.PF.tag;
  const pfTime = window.PF.time;
  const pfClip = window.PF.clip;
  const pfEmpty = window.PF.empty;
  const pfSetCount = window.PF.setCount;
  const fillPfStats = (stats) => window.PF.fillStats(stats, PF_STAT_FIELDS);

  let _adminUsersTeacher = [];
  let _adminUsersSecurity = [];

  async function loadAdminPushTargets() {
    const usersData = await adminFetch("/api/admin/users");
    const users = usersData.items || [];
    _adminUsersTeacher = users.filter((u) => u.role === "teacher");
    _adminUsersSecurity = users.filter((u) => u.role === "security");
    renderAdminPushUserOptions();
  }

  function renderAdminPushUserOptions() {
    const mode = document.getElementById("admin-push-mode")?.value || "teacher_all";
    const sel = document.getElementById("admin-push-user");
    if (!sel) return;
    const list = mode.startsWith("teacher") ? _adminUsersTeacher : _adminUsersSecurity;
    sel.innerHTML = ['<option value="">请选择账号</option>']
      .concat(
        list.map((u) => `<option value="${u.id}">${esc(u.username)}${u.display_name ? "（" + esc(u.display_name) + "）" : ""}</option>`)
      )
      .join("");
    sel.disabled = mode.endsWith("_all");
  }

  async function loadAdminReports() {
    const tb = document.getElementById("admin-reports-tbody");
    if (!tb) return;
    const data = await adminFetch("/api/admin/reports?page=1&page_size=50");
    const items = data.items || [];
    const pending = items.filter((x) => x.status === "待处置" || x.status === "处置中").length;
    pfSetCount("admin-report-count", items.length);
    if (!items.length) {
      pfEmpty(tb, 6, "暂无教师上报记录");
      return;
    }
    tb.innerHTML = items
      .map(
        (r) => {
          const done = r.status === "已完成" || r.status === "已归档";
          return `
      <tr>
        <td>
          <div class="pf-cell-main">${esc(r.teacher_username || "—")}</div>
          <div class="pf-cell-sub">${esc(r.area || "未标注片区")} · #${r.report_id}</div>
        </td>
        <td>${esc(r.location_hint || "—")}</td>
        <td>
          <div class="pf-cell-main">${esc(pfClip(r.abnormal_behavior || "—", 42))}</div>
          ${r.supplement_info ? `<div class="pf-cell-sub">${esc(pfClip(r.supplement_info, 40))}</div>` : ""}
        </td>
        <td>${pfTag(r.status || "待处置", done ? "ok" : "warn")}</td>
        <td class="text-nowrap">${esc(pfTime(r.report_time))}</td>
        <td class="text-end">
          <div class="pf-act-group">
            <button type="button" class="pf-act" data-rep-view="${r.report_id}">详情</button>
            <button type="button" class="pf-act" data-rep-assign="${r.report_id}">分派</button>
            <button type="button" class="pf-act pf-act--mute" data-rep-status="${r.report_id}">改状态</button>
          </div>
        </td>
      </tr>`;
        }
      )
      .join("");
    tb.querySelectorAll("[data-rep-view]").forEach((b) =>
      b.addEventListener("click", () => viewAdminReportDetail(Number(b.getAttribute("data-rep-view"))))
    );
    tb.querySelectorAll("[data-rep-assign]").forEach((b) =>
      b.addEventListener("click", () => assignAdminReport(Number(b.getAttribute("data-rep-assign"))))
    );
    tb.querySelectorAll("[data-rep-status]").forEach((b) =>
      b.addEventListener("click", () => updateAdminReportStatus(Number(b.getAttribute("data-rep-status"))))
    );
    return pending;
  }

  async function viewAdminReportDetail(reportId) {
    const d = await adminFetch(`/api/admin/reports/${reportId}`);
    const rep = d.report || {};
    const flow = d.status_flow || [];
    const content = [
      `上报人：${rep.teacher_username || "—"}`,
      `时间：${rep.report_time || "—"}`,
      `区域：${rep.area || "—"} / ${rep.location_hint || "—"}`,
      `异常：${rep.abnormal_behavior || "—"}`,
      `补充：${rep.supplement_info || "—"}`,
      `状态：${rep.status || "—"}`,
      "",
      "流转：",
      ...flow.map((x) => `${x.created_at || ""} ${x.actor_role || ""}/${x.actor_username || ""} ${x.from_status || "初始"} -> ${x.to_status || ""} ${x.note || ""}`),
    ].join("\n");
    alert(content);
  }

  async function assignAdminReport(reportId) {
    const users = await adminFetch("/api/admin/security-users");
    const arr = users.items || [];
    if (!arr.length) {
      alert("暂无安保账号可分派");
      return;
    }
    const pick = prompt(
      `输入安保账号ID进行分派：\n${arr.map((u) => `${u.id} - ${u.username}${u.is_online ? "（在线）" : ""}`).join("\n")}`
    );
    if (!pick) return;
    const note = prompt("分派备注（可选）", "") || "";
    await adminFetch(`/api/admin/reports/${reportId}/assign`, {
      method: "POST",
      body: JSON.stringify({ security_id: Number(pick), note }),
    });
    alert("已分派安保并同步反馈教师");
    loadAdminReports();
    loadAdminPushLogs();
  }

  async function updateAdminReportStatus(reportId) {
    const status = prompt("输入状态：待处置 / 处置中 / 已完成 / 已归档", "处置中");
    if (!status) return;
    const note = prompt("状态备注（可选）", "") || "";
    await adminFetch(`/api/admin/reports/${reportId}/status`, {
      method: "POST",
      body: JSON.stringify({ status, note }),
    });
    alert("状态已更新");
    loadAdminReports();
    loadAdminPushLogs();
  }

  async function loadAdminAiAlerts() {
    const tb = document.getElementById("admin-ai-alerts-tbody");
    const archivedTb = document.getElementById("admin-ai-archived-tbody");
    if (!tb) return;
    const risk = document.getElementById("admin-ai-risk-filter")?.value || "";
    const location = document.getElementById("admin-ai-location-filter")?.value?.trim() || "";
    const device = document.getElementById("admin-ai-device-filter")?.value?.trim() || "";
    const q = new URLSearchParams({ limit: "80", pending_only: "1", risk_level: risk, location, device });
    const data = await adminFetch(`/api/admin/ai-alerts?${q.toString()}`);
    const archivedData = await adminFetch("/api/admin/ai-alerts?limit=80&pending_only=0");
    const items = data.items || [];
    const archivedItems = (archivedData.items || []).filter((x) => String(x.status || "").toLowerCase() !== "open");
    fillPfStats(data.stats);
    pfSetCount("admin-ai-count", items.length);
    if (!items.length) {
      pfEmpty(tb, 7, "暂无待调度告警，可放宽筛选条件再查");
    } else {
      tb.innerHTML = items
        .map(
          (x) => {
            const level = String(x.risk_level || "").toLowerCase();
            const tone = level === "high" ? "high" : level === "medium" ? "warn" : "info";
            const scale = [
              Number(x.people_count || 0) > 0 ? `${x.people_count} 人` : "",
              x.risk_score != null ? `分值 ${Number(x.risk_score).toFixed(2)}` : "",
            ]
              .filter(Boolean)
              .join(" · ");
            return `
      <tr class="${pfRowClass(level)}">
        <td><input type="checkbox" class="form-check-input" data-ai-select="${x.id}"></td>
        <td>
          <div class="pf-cell-main">${esc(x.event_type_label || x.event_type || "待归类事件")}</div>
          <div class="pf-cell-sub">
            ${esc(pfClip(x.alarm_reason || x.suggestion || "", 40)) || "暂无摘要"}
            <span class="pf-id">#${x.id}</span> ${esc(x.source_label || "AI 视频研判")}
          </div>
        </td>
        <td>
          <div class="pf-cell-main">${esc(x.location || "—")}</div>
          <div class="pf-cell-sub">${esc(scale || "规模未记录")}</div>
        </td>
        <td>${pfRisk(x)}</td>
        <td class="text-nowrap">${esc(pfTime(x.created_at))}</td>
        <td>${pfTag(x.status_label || "待处置", tone)}</td>
        <td class="text-end">
          <div class="pf-act-group">
            <button type="button" class="pf-act" data-ai-push-t="${x.id}">推送教师</button>
            <button type="button" class="pf-act pf-act--warn" data-ai-push-s="${x.id}">推送安保</button>
            <button type="button" class="pf-act pf-act--mute" data-ai-invalid="${x.id}">标记无效</button>
          </div>
        </td>
      </tr>`;
          }
        )
        .join("");
      const act = (attr, action, thenLogs) =>
        tb.querySelectorAll(`[data-${attr}]`).forEach((b) =>
          b.addEventListener("click", async () => {
            await adminFetch(`/api/admin/ai-alerts/${b.getAttribute(`data-${attr}`)}/action`, {
              method: "POST",
              body: JSON.stringify({ action }),
            });
            if (thenLogs) loadAdminPushLogs().catch(() => {});
            loadAdminAiAlerts().catch(showErr);
          })
        );
      act("ai-push-t", "push_teacher", true);
      act("ai-push-s", "push_security", true);
      act("ai-invalid", "invalid", false);
    }
    if (archivedTb) {
      if (!archivedItems.length) {
        pfEmpty(archivedTb, 5, "暂无已处置告警");
      } else {
        archivedTb.innerHTML = archivedItems
          .slice(0, 100)
          .map(
            (x) => `
          <tr>
            <td>
              <div class="pf-cell-main">${esc(x.event_type_label || x.event_type || "待归类事件")}</div>
              <div class="pf-cell-sub"><span class="pf-id">#${x.id}</span> ${esc(x.source_label || "")}</div>
            </td>
            <td>${esc(x.location || "—")}</td>
            <td>${pfRisk(x)}</td>
            <td class="text-nowrap">${esc(pfTime(x.created_at))}</td>
            <td>${pfTag(x.status_label || "已闭环", "ok")}</td>
          </tr>`
          )
          .join("");
      }
    }
  }

  async function loadAdminTop5Risk() {
    const el = document.getElementById("admin-top5-risk-list");
    if (!el) return;
    const data = await adminFetch("/api/admin/top5-risk-areas");
    const items = data.items || [];
    if (!items.length) {
      el.innerHTML = "<li>暂无区域数据</li>";
      return;
    }
    el.innerHTML = items
      .map(
        (x, i) => `<li class="pf-rank-item">
          <span class="pf-rank-no${i < 3 ? " pf-rank-no--top" : ""}">${i + 1}</span>
          <span class="pf-rank-body">
            <span class="pf-cell-main">${esc(x.area || "未标注区域")}</span>
            <span class="pf-cell-sub">事件 ${x.count || 0} 次 · 均风险 ${x.avg_risk ?? "—"}</span>
          </span>
        </li>`
      )
      .join("");
  }

  const PUSH_STATUS_CN = { sent: "已送达", delivered: "已送达", queued: "排队中", failed: "发送失败" };

  async function loadAdminPushLogs() {
    const tb = document.getElementById("admin-push-logs-tbody");
    if (!tb) return;
    const data = await adminFetch("/api/admin/push/logs?page=1&page_size=30");
    const items = data.items || [];
    pfSetCount("admin-push-log-count", items.length);
    if (!items.length) {
      pfEmpty(tb, 4, "暂无推送记录");
      return;
    }
    tb.innerHTML = items
      .map((x) => {
        const c = parseJsonSafe(x.content_json, {});
        const txt = c.message || c.title || c.type || "—";
        const st = String(x.push_status || "sent").toLowerCase();
        return `<tr>
          <td>
            <div class="pf-cell-main">${esc(x.receiver_role || "—")}</div>
            <div class="pf-cell-sub">${esc(x.receiver_username || "全体")}</div>
          </td>
          <td class="text-nowrap">${esc(pfTime(x.created_at))}</td>
          <td><div class="pf-cell-main">${esc(pfClip(String(txt), 60))}</div></td>
          <td>${pfTag(PUSH_STATUS_CN[st] || x.push_status || "已送达", st === "failed" ? "high" : "ok")}</td>
        </tr>`;
      })
      .join("");
  }

  function inboxLineFor(item) {
    const detail = parseJsonSafe(item.detail, {});
    const t = detail.type || "";
    if (t === "teacher_escalate") {
      const area = detail.area || "—";
      const hint = detail.location_hint || "—";
      const beh = detail.abnormal_behavior || "—";
      const rid = detail.report_id ? `#${detail.report_id}` : "";
      return `<div class="pf-inbox-line">
        <div>
          <div class="pf-cell-main">教师联动上报 ${esc(rid)}</div>
          <div class="pf-cell-sub">${esc(area)} · ${esc(hint)} · ${esc(pfClip(beh, 40))}</div>
        </div>
        <div class="pf-cell-sub text-nowrap">${esc(pfTime(item.created_at))}</div>
      </div>`;
    }
    const msg = detail.message || detail.title || item.action || "—";
    return `<div class="pf-inbox-line">
      <div class="pf-cell-main">${esc(pfClip(String(msg), 90))}</div>
      <div class="pf-cell-sub text-nowrap">${esc(pfTime(item.created_at))}</div>
    </div>`;
  }

  async function loadAdminInbox() {
    const box = document.getElementById("admin-inbox-list");
    if (!box) return;
    const data = await adminFetch("/api/notifications/inbox?limit=20");
    const items = data.items || (data.data && data.data.items) || [];
    if (!items.length) {
      box.innerHTML = '<div class="pf-empty">暂无联动提醒</div>';
      return;
    }
    box.innerHTML = items.map(inboxLineFor).join("");
  }

  async function sendAdminManualPush() {
    const mode = document.getElementById("admin-push-mode")?.value || "teacher_all";
    const userId = document.getElementById("admin-push-user")?.value || "";
    const titleEl = document.getElementById("admin-push-title");
    const msgEl = document.getElementById("admin-push-message");
    const title = titleEl?.value?.trim() || "管理员通知";
    const message = msgEl?.value?.trim() || "";
    if (!message) {
      alert("请填写通知内容");
      return;
    }
    const body = { mode, title, message };
    if (mode.endsWith("_one")) body.user_id = Number(userId || 0);
    const r = await adminFetch("/api/admin/push", { method: "POST", body: JSON.stringify(body) });
    alert(`发送成功：${r.sent || 0} 人`);
    if (msgEl) msgEl.value = "";
    loadAdminPushLogs();
  }

  function initAlerts() {
    const getSelectedAiIds = () =>
      Array.from(document.querySelectorAll("#admin-ai-alerts-tbody [data-ai-select]:checked"))
        .map((el) => Number(el.getAttribute("data-ai-select")))
        .filter((x) => Number.isFinite(x) && x > 0);
    const batchPushByRole = async (role) => {
      const ids = getSelectedAiIds();
      if (!ids.length) {
        alert("请先勾选需要批量推送的告警");
        return;
      }
      const action = role === "security" ? "push_security" : "push_teacher";
      for (const id of ids) {
        await adminFetch(`/api/admin/ai-alerts/${id}/action`, {
          method: "POST",
          body: JSON.stringify({ action }),
        });
      }
      alert(`批量推送完成：${ids.length} 条`);
      loadAdminAiAlerts().catch(showErr);
      loadAdminPushLogs().catch(showErr);
    };
    loadRulesAndMutes();
    loadAdminReports().catch(showErr);
    loadAdminAiAlerts().catch(showErr);
    loadAdminPushLogs().catch(showErr);
    loadAdminTop5Risk().catch(showErr);
    loadAdminInbox().catch(showErr);
    loadAdminPushTargets().catch(showErr);
    document.getElementById("mute-btn-add")?.addEventListener("click", addMute);
    document.getElementById("admin-ai-refresh")?.addEventListener("click", () => loadAdminAiAlerts().catch(showErr));
    document.getElementById("admin-ai-batch-push-teacher")?.addEventListener("click", () => batchPushByRole("teacher").catch(showErr));
    document.getElementById("admin-ai-batch-push-security")?.addEventListener("click", () => batchPushByRole("security").catch(showErr));
    document.getElementById("admin-ai-filter-apply")?.addEventListener("click", () => loadAdminAiAlerts().catch(showErr));
    document.getElementById("admin-ai-check-all")?.addEventListener("change", (e) => {
      const checked = !!e.target.checked;
      document.querySelectorAll("#admin-ai-alerts-tbody [data-ai-select]").forEach((el) => {
        el.checked = checked;
      });
    });
    document.getElementById("admin-report-refresh")?.addEventListener("click", () => {
      loadAdminReports().catch(showErr);
      loadAdminAiAlerts().catch(showErr);
      loadAdminPushLogs().catch(showErr);
      loadAdminTop5Risk().catch(showErr);
      loadAdminInbox().catch(showErr);
    });
    document.getElementById("admin-inbox-refresh")?.addEventListener("click", () => loadAdminInbox().catch(showErr));
    document.getElementById("admin-report-batch-assign")?.addEventListener("click", async () => {
      const data = await adminFetch("/api/admin/reports?page=1&page_size=20");
      const pending = (data.items || []).filter((x) => x.status === "待处置");
      if (!pending.length) return alert("暂无待分配事件");
      const users = await adminFetch("/api/admin/security-users");
      const arr = users.items || [];
      if (!arr.length) return alert("暂无安保账号");
      const pick = prompt(`输入安保账号ID：\n${arr.map((u) => `${u.id} - ${u.username}`).join("\n")}`);
      if (!pick) return;
      for (const x of pending) {
        await adminFetch(`/api/admin/reports/${x.report_id}/assign`, {
          method: "POST",
          body: JSON.stringify({ security_id: Number(pick), note: "批量分配" }),
        });
      }
      alert(`已批量分配 ${pending.length} 条`);
      loadAdminReports();
      loadAdminPushLogs();
    });
    document.getElementById("admin-push-mode")?.addEventListener("change", renderAdminPushUserOptions);
    document.getElementById("admin-push-template")?.addEventListener("change", (e) => {
      const v = e.target.value;
      const titleEl = document.getElementById("admin-push-title");
      const msgEl = document.getElementById("admin-push-message");
      if (!titleEl || !msgEl) return;
      if (v === "ai") {
        titleEl.value = "AI监测告警提醒";
        msgEl.value = "请关注辖区安全风险并尽快到场核查。";
      } else if (v === "report") {
        titleEl.value = "教师上报处置通知";
        msgEl.value = "有新的教师上报事件，请按流程联动处置并反馈结果。";
      } else {
        titleEl.value = "通用提醒";
        msgEl.value = "请注意平台通知并按预案执行。";
      }
    });
    const tpl = document.getElementById("admin-push-template");
    if (tpl) tpl.dispatchEvent(new Event("change"));
    document.getElementById("admin-push-send")?.addEventListener("click", () => {
      sendAdminManualPush().catch(showErr);
    });
    document.getElementById("admin-push-log-jump")?.addEventListener("click", () => {
      document.getElementById("admin-push-log-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    setInterval(() => {
      loadAdminReports().catch(() => {});
      loadAdminAiAlerts().catch(() => {});
      loadAdminPushLogs().catch(() => {});
      loadAdminTop5Risk().catch(() => {});
      loadAdminInbox().catch(() => {});
    }, 20000);
    window.addEventListener("resize", () => _ruleTrendChart?.resize());
  }

  const AUDIT_OBJ_CN = {
    device: "设备",
    user: "账号",
    rule: "告警规则",
    mute: "告警屏蔽",
    class_teacher: "班主任归属",
    leave_pass: "请假单",
    calendar_exception: "校历例外",
    alert: "告警",
    event: "事件",
    login: "登录",
  };
  const AUDIT_ACT_CN = {
    create: "新增",
    update: "修改",
    delete: "删除",
    command: "下发指令",
    upsert: "保存",
    close: "闭环",
    push: "推送",
    export: "导出",
    login: "登录",
    logout: "退出",
  };

  function auditActionCn(a) {
    const raw = String(a || "").trim();
    if (!raw) return "系统操作";
    const [obj, act] = raw.split(".");
    const o = AUDIT_OBJ_CN[obj] || null;
    const v = AUDIT_ACT_CN[String(act || "").toLowerCase()] || null;
    if (o && v) return `${o} · ${v}`;
    if (o) return `${o} · 操作`;
    return v || "系统操作";
  }

  function auditDetailCn(x) {
    const d = String(x.detail || "").trim();
    if (!d || d === "{}") return x.target ? pfClip(x.target, 28) : "无附加说明";
    return pfClip(d, 40);
  }

  async function loadAuditOps() {
    try {
      const data = await adminFetch("/api/admin/audit-logs?page=1&page_size=50");
      const tb = document.getElementById("audit-ops-body");
      if (!tb) return;
      const items = data.items || [];
      pfSetCount("audit-ops-count", items.length, "条");
      const today = new Date().toISOString().slice(0, 10);
      fillAuditOpsStats(items, today);
      if (!items.length) {
        pfEmpty(tb, 6, "暂无操作留痕记录");
        return;
      }
      tb.innerHTML = items
        .map(
          (x) => `
        <tr>
          <td class="pf-cell-sub">${esc(pfTime(x.created_at))}</td>
          <td class="pf-cell-main">${esc(x.username || "系统")}</td>
          <td><span title="${esc(x.action || "")}">${esc(auditActionCn(x.action))}</span></td>
          <td class="pf-cell-sub">${esc(pfClip(x.target || "—", 24))}</td>
          <td class="pf-cell-sub">${esc(auditDetailCn(x))}</td>
          <td class="text-end pf-cell-sub">${esc(x.ip || "—")}</td>
        </tr>`
        )
        .join("");
    } catch (e) {
      showErr(e);
    }
  }

  function fillAuditOpsStats(items, today) {
    const users = new Set(items.map((x) => x.username).filter(Boolean));
    window.PF.fillStats(
      { ops: items.length, today: items.filter((x) => String(x.created_at || "").startsWith(today)).length, users: users.size },
      [
        ["ops", "audit-stat-ops", "条"],
        ["today", "audit-stat-today", "条"],
        ["users", "audit-stat-users", "人"],
      ]
    );
  }

  async function loadAuditLogin() {
    try {
      const data = await adminFetch("/api/admin/login-logs?page=1&page_size=50");
      const tb = document.getElementById("audit-login-body");
      if (!tb) return;
      const items = data.items || [];
      pfSetCount("audit-login-count", items.length, "条");
      const ok = items.filter((x) => x.success).length;
      window.PF.fillStats(
        { ok: ok, fail: items.length - ok },
        [
          ["ok", "audit-stat-ok", "次"],
          ["fail", "audit-stat-fail", "次"],
        ]
      );
      if (!items.length) {
        pfEmpty(tb, 4, "暂无登录记录");
        return;
      }
      tb.innerHTML = items
        .map(
          (x) => `
        <tr class="${x.success ? "" : "pf-row--high"}">
          <td class="pf-cell-sub">${esc(pfTime(x.created_at))}</td>
          <td class="pf-cell-main">${esc(x.username || "未知账号")}</td>
          <td>${x.success ? pfTag("登录成功", "ok") : pfTag("登录失败", "high")}</td>
          <td class="text-end pf-cell-sub">${esc(x.ip || "—")}</td>
        </tr>`
        )
        .join("");
    } catch (e) {
      showErr(e);
    }
  }

  function initAudit() {
    loadAuditOps();
    loadAuditLogin();
    document.getElementById("audit-refresh-ops")?.addEventListener("click", loadAuditOps);
    document.getElementById("audit-refresh-login")?.addEventListener("click", loadAuditLogin);
    document.querySelectorAll("[data-audit-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.getAttribute("data-audit-tab");
        document.querySelectorAll("[data-audit-tab]").forEach((b) => b.classList.toggle("active", b === btn));
        document.getElementById("panel-ops")?.classList.toggle("d-none", tab !== "ops");
        document.getElementById("panel-login")?.classList.toggle("d-none", tab !== "login");
        if (tab === "login") loadAuditLogin();
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (PT === "admin_devices") initDevices();
    else if (PT === "admin_users") initUsers();
    else if (PT === "admin_alerts") initAlerts();
    else if (PT === "admin_audit") initAudit();
  });
})();
