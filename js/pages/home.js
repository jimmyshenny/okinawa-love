/* Home：今日主題 → 日期列 → 快捷鈕（記一筆・日文・緊急） → 下一站 → 今日行程 → 今日住宿 */
(function () {
  'use strict';
  var T = TRIP, U = UI, S = Store, ic = U.icon, esc = U.esc, v = U.v, has = U.has;
  var open = {};           // 展開中的行程卡片
  var editing = false;     // 今日行程「編輯模式」：上移／下移／編輯／刪除、新增
  var CAT = {
    transport: ['交通', 'blue'], sight: ['景點', 'green'], food: ['餐廳', 'peach'],
    stay: ['住宿', 'sand'], shopping: ['購物', 'plum'], rest: ['休息', 'blue']
  };

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function header(day) {
    var w = App.weather(day);
    var wTxt = has(w.status) ? esc(w.status) : '天氣待更新';
    return '<header class="today-head">' +
      '<div style="min-width:0;display:flex;flex-direction:column;gap:3px">' +
        '<span class="deco">' + esc(T.subtitle) + '</span>' +
        '<h1>Day ' + pad2(day.day) + ' · ' + esc(day.theme) + '</h1>' +
        '<span class="small muted">' + U.dotDate(day.date) + ' · ' + esc(day.weekday) + (day.area ? ' · ' + esc(day.area) : '') + ' · <span style="white-space:nowrap">日落 ' + App.sunset(day) + '</span></span>' +
      '</div>' +
      '<a class="weather-mini" href="#/tools/weather" aria-label="天氣：' + wTxt + '">' + ic(App.weatherIcon(w), 22) +
        '<span>' + wTxt + '</span><b>' + (has(w.temp) ? esc(w.temp) : '--°') + '</b>' +
        (has(w.rain) ? '<span>降雨 ' + esc(w.rain) + '</span>' : '') + '</a>' +
    '</header>';
  }

  function dateStrip(sel) {
    var today = U.todayISO();
    return '<nav class="date-strip" aria-label="選擇日期">' + T.days.map(function (d, i) {
      var p = d.date.split('-');
      return '<button class="date-chip' + (d.date === today ? ' today' : '') + '" data-day="' + i + '" aria-pressed="' + (i === sel) + '"' +
        (d.date === today ? ' aria-label="Day ' + d.day + '（今天）"' : '') + '>' +
        '<span class="d">Day ' + d.day + '</span><span class="m">' + p[1] + '/' + p[2] + '</span><span class="w">' + d.weekday.replace('星期', '週') + '</span></button>';
    }).join('') + '</nav>';
  }

  // 出發前待辦提醒：到了提醒日期、還沒打勾的才會出現
  function todoBanner() {
    var today = U.todayISO(), done = S.get('todo.done', {});
    var due = (T.todos || []).filter(function (t) { return t.date <= today && !done[t.id]; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; })
      .map(function (t) { return t.title; });
    App.restaurants().forEach(function (r) {
      if (r.needReservation && r.reserveOn && r.reserveOn <= today && r.status !== 'reserved' && r.status !== 'visited') due.push('訂位：' + r.name + '（開放訂位了）');
    });
    if (!due.length) return '';
    var box = 'display:flex;gap:10px;align-items:center;margin:0 var(--page-pad) 14px;text-decoration:none;border-left:4px solid #E8A87C';
    // 出發後：縮成一行，不擋住「今日第一站」
    if (today >= T.startDate) {
      return '<a href="#/tools/bookings" class="card" style="' + box + ';padding:10px 14px">' +
        ic('info', 16) + '<span class="small" style="flex:1">出發前待辦還有 ' + due.length + ' 項沒打勾</span>' + ic('right', 16) + '</a>';
    }
    // 出發前：最多列 3 條，其餘收起來
    var MAX = 3, shown = due.slice(0, MAX), more = due.length - shown.length;
    return '<a href="#/tools/bookings" class="card card-pad" style="' + box + '">' +
      '<span style="align-self:flex-start;margin-top:2px">' + ic('info', 20) + '</span>' +
      '<span style="flex:1"><b>待辦提醒</b><br><span class="small">' + shown.map(esc).join('<br>') +
      (more > 0 ? '<br><span class="muted">還有 ' + more + ' 項…</span>' : '') + '</span></span>' + ic('right', 16) + '</a>';
  }

  // 首頁三個快捷鈕：記一筆（直接跳出表單）、日文常用句、緊急資訊
  function quickBar() {
    return '<nav class="home-quick" aria-label="快捷功能">' +
      '<button data-act="rec">' + ic('wallet', 20) + '<span>記一筆</span></button>' +
      '<a href="#/tools/phrases">' + ic('chat', 20) + '<span>日文常用句</span></a>' +
      '<a class="warn" href="#/tools/emergency">' + ic('sos', 20) + '<span>緊急資訊</span></a>' +
    '</nav>';
  }

  // 車程標示：「步行…」開頭用走路小人，其他用車子
  function isWalk(t) { return /^(園區內)?步行/.test(String(t)); }
  function driveLine(t, label, leaveBy) {
    return '<div class="tl-drive' + (label ? ' tl-depart' : '') + '" aria-label="' + (label ? label + ' ' : '到下一站') + esc(t) + '">' + ic(isWalk(t) ? 'walk' : 'car', 11) + '<span>' + (label ? esc(label) + ' · ' : '') + esc(t) + '</span>' + (leaveBy ? '<b class="leave">最晚 ' + leaveBy + ' 出發</b>' : '') + '</div>';
  }

  // 「從飯店出發」車程：前一站跟原本一樣（或排到第一站）才顯示
  function departShown(items, i, nb) {
    var it = items[i]; if (!has(it.departDrive)) return false;
    return i === 0 || nb.prev[it.id] === items[i - 1].id;
  }

  function nextStopCard(day) {
    var ns = App.nextStop(day);
    if (!ns) return '';
    if (!ns.item) return '<section class="next-stop done">' + ic('check', 24) +
      '<div class="grow"><span class="label">今日行程</span><span class="name">全部完成了！</span><span class="sub">今天的印章已解鎖，去回憶頁寫日記吧</span></div>' +
      '<a class="btn btn-dark" href="#/memories/day/' + day.day + '">寫日記</a></section>';
    var it = ns.item, url = it.navigable ? App.navUrl(it) : '';
    var sub = [];
    var sc = App.schedule(day)[ns.index], now = U.nowMinutes(), today = App.isToday(day);
    if (has(it.time)) sub.push('預計 ' + esc(it.time));
    else if (sc.eta && (!today || U.toMinutes(sc.eta) >= now)) sub.push('約 ' + sc.eta);
    var items = App.dayItems(day), nb = App.origNeighbors(day), prevIt = ns.index > 0 ? items[ns.index - 1] : null;
    var prevT = prevIt && nb.next[prevIt.id] === it.id ? prevIt.driveTime : '';
    if (departShown(items, ns.index, nb)) sub.push('從飯店出發 ' + esc(it.departDrive));
    else if (has(prevT)) sub.push((isWalk(prevT) ? '' : '車程 ') + esc(prevT));
    var goNow = today && sc.leaveBy && now >= U.toMinutes(sc.leaveBy) && now < U.toMinutes(it.time);
    if (sc.leaveBy && !ns.late) sub.push('<b class="leave">' + (goNow ? '該出發了（最晚 ' + sc.leaveBy + '）' : '最晚 ' + sc.leaveBy + ' 出發') + '</b>');
    if (ns.late) sub.push('已超過預計時間，到了記得按「完成」');
    if (!sub.length) sub.push(ns.label === '當日第一站' ? '這天的第一個行程' : '完成目前這站後會自動更新');
    return '<section class="next-stop" aria-live="polite">' +
      '<div class="grow"><span class="label">' + esc(ns.label) + ' <span class="deco" style="font-size:13px;color:inherit">Next Stop</span></span>' +
      '<span class="name">' + esc(it.name) + '</span><span class="sub">' + sub.join(' · ') + '</span></div>' +
      '<div class="next-actions">' +
      (url ? '<a class="btn btn-dark" href="' + esc(url) + '" target="_blank" rel="noopener">' + ic('nav', 16) + '導航</a>' : '') +
      // 今天才有「到了」：抵達後一鍵完成，不用往下找卡片
      (App.isToday(day) ? '<button class="btn btn-arrive" data-done="' + esc(it.id) + '">' + ic('check', 16) + '到了</button>' : '') +
      '</div>' +
    '</section>';
  }

  function detailRows(it) {
    var isFood = !!it.restaurantId;
    var r = isFood ? App.restaurant(it.restaurantId) : (it.stayId ? App.accommodation(it.stayId) : null);
    var R = r || {};
    function pick(a, b) { return has(a) ? a : (has(b) ? b : ''); }
    var addr = [pick(it.address, R.address), it.addressEn].filter(has);
    var park = pick(it.parking, R.parking);
    var rows = [
      ['地址', addr.length ? addr.map(function (x, i) { return i ? '<span class="muted">' + esc(x) + '</span>' : esc(x); }).join('<br>') : ''],
      ['Check-in', it.stayId ? pick(R.checkIn && R.checkOut ? R.checkIn + '（退房 ' + R.checkOut + '）' : '', '') : ''],
      ['營業時間', pick(it.hours, R.hours)],
      ['價格', isFood ? R.price : ''],
      ['推薦', isFood ? R.recommend : ''],
      ['門票', it.ticket],
      ['停車', park ? park + (has(it.parkingFee) ? '\n費用：' + it.parkingFee : '') : ''],
      [it.needTicket ? '購票' : '預約', pick(it.reservation, R.reservationInfo)],
      ['電話', pick(it.phone, R.phone)],
      ['建議停留', it.duration],
      ['介紹', isFood ? R.description : '']
    ].filter(function (x) { return has(x[1]); }).map(function (x) {
      return [x[0], x[0] === '地址' ? x[1] : x[0] === '電話' ? '<a href="tel:' + esc(x[1]) + '">' + esc(x[1]) + '</a>' : /^(停車|預約|購票|門票|營業時間)$/.test(x[0]) ? U.lines(String(x[1]).replace(/\n/g, '；')) : esc(x[1])];
    });
    var BR = it.baggageTips && T.travelGuide && T.travelGuide.baggageRules;
    if (BR) {
      var li = function (arr) { return arr.map(function (x) { return '• ' + esc(x); }).join('<br>'); };
      rows.push(['只能手提', li(BR.carryOnOnly)]);
      rows.push(['要放托運', li(BR.checkedOnly) + '<br><span class="muted">' + esc(BR.carryOnLiquids) + '</span>']);
      if (it.baggageTips === 'return') rows.push(['不能帶回台灣', li(BR.bringBackBanned)]);
    }
    if (it.alternatives && it.alternatives.length) rows.push(['備選', it.alternatives.map(function (n) {
      return '<div style="margin-bottom:8px"><a href="' + esc(U.mapsUrl(n.q || n.name, n.placeId)) + '" target="_blank" rel="noopener"><b>' + esc(n.name) + '</b></a>' + (has(n.note) ? '<br><span class="muted small">' + esc(n.note) + '</span>' : '') + '</div>';
    }).join('')]);
    if (it.nearby && it.nearby.length) rows.push(['附近也想去', it.nearby.map(function (n) {
      return '<div style="margin-bottom:8px"><a href="' + esc(U.mapsUrl(n.q || n.name, n.placeId)) + '" target="_blank" rel="noopener"><b>' + esc(n.name) + '</b></a>' + (has(n.note) ? '<br><span class="muted small">' + esc(n.note) + '</span>' : '') + '</div>';
    }).join('')]);
    var notes = [it.notes, R.notes].filter(has);
    var fmt = function (t) {
      var ls = String(t).split('\n').filter(function (x) { return x.trim(); });
      if (ls.length < 2) return esc(t);
      return ls.map(function (x) { return x.charAt(0) === '#' ? '<b>' + esc(x.replace(/^#+\s*/, '')) + '</b>' : '• ' + esc(x); }).join('<br>');
    };
    if (notes.length) rows.push(['注意事項', notes.map(fmt).join('<br>')]);
    return (rows.length ? '<dl class="kv">' + rows.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>'; }).join('') + '</dl>'
        : '<p class="small muted" style="margin:0">這一站還沒有詳細資料。</p>') +
      (it.photos && it.photos.length ? '<div class="tl-photos">' + it.photos.map(function (p) { return '<img src="' + esc(p) + '" alt="' + esc(it.name) + '" loading="lazy">'; }).join('') + '</div>' : '') +
      (has(it.link) ? '<a class="btn btn-sm btn-primary" style="margin-top:10px;margin-right:6px" href="' + esc(it.link) + '" target="_blank" rel="noopener">' + ic('globe', 15) + esc(it.linkLabel || '開啟連結') + '</a>' : '') +
      (isFood && r ? '<a class="btn btn-sm btn-outline" style="margin-top:10px" href="#/food/r/' + encodeURIComponent(r.id) + '">' + ic('food', 15) + '餐廳資訊・菜單</a>' : '');
  }

  function timeline(day) {
    var items = App.dayItems(day), nb = App.origNeighbors(day);
    if (!items.length) return '<div class="empty">' + (App.isCustomized(day) ? '這一天的行程都刪掉了，按「編輯」→「新增行程」加回來。' : '這一天的行程還沒排好，之後在 data.js 補上就會出現在這裡。') + '</div>';
    var sched = App.schedule(day);
    var ns = App.nextStop(day), nextIdx = ns && App.isToday(day) && ns.item ? ns.index : -1;
    return '<ol class="timeline">' + items.map(function (it, i) {
      var showDepart = departShown(items, i, nb);
      var nextIt = items[i + 1], showDrive = nextIt && has(it.driveTime) && nb.next[it.id] === nextIt.id && !departShown(items, i + 1, nb);
      var done = App.isDone(it.id), isOpen = !!open[it.id], cat = CAT[it.category] || ['行程', 'sand'];
      var url = it.navigable ? App.navUrl(it) : '', mapU = it.navigable ? App.mapUrl(it) : '';
      var r = it.restaurantId ? App.restaurant(it.restaurantId) : null;
      var needRes = r && r.needReservation && r.status !== 'reserved';
      return '<li class="tl-item' + (done ? ' is-done' : '') + (i === nextIdx ? ' is-next' : '') + '">' +
        '<div class="tl-rail"><span class="tl-dot">' + (done ? ic('check', 14) : (i + 1)) + '</span><span class="tl-line"></span></div>' +
        '<div style="flex:1;min-width:0">' +
        (showDepart ? driveLine(it.departDrive, '從飯店出發', sched[i].leaveBy) : '') +
        '<article class="tl-card">' +
          '<button class="tl-toggle" data-open="' + esc(it.id) + '" aria-expanded="' + isOpen + '">' +
            '<span class="tl-meta"><span class="tl-time">' + (has(it.time) ? esc(it.time) : (sched[i].eta ? '<span class="est">約 ' + sched[i].eta + '</span>' : '')) + '</span>' +
              '<span class="pill ' + cat[1] + '">' + cat[0] + '</span>' +
              (has(it.duration) ? '<span>停留 ' + esc(it.duration) + '</span>' : '') +
              (needRes ? '<span class="pill peach">需訂位</span>' : '') +
              (it.needTicket ? '<span class="pill blue">需買票</span>' : '') +
              (r && r.status === 'reserved' ? '<span class="pill green">已預約</span>' : '') +
              '</span>' +
            '<span class="tl-name">' + esc(it.name) + '</span>' +
            (has(it.description) ? '<span class="tl-desc">' + esc(it.description) + '</span>' : '') +
          '</button>' +
          (isOpen ? '<div class="tl-detail">' + detailRows(it) + '</div>' : '') +
          '<div class="tl-actions"><div class="left">' +
            '<button class="btn btn-sm done-btn" data-done="' + esc(it.id) + '" aria-pressed="' + done + '">' + (done ? ic('check', 14) + '已完成' : '完成') + '</button>' +
            '<button class="more-btn" data-open="' + esc(it.id) + '" aria-expanded="' + isOpen + '">' + (isOpen ? '收合' : '詳細') + ic(isOpen ? 'up' : 'chevron', 14) + '</button></div>' +
            (it.vjwQr || mapU || url ? '<div class="left">' +
              (it.vjwQr ? '<button class="round-btn primary" data-vjw aria-label="叫出 Visit Japan Web 入境 QR Code">' + ic('qr', 18) + '<span>QR</span></button>' : '') +
              (mapU ? '<a class="round-btn" href="' + esc(mapU) + '" target="_blank" rel="noopener" aria-label="在 Google Maps 查看 ' + esc(it.name) + '">' + ic('map', 18) + '<span>地圖</span></a>' : '') +
              (url ? '<a class="round-btn primary" href="' + esc(url) + '" target="_blank" rel="noopener" aria-label="導航到 ' + esc(it.name) + '">' + ic('nav', 18) + '<span>導航</span></a>' : '') + '</div>' : '') +
          '</div>' +
          (editing ? '<div class="tl-edit">' +
            '<button class="tl-ebtn" data-move="-1" data-id="' + esc(it.id) + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="上移：' + esc(it.name) + '">' + ic('up', 16) + '<span>上移</span></button>' +
            '<button class="tl-ebtn" data-move="1" data-id="' + esc(it.id) + '"' + (i === items.length - 1 ? ' disabled' : '') + ' aria-label="下移：' + esc(it.name) + '">' + ic('chevron', 16) + '<span>下移</span></button>' +
            '<button class="tl-ebtn" data-edit="' + esc(it.id) + '" aria-label="編輯：' + esc(it.name) + '">' + ic('edit', 16) + '<span>編輯</span></button>' +
            '<button class="tl-ebtn danger" data-del="' + esc(it.id) + '" aria-label="刪除：' + esc(it.name) + '">' + ic('trash', 16) + '<span>刪除</span></button>' +
          '</div>' : '') +
        '</article>' +
        (showDrive ? driveLine(it.driveTime, '', sched[i + 1].leaveBy) : '') +
        '</div></li>';
    }).join('') + '</ol>' +
      (sched.some(function (x) { return x.eta; }) ? '<p class="tiny muted" style="margin:2px 2px 0">標「約」的時間是用停留和車程推算的，只供參考；按「編輯」填上時間，就會以你填的為準。</p>' : '');
  }

  // 住宿注意事項：「# 標題」換成小標，其他每行一點
  function stayNotes(txt) {
    if (!has(txt)) return '';
    var html = '', open = false;
    String(txt).split('\n').forEach(function (line) {
      line = line.trim(); if (!line) return;
      if (line.charAt(0) === '#') {
        if (open) html += '</ul>';
        html += '<h4>' + esc(line.replace(/^#+\s*/, '')) + '</h4><ul>'; open = true;
      } else {
        if (!open) { html += '<ul>'; open = true; }
        html += '<li>' + esc(line) + '</li>';
      }
    });
    if (open) html += '</ul>';
    return '<div class="stay-notes"><div class="stay-notes-title">注意事項</div>' + html + '</div>';
  }

  // 房間照片：左右滑動
  function roomGallery(a) {
    var ph = a.roomPhotos || [];
    if (!ph.length) return '';
    return '<div class="room-gallery-wrap"><div class="tiny muted" style="margin-bottom:6px">房間照片 · 左右滑動看 ' + ph.length + ' 張</div>' +
      '<div class="room-gallery">' + ph.map(function (p, i) {
        return '<figure><img src="' + esc(p.src) + '" alt="' + esc(p.caption || '房間照片') + '" loading="lazy">' +
          '<figcaption>' + (i + 1) + '/' + ph.length + (p.caption ? ' · ' + esc(p.caption) : '') + '</figcaption></figure>';
      }).join('') + '</div></div>';
  }

  function staySection(day, idx) {
    var a = App.accommodation(day.accommodationId);
    if (!a) return App.dayItems(day).length ? '<div class="empty">今晚不需要住宿，一路順風回家</div>' : '';
    var prev = idx > 0 ? T.days[idx - 1].accommodationId : '';
    var cont = prev === a.id, night = 1;
    for (var j = idx - 1; j >= 0 && T.days[j].accommodationId === a.id; j--) night++;
    var name = has(a.name) ? esc(a.name) : esc(a.area) + '住宿 <span class="tbd small">（名稱待補）</span>';
    var navU = App.navUrl(a), mapU = App.mapUrl(a);
    var booking = App.priv('stay:' + a.id);
    return '<article class="card">' +
      '<div class="stay-photo">' + (has(a.photo) ? '<img src="' + esc(a.photo) + '" alt="' + esc(a.name) + '" loading="lazy">' : '住宿照片') +
        '<span class="tag-paper">Tonight\'s Stay</span>' +
        (cont ? '<span class="pill dark" style="position:absolute;top:10px;right:12px">連住第 ' + night + ' 晚</span>' : '') + '</div>' +
      '<div class="card-pad" style="display:flex;flex-direction:column;gap:10px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span class="tiny muted">今日住宿 · ' + esc(a.area) + '</span>' +
          (day.stayAction ? '<a class="btn btn-sm btn-primary" style="min-height:36px;padding:0 12px;white-space:nowrap" href="' + esc(day.stayAction.url) + '" target="_blank" rel="noopener">' + ic('plane', 14) + esc(day.stayAction.label) + '</a>' : '') + '</div>' +
        '<h3 style="font-size:18px">' + name + '</h3>' +
        (cont ? '<p class="small muted" style="margin:0">和昨晚同一間，訂房資訊請見「交通 › 住宿」。</p>' + U.shopsHtml(a) + roomGallery(a) :
        '<div class="stay-times"><div>Check-in <b>' + v(a.checkIn) + '</b></div><div>Check-out <b>' + v(a.checkOut) + '</b></div></div>' +
        '<dl class="kv small"><dt>地址</dt><dd>' + v(a.address) + (has(a.addressEn) ? '<br><span class="muted">' + esc(a.addressEn) + '</span>' : '') + '</dd>' +
          '<dt>停車</dt><dd>' + (has(a.parking) ? U.lines(a.parking) : v(a.parking)) + (a.parkingLinks || []).map(function (l) {
            return '<br><a class="small" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + ic('map', 13) + ' ' + esc(l.label) + '</a>';
          }).join('') + '</dd>' +
          '<dt>訂房編號</dt><dd>' + (booking ? esc(booking) : '<span class="tbd">未填</span>') + ' <button class="more-btn" data-priv="stay:' + esc(a.id) + '" data-label="' + esc((a.name || a.area + '住宿') + ' 訂房編號') + '">' + ic('lock', 13) + '編輯</button></dd>' +
          '</dl>' + U.shopsHtml(a) + stayNotes(a.notes) + roomGallery(a)) +
        '<div class="btn-row">' +
          (navU ? '<a class="btn btn-primary" href="' + esc(navU) + '" target="_blank" rel="noopener">' + ic('nav', 16) + '導航</a>' : '<span class="btn disabled">' + ic('nav', 16) + '導航</span>') +
          (mapU ? '<a class="btn" href="' + esc(mapU) + '" target="_blank" rel="noopener">' + ic('map', 16) + '地圖</a>' : '') +
          (has(a.phone) ? '<a class="btn" href="tel:' + esc(a.phone) + '">' + ic('phone', 16) + '電話</a>' : '') +
          (has(a.website) ? '<a class="btn" href="' + esc(a.website) + '" target="_blank" rel="noopener">' + ic('globe', 16) + '網站</a>' : '') +
        '</div>' +
      '</div></article>';
  }

  function planSection(day, prog) {
    return '<section class="section plan' + (editing ? ' is-editing' : '') + '"><div class="section-title"><h2>今日行程</h2>' +
        '<span class="plan-meta"><span class="hand">Today\'s Journey ·</span><span class="hand plan-count">' + prog.done + '/' + prog.total + '</span>' +
        '<button class="btn btn-sm' + (editing ? ' btn-primary' : '') + '" data-editmode aria-pressed="' + editing + '">' + ic(editing ? 'check' : 'edit', 14) + (editing ? '完成' : '編輯') + '</button></span></div>' +
      (editing ? '<p class="tiny muted edit-hint">可以新增、刪除、上下移動或修改卡片。' + (Sync.active() ? '會同步給對方，' : '只存在這支手機，') + '不會改到原本的行程資料。</p>' : '') +
      timeline(day) +
      (editing ? '<div class="plan-actions"><button class="btn btn-block add-stop" data-add>' + ic('plus', 16) + '新增行程</button>' +
        (App.isCustomized(day) ? '<button class="btn btn-sm btn-danger" data-reset>' + ic('refresh', 14) + '還原這天原本的行程</button>' : '') + '</div>' : '') +
    '</section>';
  }

  function stopForm(day, it) {
    var isNew = !it;
    U.form({
      title: isNew ? '新增行程' : '編輯行程',
      fields: [
        { name: 'time', label: '時間（可空白）', type: 'time', value: it ? it.time : '' },
        { name: 'name', label: '名稱', required: true, value: it ? it.name : '', placeholder: '例如：古宇利海洋塔' },
        { name: 'category', label: '類別', type: 'select', value: it ? it.category : 'sight',
          options: Object.keys(CAT).map(function (k) { return [k, CAT[k][0]]; }) },
        { name: 'description', label: '簡介', value: it ? it.description : '', placeholder: '一句話說明，例如：看海、拍照' },
        { name: 'place', label: 'Google Maps 地點', value: it ? App.placeQuery(it) : '', placeholder: '店名或地址，日文最準',
          help: '有填才會出現「地圖」「導航」按鈕' },
        { name: 'notes', label: '備註', type: 'textarea', rows: 2, value: it ? it.notes : '' }
      ],
      submitLabel: isNew ? '新增' : '儲存',
      onSave: function (o) {
        if (isNew) { App.addItem(day, o); U.toast('已新增'); }
        else { App.editItem(day, it.id, o); U.toast('已儲存'); }
        App.rerender();
      },
      onDelete: isNew ? null : function () { App.removeItem(day, it.id); U.toast('已刪除'); App.rerender(); },
      deleteConfirm: '確定要刪除「' + (it ? it.name : '') + '」嗎？'
    });
  }
  function findItem(id) { var d = T.days[App.selectedDay()]; return { day: d, it: App.dayItems(d).filter(function (x) { return x.id === id; })[0] }; }

  App.register('home', {
    render: function () {
      var idx = App.selectedDay(), day = T.days[idx], prog = App.dayProgress(day);
      return header(day) + dateStrip(idx) + todoBanner() + quickBar() +
        '<div class="home-cols"><div class="main-col">' +
        nextStopCard(day) +
        planSection(day, prog) + '</div>' +
        '<div class="side"><section class="section">' + staySection(day, idx) + '</section></div></div>';
    },
    bind: function (root) {
      var strip = root.querySelector('.date-strip');
      var sel = strip && strip.querySelector('[aria-pressed="true"]');
      if (sel) strip.scrollLeft = sel.offsetLeft - strip.clientWidth / 2 + sel.clientWidth / 2;
      root.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.day) { App.selectDay(+b.dataset.day); open = {}; App.rerender(); }
        else if (b.hasAttribute('data-editmode')) { editing = !editing; App.rerender(); }
        else if (b.dataset.move) { App.moveItem(T.days[App.selectedDay()], b.dataset.id, Number(b.dataset.move)); App.rerender(); }
        else if (b.dataset.edit) { var f1 = findItem(b.dataset.edit); if (f1.it) stopForm(f1.day, f1.it); }
        else if (b.dataset.del) {
          var f2 = findItem(b.dataset.del);
          if (f2.it && confirm('確定要刪除「' + f2.it.name + '」嗎？')) { App.removeItem(f2.day, f2.it.id); U.toast('已刪除'); App.rerender(); }
        }
        else if (b.hasAttribute('data-add')) stopForm(T.days[App.selectedDay()], null);
        else if (b.hasAttribute('data-reset')) {
          if (confirm('確定要還原這天原本的行程嗎？自己新增的卡片會被刪除。')) { App.resetDay(T.days[App.selectedDay()]); U.toast('已還原'); App.rerender(); }
        }
        else if (b.dataset.act === 'rec') { App.quickRecord(); }
        else if (b.dataset.open) { open[b.dataset.open] = !open[b.dataset.open]; App.rerender(); }
        else if (b.dataset.done) {
          var on = App.toggleDone(b.dataset.done); App.rerender();
          if (on) { var d = T.days[App.selectedDay()]; U.toast(App.dayProgress(d).complete ? '今天的行程全部完成，印章解鎖！' : '已完成，下一站已更新'); }
        }
        else if (b.dataset.priv) editPrivate(b.dataset.priv, b.dataset.label);
        else if (b.hasAttribute('data-vjw')) showVjw();
      });
    }
  });

  function editPrivate(key, label) {
    U.form({
      title: label, submitLabel: Sync.active() ? '儲存' : '儲存在這支手機',
      fields: [{ name: 'value', label: label, value: App.priv(key), help: Sync.active() ? '只會同步到你們兩人的手機，不會上傳到 GitHub。' : '只會存在這支手機的瀏覽器裡，不會上傳到 GitHub。' }],
      onSave: function (o) { S.update('private', {}, function (p) { if (o.value) p[key] = o.value; else delete p[key]; }); App.rerender(); }
    });
  }
  App.editPrivate = editPrivate;

  /* ---------- Visit Japan Web 入境 QR Code 截圖 ----------
     截圖存在手機的 IndexedDB；登入同步後也會傳到私人 bucket（不會上傳到 GitHub），id：vjw:shenny / vjw:jimmy */
  var vjwWho = S.get('vjw.who', 'shenny');
  function showVjw() {
    var C = T.couple || { a: 'Jimmy', b: 'Shenny' };
    var people = [['shenny', C.b], ['jimmy', C.a]];
    var root = U.openSheet('入境 QR Code', '<div class="vjw-box"></div>');
    var box = root.querySelector('.vjw-box');
    function draw() {
      var id = 'vjw:' + vjwWho, name = people.filter(function (p) { return p[0] === vjwWho; })[0][1];
      S.getPhotoUrl(id).catch(function () { return ''; }).then(function (src) {
        box.innerHTML =
          '<div class="seg" role="tablist" aria-label="選擇誰的 QR Code">' + people.map(function (p) {
            return '<button type="button" role="tab" data-who="' + p[0] + '" aria-selected="' + (p[0] === vjwWho) + '">' + esc(p[1]) + '</button>';
          }).join('') + '</div>' +
          (src
            ? '<figure class="vjw-qr"><img src="' + esc(src) + '" alt="' + esc(name) + ' 的 Visit Japan Web 入境 QR Code"></figure>' +
              '<p class="tiny muted" style="margin:0;text-align:center">把螢幕亮度調高，再給海關掃描</p>' +
              '<div class="btn-row"><label class="btn" style="cursor:pointer">' + ic('refresh', 16) + '更換截圖<input type="file" accept="image/*" class="sr-only" data-vjwfile></label>' +
              '<button type="button" class="btn btn-danger" data-vjwdel>' + ic('trash', 16) + '刪除</button></div>'
            : '<div class="vjw-empty">' + ic('qr', 40) + '<p style="margin:0">還沒有 ' + esc(name) + ' 的 QR Code 截圖</p>' +
              '<p class="tiny muted" style="margin:0">在 Visit Japan Web 顯示入境 QR Code 後截圖，再從這裡上傳</p></div>' +
              '<label class="btn btn-primary btn-block" style="cursor:pointer">' + ic('up', 16) + '上傳 ' + esc(name) + ' 的截圖<input type="file" accept="image/*" class="sr-only" data-vjwfile></label>') +
          '<p class="tiny muted" style="margin:0">' + (Sync.active() ? '截圖會同步到兩人的手機（私人空間，不會上傳到 GitHub）。看過一次之後，沒網路也能打開。' : '截圖只存在這支手機，不會上傳到 GitHub。兩人的都可以存在同一支手機，用上面切換。') + '</p>';
      });
    }
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.who) { vjwWho = b.dataset.who; S.set('vjw.who', vjwWho); draw(); }
      else if (b.hasAttribute('data-vjwdel')) {
        if (confirm('確定要刪除這張 QR Code 截圖嗎？')) S.deletePhoto('vjw:' + vjwWho).then(function () { U.toast('已刪除'); draw(); });
      }
    });
    box.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      // 存原圖不壓縮，QR Code 才不會糊掉
      S.deletePhoto('vjw:' + vjwWho).then(function () { return S.putPhoto('vjw:' + vjwWho, f); })
        .then(function () { U.toast('已存好'); draw(); })
        .catch(function () { U.toast('儲存失敗，請再試一次'); });
    });
    draw();
  }
  App.showVjw = showVjw;
})();
