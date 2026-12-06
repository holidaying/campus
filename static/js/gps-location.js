function gpsEsc(s) {
  if (s == null) return "";
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function gpsNum(v) {
  if (v == null || v === "") return "—";
  return gpsEsc(v);
}

function gpsTime(v) {
  if (!v) return "—";
  if (window.PF) return PF.time(v);
  const t = String(v).replace("T", " ").trim();
  return t.length >= 16 ? t.slice(5, 16) : t;
}

function gpsSetText(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = value == null || value === "" ? "—" : String(value);
}

function gpsShowMsg(msg, level = "info") {
  const el = document.getElementById("gps-msg");
  if (!el) return;
  el.className = `alert alert-${level} py-2 mb-0`;
  el.textContent = msg;
  el.classList.remove("d-none");
}

function gpsHideMsg() {
  const el = document.getElementById("gps-msg");
  if (!el) return;
  el.classList.add("d-none");
}

async function gpsApiGet(url) {
  const r = await fetch(url, { credentials: "same-origin" });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.message || "请求失败");
  return data;
}

function gpsRenderLatest(item, fallbackDeviceId) {
  gpsSetText("gps-latest-device", item?.device_id || fallbackDeviceId || "—");
  gpsSetText("gps-latest-latitude", item?.latitude);
  gpsSetText("gps-latest-longitude", item?.longitude);
  gpsSetText("gps-latest-altitude", item?.altitude);
  gpsSetText("gps-latest-speed", item?.speed);
  gpsSetText("gps-latest-ts", item ? gpsTime(item.timestamp) : null);
  gpsSetText("gps-latest-ct", item ? gpsTime(item.create_time) : null);
}

function gpsRenderHistory(items) {
  const tbody = document.getElementById("gps-history-body");
  if (!tbody) return;
  const list = Array.isArray(items) ? items.slice().reverse() : [];
  const total = list.length;

  if (window.PF) PF.setCount("gps-history-count", total, "点");
  const countEl = document.getElementById("gps-count");
  if (countEl) countEl.textContent = String(total);

  if (!total) {
    if (window.PF) {
      PF.empty(tbody, 6, "该设备暂无定位轨迹，可更换设备编号或等待终端上报");
    } else {
      tbody.innerHTML = '<tr><td colspan="6"><div class="pf-empty">暂无定位轨迹</div></td></tr>';
    }
    return;
  }

  tbody.innerHTML = list
    .map(
      (it, idx) => `
      <tr>
        <td><span class="pf-id">${idx + 1}</span></td>
        <td>
          <div class="pf-cell-main">北纬 <span class="pf-num">${gpsNum(it.latitude)}</span> 度</div>
          <div class="pf-cell-sub">东经 <span class="pf-num">${gpsNum(it.longitude)}</span> 度</div>
        </td>
        <td><span class="pf-num">${gpsNum(it.altitude)}</span></td>
        <td><span class="pf-num">${gpsNum(it.speed)}</span></td>
        <td><span class="pf-cell-main">${gpsEsc(gpsTime(it.timestamp))}</span></td>
        <td><span class="pf-cell-sub">${gpsEsc(gpsTime(it.create_time))}</span></td>
      </tr>`
    )
    .join("");
}

async function gpsQueryOnce() {
  const didEl = document.getElementById("gps-device-id");
  const limitEl = document.getElementById("gps-limit");
  const deviceId = (didEl?.value || "").trim();
  const limit = Math.max(1, Math.min(5000, parseInt(limitEl?.value || "100", 10) || 100));
  if (!deviceId) {
    gpsShowMsg("请先填写设备编号", "warning");
    return;
  }
  gpsHideMsg();
  try {
    const [latestRes, historyRes] = await Promise.all([
      gpsApiGet(`/api/gps/location/latest?device_id=${encodeURIComponent(deviceId)}`),
      gpsApiGet(`/api/gps/location/history?device_id=${encodeURIComponent(deviceId)}&limit=${limit}`),
    ]);
    gpsRenderLatest(latestRes?.data?.item || null, deviceId);
    gpsRenderHistory(historyRes?.data?.items || []);
  } catch (e) {
    gpsShowMsg(e.message || "查询失败", "danger");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("gps-query-btn");
  const didEl = document.getElementById("gps-device-id");
  const autoBtn = document.getElementById("gps-auto-btn");
  if (!btn || !didEl || !autoBtn) return;

  let timer = null;
  const setAutoText = () => {
    autoBtn.textContent = timer ? "自动刷新：已开启" : "自动刷新：关闭";
    autoBtn.classList.toggle("pf-btn--primary", !!timer);
  };

  btn.addEventListener("click", () => {
    gpsQueryOnce();
  });
  didEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") gpsQueryOnce();
  });
  autoBtn.addEventListener("click", () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    } else {
      timer = setInterval(gpsQueryOnce, 5000);
      gpsQueryOnce();
    }
    setAutoText();
  });
  setAutoText();
});
