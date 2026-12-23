/* =========================================================
   核心：頁面切換（hash 路由）、旅程共用邏輯
   網址格式：#/home、#/transport/car、#/tools/budget、#/memories/day/3
   ========================================================= */
window.App = (function () {
  'use strict';
  var T = window.TRIP, S = window.Store, U = window.UI;
  var pages = {};
  var current = { name: '', params: [] };

  function register(name, page) { pages[name] = page; }

  function parseHash() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    var parts = h.split('/').filter(Boolean).map(decodeURIComponent);
    var name = parts[0] && pages[parts[0]] ? parts[0] : 'home';
    return { name: name, params: parts.slice(1) };
  }

  function render(keepScroll) {
    var r = parseHash(), page = pages[r.name], root = document.getElementById('main');
    var changed = r.name !== current.name || r.params.join('/') !== current.params.join('/');
    var y = window.scrollY;
    current = r;
    try {
      // 換頁才有淡入動畫；同一頁重新整理內容（勾選、同步到新資料）不閃
      root.innerHTML = '<div class="page page-' + r.name + (changed ? '' : ' no-anim') + '">' + page.render(r.params) + '</div>';
      if (page.bind) page.bind(root.firstElementChild, r.params);  // 每次都是新的元素，事件不會重複綁定
    } catch (e) {
      console.error(e);
      root.innerHTML = '<div class="section" style="padding-top:40px"><div class="empty">這一頁暫時無法顯示，請重新整理。<br><small>' + U.esc(e.message) + '</small></div></div>';
    }
    document.querySelectorAll('[data-nav]').forEach(function (a) {
      if (a.getAttribute('data-nav') === r.name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (keepScroll || !changed) window.scrollTo(0, y); else window.scrollTo(0, 0);
  }
  function rerender() { render(true); }
  function go(path) { if (location.hash === '#/' + path) rerender(); else location.hash = '#/' + path; }

  /* ---------- 日期 ---------- */
  function dayIndexByDate(iso) {
    for (var i = 0; i < T.days.length; i++) if (T.days[i].date === iso) return i;
    return -1;
  }
  function defaultDayIndex() {
    var today = U.todayISO();
    if (today < T.startDate) return 0;
    if (today > T.endDate) return T.days.length - 1;
    var i = dayIndexByDate(today); return i < 0 ? 0 : i;
  }
  // 手動選的日期：同一天內重新整理會保留；隔天自動回到「今天」
  function selectedDay() {
    var s = S.get('home.selected', null);
    if (s && s.savedOn === U.todayISO() && T.days[s.index]) return s.index;
    return defaultDayIndex();
  }
  function selectDay(i) { S.set('home.selected', { index: i, savedOn: U.todayISO() }); }
  function isToday(day) { return day.date === U.todayISO(); }
  function tripStatus() {
    var t = U.todayISO();
    return t < T.startDate ? 'before' : (t > T.endDate ? 'after' : 'during');
  }

  /* ---------- 行程完成狀態 ---------- */
  function isDone(itemId) { return !!S.get('done', {})[itemId]; }
  function toggleDone(itemId) { return S.update('done', {}, function (d) { d[itemId] = !d[itemId]; if (!d[itemId]) delete d[itemId]; })[itemId]; }
  /* ---------- 自訂今日行程（新增／刪除／排序／編輯；登入同步後兩支手機共用）----------
     itin[日期] = { order:[id...], hidden:{id:true}, edits:{id:{...}}, custom:[{...}] }
     data.js 的原始行程不會被改；之後 data.js 更新，新增的項目也會自動出現 */
  function itinAll() { return S.get('itin', {}); }
  function itinOf(date) { var c = itinAll()[date] || {}; return { order: c.order || [], hidden: c.hidden || {}, edits: c.edits || {}, custom: c.custom || [] }; }
  function saveItin(date, fn) {
    S.update('itin', {}, function (all) {
      var c = itinOf(date); fn(c);
      if (!c.order.length && !c.custom.length && !Object.keys(c.hidden).length && !Object.keys(c.edits).length) delete all[date];
      else all[date] = c;
    });
  }
  function dayItems(day) {
    var c = itinOf(day.date);
    var list = day.itinerary.filter(function (it) { return !c.hidden[it.id]; }).map(function (it) {
      var e = c.edits[it.id]; if (!e) return it;
      return Object.assign({}, it, e, { edited: true });
    }).concat(c.custom.map(function (x) { return Object.assign({}, x, { custom: true }); }));
    if (!c.order.length) return list;
    var pos = {}; c.order.forEach(function (id, i) { pos[id] = i; });
    // 沒排過序的（例如 data.js 之後新增的）維持在原本相對位置
    return list.map(function (it, i) { return { it: it, k: pos[it.id] !== undefined ? pos[it.id] : (i - 0.5) }; })
      .sort(function (a, b) { return a.k - b.k; }).map(function (x) { return x.it; });
  }
  function isCustomized(day) { return !!itinAll()[day.date]; }
  // 車程只在「前後站跟原本一樣」時才顯示，順序改過的就不顯示（避免車程對不上）
  function origNeighbors(day) {
    var prev = {}, next = {};
    day.itinerary.forEach(function (it, i) { prev[it.id] = i ? day.itinerary[i - 1].id : null; next[it.id] = i < day.itinerary.length - 1 ? day.itinerary[i + 1].id : null; });
    return { prev: prev, next: next };
  }
  function moveItem(day, id, dir) {
    var ids = dayItems(day).map(function (x) { return x.id; }), i = ids.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return false;
    ids[i] = ids[j]; ids[j] = id;
    saveItin(day.date, function (c) { c.order = ids; });
    return true;
  }
  function removeItem(day, id) {
    saveItin(day.date, function (c) {
      var n = c.custom.length;
      c.custom = c.custom.filter(function (x) { return x.id !== id; });
      if (c.custom.length === n) { c.hidden[id] = true; delete c.edits[id]; }
      c.order = c.order.filter(function (x) { return x !== id; });
    });
    S.update('done', {}, function (d) { delete d[id]; });
  }
  // 新增：有填時間就依時間插到適當位置，沒時間放最後
  function addItem(day, v) {
    var it = { id: S.uid('c'), time: v.time || '', name: v.name, category: v.category || 'sight', description: v.description || '',
      notes: v.notes || '', mapQuery: v.place || '', navigable: !!v.place };
    var items = dayItems(day), ids = items.map(function (x) { return x.id; }), at = ids.length, t = U.toMinutes(it.time);
    if (t !== null) for (var i = 0; i < items.length; i++) { var m = U.toMinutes(items[i].time); if (m !== null && m > t) { at = i; break; } }
    ids.splice(at, 0, it.id);
    saveItin(day.date, function (c) { c.custom.push(it); c.order = ids; });
    return it;
  }
  function editItem(day, id, v) {
    saveItin(day.date, function (c) {
      var cu = c.custom.filter(function (x) { return x.id === id; })[0];
      if (cu) { cu.time = v.time; cu.name = v.name; cu.category = v.category; cu.description = v.description; cu.notes = v.notes; cu.mapQuery = v.place; cu.navigable = !!v.place; return; }
      var orig = day.itinerary.filter(function (x) { return x.id === id; })[0] || {}, e = {};
      ['time', 'name', 'category', 'description', 'notes'].forEach(function (k) { if ((orig[k] || '') !== v[k]) e[k] = v[k]; });
      if (v.place !== placeQuery(orig)) {   // 改了地點：改用新的搜尋字，不再用原本的固定地點
        Object.assign(e, { mapQuery: v.place, placeId: '', navigationUrl: '', mapUrl: '', parkingPlaceId: '', parkingName: '', latitude: null, longitude: null, navigable: !!v.place });
      }
      if (Object.keys(e).length) c.edits[id] = e; else delete c.edits[id];
    });
  }
  function resetDay(day) {
    var c = itinOf(day.date);
    S.update('done', {}, function (d) { c.custom.forEach(function (x) { delete d[x.id]; }); });
    S.update('itin', {}, function (all) { delete all[day.date]; });
  }

  function dayProgress(day) {
    var items = dayItems(day), n = items.length, done = items.filter(function (it) { return isDone(it.id); }).length;
    return { done: done, total: n, complete: n > 0 && done === n };
  }
  // 下一站：今天 → 第一個還沒按「完成」的行程；其他天 → 當日第一站
  function nextStop(day) {
    var items = dayItems(day);
    if (!items.length) return null;
    var today = isToday(day);
    if (!today) return { item: items[0], index: 0, label: '當日第一站', late: false };
    for (var i = 0; i < items.length; i++) {
      if (!isDone(items[i].id)) {
        var t = U.toMinutes(items[i].time);
        var late = t !== null && U.nowMinutes() > t + 90;
        var anyDone = items.some(function (x) { return isDone(x.id); });
        return { item: items[i], index: i, label: anyDone ? '下一站' : '今日第一站', late: late };
      }
    }
    return { item: null, index: -1, label: '今日行程完成', late: false };
  }

  /* ---------- 時間推算 ----------
     有填時間的站照填的；沒填的用「前一站時間＋停留＋車程」推算（畫面標「約」）。
     順序改過、不知道車程時就不推算，避免給錯時間。下一站有固定時間時，倒推最晚幾點要出發。 */
  var STAY = { food: 60, sight: 60, shopping: 60, stay: 20, transport: 30, rest: 60 };
  function spanMinutes(t) {   // '1.5–2 小時' → 105、'40 分鐘–1 小時' → 50
    var s = String(t || '').replace(/（.*?）/g, ''), n = [];
    var parts = s.split(/[–~]/), unitH = /小時/.test(parts[parts.length - 1]);
    parts.forEach(function (p) {
      var m = p.match(/[\d.]+/); if (!m) return;
      n.push(Number(m[0]) * (/小時/.test(p) || (!/分/.test(p) && unitH) ? 60 : 1));
    });
    return n.length ? Math.round(n.reduce(function (a, b) { return a + b; }, 0) / n.length) : null;
  }
  function driveMinutes(t) {  // '約 1 小時 50 分（…）' → 110、'步行即到' → 3
    var s = String(t || '').replace(/（.*?）/g, '');
    if (/即到/.test(s)) return 3;
    var h = s.match(/([\d.]+)\s*小時/), m = s.match(/(\d+)\s*分/);
    return h || m ? Math.round((h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0)) : null;
  }
  function hhmm(n) { n = ((n % 1440) + 1440) % 1440; return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); }
  // 回傳跟 dayItems 一樣順序的陣列：{ eta: 推算到達時間, leaveBy: 要到這一站最晚幾點出發 }（沒有就是空字串）
  function schedule(day) {
    var items = dayItems(day), nb = origNeighbors(day), out = [], free = null;   // free：前一站結束的時間（分鐘）
    items.forEach(function (it, i) {
      var r = { eta: '', leaveBy: '' }, prev = items[i - 1], fixed = U.toMinutes(it.time), gap = null, walk = false;
      out.push(r);
      if (it.noEta) { if (i > 0) free = null; return; }
      var first = !prev || (i === 1 && prev.noEta);
      if (U.has(it.departDrive) && (first || nb.prev[it.id] === prev.id)) { gap = driveMinutes(it.departDrive); walk = /^步行/.test(it.departDrive); }
      else if (!first && nb.next[prev.id] === it.id) {
        gap = prev.driveMin != null ? prev.driveMin : driveMinutes(prev.driveTime);
        if (gap === null && !it.navigable && !U.has(prev.driveTime)) gap = 0;   // 同一個地方（例如機場裡）
        walk = /^(園區內)?步行/.test(String(prev.driveTime || ''));
      }
      if (first && free === null && day.start && !it.custom) { free = U.toMinutes(day.start); if (gap === null) gap = 0; }
      if (fixed !== null) {
        // 開車多抓 10 分鐘停車，走路多抓 5 分鐘
        if (gap) r.leaveBy = hhmm(Math.floor((fixed - gap - (walk ? 5 : 10)) / 5) * 5);
      } else if (free !== null && gap !== null) {
        var t = Math.max(free + gap, U.toMinutes(it.notBefore) || 0);
        r.eta = hhmm(Math.round(t / 5) * 5);
        fixed = t;
      }
      var stay = it.stayMin != null ? it.stayMin : spanMinutes(it.duration);
      free = fixed === null ? null : fixed + (stay === null ? (STAY[it.category] || 60) : stay);
    });
    return out;
  }

  // 一個地點的資訊：行程項目會沿用對應的餐廳（restaurantId）或住宿（stayId）
  function placeOf(x) {
    if (!x) return { q: '', id: '', mapUrl: '', parkingId: '', parkingName: '' };
    var isItem = 'category' in x, src = x;
    if (!x.placeId && !x.mapQuery) {
      if (x.restaurantId) src = restaurant(x.restaurantId) || x;
      else if (x.stayId) src = accommodation(x.stayId) || x;
    }
    var q = src.mapQuery || src.address || src.nameJa || (isItem && src === x ? '' : src.name) || '';
    return { q: q, id: src.placeId || '', mapUrl: src.mapUrl || '',
      parkingId: x.parkingPlaceId || src.parkingPlaceId || '', parkingName: x.parkingName || src.parkingName || '' };
  }
  function placeQuery(it) { return placeOf(it).q; }
  // 地圖：直接打開 Google Maps 的地點頁（店家資訊、照片、評論）
  function mapUrl(x) {
    var p = placeOf(x);
    if (p.mapUrl) return p.mapUrl;
    return p.q ? U.mapsUrl(p.q, p.id) : '';
  }
  // 導航：有指定停車場就導到停車場
  function routePoint(x) {
    var p = placeOf(x);
    if (p.parkingId) return { q: p.parkingName || p.q, id: p.parkingId };
    if (x.latitude && x.longitude) return { q: x.latitude + ',' + x.longitude, id: '' };
    return p.q ? { q: p.q, id: p.id } : null;
  }
  function navUrl(x) {
    if (x.navigationUrl) return x.navigationUrl;
    var r = routePoint(x); return r ? U.dirUrl(r.q, r.id) : '';
  }

  /* ---------- 住宿 ---------- */
  function accommodation(id) {
    if (!id) return null;
    var base = T.accommodations.filter(function (a) { return a.id === id; })[0];
    if (!base) return null;
    return Object.assign({}, base, S.get('stay.edits', {})[id] || {});
  }

  /* ---------- 餐廳（資料檔 + 自己新增 / 修改 / 刪除） ---------- */
  // 只記錄「跟程式碼不一樣」的欄位，之後程式碼更新其他欄位（例如營業時間）手機也會看到
  function diffFromBase(base, r) {
    var d = {};
    Object.keys(r).forEach(function (k) { if (JSON.stringify(r[k]) !== JSON.stringify(base[k])) d[k] = r[k]; });
    return d;
  }
  function baseRestaurant(id) { return T.restaurants.filter(function (b) { return b.id === id; })[0]; }
  (function migrateFoodEdits() {
    if (S.get('food.edits.v2', false)) return;
    S.update('food.edits', {}, function (e) {
      Object.keys(e).forEach(function (id) { var b = baseRestaurant(id); if (b) e[id] = diffFromBase(b, e[id]); });
    });
    S.set('food.edits.v2', true);
  })();
  function restaurants() {
    var edits = S.get('food.edits', {}), deleted = S.get('food.deleted', []), custom = S.get('food.custom', []);
    return T.restaurants.concat(custom)
      .filter(function (r) { return deleted.indexOf(r.id) < 0; })
      .map(function (r) { return Object.assign({}, r, edits[r.id] || {}); });
  }
  function restaurant(id) { return restaurants().filter(function (r) { return r.id === id; })[0] || null; }
  function saveRestaurant(r) {
    var isBase = T.restaurants.some(function (b) { return b.id === r.id; });
    if (isBase) S.update('food.edits', {}, function (e) { e[r.id] = diffFromBase(baseRestaurant(r.id), r); });
    else S.update('food.custom', [], function (list) {
      var i = list.findIndex(function (x) { return x.id === r.id; });
      if (i >= 0) list[i] = r; else list.push(r);
    });
  }
  function deleteRestaurant(id) {
    var isBase = T.restaurants.some(function (b) { return b.id === id; });
    if (isBase) S.update('food.deleted', [], function (d) { if (d.indexOf(id) < 0) d.push(id); });
    else S.update('food.custom', [], function (list) { return list.filter(function (x) { return x.id !== id; }); });
  }
  function isFav(id) { return !!S.get('food.fav', {})[id]; }
  function toggleFav(id) { return S.update('food.fav', {}, function (f) { f[id] = !f[id]; if (!f[id]) delete f[id]; })[id]; }

  /* ---------- 私人資訊（不放進 GitHub；登入同步後只存在兩人的私人資料庫） ---------- */
  function priv(key) { return S.get('private', {})[key] || ''; }

  /* ---------- 天氣 ---------- */
  var WMO = {
    0: ['晴', 'sun'], 1: ['晴時多雲', 'partly'], 2: ['多雲', 'partly'], 3: ['陰', 'cloud'], 45: ['霧', 'cloud'], 48: ['霧', 'cloud'],
    51: ['毛毛雨', 'rain'], 53: ['毛毛雨', 'rain'], 55: ['毛毛雨', 'rain'], 61: ['小雨', 'rain'], 63: ['雨', 'rain'], 65: ['大雨', 'rain'],
    80: ['陣雨', 'rain'], 81: ['陣雨', 'rain'], 82: ['大陣雨', 'rain'], 95: ['雷雨', 'rain'], 96: ['雷雨', 'rain'], 99: ['雷雨', 'rain']
  };
  // 那霸 3 月往年平均（氣象廳 1991–2020 平年值：最高約 21.9°、最低約 17°），還沒有預報時先顯示這個
  var CLIMATE = { status: '3 月平均', icon: 'partly', temp: '17–22°', rain: '', source: 'climate' };
  function weather(day) {
    var w = S.get('weather', {})[day.date];
    if (w) return w;
    var base = day.weather || {};
    if (base.status || base.temp) return Object.assign({ source: '' }, base);
    return Object.assign({}, CLIMATE);
  }
  function saveWeather(date, w) { S.update('weather', {}, function (all) { all[date] = w; }); }
  function dayPlace(day) { var L = T.weatherLocations; return L[day.wx] || L.naha; }
  // 日落時間（日本時間），用天文公式算，不用網路；跟氣象廳公布的時間差在 1–2 分鐘內
  function sunset(day) {
    var L = dayPlace(day), p = day.date.split('-'), rad = Math.PI / 180;
    var n = Math.round((Date.UTC(+p[0], p[1] - 1, +p[2]) - Date.UTC(+p[0], 0, 1)) / 864e5);
    var g = 2 * Math.PI / 365 * (n + 0.25);
    var eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    var dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    var ha = Math.acos(Math.cos(90.833 * rad) / (Math.cos(L.latitude * rad) * Math.cos(dec)) - Math.tan(L.latitude * rad) * Math.tan(dec)) / rad;
    return hhmm(Math.round(720 - 4 * (L.longitude - ha) - eq + 540));
  }
  // 免費的 Open-Meteo 預報（不需金鑰）；一次抓三個地點，每天用當天所在地的；只會更新「16 天內」的日期
  function fetchWeather() {
    var ids = Object.keys(T.weatherLocations), L = ids.map(function (k) { return T.weatherLocations[k]; });
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + L.map(function (x) { return x.latitude; }).join(',') + '&longitude=' + L.map(function (x) { return x.longitude; }).join(',') +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=' + L.map(function () { return 'Asia%2FTokyo'; }).join(',') + '&forecast_days=16';
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('天氣服務暫時無法使用'); return r.json(); }).then(function (j) {
      var n = 0, now = new Date().toISOString(), all = Array.isArray(j) ? j : [j];
      T.days.forEach(function (day) {
        var date = day.date, d = (all[ids.indexOf(day.wx)] || all[0]).daily, i = d.time.indexOf(date);
        if (i < 0 || d.temperature_2m_max[i] == null) return;
        var old = S.get('weather', {})[date] || {};   // 自己填的穿衣建議、雨備要留著
        var m = WMO[d.weather_code[i]] || ['—', 'cloud'];
        saveWeather(date, { status: m[0], icon: m[1], temp: Math.round(d.temperature_2m_min[i]) + '–' + Math.round(d.temperature_2m_max[i]) + '°',
          rain: d.precipitation_probability_max[i] == null ? '' : d.precipitation_probability_max[i] + '%', source: 'auto', updatedAt: now, outfit: old.outfit || '', planB: old.planB || '' });
        n++;
      });
      S.set('weather.fetchedAt', now);
      return n;
    });
  }
  // 旅行日期進入 16 天預報範圍時，打開網站就自動更新（最多每 3 小時一次）
  function inForecastRange() {
    var t = U.todayISO(), start = new Date(T.startDate + 'T00:00:00');
    start.setDate(start.getDate() - 15);
    var s = start.getFullYear() + '-' + String(start.getMonth() + 1).padStart(2, '0') + '-' + String(start.getDate()).padStart(2, '0');
    return t >= s && t <= T.endDate;
  }
  function weatherIcon(w) { return w && w.icon ? w.icon : 'partly'; }

  /* ---------- 匯率 ---------- */
  // 還沒取得匯率時的預設參考值（2026 年台銀日圓約 0.20），有網路會自動換成即時匯率
  var DEFAULT_RATE = 0.2;
  function fx() {
    var f = S.get('fx', { rate: '', updatedAt: '', source: '' });
    return Number(f.rate) > 0 ? f : { rate: DEFAULT_RATE, updatedAt: '', source: 'default' };
  }
  function fetchRate() {
    return fetch('https://open.er-api.com/v6/latest/JPY').then(function (r) { if (!r.ok) throw new Error('匯率服務暫時無法使用'); return r.json(); })
      .then(function (j) {
        var rate = j && j.rates && j.rates.TWD; if (!rate) throw new Error('取不到台幣匯率');
        var v = { rate: Number(rate.toFixed(4)), updatedAt: new Date().toISOString(), source: 'auto' };
        S.set('fx', v); return v;
      });
  }

  /* ---------- 印章：當天行程全部完成，或手動蓋章 ---------- */
  function stampOn(i) {
    var manual = S.get('stamps', {});
    if (manual[i] === false) return false;
    return !!manual[i] || dayProgress(T.days[i]).complete;
  }

  function fmtTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  /* ---------- 忙碌中：正在打字、開著視窗、處理照片時，網站更新先等一下 ---------- */
  var holds = 0;
  function hold(n) { holds = Math.max(0, holds + n); }
  function busy() {
    var a = document.activeElement;
    return holds > 0 || !document.getElementById('sheet').hidden || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }

  /* ---------- 自動更新天氣、匯率（有網路時，背景進行） ---------- */
  function hoursSince(iso) { return iso ? (Date.now() - new Date(iso).getTime()) / 36e5 : Infinity; }
  function safeRerender() {
    // 正在輸入時不重畫，避免打字到一半被清掉
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    rerender();
  }
  function autoRefresh() {
    if (navigator.onLine === false) return;
    var jobs = [];
    if (inForecastRange() && hoursSince(S.get('weather.fetchedAt', '')) > 3) jobs.push(fetchWeather());
    var f = S.get('fx', {});
    if (f.source !== 'manual' && hoursSince(f.updatedAt) > 6) jobs.push(fetchRate());
    if (!jobs.length) return;
    Promise.all(jobs.map(function (p) { return p.catch(function () {}); })).then(safeRerender);
  }

  function start() {
    window.addEventListener('hashchange', function () { U.closeSheet(); render(false); });
    if (!location.hash) history.replaceState(null, '', '#/home');
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    // 點工具列圖示：一律回到該頁最上面（點目前所在的頁面也會滑回頂端）
    document.querySelectorAll('[data-nav]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        if (a.getAttribute('href') !== location.hash) return;  // 換頁：交給 hashchange，會自動回到頂端
        e.preventDefault();
        U.closeSheet();
        var smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
      });
    });
    render(false);
    autoRefresh();
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') autoRefresh(); });
    window.addEventListener('online', autoRefresh);
    if (S.persistPhotos) S.persistPhotos();
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      // 有新版時自動換上：打開網站、或從背景切回來時都會檢查一次
      var hadController = !!navigator.serviceWorker.controller, reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!hadController || reloaded) return;
        reloaded = true;
        (function go() { if (busy()) setTimeout(go, 2000); else location.reload(); })();
      });
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
        reg.update().catch(function () {});
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') reg.update().catch(function () {});
        });
      }).catch(function () {});
    }
  }

  return {
    register: register, start: start, rerender: rerender, go: go,
    selectedDay: selectedDay, selectDay: selectDay, isToday: isToday, tripStatus: tripStatus, dayIndexByDate: dayIndexByDate,
    isDone: isDone, toggleDone: toggleDone, dayProgress: dayProgress, nextStop: nextStop, schedule: schedule, hold: hold, dayPlace: dayPlace, sunset: sunset, navUrl: navUrl, placeQuery: placeQuery, placeOf: placeOf, mapUrl: mapUrl, routePoint: routePoint,
    dayItems: dayItems, isCustomized: isCustomized, origNeighbors: origNeighbors, moveItem: moveItem, removeItem: removeItem, addItem: addItem, editItem: editItem, resetDay: resetDay,
    accommodation: accommodation,
    restaurants: restaurants, restaurant: restaurant, saveRestaurant: saveRestaurant, deleteRestaurant: deleteRestaurant, isFav: isFav, toggleFav: toggleFav,
    priv: priv, weather: weather, saveWeather: saveWeather, fetchWeather: fetchWeather, weatherIcon: weatherIcon,
    fx: fx, fetchRate: fetchRate, stampOn: stampOn, fmtTime: fmtTime
  };
})();
