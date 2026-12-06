/* ============================================================
   左侧主导航：二/三级子菜单鼠标移入弹框
   - 桌面端（≥992px）：飞出面板用 position:fixed 定位，避开侧栏 overflow 裁剪
   - 移动端（<992px）：改为点击展开内联子菜单（CSS 控制显隐）
   - 带 hover 意图延迟，避免斜向移动时误关
   ============================================================ */
(function () {
  var BREAKPOINT = 992;
  var OPEN_DELAY = 90;
  var CLOSE_DELAY = 220;
  var GAP = 10;

  var roots = Array.prototype.slice.call(document.querySelectorAll('[data-fly-root]'));
  if (!roots.length) return;

  var desktop = function () {
    return window.innerWidth >= BREAKPOINT;
  };
  var timers = new Map();

  function panelOf(item) {
    return item.querySelector(':scope > .app-flyout');
  }
  function subPanelOf(li) {
    return li.querySelector(':scope > .app-flyout--sub');
  }

  /* 把面板定位到触发元素右侧，并保证不出现在视口外 */
  function place(panel, anchor) {
    var r = anchor.getBoundingClientRect();
    var pr = panel.getBoundingClientRect();
    var left = r.right + GAP;
    var top = r.top - 6;
    if (left + pr.width > window.innerWidth - 8) {
      left = Math.max(8, r.left - pr.width - GAP);
    }
    var maxTop = window.innerHeight - pr.height - 12;
    if (top > maxTop) top = Math.max(12, maxTop);
    if (top < 12) top = 12;
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  }

  function open(item) {
    var panel = panelOf(item);
    if (!panel) return;
    item.classList.add('is-open');
    panel.classList.add('is-open');
    place(panel, item.querySelector(':scope > .app-nav-link') || item);
  }

  function close(item) {
    var panel = panelOf(item);
    item.classList.remove('is-open');
    if (panel) panel.classList.remove('is-open');
    closeSubs(item);
  }

  function closeSubs(item) {
    Array.prototype.forEach.call(item.querySelectorAll('.app-flyout-item.is-open'), function (li) {
      li.classList.remove('is-open');
      var p = subPanelOf(li);
      if (p) p.classList.remove('is-open');
    });
  }

  function hold(key, fn) {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(fn, key.indexOf('close') === 0 ? CLOSE_DELAY : OPEN_DELAY));
  }
  function pass(key) {
    clearTimeout(timers.get(key));
    timers.delete(key);
  }

  roots.forEach(function (item) {
    var panel = panelOf(item);
    if (!panel) return;

    item.addEventListener('mouseenter', function () {
      if (!desktop()) return;
      pass('closeTop');
      hold('openTop', function () {
        closeAll(item);
        open(item);
      });
    });
    item.addEventListener('mouseleave', function () {
      if (!desktop()) return;
      pass('openTop');
      hold('closeTop', function () {
        close(item);
      });
    });

    /* 二级项自身的三级弹框 */
    Array.prototype.forEach.call(panel.querySelectorAll('.app-flyout-item'), function (li) {
      if (!subPanelOf(li)) return;
      li.addEventListener('mouseenter', function () {
        if (!desktop()) return;
        var key = 'openSub';
        pass('closeSub');
        hold(key, function () {
          closeSubs(item);
          li.classList.add('is-open');
          var sub = subPanelOf(li);
          sub.classList.add('is-open');
          place(sub, li);
        });
      });
      li.addEventListener('mouseleave', function () {
        if (!desktop()) return;
        pass('openSub');
        hold('closeSub', function () {
          li.classList.remove('is-open');
          var sub = subPanelOf(li);
          if (sub) sub.classList.remove('is-open');
        });
      });
    });

    /* 移动端：点击一级项标题切换展开 */
    var topLink = item.querySelector(':scope > .app-nav-link');
    topLink.addEventListener('click', function (ev) {
      if (desktop()) return;
      var expanded = item.classList.contains('is-open');
      roots.forEach(close);
      if (!expanded) {
        item.classList.add('is-open');
        ev.preventDefault();
      }
    });
  });

  function closeAll(except) {
    roots.forEach(function (it) {
      if (it !== except) close(it);
    });
  }

  /* 视口变化或滚动时收起，避免定位漂移 */
  window.addEventListener('resize', function () {
    closeAll(null);
  });
  document.addEventListener('scroll', function () {
    if (desktop()) closeAll(null);
  }, true);

  /* 当前页所在的一级项默认高亮标记（供 CSS 使用） */
  var active = document.querySelector('.app-nav-link.is-active');
  if (active && active.closest('[data-fly-root]')) {
    active.closest('[data-fly-root]').classList.add('has-active');
  }
})();
