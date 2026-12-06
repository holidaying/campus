(function () {
  'use strict';

  const el = (id) => document.getElementById(id);
  const cache = new Map();
  let autoTimer = null;

  function bleGetEl(id) {
    if (!cache.has(id)) cache.set(id, document.getElementById(id));
    return cache.get(id);
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function shortTime(value) {
    if (!value) return '—';
    return window.PF ? PF.time(value) : fmtTime(value);
  }

  function fmtTime(value) {
    if (!value) return '—';
    try {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return String(value);
      return d.toLocaleString();
    } catch (e) {
      return String(value);
    }
  }

  function bleShowMsg(level, text) {
    const el = bleGetEl('ble-msg');
    if (!el) return;
    el.className = 'alert alert-' + level + ' py-2 mb-0';
    el.classList.remove('d-none');
    const span = bleGetEl('ble-msg-text');
    if (span) span.textContent = text || '';
  }

  function bleQuery() {
    const dev = (bleGetEl('ble-device-id')?.value || '').trim();
    if (!dev) {
      bleShowMsg('warning', '请先填写设备编号');
      return;
    }

    const limitRaw = bleGetEl('ble-history-limit')?.value || '50';
    const limit = Math.max(1, Math.min(500, parseInt(limitRaw, 10) || 50));

    Promise.all([
      fetch('/api/ble/location/latest?device_id=' + encodeURIComponent(dev), { credentials: 'same-origin' }).then((r) => r.json()),
      fetch('/api/ble/location/history?device_id=' + encodeURIComponent(dev) + '&limit=' + encodeURIComponent(String(limit)), { credentials: 'same-origin' }).then((r) => r.json()),
    ])
      .then(([latestRes, historyRes]) => {
        if (!latestRes.ok) {
          bleShowMsg('danger', latestRes.message || '获取最新位置失败');
          return;
        }
        if (!historyRes.ok) {
          bleShowMsg('danger', historyRes.message || '获取历史轨迹失败');
          return;
        }

        bleRenderLatest(latestRes);
        bleRenderHistory(historyRes);
        bleShowMsg('info', '已获取设备「' + dev + '」的最新位置与历史轨迹');
      })
      .catch((err) => {
        bleShowMsg('danger', '查询失败：' + (err && err.message ? err.message : String(err)));
      });
  }

  function bleRenderLatest(resp) {
    const item = (resp && resp.data && resp.data.item) || (resp && resp.item) || null;
    if (!item) {
      const z = bleGetEl('ble-latest-zone-text');
      if (z) z.textContent = '—';
      const t = bleGetEl('ble-latest-ts');
      if (t) t.textContent = '—';
      const d = bleGetEl('ble-latest-device');
      if (d) d.textContent = '未选择';
      const x = bleGetEl('ble-latest-x');
      if (x) x.textContent = '—';
      const y = bleGetEl('ble-latest-y');
      if (y) y.textContent = '—';
      const ct = bleGetEl('ble-latest-ct');
      if (ct) ct.textContent = '—';
      return;
    }

    const zoneText = item.zone_text || item.zone;
    const zone = zoneText ? String(zoneText) : '未知区域';
    const valid = zone !== '未知区域';

    const z = bleGetEl('ble-latest-zone-text');
    if (z) z.textContent = valid ? zone : '未知区域';
    const t = bleGetEl('ble-latest-ts');
    if (t) t.textContent = PFtime(item.timestamp);
    const d = bleGetEl('ble-latest-device');
    if (d) d.textContent = item.device_id ? String(item.device_id) : '—';
    const x = bleGetEl('ble-latest-x');
    if (x) x.textContent = item.x != null ? String(item.x) : '—';
    const y = bleGetEl('ble-latest-y');
    if (y) y.textContent = item.y != null ? String(item.y) : '—';
    const ct = bleGetEl('ble-latest-ct');
    if (ct) ct.textContent = PFtime(item.create_time);
  }

  function numText(value) {
    if (value === null || value === undefined || value === '') return '—';
    return escapeHtml(value);
  }

  function PFtime(value) {
    if (!value) return '—';
    return window.PF ? PF.time(value) : fmtTime(value);
  }

  function bleRenderHistory(resp) {
    const tbody = bleGetEl('ble-history-body');
    if (!tbody) return;

    const items = (resp && resp.data && Array.isArray(resp.data.items))
      ? resp.data.items
      : ((resp && Array.isArray(resp.items)) ? resp.items : []);
    if (window.PF) PF.setCount('ble-history-count', items.length, '点');

    if (!items.length) {
      if (window.PF) {
        PF.empty(tbody, 5, '该设备暂无定位轨迹，请先在上方查询或等待终端上报');
      } else {
        tbody.innerHTML = '<tr><td colspan="5"><div class="pf-empty">暂无历史轨迹数据</div></td></tr>';
      }
      return;
    }

    tbody.innerHTML = items.slice().reverse()
      .map(function (item, idx) {
        const zoneText = item.zone_text || item.zone;
        const zone = zoneText ? String(zoneText) : '未知区域';
        const valid = zone !== '未知区域';
        const seq = idx + 1;
        return (
          '<tr>' +
          '<td><span class="pf-id">' + seq + '</span></td>' +
          '<td><div class="pf-cell-main">横 <span class="pf-num">' + numText(item.x) + '</span> 米</div>' +
          '<div class="pf-cell-sub">纵 <span class="pf-num">' + numText(item.y) + '</span> 米</div></td>' +
          '<td><span class="pf-tag ' + (valid ? 'pf-tag--mute' : 'pf-tag--warn') + '">' + escapeHtml(zone) + '</span></td>' +
          '<td><span class="pf-cell-main">' + shortTime(item.timestamp) + '</span></td>' +
          '<td><span class="pf-cell-sub">' + shortTime(item.create_time) + '</span></td>' +
          '</tr>'
        );
      })
      .join('');
  }

  function bleToggleAuto() {
    const autoBtn = bleGetEl('ble-auto-refresh');
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
      if (autoBtn) autoBtn.classList.remove('pf-btn--primary');
      setAutoText();
      return;
    }
    autoTimer = setInterval(function () {
      bleQuery();
    }, 15000);
    if (autoBtn) autoBtn.classList.add('pf-btn--primary');
    setAutoText();
    bleQuery();
  }

  function setAutoText() {
    const autoBtn = bleGetEl('ble-auto-refresh');
    if (!autoBtn) return;
    autoBtn.textContent = autoTimer ? '自动刷新：已开启' : '自动刷新：关闭';
  }

  const btnQuery = el('ble-query-history');
  if (btnQuery) btnQuery.addEventListener('click', bleQuery);
  const btnAuto = el('ble-auto-refresh');
  if (btnAuto) btnAuto.addEventListener('click', bleToggleAuto);

  bleQuery();
})();
