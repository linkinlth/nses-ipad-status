/* 南興國小 iPad 狀態儀表板 — 純前端，讀 config.json / data.json / history.json */
(function () {
  'use strict';
  var TZ = 'Asia/Taipei';
  var CONFIG = null, DATA = null, HISTORY = [], NOW = new Date(), ALL = [];


  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(id) { return document.getElementById(id); }

  /* ---------- 時間 ---------- */
  var fmtParts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
  function exact(d) {
    if (!d) return '沒有紀錄';
    var p = {};
    fmtParts.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    var hh = p.hour === '24' ? '00' : p.hour;
    return p.year + '年' + p.month + '月' + p.day + '日 ' + hh + ':' + p.minute;
  }
  function ago(h) {
    if (!isFinite(h)) return '沒有紀錄';
    if (h < 1) return '剛剛';
    if (h < 24) return Math.floor(h) + ' 小時前';
    return Math.floor(h / 24) + ' 天前';
  }
  function agoLong(ms) {
    var m = Math.floor(ms / 60000);
    if (m < 1) return '剛剛';
    if (m < 60) return m + ' 分鐘前';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' 小時前';
    return Math.floor(h / 24) + ' 天前';
  }

  /* ---------- 資料整理 ---------- */
  function cartTitle(letter) {
    var c = CONFIG.carts[letter] || { name: letter + ' 車', class: '' };
    return c['class'] ? c.name + '（' + c['class'] + '）' : c.name;
  }
  function cartShort(letter) { return (CONFIG.carts[letter] || { name: letter + ' 車' }).name; }

  function enrich(d, base) {
    var th = CONFIG.thresholds;
    var last = d.lastSeen ? new Date(d.lastSeen) : null;
    var hours = last ? (NOW - last) / 36e5 : Infinity;
    if (hours < 0) hours = 0;
    var status, tier;
    if (hours > th.offlineHours) {
      status = 'offline';
      tier = hours > th.acResetDays * 24 ? 'long' : 'short';
    } else if (isLowData(d)) {
      status = 'low'; tier = 'low';
    } else { status = 'ok'; tier = 'ok'; }
    var o = {
      low: isLowData(d),
      kind: base.kind, group: base.group, slot: base.slot || 0, label: base.label,
      name: d.name || '', last: last, hours: hours, battery: d.battery == null ? null : d.battery,
      model: d.model || '', status: status, tier: tier, dup: !!base.dup
    };
    return o;
  }

  // 低電量：data.json 的 lowBattery（Jamf 群組「電池電量小於30%的設備」），或有電量百分比且低於門檻
  function isLowData(d) {
    return d.lowBattery === true || (d.battery != null && d.battery < CONFIG.thresholds.lowBattery);
  }
  function isLow(d) { return !!d.low; }
  // 低電量門檻：群組名稱裡的百分比（30），沒有就用 thresholds.lowBattery
  function lowPct() {
    var m = /(\d+)\s*%/.exec(CONFIG.lowBatteryGroup || '');
    return m ? parseInt(m[1], 10) : CONFIG.thresholds.lowBattery;
  }
  function lowText(d) {
    return d && d.battery != null ? '電量 ' + d.battery + '%' : '電量低於 ' + lowPct() + '%';
  }
  function batteryKnown() {
    return DATA.batterySource === 'group' || DATA.batterySource === 'level' ||
      ALL.some(function (d) { return d.low || d.battery != null; });
  }

  function build() {
    NOW = new Date();
    ALL = [];
    var perCart = {};
    Object.keys(CONFIG.carts).forEach(function (L) {
      var cart = DATA.carts[L] || { slots: [] };
      var slots = [];
      for (var i = 1; i <= CONFIG.slotsPerCart; i++) {
        var s = cart.slots.filter(function (x) { return x.slot === i; })[0] || { slot: i, label: L + (i < 10 ? '0' : '') + i, devices: [] };
        var devs = s.devices.map(function (d) {
          var e = enrich(d, { kind: 'cart', group: L, slot: i, label: s.label, dup: s.devices.length > 1 });
          ALL.push(e); return e;
        });
        slots.push({ slot: i, label: s.label, devices: devs });
      }
      perCart[L] = slots;
    });
    var teachers = (DATA.teachers || []).map(function (d) {
      var e = enrich(d, { kind: 'teacher', group: 'T', label: d.label }); ALL.push(e); return e;
    });
    var unassigned = (DATA.unassigned || []).map(function (d) {
      var e = enrich(d, { kind: 'unassigned', group: 'U', label: d.label }); ALL.push(e); return e;
    });
    return { perCart: perCart, teachers: teachers, unassigned: unassigned };
  }

  function counts(list) {
    var c = { total: list.length, ok: 0, short: 0, low: 0, long: 0, offline: 0, todo: 0 };
    list.forEach(function (d) {
      if (isLow(d)) c.low++;
      if (d.tier === 'ok') c.ok++;
      else if (d.tier === 'short') { c.short++; c.offline++; }
      else if (d.tier === 'long') { c.long++; c.offline++; }
      // 要處理 = 低電量（含沒回報的）＋ 離線太久，同一台只算一次
      if (isLow(d) || d.tier === 'long') c.todo++;
    });
    return c;
  }

  var M; // 目前整理過的資料


  /* ---------- 分頁定義 ---------- */
  // 底部分頁列：儀表板 / 車格 / 待處理 / 巡車單 / 更多
  var VIEWS = ['dash', 'grid', 'todo', 'print', 'more'];
  var state = { view: 'dash', cart: 'all', status: 'all', q: '', todo: 'all', more: 'menu', showAllActions: false };
  var HASH_MAP = {
    dash: ['dash', ''], grid: ['grid', ''],
    todo: ['todo', 'all'], low: ['todo', 'low'], ac2: ['todo', 'ac2'],
    more: ['more', 'menu'], teachers: ['more', 'teachers'], unassigned: ['more', 'unassigned'], history: ['more', 'history'],
    print: ['print', '']
  };
  function applyHash() {
    var h = (location.hash || '').replace('#', '');
    var m = HASH_MAP[h];
    if (!m) return;
    state.view = m[0];
    if (m[0] === 'todo' && m[1]) state.todo = m[1];
    if (m[0] === 'more' && m[1]) state.more = m[1];
  }
  function currentHash() {
    if (state.view === 'todo' && state.todo !== 'all') return state.todo;
    if (state.view === 'more' && state.more !== 'menu') return state.more;
    return state.view;
  }

  var CART_COLORS = { A: '#007AFF', B: '#34C759', C: '#AF52DE', D: '#FF9500', E: '#FF2D55', F: '#5856D6' };
  function cartColor(L) { return CART_COLORS[L] || '#007AFF'; }

  /* ---------- 圖示（SF Symbols 風格線條）---------- */
  var ICONS = {
    gauge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17a8.5 8.5 0 1 1 16 0"/><path d="M12 17l4-5"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 21 19.5H3z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 15.5h6"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    battery: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="2.5" y="7" width="16" height="10" rx="2.5"/><path d="M21 10.5v3" stroke-linecap="round"/><rect x="4.5" y="9" width="4" height="6" rx="1" fill="currentColor" stroke="none"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="8.8"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".8" fill="currentColor"/></svg>',
    printer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M7 8V3.5h10V8"/><rect x="3.5" y="8" width="17" height="8.5" rx="2"/><rect x="7" y="13.5" width="10" height="7"/></svg>',
    person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="8" r="3.8"/><path d="M4.5 20c.8-4 4-6 7.5-6s6.7 2 7.5 6"/></svg>',
    tray: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3.5 13.5 6 5h12l2.5 8.5V19h-17z"/><path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 19V11M12 19V5M19 19v-6"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 5 5"/></svg>'
  };
  function icon(n) { return ICONS[n] || ''; }

  /* ---------- 儀表板 ---------- */
  function largeTitle(title, sub, stale) {
    return '<header class="large-title"><div><div class="lt-kicker">' + esc(CONFIG.schoolName) + '</div><h1>' + esc(title) + '</h1>' +
      (sub ? '<div class="lt-sub">' + sub + '</div>' : '') + '</div></header>';
  }
  function updatedSub() {
    var ageMs = NOW - new Date(DATA.generatedAt);
    var stale = ageMs > CONFIG.thresholds.staleDataHours * 36e5;
    return '資料更新：' + esc(exact(new Date(DATA.generatedAt))) + '（' + esc(agoLong(ageMs)) + '）' +
      (stale ? ' <span class="stale-flag">· 資料已過時</span>' : '');
  }

  function dashboard() {
    var c = counts(ALL);
    var ageMs = NOW - new Date(DATA.generatedAt);
    var staleH = CONFIG.thresholds.staleDataHours;
    var banner = '';
    if (ageMs > staleH * 36e5) {
      banner = '<div class="banner bad">' + icon('alert') + '<div><b>資料已經 ' + esc(agoLong(ageMs).replace('前', '')) + '沒有更新。</b>下面的「沒回報」是依現在時間重新計算的，但回報時間本身可能已經過時，請先確認更新流程有沒有在跑。</div></div>';
    }
    var battBanner = !batteryKnown()
      ? '<div class="banner info">' + icon('battery') + '<div>目前資料裡還沒有電量，所以「低電量」暫時都是 0；等電量資料接上後會自動顯示。</div></div>' : '';

    function kpi(cls, label, ic, num, sub, target) {
      return '<button class="widget ' + cls + (num === 0 ? ' zero' : '') + '" data-go="' + target + '">' +
        '<div class="w-head">' + icon(ic) + '<span>' + label + '</span></div>' +
        '<div><div class="w-num">' + num + '<small>台</small></div><div class="w-sub">' + sub + '</div></div></button>';
    }
    var pct = function (n) { return c.total ? (n / c.total * 100) : 0; };
    var lowOnline = ALL.filter(function (d) { return d.tier === 'low'; }).length;
    var totalCard = '<div class="widget total"><div class="w-row"><div><div class="w-head"><span>全校 iPad</span></div>' +
      '<div class="w-num">' + c.total + '<small>台</small></div></div>' +
      '<div style="flex:1;display:flex;flex-direction:column;align-items:flex-end;gap:6px">' +
      '<div class="stackbar" style="width:100%">' +
      '<i class="seg-ok" style="width:' + pct(c.ok) + '%"></i><i class="seg-short" style="width:' + pct(c.short) + '%"></i>' +
      '<i class="seg-low" style="width:' + pct(lowOnline) + '%"></i><i class="seg-long" style="width:' + pct(c.long) + '%"></i></div>' +
      '<div class="stack-legend"><span style="--c:var(--sys-green)">正常</span><span style="--c:var(--sys-yellow)">沒回報</span>' +
      (c.low ? '<span style="--c:var(--sys-orange)">低電量</span>' : '') + '<span style="--c:var(--sys-red)">離線 >' + CONFIG.thresholds.acResetDays + ' 天</span></div></div></div></div>';

    var kpis = '<div class="widgets">' + totalCard +
      kpi('bad', '要處理', 'alert', c.todo, '低電量 + 離線超過 ' + CONFIG.thresholds.acResetDays + ' 天', 'todo') +
      kpi('warn', '沒回報', 'clock', c.offline, '超過 ' + CONFIG.thresholds.offlineHours + ' 小時沒連線', 'todo') +
      kpi('low', '低電量', 'battery', c.low, '電量低於 ' + lowPct() + '%', 'low') +
      kpi('ok', '正常', 'check', c.ok, CONFIG.thresholds.offlineHours + ' 小時內有回報', 'grid') + '</div>';

    // 各車狀況（分組清單）
    var rows = Object.keys(CONFIG.carts).map(function (L) {
      var devs = ALL.filter(function (d) { return d.group === L; });
      var cc = counts(devs);
      var dots = M.perCart[L].map(function (s) {
        if (!s.devices.length) return '<i class="empty"></i>';
        var worst = s.devices.slice().sort(function (a, b) { return rank(b) - rank(a); })[0];
        var lowMark = s.devices.some(isLow) && worst.tier !== 'low' ? ' low-mark' : '';
        return '<i class="' + worst.tier + lowMark + (s.devices.length > 1 ? ' dup' : '') + '"></i>';
      }).join('');
      var empty = CONFIG.slotsPerCart - M.perCart[L].filter(function (s) { return s.devices.length; }).length;
      return hrow(L, cartShort(L), CONFIG.carts[L]['class'], cc, dots, cc.total + ' 台 · 空 ' + empty + ' 格', '<span class="cart-dot" style="background:' + cartColor(L) + '">' + L + '</span>');
    });
    rows.push(hrow('T', '教師機', '', counts(M.teachers),
      M.teachers.map(function (d) { return '<i class="' + d.tier + (isLow(d) && d.tier !== 'low' ? ' low-mark' : '') + '"></i>'; }).join(''), M.teachers.length + ' 台',
      '<span class="lead-icon" style="background:var(--sys-blue)">' + icon('person') + '</span>'));
    rows.push(hrow('U', '未分配', '', counts(M.unassigned),
      M.unassigned.map(function (d) { return '<i class="' + d.tier + (isLow(d) && d.tier !== 'low' ? ' low-mark' : '') + '"></i>'; }).join(''), M.unassigned.length + ' 台 · 還沒歸到車格',
      '<span class="lead-icon" style="background:var(--sys-gray)">' + icon('tray') + '</span>'));

    var health = '<section class="block"><div class="sec-head"><h2>各車狀況</h2><span class="r">點一下看那台車</span></div>' +
      '<div class="list">' + rows.join('') + '</div></section>';

    // 立刻要處理
    var acts = actionItems();
    var shown = state.showAllActions ? acts : acts.slice(0, 6);
    var actHtml = acts.length
      ? '<div class="list">' + shown.map(function (a) {
        return '<button class="lrow" data-detail="' + esc(a.key) + '"' + (a.go ? ' data-go="' + a.go + '"' : '') + '>' +
          '<span class="lead-dot ' + a.cls + '"></span><span class="lr-main"><div class="lr-title">' + esc(a.title).replace(/&lt;span class=&quot;nw&quot;&gt;/g, '<span class="nw">').replace(/&lt;\/span&gt;/g, '</span>') + '</div><div class="lr-sub">' + esc(a.sub) + '</div></span><span class="chev"></span></button>';
      }).join('') + '</div>' +
      (acts.length > 6 ? '<div style="text-align:center;margin-top:8px"><button class="link-btn" data-toggle-actions="1">' + (state.showAllActions ? '收合' : '看全部 ' + acts.length + ' 項') + '</button></div>' : '')
      : '<div class="list"><div class="lrow"><span class="lead-icon" style="background:var(--sys-green)">' + icon('check') + '</span><span class="lr-main"><div class="lr-title">目前沒有需要處理的事項</div></span></div></div>';
    var action = '<section class="block"><div class="sec-head"><h2>立刻要處理</h2><span class="r">依緊急程度排序</span></div>' + actHtml + '</section>';

    return largeTitle('iPad 狀態儀表板', updatedSub()) +
      banner + battBanner + kpis +
      '<div class="dash-cols">' + health + action + '</div>';
  }
  function rank(d) { return { ok: 0, short: 1, low: 2, long: 3 }[d.tier] || 0; }
  function hrow(key, name, cls, cc, dots, line, lead) {
    var sc = 'ok', badge = '全部正常';
    if (cc.todo > 0) { sc = 'bad'; badge = cc.todo + ' 台要處理'; }
    else if (cc.short > 0) { sc = 'warn'; badge = cc.short + ' 台沒回報'; }
    if (cc.total === 0) { badge = '沒有裝置'; }
    return '<button class="lrow icon-inset hrow" data-cart="' + key + '">' + lead +
      '<span class="h-body"><span class="h-top"><span class="h-title"><b>' + esc(name) + '</b>' +
      (cls ? '<span class="h-grade">' + esc(cls) + '</span>' : '') + '</span>' +
      '<span class="st ' + sc + ' h-st">' + badge + '</span></span>' +
      '<span class="h-bottom"><span class="mini-dots">' + dots + '</span><span class="lr-sub">' + esc(line) + '</span></span></span>' +
      '<span class="chev"></span></button>';
  }

  function actionItems() {
    var th = CONFIG.thresholds, items = [];
    ALL.filter(function (d) { return d.tier === 'long'; })
      .sort(function (a, b) { return b.hours - a.hours; })
      .forEach(function (d) {
        items.push({ cls: 'long', key: dkey(d), title: d.label + (d.name ? ' ' + d.name : '') + '　<span class="nw">離線 ' + Math.floor(d.hours / 24) + ' 天' + (isLow(d) ? ' · ' + lowText(d) : '') + '</span>',
          sub: groupName(d) + ' · 建議先充電開機確認，仍沒回報再用 AC2 檢查或重設' });
      });
    ALL.filter(function (d) { return isLow(d) && d.tier !== 'long'; })
      .sort(function (a, b) { return (a.battery == null ? 999 : a.battery) - (b.battery == null ? 999 : b.battery) || b.hours - a.hours; })
      .forEach(function (d) {
        items.push({ cls: 'low', key: dkey(d), title: d.label + (d.name ? ' ' + d.name : '') + '　' + lowText(d) + (d.status === 'offline' ? '　· 沒回報' : ''), sub: groupName(d) + ' · 請先充電' });
      });
    Object.keys(M.perCart).forEach(function (L) {
      M.perCart[L].forEach(function (s) {
        if (s.devices.length > 1) items.push({ cls: 'dup', key: dkey(s.devices[0]), title: s.label + ' 有 ' + s.devices.length + ' 台使用同一個格號', sub: cartTitle(L) + ' · 請確認哪一台才屬於這格，或改名' });
      });
    });
    ALL.filter(function (d) { return d.tier === 'short'; })
      .sort(function (a, b) { return b.hours - a.hours; })
      .forEach(function (d) {
        items.push({ cls: 'short', key: dkey(d), title: d.label + (d.name ? ' ' + d.name : '') + '　' + ago(d.hours) + '才回報', sub: groupName(d) + ' · 超過 ' + th.offlineHours + ' 小時沒回報' });
      });
    if (M.unassigned.length) {
      items.push({ cls: 'info', key: '', go: 'unassigned', title: '有 ' + M.unassigned.length + ' 台還沒有分配到車格', sub: '在 Jamf 把裝置名稱改成「NSES-車號＋兩位格號」就會自動歸位' });
    }
    return items;
  }
  function groupName(d) {
    if (d.group === 'T') return '教師機';
    if (d.group === 'U') return '未分配';
    return cartTitle(d.group);
  }
  var dkeys = {};
  function dkey(d) { var k = d.group + '|' + d.label + '|' + (d.last ? d.last.getTime() : 0); dkeys[k] = d; return k; }

  /* ---------- 篩選（分段控制）---------- */
  function segmented(arr, key) {
    return '<div class="seg-wrap"><div class="seg" role="tablist">' + arr.map(function (a) {
      return '<button role="tab" class="' + (state[key] === a[0] ? 'on' : '') + '" data-filter="' + key + '" data-v="' + a[0] + '">' + esc(a[1]) + '</button>';
    }).join('') + '</div></div>';
  }
  function cartSeg() {
    return segmented([['all', '全部']].concat(Object.keys(CONFIG.carts).map(function (L) {
      var cls = CONFIG.carts[L]['class'];
      return [L, L + ' 車' + (cls ? '·' + cls : '')];
    }), [['T', '教師機'], ['U', '未分配']]), 'cart');
  }
  var STATUS_SEG = [['all', '全部'], ['ok', '正常'], ['offline', '沒回報'], ['long', '離線太久'], ['low', '低電量'], ['empty', '空格']];
  function searchBox() {
    return '<div class="search-wrap">' + icon('search') + '<input class="search" id="q" type="search" placeholder="搜尋格號或姓名，例如 A05、王○" value="' + esc(state.q) + '" autocomplete="off"></div>';
  }
  function filtersHtml() {
    var v = state.view;
    if (v === 'grid') {
      return searchBox() + '<div class="seg-label">車</div>' + cartSeg() + '<div class="seg-label">狀態</div>' + segmented(STATUS_SEG, 'status');
    }
    if (v === 'todo') {
      var c = counts(ALL);
      return segmented([['all', '全部'], ['low', '低電量 ' + c.low], ['ac2', 'AC2 重設 ' + c.long]], 'todo') +
        searchBox() + '<div class="seg-label">車</div>' + cartSeg();
    }
    if (v === 'more' && (state.more === 'teachers' || state.more === 'unassigned')) return searchBox();
    return '';
  }
  function matchQ(d) {
    if (!state.q) return true;
    var q = state.q.trim().toLowerCase();
    return d.label.toLowerCase().replace(/\s/g, '').indexOf(q.replace(/\s/g, '')) >= 0 || (d.name && d.name.indexOf(state.q.trim()) >= 0);
  }
  function matchStatus(d) {
    switch (state.status) {
      case 'all': return true;
      case 'ok': return d.tier === 'ok';
      case 'offline': return d.status === 'offline';
      case 'long': return d.tier === 'long';
      case 'low': return isLow(d);
      default: return false;
    }
  }
  function matchCart(d) { return state.cart === 'all' || d.group === state.cart; }

  /* ---------- 面板 ---------- */
  function panel() {
    switch (state.view) {
      case 'grid': return gridPanel();
      case 'todo': return todoPanel();
      case 'print': return printPanel();
      case 'more': return morePanel();
    }
    return '';
  }
  function viewTitle() {
    if (state.view === 'dash') return 'iPad 狀態儀表板';
    if (state.view === 'grid') return '車格';
    if (state.view === 'todo') return '待處理';
    if (state.view === 'print') return '巡車單';
    if (state.more === 'teachers') return '教師機';
    if (state.more === 'unassigned') return '未分配';
    if (state.more === 'history') return '歷史';
    return '更多';
  }

  function cellHtml(s, L) {
    if (!s.devices.length) {
      var dimE = (state.status !== 'all' && state.status !== 'empty') || state.q ? ' dim' : '';
      return '<div class="cell empty' + dimE + '"><span class="c-label">' + s.label + '</span><span class="c-name">空</span></div>';
    }
    if (s.devices.length > 1) {
      var inner = s.devices.map(function (d) {
        return '<button class="dupitem" data-detail="' + esc(dkey(d)) + '"><div class="c-name">' + esc(d.name || '—') + '</div><div class="c-time">' + ago(d.hours) + '</div>' + lowChip(d) + '</button>';
      }).join('');
      var dimD = !s.devices.some(function (d) { return matchStatus(d) && matchQ(d); }) ? ' dim' : '';
      return '<div class="cell dup' + dimD + '"><span class="c-label">' + s.label + ' 重複</span>' + inner + '</div>';
    }
    var d = s.devices[0];
    var dim = (matchStatus(d) && matchQ(d)) ? '' : ' dim';
    var batt = d.battery != null ? '<span class="c-batt">電量 ' + d.battery + '%</span>' : lowChip(d);
    return '<button class="cell ' + d.tier + (isLow(d) ? ' has-low' : '') + dim + '" data-detail="' + esc(dkey(d)) + '"><span class="c-label">' + d.label + '</span>' +
      '<span class="c-name">' + esc(d.name || '—') + '</span><span class="c-time">' + ago(d.hours) + '</span>' + batt + '</button>';
  }
  // 低電量小標籤（淡橘色）
  function lowChip(d) {
    return isLow(d) ? '<span class="low-chip">' + icon('battery') + (d.battery != null ? d.battery + '%' : '低於 ' + lowPct() + '%') + '</span>' : '';
  }

  function gradeTag(L) {
    var g = (CONFIG.carts[L] || {})['class'];
    return g ? '<span class="grade">' + esc(g) + '</span>' : '';
  }

  function gridPanel() {
    var order = Object.keys(CONFIG.carts);
    var show = order.filter(function (L) { return state.cart === 'all' || state.cart === L; });
    var matched = ALL.filter(function (d) { return d.kind === 'cart' && matchCart(d) && matchStatus(d) && matchQ(d); }).length;
    var anyFilter = state.cart !== 'all' || state.status !== 'all' || state.q;
    var th = CONFIG.thresholds;
    var out = '<div class="legend"><span><i style="--c:var(--sys-green)"></i>正常</span><span><i style="--c:var(--sys-yellow)"></i>沒回報 1–' + th.acResetDays + ' 天</span>' +
      '<span><i style="--c:var(--sys-red)"></i>離線超過 ' + th.acResetDays + ' 天</span><span><i style="--c:var(--sys-orange)"></i>電量低於 ' + lowPct() + '%</span><span><i class="o"></i>空格</span><span><i style="--c:var(--dup-bg);box-shadow:0 0 0 1.5px var(--sys-red) inset"></i>格號重複</span></div>';
    if (anyFilter) out += '<div class="result-line">符合條件的車上 iPad：' + matched + ' 台（沒符合的格子會變淡）</div>';
    if (state.cart === 'T' || state.cart === 'U') {
      out += '<div class="empty-state"><b>' + (state.cart === 'T' ? '教師機' : '未分配') + '不在車格裡</b>請到「更多」分頁查看。</div>';
      return out;
    }
    show.forEach(function (L) {
      var slots = M.perCart[L];
      var cc = counts(ALL.filter(function (d) { return d.group === L; }));
      var empty = slots.filter(function (s) { return !s.devices.length; }).length;
      var dups = slots.filter(function (s) { return s.devices.length > 1; });
      var sum = cc.total + ' 台 · 正常 ' + cc.ok + (cc.short ? ' · 沒回報 ' + cc.short : '') + (cc.long ? ' · 離線太久 ' + cc.long : '') + (cc.low ? ' · 低電量 ' + cc.low : '') + ' · 空 ' + empty + ' 格';
      var layers = CONFIG.layers.map(function (ly) {
        var cells = slots.filter(function (s) { return s.slot >= ly.from && s.slot <= ly.to; }).map(function (s) { return cellHtml(s, L); }).join('');
        return '<div class="layer-label">' + esc(ly.name) + '　' + pad(ly.from) + '–' + pad(ly.to) + '</div><div class="layer-grid">' + cells + '</div>';
      }).join('');
      out += '<section class="cart-card" id="cart-' + L + '"><div class="cart-head"><div class="badge-letter" style="background:' + cartColor(L) + '">' + L + '</div>' +
        '<div><div class="c-title">' + esc(cartShort(L)) + gradeTag(L) + '</div><div class="c-sub">' + esc(sum) + '</div></div>' +
        '<div class="push"><button class="link-btn" data-print="' + L + '">' + icon('printer') + '列印巡車單</button></div></div>' +
        (dups.length ? '<div class="note-dup">' + dups.map(function (s) { return s.label; }).join('、') + ' 有兩台使用同一個格號，請確認哪一台才屬於這格。</div>' : '') +
        layers + '</section>';
    });
    return out;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function rowHtml(d, rightHtml) {
    return '<button class="lrow" data-detail="' + esc(dkey(d)) + '"><span class="badge ' + d.tier + '">' + esc(d.label) + '</span>' +
      '<span class="lr-main"><div class="lr-title">' + esc(d.name || groupName(d)) + '</div><div class="lr-sub"><span class="nw">' + esc(groupName(d)) + '</span> · <span class="nw">' + esc(d.model) + '</span></div></span>' +
      '<span class="lr-right nowrap">' + rightHtml + '</span><span class="chev"></span></button>';
  }

  function todoPanel() {
    var out = '';
    if (state.todo === 'all' || state.todo === 'low') out += lowPanel();
    if (state.todo === 'all' || state.todo === 'ac2') out += ac2Panel();
    return out;
  }

  function lowPanel() {
    var th = CONFIG.thresholds;
    var known = batteryKnown();
    var list = ALL.filter(function (d) { return isLow(d) && matchCart(d) && matchQ(d); })
      .sort(function (a, b) { return (a.battery == null ? 999 : a.battery) - (b.battery == null ? 999 : b.battery) || b.hours - a.hours; });
    var offN = list.filter(function (d) { return d.status === 'offline'; }).length;
    var out = '<section class="block"><div class="sec-head"><h2>低電量清單</h2><span class="r">電量低於 ' + lowPct() + '%' + (list.length ? ' · ' + list.length + ' 台' : '') + '</span></div>';
    if (!known) {
      out += '<div class="empty-state"><b>電量資料還沒接上</b>目前 Jamf 匯出的清單沒有電量資訊，所以暫時無法列出低電量的 iPad。</div>';
    } else if (!list.length) {
      out += '<div class="list"><div class="empty-ok">沒有電量低於 ' + lowPct() + '% 的 iPad</div></div>';
    } else {
      out += '<div class="list">' + list.map(function (d) {
        var right = '<span class="badge low">' + esc(d.battery != null ? d.battery + '%' : '低於 ' + lowPct() + '%') + '</span>' +
          (d.status === 'offline' ? '<br><span class="badge ' + d.tier + ' small-badge">' + (d.tier === 'long' ? '離線太久' : '沒回報') + '</span>' : '') +
          '<br><span class="small muted">' + esc(ago(d.hours)) + '</span>';
        return rowHtml(d, right);
      }).join('') + '</div>';
    }
    if (known && DATA.batterySource === 'group') {
      out += '<p class="group-footer">依 Jamf 智慧群組「' + esc(CONFIG.lowBatteryGroup || '') + '」判斷，Jamf 只告訴我們低於 ' + lowPct() + '%，沒有實際百分比。' +
        (offN ? '其中 ' + offN + ' 台同時沒回報，以沒回報的顏色顯示，並加上低電量標籤。' : '') + '</p>';
    }
    return out + '</section>';
  }

  function ac2Panel() {
    var th = CONFIG.thresholds;
    var all = ALL.filter(function (d) { return d.tier === 'long'; });
    var list = all.filter(function (d) { return matchCart(d) && matchQ(d); }).sort(function (a, b) { return b.hours - a.hours; });
    var out = '<section class="block"><div class="sec-head"><h2>AC2 重設清單</h2><span class="r">離線超過 ' + th.acResetDays + ' 天 · ' + all.length + ' 台</span></div>';
    if (!list.length) out += '<div class="list"><div class="empty-ok">沒有離線超過 ' + th.acResetDays + ' 天的 iPad</div></div>';
    else out += '<div class="list">' + list.map(function (d) { return rowHtml(d, '<b>' + Math.floor(d.hours / 24) + ' 天</b><br><span class="small">' + esc(exact(d.last)) + '</span>'); }).join('') + '</div>' +
      '<div style="text-align:center;margin-top:8px"><button class="link-btn" data-print="ac2">' + icon('printer') + '列印這份清單</button></div>';
    out += '<p class="group-footer">離線太久的 iPad 通常是沒電、關機、收在別處，或和 Jamf 失聯了。可以先充電開機確認；還是沒回報的，再用 Apple Configurator 2（AC2）檢查或重設。</p>';
    return out + '</section>';
  }

  function personPanel(title, list, grp) {
    var shown = list.filter(function (d) { return matchQ(d); });
    var c = counts(list);
    var out = '<section class="block"><div class="sec-head"><h2>' + title + '</h2><span class="r">' + list.length + ' 台 · 正常 ' + c.ok + (c.offline ? ' · 沒回報 ' + c.offline : '') + '</span></div>';
    if (!shown.length) out += '<div class="empty-state">沒有符合的裝置</div>';
    else out += '<div class="list">' + shown.map(function (d) {
      return '<button class="lrow" data-detail="' + esc(dkey(d)) + '"><span class="badge ' + d.tier + '">' + esc(d.label) + '</span>' +
        '<span class="lr-main"><div class="lr-title">' + esc(d.name || d.model) + '</div><div class="lr-sub">' + esc(ago(d.hours)) + (d.name ? ' · ' + esc(d.model) : '') + '</div></span>' +
        (isLow(d) ? '<span class="badge low">低電量</span>' : '') + '<span class="chev"></span></button>';
    }).join('') + '</div>';
    if (grp === 'T') out += '<p class="group-footer">教師機不佔學生車格。姓名只顯示頭尾，中間以 ○ 遮蔽。</p>';
    if (grp === 'U') out += '<p class="group-footer">這些 iPad 在 Jamf 裡還叫「iPad」（沒有車號與格號），所以還不能放進車格。在 Jamf 改名為「NSES-車號＋兩位格號」（例如 NSES-B06）後，下次更新就會自動歸位。</p>';
    return out + '</section>';
  }

  function printPanel() {
    var li = function (attr, lead, title, sub) {
      return '<button class="lrow icon-inset" ' + attr + '>' + lead + '<span class="lr-main"><div class="lr-title">' + title + '</div>' + (sub ? '<div class="lr-sub">' + sub + '</div>' : '') + '</span>' +
        '<span style="color:var(--sys-blue);display:flex">' + icon('printer') + '</span></button>';
    };
    var out = '<section class="block"><div class="group-label">每台車一張</div><div class="list">' + Object.keys(CONFIG.carts).map(function (L) {
      var cc = counts(ALL.filter(function (d) { return d.group === L; }));
      return li('data-print="' + L + '"', '<span class="cart-dot" style="background:' + cartColor(L) + '">' + L + '</span>', esc(cartTitle(L)) + ' 巡車單', cc.total + ' 台');
    }).join('') + '</div></section>' +
      '<section class="block"><div class="list">' +
      li('data-print="ac2"', '<span class="lead-icon" style="background:var(--sys-orange)">' + icon('doc') + '</span>', 'AC2 重設清單', '離線超過 ' + CONFIG.thresholds.acResetDays + ' 天') +
      '<button class="lrow icon-inset" data-print="all"><span class="lead-icon" style="background:var(--sys-blue)">' + icon('printer') + '</span><span class="lr-main"><div class="lr-title" style="color:var(--sys-blue);font-weight:600">列印全部（含 AC2 清單）</div></span><span class="chev"></span></button>' +
      '</div><p class="group-footer">每台車一張 A4，列出 20 個格子的標籤、姓名（已遮蔽）、最後回報與狀態，並有「在車上／已充電／備註」讓巡檢時手寫勾選。列印內容是按下按鈕當下的資料。</p></section>';
    return out;
  }

  function moreMenu() {
    var c = counts(ALL);
    var item = function (attr, color, ic, title, sub, right) {
      return '<button class="lrow icon-inset" ' + attr + '><span class="lead-icon" style="background:' + color + '">' + icon(ic) + '</span>' +
        '<span class="lr-main"><div class="lr-title">' + title + '</div>' + (sub ? '<div class="lr-sub">' + sub + '</div>' : '') + '</span>' +
        (right ? '<span class="lr-right">' + right + '</span>' : '') + '<span class="chev"></span></button>';
    };
    var out = '<section class="block"><div class="list">' +
      item('data-more="teachers"', 'var(--sys-blue)', 'person', '教師機', '', M.teachers.length + ' 台') +
      item('data-more="unassigned"', 'var(--sys-gray)', 'tray', '未分配', '還沒歸到車格', M.unassigned.length + ' 台') +
      item('data-more="history"', 'var(--sys-purple)', 'chart', '歷史', '每天的台數紀錄', '') +
      '</div></section>';
    if (CONFIG.privateUrl) {
      out += '<section class="block"><div class="list"><a class="lrow icon-inset" href="' + esc(CONFIG.privateUrl) + '" target="_blank" rel="noopener">' +
        '<span class="lead-icon" style="background:var(--sys-green)">' + icon('lock') + '</span><span class="lr-main"><div class="lr-title">保管老師與地點</div><div class="lr-sub">需用學校 Google 帳號登入</div></span><span class="chev"></span></a></div></section>';
    }
    var th = CONFIG.thresholds;
    out += '<section class="block"><div class="group-label">狀態規則</div><div class="list">' +
      '<div class="lrow"><span class="badge ok">正常</span><span class="lr-main"><div class="lr-title">' + th.offlineHours + ' 小時內有回報</div></span></div>' +
      '<div class="lrow"><span class="badge short">沒回報</span><span class="lr-main"><div class="lr-title">超過 ' + th.offlineHours + ' 小時沒回報</div></span></div>' +
      '<div class="lrow"><span class="badge long">離線太久</span><span class="lr-main"><div class="lr-title">離線超過 ' + th.acResetDays + ' 天，列入 AC2 重設清單</div></span></div>' +
      '<div class="lrow"><span class="badge low">低電量</span><span class="lr-main"><div class="lr-title">電量低於 ' + lowPct() + '%' +
        (CONFIG.lowBatteryGroup ? '（Jamf 群組「' + esc(CONFIG.lowBatteryGroup) + '」）' : '') + '</div></span></div>' +
      '<div class="lrow"><span class="badge" style="background:var(--fill-3)">要處理</span><span class="lr-main"><div class="lr-title">低電量 ＋ 離線太久</div></span></div>' +
      '</div></section>';
    out += '<section class="block"><div class="group-label">充電車與年級</div><div class="list">' + Object.keys(CONFIG.carts).map(function (L) {
      return '<button class="lrow icon-inset" data-cart="' + L + '"><span class="cart-dot" style="background:' + cartColor(L) + '">' + L + '</span>' +
        '<span class="lr-main"><div class="lr-title">' + esc(cartShort(L)) + '</div></span><span class="lr-right">' + esc(CONFIG.carts[L]['class'] || '—') + '</span><span class="chev"></span></button>';
    }).join('') + '</div></section>';
    out += '<p class="footer-note">資料來源：Jamf School 裝置清單（唯讀），每次更新後自動換新。<br>姓名只顯示頭尾，中間以 ○ 遮蔽；公開網站不含序號與擁有者資料。</p>';
    return out;
  }

  function historyPanel() {
    var h = HISTORY.slice(-30);
    var out = '<section class="block"><div class="sec-head"><h2>歷史</h2><span class="r">每天最後一次更新</span></div>';
    if (h.length < 2) {
      out += '<div class="empty-state"><b>歷史資料累積中</b>每次更新資料都會記錄當天的狀況，過幾天就能在這裡看到「沒回報」台數的變化。</div>';
    } else {
      var max = Math.max.apply(null, h.map(function (x) { return x.total; }).concat([1]));
      out += '<div class="list"><div class="small muted" style="padding:12px 16px 0">每一條代表一天：綠＝正常、橘＝低電量、黃＝沒回報</div><div class="hist-bars">' + h.map(function (x) {
        var f = function (n) { return (n / max * 100) + '%'; };
        return '<div class="b" title="' + esc(x.date) + '"><i style="height:' + f(x.ok) + ';background:var(--sys-green)"></i><i style="height:' + f(x.low) + ';background:var(--sys-orange)"></i><i style="height:' + f(x.offline) + ';background:var(--sys-yellow)"></i></div>';
      }).join('') + '</div></div>';
    }
    out += '<div class="list" style="margin-top:14px">' + HISTORY.slice(-14).reverse().map(function (x) {
      return '<div class="lrow"><span class="lr-main"><div class="lr-title">' + esc(x.date) + '</div><div class="lr-sub">共 ' + x.total + ' 台</div></span>' +
        '<span class="badge ok">正常 ' + x.ok + '</span><span class="badge low">低電量 ' + x.low + '</span><span class="badge short">沒回報 ' + x.offline + '</span></div>';
    }).join('') + '</div>';
    return out + '</section>';
  }

  function morePanel() {
    var back = state.more !== 'menu' ? '<div style="margin:-6px 0 8px"><button class="link-btn" data-more="menu">‹ 更多</button></div>' : '';
    if (state.more === 'teachers') return back + personPanel('教師機', M.teachers, 'T');
    if (state.more === 'unassigned') return back + personPanel('未分配', M.unassigned, 'U');
    if (state.more === 'history') return back + historyPanel();
    return moreMenu();
  }

  /* ---------- 巡車單（列印用，平常隱藏）---------- */
  function sheetsHtml() {
    var now = exact(NOW);
    var upd = exact(new Date(DATA.generatedAt));
    var stText = function (d) {
      var t = d.tier === 'ok' ? '正常' : d.tier === 'low' ? '低電量' : d.tier === 'short' ? '沒回報' : '離線太久';
      return t + (isLow(d) && d.tier !== 'low' ? '、低電量' : '');
    };
    var battText = function (d) {
      if (d.battery != null) return d.battery + '%';
      if (isLow(d)) return '低於 ' + lowPct() + '%';
      return batteryKnown() ? '—' : '未知';
    };
    var head = function (title, sub) {
      return '<h1>' + esc(title) + '</h1><div class="meta"><span>' + esc(CONFIG.schoolName) + ' · ' + esc(sub) + '</span><span>資料更新：' + esc(upd) + '</span></div>' +
        '<div class="fill"><span>巡檢日期：</span><span>巡檢人：</span><span>簽名：</span></div>';
    };
    var carts = Object.keys(CONFIG.carts).map(function (L) {
      var rows = '';
      CONFIG.layers.forEach(function (ly) {
        rows += '<tr class="layer-row"><td colspan="8">' + esc(ly.name) + '　' + pad(ly.from) + '–' + pad(ly.to) + '</td></tr>';
        M.perCart[L].filter(function (s) { return s.slot >= ly.from && s.slot <= ly.to; }).forEach(function (s) {
          if (!s.devices.length) rows += '<tr><td><b>' + s.label + '</b></td><td colspan="2" style="color:#777">空</td><td></td><td></td><td class="chk">☐</td><td class="chk">☐</td><td></td></tr>';
          s.devices.forEach(function (d) {
            rows += '<tr><td><b>' + s.label + '</b>' + (s.devices.length > 1 ? ' ⚠' : '') + '</td><td>' + esc(d.name || '—') + '</td><td class="' + (d.tier === 'long' ? 'st-long' : '') + '">' + stText(d) + '</td><td>' + esc(exact(d.last)) + '</td><td>' + battText(d) + '</td><td class="chk">☐</td><td class="chk">☐</td><td></td></tr>';
          });
        });
      });
      return '<section class="sheet" data-sheet="' + L + '">' + head(cartTitle(L) + ' 巡車單', '共 ' + CONFIG.slotsPerCart + ' 格') +
        '<table><tr><th>格</th><th>姓名</th><th>狀態</th><th>最後回報</th><th>電量</th><th>在車上</th><th>已充電</th><th>備註</th></tr>' + rows + '</table>' +
        '<div class="foot">列印時間：' + esc(now) + '。⚠ 表示同一格號有兩台。</div></section>';
    }).join('');
    var ac2 = ALL.filter(function (d) { return d.tier === 'long'; }).sort(function (a, b) { return b.hours - a.hours; });
    var ac2Rows = ac2.map(function (d) {
      return '<tr><td><b>' + esc(d.label) + '</b></td><td>' + esc(groupName(d)) + '</td><td>' + esc(d.name || '') + '</td><td>' + esc(exact(d.last)) + '</td><td>' + Math.floor(d.hours / 24) + ' 天</td><td class="chk">☐</td><td></td></tr>';
    }).join('') || '<tr><td colspan="7">沒有離線超過 ' + CONFIG.thresholds.acResetDays + ' 天的 iPad</td></tr>';
    var ac2Sheet = '<section class="sheet" data-sheet="ac2">' + head('AC2 重設清單', '離線超過 ' + CONFIG.thresholds.acResetDays + ' 天，共 ' + ac2.length + ' 台') +
      '<table><tr><th>標籤</th><th>所屬</th><th>姓名</th><th>最後回報</th><th>離線</th><th>已處理</th><th>備註</th></tr>' + ac2Rows + '</table><div class="foot">列印時間：' + esc(now) + '</div></section>';
    return '<div class="sheets">' + carts + ac2Sheet + '</div>';
  }

  function doPrint(which) {
    var all = document.querySelectorAll('.sheet');
    Array.prototype.forEach.call(all, function (s) {
      var on = which === 'all' ? true : s.getAttribute('data-sheet') === which;
      s.classList.toggle('print-me', on);
    });
    window.print();
    setTimeout(function () { Array.prototype.forEach.call(all, function (s) { s.classList.remove('print-me'); }); }, 500);
  }
  window.addEventListener('beforeprint', function () {
    var any = document.querySelector('.sheet.print-me');
    if (!any) Array.prototype.forEach.call(document.querySelectorAll('.sheet'), function (s) { s.classList.add('print-me'); });
  });
  window.addEventListener('afterprint', function () {
    Array.prototype.forEach.call(document.querySelectorAll('.sheet'), function (s) { s.classList.remove('print-me'); });
  });

  /* ---------- 詳細（底部彈出卡片）---------- */
  function showDetail(key) {
    var d = dkeys[key]; if (!d) return;
    var th = CONFIG.thresholds;
    var label = { ok: '正常', short: '沒回報', low: '低電量', long: '離線太久' }[d.tier];
    var tip = d.tier === 'long' ? '<div class="tip long">已經離線 ' + Math.floor(d.hours / 24) + ' 天，建議先充電開機確認；仍沒回報再用 AC2 檢查或重設。</div>'
      : d.tier === 'short' ? '<div class="tip short">超過 ' + th.offlineHours + ' 小時沒回報，可能沒電或沒連上 Wi-Fi。</div>' : '';
    var kv = function (k, v) { return '<div class="lrow"><span class="lr-main"><div class="lr-title">' + k + '</div></span><span class="lr-right" style="color:var(--label)">' + v + '</span></div>'; };
    $('detail').innerHTML = '<div class="sheet-grabber"></div><div class="sheet-top"><button class="sheet-close" id="dlg-close" aria-label="關閉">' + icon('close') + '</button></div>' +
      '<div class="sheet-body"><div class="sheet-head"><div class="sh-label">' + esc(d.label) + '</div>' +
      (d.name ? '<h2>' + esc(d.name) + '</h2>' : '') +
      '<div class="sh-status"><span class="badge ' + d.tier + '">' + label + '</span>' +
      (isLow(d) && d.tier !== 'low' ? ' <span class="badge low">低電量</span>' : '') + '</div></div>' +
      '<div class="kv">' + kv('所屬', esc(groupName(d))) + kv('最後回報', esc(exact(d.last))) + kv('距今', esc(ago(d.hours))) +
      kv('電量', d.battery != null ? d.battery + '%' : isLow(d) ? '低於 ' + lowPct() + '%' : batteryKnown() ? '未列入低電量群組' : '未知') + kv('機型', esc(d.model)) + '</div>' + tip + '</div>';
    var dlg = $('detail');
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }

  /* ---------- 底部分頁列 ---------- */
  function tabbarHtml() {
    var c = counts(ALL);
    var items = [['dash', '儀表板', 'gauge'], ['grid', '車格', 'grid'], ['todo', '待處理', 'alert'], ['print', '巡車單', 'doc'], ['more', '更多', 'more']];
    return '<div class="tb-inner">' + items.map(function (t) {
      var badge = (t[0] === 'todo' && c.todo > 0) ? '<span class="tb-badge">' + c.todo + '</span>' : '';
      return '<button class="' + (state.view === t[0] ? 'on' : '') + '" data-view="' + t[0] + '" aria-current="' + (state.view === t[0] ? 'page' : 'false') + '">' +
        icon(t[2]) + '<span>' + t[1] + '</span>' + badge + '</button>';
    }).join('') + '</div>';
  }

  /* ---------- 繪製 ---------- */
  function render() {
    M = build();
    dkeys = {};
    var title = viewTitle();
    var body;
    if (state.view === 'dash') body = dashboard();
    else body = largeTitle(title, updatedSub()) + filtersHtml() + panel();
    $('app').innerHTML = '<div id="content">' + body + '</div>' + sheetsHtml();
    $('tabbar').innerHTML = tabbarHtml();
    $('nb-title').textContent = title;
    var q = $('q'); if (q) q.addEventListener('input', onQ);
    onScroll();
  }
  function onQ(e) {
    state.q = e.target.value;
    dkeys = {};
    // 只換內容區，保留搜尋框焦點
    var c = $('content');
    var body;
    if (state.view === 'dash') body = dashboard();
    else body = largeTitle(viewTitle(), updatedSub()) + filtersHtml() + panel();
    c.innerHTML = body;
    var q = $('q');
    if (q) { q.value = state.q; q.focus(); try { q.setSelectionRange(q.value.length, q.value.length); } catch (x) {} q.addEventListener('input', onQ); }
  }

  function onScroll() {
    var nb = $('navbar');
    if (!nb) return;
    nb.classList.toggle('scrolled', window.scrollY > 24);
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------- 事件 ---------- */
  document.addEventListener('click', function (e) {
    var dlg = $('detail');
    if (e.target === dlg) { dlg.close(); return; } // 點背景關閉
    var t = e.target.closest('[data-view],[data-more],[data-filter],[data-detail],[data-cart],[data-go],[data-print],[data-toggle-actions],#refresh,#dlg-close');
    if (!t) return;
    if (t.id === 'dlg-close') { dlg.close(); return; }
    if (t.id === 'refresh') { t.classList.add('spin'); load(true).then(function () { t.classList.remove('spin'); }); return; }
    if (t.hasAttribute('data-toggle-actions')) { state.showAllActions = !state.showAllActions; fullRender(); return; }
    if (t.hasAttribute('data-print')) { doPrint(t.getAttribute('data-print')); return; }
    if (t.hasAttribute('data-detail') && t.getAttribute('data-detail')) { showDetail(t.getAttribute('data-detail')); return; }
    if (t.hasAttribute('data-cart')) {
      var g = t.getAttribute('data-cart');
      state.cart = g; state.status = 'all'; state.q = '';
      if (g === 'T') { state.view = 'more'; state.more = 'teachers'; }
      else if (g === 'U') { state.view = 'more'; state.more = 'unassigned'; }
      else { state.view = 'grid'; }
      fullRender(true); return;
    }
    if (t.hasAttribute('data-go')) {
      var go = t.getAttribute('data-go');
      var m = HASH_MAP[go] || ['dash', ''];
      state.view = m[0];
      if (m[0] === 'todo') state.todo = m[1] || 'all';
      if (m[0] === 'more') state.more = m[1] || 'menu';
      if (go === 'grid') state.status = 'all';
      fullRender(true); return;
    }
    if (t.hasAttribute('data-view')) {
      var v = t.getAttribute('data-view');
      if (v === state.view) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      state.view = v;
      state.q = '';
      fullRender(true); return;
    }
    if (t.hasAttribute('data-more')) { state.view = 'more'; state.more = t.getAttribute('data-more'); state.q = ''; fullRender(true); return; }
    if (t.hasAttribute('data-filter')) { state[t.getAttribute('data-filter')] = t.getAttribute('data-v'); fullRender(); return; }
  });
  window.addEventListener('hashchange', function () { applyHash(); fullRender(true); });

  function fullRender(scroll) {
    var y = window.scrollY;
    render();
    if (scroll) window.scrollTo({ top: 0 });
    else window.scrollTo(0, y);
    try { history.replaceState(null, '', '#' + currentHash()); } catch (e) {}
  }

  /* ---------- 載入 ---------- */
  function getJson(url, optional) {
    return fetch(url + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.json();
    }).catch(function (err) { if (optional) return null; throw err; });
  }
  var firstLoad = true;
  function load(manual) {
    return Promise.all([getJson('config.json'), getJson('data.json'), getJson('history.json', true)]).then(function (r) {
      CONFIG = r[0]; DATA = r[1]; HISTORY = r[2] || [];
      if (firstLoad) { applyHash(); firstLoad = false; }
      var y = window.scrollY;
      render();
      window.scrollTo(0, y);
    }).catch(function (err) {
      $('app').innerHTML = '<div class="empty-state" style="margin-top:20px"><b>資料載入失敗</b>請稍後按右上角重新整理再試一次。（' + esc(err.message) + '）</div>';
    });
  }
  load();
  setInterval(function () { if (document.activeElement && document.activeElement.id === 'q') return; load(true); }, 5 * 60 * 1000);
  setInterval(function () {
    if (document.activeElement && document.activeElement.id === 'q') return;
    if ($('detail').open) return;
    var y = window.scrollY; render(); window.scrollTo(0, y);
  }, 60 * 1000);
})();
