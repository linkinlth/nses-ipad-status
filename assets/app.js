/* 南興國小 iPad 狀態儀表板 — 純前端，讀 config.json / data.json / history.json */
(function () {
  'use strict';
  var TZ = 'Asia/Taipei';
  var CART_COLORS = {
    A: ['#007aff', '#e8f1ff'], B: ['#34c759', '#e6f8ec'], C: ['#af52de', '#f4e9fb'],
    D: ['#ff9500', '#fff3e0'], E: ['#ff2d55', '#ffe8ee'], F: ['#5856d6', '#ecebff']
  };
  var CONFIG = null, DATA = null, HISTORY = [], NOW = new Date(), ALL = [];
  var state = { tab: 'grid', cart: 'all', status: 'all', q: '', showAllActions: false };
  var TABS = [
    ['grid', '車格'], ['low', '低電量'], ['ac2', 'AC2 重設'], ['teachers', '教師機'],
    ['unassigned', '未分配'], ['print', '巡車單'], ['history', '歷史']
  ];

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
    } else if (d.battery != null && d.battery < th.lowBattery) {
      status = 'low'; tier = 'low';
    } else { status = 'ok'; tier = 'ok'; }
    var o = {
      kind: base.kind, group: base.group, slot: base.slot || 0, label: base.label,
      name: d.name || '', last: last, hours: hours, battery: d.battery == null ? null : d.battery,
      model: d.model || '', status: status, tier: tier, dup: !!base.dup
    };
    return o;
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
    var c = { total: list.length, ok: 0, short: 0, low: 0, long: 0, offline: 0 };
    list.forEach(function (d) {
      if (d.tier === 'ok') c.ok++;
      else if (d.tier === 'low') c.low++;
      else if (d.tier === 'short') { c.short++; c.offline++; }
      else if (d.tier === 'long') { c.long++; c.offline++; }
    });
    c.todo = c.low + c.long;
    return c;
  }

  var M; // 目前整理過的資料

  /* ---------- 儀表板 ---------- */
  function dashboard() {
    var c = counts(ALL);
    var ageMs = NOW - new Date(DATA.generatedAt);
    var staleH = CONFIG.thresholds.staleDataHours;
    var banner = '';
    if (ageMs > staleH * 36e5) {
      banner = '<div class="banner bad"><b>資料已經 ' + esc(agoLong(ageMs).replace('前', '')) + '沒有更新。</b>下面的「沒回報」是依現在時間重新計算的，但回報時間本身可能已經過時，請先確認更新流程有沒有在跑。</div>';
    }
    var batteryKnown = ALL.filter(function (d) { return d.battery != null; }).length;
    var battBanner = batteryKnown === 0
      ? '<div class="banner info">目前資料裡還沒有電量，所以「低電量」暫時都是 0；等電量資料接上後會自動顯示。</div>' : '';

    function kpi(cls, label, num, sub, target) {
      return '<button class="kpi ' + cls + (num === 0 ? ' zero' : '') + '" data-go="' + target + '">' +
        '<div class="k-label">' + label + '</div><div class="k-num">' + num + '<small>台</small></div>' +
        '<div class="k-sub">' + sub + '</div></button>';
    }
    var pct = function (n) { return c.total ? (n / c.total * 100) : 0; };
    var totalCard = '<div class="kpi total"><div><div class="k-label">全校 iPad</div>' +
      '<div class="k-num">' + c.total + '<small>台</small></div></div>' +
      '<div style="flex:1;display:flex;justify-content:flex-end"><div class="stackbar" title="綠 正常／黃 沒回報／橘 低電量／紅 離線超過 ' + CONFIG.thresholds.acResetDays + ' 天">' +
      '<i class="seg-ok" style="width:' + pct(c.ok) + '%"></i><i class="seg-short" style="width:' + pct(c.short) + '%"></i>' +
      '<i class="seg-low" style="width:' + pct(c.low) + '%"></i><i class="seg-long" style="width:' + pct(c.long) + '%"></i></div></div></div>';

    var kpis = '<div class="kpis">' + totalCard +
      kpi('bad', '要處理', c.todo, '低電量 + 離線超過 ' + CONFIG.thresholds.acResetDays + ' 天', 'ac2') +
      kpi('warn', '沒回報', c.offline, '超過 ' + CONFIG.thresholds.offlineHours + ' 小時沒連線', 'ac2') +
      kpi('low', '低電量', c.low, '低於 ' + CONFIG.thresholds.lowBattery + '%', 'low') +
      kpi('ok', '正常', c.ok, '一天內有回報', 'grid') + '</div>';

    // 各車健康度
    var tiles = Object.keys(CONFIG.carts).map(function (L) {
      var devs = ALL.filter(function (d) { return d.group === L; });
      var cc = counts(devs);
      var dots = M.perCart[L].map(function (s) {
        if (!s.devices.length) return '<i class="dot empty"></i>';
        var worst = s.devices.slice().sort(function (a, b) { return rank(b) - rank(a); })[0];
        return '<i class="dot ' + worst.tier + (s.devices.length > 1 ? ' dup' : '') + '"></i>';
      }).join('');
      var empty = CONFIG.slotsPerCart - M.perCart[L].filter(function (s) { return s.devices.length; }).length;
      return htile(L, cartShort(L), CONFIG.carts[L]['class'], cc, '<div class="dots">' + dots + '</div>',
        cc.total + ' 台 · 空 ' + empty + ' 格');
    });
    tiles.push(htile('T', '教師機', '', counts(M.teachers),
      '<div class="dots">' + M.teachers.map(function (d) { return '<i class="dot ' + d.tier + '"></i>'; }).join('') + '</div>',
      M.teachers.length + ' 台'));
    tiles.push(htile('U', '未分配', '', counts(M.unassigned),
      '<div class="dots">' + M.unassigned.map(function (d) { return '<i class="dot ' + d.tier + '"></i>'; }).join('') + '</div>',
      M.unassigned.length + ' 台 · 還沒歸到車格'));

    var health = '<div class="card"><div class="section-title"><h2>各車狀況</h2><span class="small">點一下看那台車</span></div>' +
      '<div class="health">' + tiles.join('') + '</div></div>';

    // 立刻要處理
    var acts = actionItems();
    var shown = state.showAllActions ? acts : acts.slice(0, 6);
    var actHtml = acts.length
      ? '<ul class="actions">' + shown.map(function (a) {
        return '<li><button class="act ' + a.cls + '" data-detail="' + esc(a.key) + '"' + (a.go ? ' data-go="' + a.go + '"' : '') + '>' +
          '<span class="a-dot"></span><span class="a-main"><div class="a-title">' + esc(a.title) + '</div><div class="a-sub">' + esc(a.sub) + '</div></span><span class="a-chev">›</span></button></li>';
      }).join('') + '</ul>' +
      (acts.length > 6 ? '<button class="btn" style="margin-top:8px;width:100%" data-toggle-actions="1">' + (state.showAllActions ? '收合' : '看全部 ' + acts.length + ' 項') + '</button>' : '')
      : '<div class="empty-ok">目前沒有需要處理的事項</div>';
    var action = '<div class="card"><div class="section-title"><h2>立刻要處理</h2><span class="small">依緊急程度排序</span></div>' + actHtml + '</div>';

    var priv = CONFIG.privateUrl
      ? '<a class="btn" href="' + esc(CONFIG.privateUrl) + '" target="_blank" rel="noopener">保管老師與地點</a>' : '';

    return '<header class="top"><div><div class="kicker">' + esc(CONFIG.schoolName) + '</div><h1>iPad 狀態儀表板</h1>' +
      '<div class="updated">資料更新：' + esc(exact(new Date(DATA.generatedAt))) + '（' + esc(agoLong(ageMs)) + '）</div></div>' +
      '<div class="top-actions">' + priv + '<button class="btn primary" id="refresh">重新整理</button></div></header>' +
      banner + battBanner + kpis +
      '<div class="dash-grid">' + health + action + '</div>';
  }
  function rank(d) { return { ok: 0, short: 1, low: 2, long: 3 }[d.tier] || 0; }
  function htile(key, name, cls, cc, dots, line) {
    var sc = 's-ok', badge = '全部正常';
    if (cc.todo > 0) { sc = 's-bad'; badge = cc.todo + ' 台要處理'; }
    else if (cc.short > 0) { sc = 's-warn'; badge = cc.short + ' 台沒回報'; }
    if (cc.total === 0) { sc = ''; badge = '沒有裝置'; }
    return '<button class="htile ' + sc + '" data-cart="' + key + '"><div class="h-head"><span class="h-name">' + esc(name) +
      (cls ? ' <span class="h-class">' + esc(cls) + '</span>' : '') + '</span><span class="h-badge">' + badge + '</span></div>' +
      dots + '<div class="h-nums">' + esc(line) + '</div></button>';
  }

  function actionItems() {
    var th = CONFIG.thresholds, items = [];
    ALL.filter(function (d) { return d.tier === 'low'; })
      .sort(function (a, b) { return a.battery - b.battery; })
      .forEach(function (d) {
        items.push({ cls: 'a-low', key: dkey(d), title: d.label + (d.name ? ' ' + d.name : '') + '　電量 ' + d.battery + '%', sub: groupName(d) + ' · 請先充電' });
      });
    ALL.filter(function (d) { return d.tier === 'long'; })
      .sort(function (a, b) { return b.hours - a.hours; })
      .forEach(function (d) {
        items.push({ cls: 'a-long', key: dkey(d), title: d.label + (d.name ? ' ' + d.name : '') + '　離線 ' + Math.floor(d.hours / 24) + ' 天', sub: groupName(d) + ' · 建議 AC2 檢查或重設' });
      });
    Object.keys(M.perCart).forEach(function (L) {
      M.perCart[L].forEach(function (s) {
        if (s.devices.length > 1) items.push({ cls: 'a-dup', key: dkey(s.devices[0]), title: s.label + ' 有 ' + s.devices.length + ' 台使用同一個格號', sub: cartTitle(L) + ' · 請確認哪一台才屬於這格，或改名' });
      });
    });
    ALL.filter(function (d) { return d.tier === 'short'; })
      .sort(function (a, b) { return b.hours - a.hours; })
      .forEach(function (d) {
        items.push({ cls: 'a-short', key: dkey(d), title: d.label + (d.name ? ' ' + d.name : '') + '　' + ago(d.hours) + '才回報', sub: groupName(d) + ' · 超過 ' + th.offlineHours + ' 小時沒回報' });
      });
    if (M.unassigned.length) {
      items.push({ cls: 'a-info', key: '', go: 'unassigned', title: '有 ' + M.unassigned.length + ' 台還沒有分配到車格', sub: '在 Jamf 把裝置名稱改成「NSES-車號＋兩位格號」就會自動歸位' });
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

  /* ---------- 分頁與篩選 ---------- */
  function tabsHtml() {
    var c = counts(ALL);
    var cnt = { low: c.low, ac2: c.long, teachers: M.teachers.length, unassigned: M.unassigned.length };
    return '<nav class="tabs" id="tabs">' + TABS.map(function (t) {
      return '<button class="tab' + (state.tab === t[0] ? ' on' : '') + '" data-tab="' + t[0] + '">' + t[1] +
        (cnt[t[0]] != null ? '<span class="cnt">' + cnt[t[0]] + '</span>' : '') + '</button>';
    }).join('') + '</nav>';
  }
  var CART_CHIPS = function () {
    return [['all', '全部']].concat(Object.keys(CONFIG.carts).map(function (L) { return [L, L + ' 車']; }), [['T', '教師機'], ['U', '未分配']]);
  };
  var STATUS_CHIPS = [['all', '全部'], ['ok', '正常'], ['offline', '沒回報'], ['long', '離線太久'], ['low', '低電量'], ['empty', '空格']];
  function filtersHtml() {
    if (['print', 'history'].indexOf(state.tab) >= 0) return '';
    var chips = function (arr, key) {
      return arr.map(function (a) { return '<button class="chip' + (state[key] === a[0] ? ' on' : '') + '" data-filter="' + key + '" data-v="' + a[0] + '">' + esc(a[1]) + '</button>'; }).join('');
    };
    var showCart = ['grid', 'low', 'ac2'].indexOf(state.tab) >= 0;
    var showStatus = state.tab === 'grid';
    return '<input class="search" id="q" type="search" placeholder="搜尋格號或姓名，例如 A05、王○" value="' + esc(state.q) + '" autocomplete="off">' +
      (showCart ? '<div class="chips"><span class="chips-label">車</span>' + chips(CART_CHIPS(), 'cart') + '</div>' : '') +
      (showStatus ? '<div class="chips"><span class="chips-label">狀態</span>' + chips(STATUS_CHIPS, 'status') + '</div>' : '');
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
      case 'low': return d.tier === 'low';
      default: return false;
    }
  }
  function matchCart(d) { return state.cart === 'all' || d.group === state.cart; }

  /* ---------- 面板 ---------- */
  function panel() {
    switch (state.tab) {
      case 'grid': return gridPanel();
      case 'low': return lowPanel();
      case 'ac2': return ac2Panel();
      case 'teachers': return personPanel('教師機', M.teachers, 'T');
      case 'unassigned': return personPanel('未分配', M.unassigned, 'U');
      case 'print': return printPanel();
      case 'history': return historyPanel();
    }
    return '';
  }

  function cellHtml(s, L) {
    if (!s.devices.length) {
      var dimE = (state.status !== 'all' && state.status !== 'empty') || state.q ? ' dim' : '';
      return '<div class="cell empty' + dimE + '"><span class="c-label">' + s.label + '</span><span class="c-name">空</span></div>';
    }
    if (s.devices.length > 1) {
      var inner = s.devices.map(function (d) {
        return '<button class="dupitem" data-detail="' + esc(dkey(d)) + '"><div class="c-name">' + esc(d.name || '—') + '</div><div class="c-time">' + ago(d.hours) + '</div></button>';
      }).join('');
      var dimD = !s.devices.some(function (d) { return matchStatus(d) && matchQ(d); }) ? ' dim' : '';
      return '<div class="cell dup' + dimD + '"><span class="c-label">' + s.label + ' 重複</span>' + inner + '</div>';
    }
    var d = s.devices[0];
    var dim = (matchStatus(d) && matchQ(d)) ? '' : ' dim';
    var batt = d.battery != null ? '<span class="c-batt">電量 ' + d.battery + '%</span>' : '';
    return '<button class="cell ' + d.tier + dim + '" data-detail="' + esc(dkey(d)) + '"><span class="c-label">' + d.label + '</span>' +
      '<span class="c-name">' + esc(d.name || '—') + '</span><span class="c-time">' + ago(d.hours) + '</span>' + batt + '</button>';
  }

  function gridPanel() {
    var order = Object.keys(CONFIG.carts);
    var show = order.filter(function (L) { return state.cart === 'all' || state.cart === L; });
    var matched = ALL.filter(function (d) { return d.kind === 'cart' && matchCart(d) && matchStatus(d) && matchQ(d); }).length;
    var anyFilter = state.cart !== 'all' || state.status !== 'all' || state.q;
    var out = '<div class="legend"><span><i class="lg-ok"></i>正常</span><span><i class="lg-short"></i>沒回報 1–' + CONFIG.thresholds.acResetDays + ' 天</span>' +
      '<span><i class="lg-long"></i>離線超過 ' + CONFIG.thresholds.acResetDays + ' 天</span><span><i class="lg-low"></i>低電量</span><span><i class="lg-empty"></i>空格</span><span><i class="lg-dup"></i>格號重複</span></div>';
    if (anyFilter) out += '<div class="result-line">符合條件的車上 iPad：' + matched + ' 台（沒符合的格子會變淡）</div>';
    if (state.cart === 'T' || state.cart === 'U') {
      out += '<div class="empty-state"><b>你選的是' + (state.cart === 'T' ? '教師機' : '未分配') + '</b>它們不在車格裡，請切到「' + (state.cart === 'T' ? '教師機' : '未分配') + '」分頁。</div>';
      return out;
    }
    show.forEach(function (L) {
      var slots = M.perCart[L];
      var cc = counts(ALL.filter(function (d) { return d.group === L; }));
      var empty = slots.filter(function (s) { return !s.devices.length; }).length;
      var dups = slots.filter(function (s) { return s.devices.length > 1; });
      var col = CART_COLORS[L] || ['#007aff', '#e8f1ff'];
      var sum = cc.total + ' 台 · 正常 ' + cc.ok + (cc.short ? ' · 沒回報 ' + cc.short : '') + (cc.long ? ' · 離線太久 ' + cc.long : '') + (cc.low ? ' · 低電量 ' + cc.low : '') + ' · 空 ' + empty + ' 格';
      var layers = CONFIG.layers.map(function (ly) {
        var cells = slots.filter(function (s) { return s.slot >= ly.from && s.slot <= ly.to; }).map(function (s) { return cellHtml(s, L); }).join('');
        return '<div class="layer-label">' + esc(ly.name) + '　' + pad(ly.from) + '–' + pad(ly.to) + '</div><div class="layer-grid">' + cells + '</div>';
      }).join('');
      out += '<section class="card" id="cart-' + L + '"><div class="cart-head"><div class="badge" style="background:' + col[1] + ';color:' + col[0] + '">' + L + '</div>' +
        '<div><div class="c-title">' + esc(cartShort(L)) + (CONFIG.carts[L]['class'] ? '<small>' + esc(CONFIG.carts[L]['class']) + '</small>' : '') + '</div><div class="c-sub">' + esc(sum) + '</div></div>' +
        '<div class="push"><button class="btn" data-print="' + L + '">列印巡車單</button></div></div>' +
        (dups.length ? '<div class="note-dup">' + dups.map(function (s) { return s.label; }).join('、') + ' 有兩台使用同一個格號，請確認哪一台才屬於這格。</div>' : '') +
        layers + '</section>';
    });
    return out;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function rowHtml(d, rightHtml) {
    return '<li><button class="row" data-detail="' + esc(dkey(d)) + '"><span class="pill ' + d.tier + '">' + esc(d.label) + '</span>' +
      '<span class="r-main"><div class="r-title">' + esc(d.name || groupName(d)) + '</div><div class="r-sub">' + esc(groupName(d)) + ' · ' + esc(d.model) + '</div></span>' +
      '<span class="r-right">' + rightHtml + '</span></button></li>';
  }

  function lowPanel() {
    var th = CONFIG.thresholds;
    var known = ALL.filter(function (d) { return d.battery != null; });
    var list = ALL.filter(function (d) { return d.tier === 'low' && matchCart(d) && matchQ(d); }).sort(function (a, b) { return a.battery - b.battery; });
    var out = '<div class="card"><div class="section-title"><h2>低電量清單</h2><span class="small">低於 ' + th.lowBattery + '%</span></div>';
    if (!known.length) {
      out += '<div class="empty-state"><b>電量資料還沒接上</b>目前 Jamf 匯出的清單沒有電池百分比，所以暫時無法列出低電量的 iPad（電量顯示為「未知」）。<br>等電量資料接上，低於 ' + th.lowBattery + '% 的 iPad 會自動出現在這裡，並計入首頁「要處理」。</div>';
    } else if (!list.length) {
      out += '<div class="empty-ok">沒有低電量的 iPad（已有 ' + known.length + ' 台提供電量）</div>';
    } else {
      out += '<ul class="rows">' + list.map(function (d) { return rowHtml(d, '<b>' + d.battery + '%</b><br>' + esc(ago(d.hours))); }).join('') + '</ul>';
    }
    return out + '</div>';
  }

  function ac2Panel() {
    var th = CONFIG.thresholds;
    var all = ALL.filter(function (d) { return d.tier === 'long'; });
    var list = all.filter(function (d) { return matchCart(d) && matchQ(d); }).sort(function (a, b) { return b.hours - a.hours; });
    var out = '<div class="card"><div class="section-title"><h2>AC2 重設清單</h2><span class="small">離線超過 ' + th.acResetDays + ' 天</span></div>' +
      '<div class="help">離線太久的 iPad 通常是沒電、關機、收在別處，或和 Jamf 失聯了。可以先充電開機確認；還是沒回報的，再用 Apple Configurator 2（AC2）檢查或重設。目前共 ' + all.length + ' 台。</div>';
    if (!list.length) out += '<div class="empty-ok">沒有離線超過 ' + th.acResetDays + ' 天的 iPad</div>';
    else out += '<ul class="rows">' + list.map(function (d) { return rowHtml(d, '<b>' + Math.floor(d.hours / 24) + ' 天</b><br>' + esc(exact(d.last))); }).join('') + '</ul>' +
      '<button class="btn" style="margin-top:10px;width:100%" data-print="ac2">列印這份清單</button>';
    return out + '</div>';
  }

  function personPanel(title, list, grp) {
    var shown = list.filter(function (d) { return matchQ(d); });
    var c = counts(list);
    var out = '<div class="card"><div class="section-title"><h2>' + title + '</h2><span class="small">' + list.length + ' 台 · 正常 ' + c.ok + (c.offline ? ' · 沒回報 ' + c.offline : '') + '</span></div>';
    if (grp === 'T') out += '<div class="help">教師機不佔學生車格。姓名只顯示頭尾，中間以 ○ 遮蔽。</div>';
    if (grp === 'U') out += '<div class="help">這些 iPad 在 Jamf 裡還叫「iPad」（沒有車號與格號），所以還不能放進車格。在 Jamf 改名為「NSES-車號＋兩位格號」（例如 NSES-B06）後，下次更新就會自動歸位。</div>';
    if (!shown.length) out += '<div class="empty-state">沒有符合的裝置</div>';
    else out += '<div class="person-grid">' + shown.map(function (d) {
      return '<button class="pcard ' + d.tier + '" data-detail="' + esc(dkey(d)) + '"><div class="p-label">' + esc(d.label) + '</div>' +
        '<div class="p-name">' + esc(d.name || d.model) + '</div><div class="p-sub">' + esc(ago(d.hours)) + (d.name ? ' · ' + esc(d.model) : '') + '</div></button>';
    }).join('') + '</div>';
    return out + '</div>';
  }

  function printPanel() {
    var out = '<div class="card"><h2>巡車單</h2><p class="muted small" style="margin-top:4px">每台車一張 A4，列出 20 個格子的標籤、姓名（已遮蔽）、最後回報與狀態，並有「在車上／已充電／備註」讓巡檢時手寫勾選。列印內容是按下按鈕當下的資料。</p>' +
      '<div class="print-grid">' + Object.keys(CONFIG.carts).map(function (L) {
        return '<button class="btn" data-print="' + L + '">' + esc(cartTitle(L)) + '</button>';
      }).join('') + '<button class="btn primary" data-print="all">列印全部（含 AC2 清單）</button><button class="btn" data-print="ac2">AC2 重設清單</button></div></div>';
    return out;
  }

  function historyPanel() {
    var h = HISTORY.slice(-30);
    var out = '<div class="card"><div class="section-title"><h2>歷史</h2><span class="small">每天最後一次更新</span></div>';
    if (h.length < 2) {
      out += '<div class="empty-state"><b>歷史資料累積中</b>每次更新資料都會記錄當天的狀況，過幾天就能在這裡看到「沒回報」台數的變化。</div>';
    } else {
      var max = Math.max.apply(null, h.map(function (x) { return x.total; }).concat([1]));
      out += '<div class="small muted">每一條代表一天：綠＝正常、橘＝低電量、黃/紅＝沒回報</div><div class="hist-bars">' + h.map(function (x) {
        var f = function (n) { return (n / max * 100) + '%'; };
        return '<div class="b" title="' + esc(x.date) + '"><i style="height:' + f(x.ok) + ';background:#34c759"></i><i style="height:' + f(x.low) + ';background:#ff9500"></i><i style="height:' + f(x.offline) + ';background:#ffcc00"></i></div>';
      }).join('') + '</div>';
    }
    out += '<table class="simple"><tr><th>日期</th><th>正常</th><th>低電量</th><th>沒回報</th><th>總台數</th></tr>' +
      HISTORY.slice(-14).reverse().map(function (x) { return '<tr><td>' + esc(x.date) + '</td><td>' + x.ok + '</td><td>' + x.low + '</td><td>' + x.offline + '</td><td>' + x.total + '</td></tr>'; }).join('') + '</table></div>';
    return out;
  }

  /* ---------- 巡車單（列印用，平常隱藏）---------- */
  function sheetsHtml() {
    var now = exact(NOW);
    var upd = exact(new Date(DATA.generatedAt));
    var stText = function (d) {
      return d.tier === 'ok' ? '正常' : d.tier === 'low' ? '低電量' : d.tier === 'short' ? '沒回報' : '離線太久';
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
            rows += '<tr><td><b>' + s.label + '</b>' + (s.devices.length > 1 ? ' ⚠' : '') + '</td><td>' + esc(d.name || '—') + '</td><td class="' + (d.tier === 'long' ? 'st-long' : '') + '">' + stText(d) + '</td><td>' + esc(exact(d.last)) + '</td><td>' + (d.battery != null ? d.battery + '%' : '未知') + '</td><td class="chk">☐</td><td class="chk">☐</td><td></td></tr>';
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

  /* ---------- 詳細 ---------- */
  function showDetail(key) {
    var d = dkeys[key]; if (!d) return;
    var th = CONFIG.thresholds;
    var label = { ok: '正常', short: '沒回報', low: '低電量', long: '離線太久' }[d.tier];
    var tip = d.tier === 'long' ? '<div class="tip">已經離線 ' + Math.floor(d.hours / 24) + ' 天，建議先充電開機確認；仍沒回報再用 AC2 檢查或重設。</div>'
      : d.tier === 'short' ? '<div class="tip" style="background:var(--yellow-bg);color:var(--yellow)">超過 ' + th.offlineHours + ' 小時沒回報，可能沒電或沒連上 Wi-Fi。</div>' : '';
    $('detail').innerHTML = '<div class="dlg"><h2>' + esc(d.label) + (d.name ? '　' + esc(d.name) : '') + '</h2>' +
      '<div style="margin-top:4px"><span class="pill ' + d.tier + '">' + label + '</span></div>' +
      '<dl><dt>所屬</dt><dd>' + esc(groupName(d)) + '</dd><dt>最後回報</dt><dd>' + esc(exact(d.last)) + '</dd>' +
      '<dt>距今</dt><dd>' + esc(ago(d.hours)) + '</dd><dt>電量</dt><dd>' + (d.battery != null ? d.battery + '%' : '未知') + '</dd>' +
      '<dt>機型</dt><dd>' + esc(d.model) + '</dd></dl>' + tip + '<button class="btn" id="dlg-close">關閉</button></div>';
    var dlg = $('detail');
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }

  /* ---------- 繪製 ---------- */
  function render() {
    M = build();
    dkeys = {};
    $('app').innerHTML = dashboard() + tabsHtml() + '<div class="filters" id="filters">' + filtersHtml() + '</div><div id="panel">' + panel() + '</div>' +
      '<div class="footer">資料來源：Jamf School 裝置清單（唯讀），每次更新後自動換新。<br>姓名只顯示頭尾，中間以 ○ 遮蔽；公開網站不含序號與擁有者資料。<br>' +
      '狀態規則：超過 ' + CONFIG.thresholds.offlineHours + ' 小時沒回報＝沒回報；離線超過 ' + CONFIG.thresholds.acResetDays + ' 天＝AC2 重設清單；電量低於 ' + CONFIG.thresholds.lowBattery + '%＝低電量。</div>' +
      sheetsHtml();
    var q = $('q'); if (q) q.addEventListener('input', onQ);
  }
  function onQ(e) { state.q = e.target.value; renderPanelOnly(); }
  function renderPanelOnly() {
    // 保留輸入框焦點：只換內容，不重建篩選列；dkeys 需重建所以重算 panel
    var keep = dkeys; dkeys = keep; $('panel').innerHTML = panel();
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-tab],[data-filter],[data-detail],[data-cart],[data-go],[data-print],[data-toggle-actions],#refresh,#dlg-close');
    if (!t) return;
    if (t.id === 'dlg-close') { $('detail').close(); return; }
    if (t.id === 'refresh') { t.textContent = '更新中…'; load(true); return; }
    if (t.hasAttribute('data-toggle-actions')) { state.showAllActions = !state.showAllActions; fullRender(); return; }
    if (t.hasAttribute('data-print')) { doPrint(t.getAttribute('data-print')); return; }
    if (t.hasAttribute('data-detail') && t.getAttribute('data-detail')) { showDetail(t.getAttribute('data-detail')); return; }
    if (t.hasAttribute('data-cart')) {
      var g = t.getAttribute('data-cart');
      state.cart = g; state.status = 'all'; state.q = '';
      state.tab = g === 'T' ? 'teachers' : g === 'U' ? 'unassigned' : 'grid';
      fullRender(true); return;
    }
    if (t.hasAttribute('data-go')) {
      var go = t.getAttribute('data-go');
      state.tab = go; if (go === 'grid') { state.status = 'all'; }
      fullRender(true); return;
    }
    if (t.hasAttribute('data-tab')) { state.tab = t.getAttribute('data-tab'); fullRender(false, true); return; }
    if (t.hasAttribute('data-filter')) { state[t.getAttribute('data-filter')] = t.getAttribute('data-v'); fullRender(); return; }
  });
  function fullRender(scroll, keepScroll) {
    var y = window.scrollY;
    render();
    if (scroll) { var tb = $('tabs'); if (tb) window.scrollTo({ top: tb.getBoundingClientRect().top + window.scrollY - 6, behavior: 'smooth' }); }
    else if (keepScroll) window.scrollTo(0, y);
    else window.scrollTo(0, y);
    try { history.replaceState(null, '', '#' + state.tab); } catch (e) {}
  }

  /* ---------- 載入 ---------- */
  function getJson(url, optional) {
    return fetch(url + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.json();
    }).catch(function (err) { if (optional) return null; throw err; });
  }
  function load(manual) {
    return Promise.all([getJson('config.json'), getJson('data.json'), getJson('history.json', true)]).then(function (r) {
      CONFIG = r[0]; DATA = r[1]; HISTORY = r[2] || [];
      var h = (location.hash || '').replace('#', '');
      if (!manual && TABS.some(function (t) { return t[0] === h; })) state.tab = h;
      render();
    }).catch(function (err) {
      $('app').innerHTML = '<div class="card"><h2>資料載入失敗</h2><p class="muted" style="margin-top:6px">請稍後按重新整理再試一次。（' + esc(err.message) + '）</p><button class="btn primary" style="margin-top:10px" id="refresh">重新整理</button></div>';
    });
  }
  load();
  setInterval(function () { if (document.activeElement && document.activeElement.id === 'q') return; load(true); }, 5 * 60 * 1000);
  setInterval(function () { if (document.activeElement && document.activeElement.id === 'q') return; if (!$('detail').open) { var y = window.scrollY; render(); window.scrollTo(0, y); } }, 60 * 1000);
})();
