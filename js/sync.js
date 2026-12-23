/* =========================================================
   兩人同步：Supabase（和「鳴日之心 家庭小窩」共用同一個專案與家庭）
   - 資料一樣先存在手機（沒網路也能用），有網路時才上傳／下載
   - 每個項目（一篇日記、一筆記帳、一個清單項目）各自一筆，兩人同時改不同項目不會互蓋
   - 照片放在私人 bucket，只用 10 分鐘的簽名網址下載，下載後存在手機
   - 不使用任何外部套件，直接呼叫 Supabase 的 REST API
   ========================================================= */
window.Sync = (function () {
  'use strict';
  var URL_BASE = 'https://bosjfrlrfstshdcymucq.supabase.co';
  var KEY = 'sb_publishable_ufrEuP3CP98swUo7cRMauQ_0zSk14tu';  // Publishable key（公開也沒關係，權限由 RLS 把關）
  var BUCKET = 'okinawa-photos';
  var TABLE = 'okinawa_entries';
  var P = 'okinawa-love-sync:';   // 另一個前綴：登入資訊不會被「匯出備份」帶走
  var POLL_MS = 20000;

  // 防呆：前端絕對不能放 Secret key
  var keyOk = !/^sb_secret_/.test(KEY) && KEY.indexOf('service_role') < 0;
  if (!keyOk) console.error('偵測到 Secret key，同步已停用。請立刻到 Supabase 輪替金鑰，前端只能放 Publishable key。');

  /* ---------- 要同步的資料與格式 ----------
     days：日記，每天的每一欄一筆（'5:shenny'），兩人同時寫不同欄不會互蓋；
       舊版是整天一筆（'5'），讀到時只補還沒有的欄位
     map：物件，每個屬性一筆；list：有 id 的陣列，每項一筆（保留順序）；
     set：字串陣列，每個字串一筆；budget：{ total, records[] } */
  var KINDS = {
    'journal': 'days', 'done': 'map', 'itin': 'map', 'private': 'map', 'stamps': 'map',
    'food.edits': 'map', 'food.fav': 'map', 'stay.edits': 'map', 'car.check': 'map', 'todo.done': 'map', 'files': 'map',
    'photos': 'list', 'packing': 'list', 'shopping': 'list', 'notes': 'list', 'contacts': 'list', 'food.custom': 'list',
    'food.deleted': 'set', 'packing.seeded': 'set',
    'budget': 'budget'
  };
  function tracks(key) { return keyOk && Object.prototype.hasOwnProperty.call(KINDS, key); }

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  function toEntries(key, v) {
    var k = KINDS[key], out = {};
    if (v == null) return out;
    if (k === 'days') {
      Object.keys(v).forEach(function (d) {
        if (v[d] && typeof v[d] === 'object') Object.keys(v[d]).forEach(function (f) { if (f !== 'updatedAt' && v[d][f] !== undefined) out[d + ':' + f] = v[d][f]; });
      });
      Object.keys(v).forEach(function (id) { if (id.indexOf(':') > 0) out[id] = v[id]; });
      return out;
    }
    if (k === 'map') { if (typeof v === 'object' && !Array.isArray(v)) Object.keys(v).forEach(function (p) { if (v[p] !== undefined) out[p] = clone(v[p]); }); }
    else if (k === 'list') { if (Array.isArray(v)) v.forEach(function (x, i) { if (x && x.id != null) { var c = clone(x); c._o = i; out[String(x.id)] = c; } }); }
    else if (k === 'set') { if (Array.isArray(v)) v.forEach(function (s, i) { out[String(s)] = { _o: i }; }); }
    else if (k === 'budget') {
      if (v.total !== undefined && v.total !== '') out.total = v.total;
      (v.records || []).forEach(function (r, i) { if (r && r.id != null) { var c = clone(r); c._o = i; out['r:' + r.id] = c; } });
    }
    return out;
  }
  function byOrder(e) {
    return Object.keys(e).sort(function (a, b) {
      var oa = e[a] && e[a]._o, ob = e[b] && e[b]._o;
      oa = typeof oa === 'number' ? oa : 1e9; ob = typeof ob === 'number' ? ob : 1e9;
      return oa - ob || (a < b ? -1 : a > b ? 1 : 0);
    });
  }
  function strip(x) { var c = clone(x); delete c._o; return c; }
  function fromEntries(key, e, current) {
    var k = KINDS[key];
    if (k === 'days') {
      var j = {};
      Object.keys(e).forEach(function (id) { var p = id.split(':'); (j[p[0]] = j[p[0]] || {})[p[1]] = e[id]; });
      Object.keys(j).forEach(function (d) { var c = current && current[d]; if (c && c.updatedAt) j[d].updatedAt = c.updatedAt; });
      return j;
    }
    if (k === 'map') { var m = {}; Object.keys(e).forEach(function (p) { m[p] = clone(e[p]); }); return m; }
    if (k === 'list') {
      var ids = byOrder(e);
      if (!ids.length && current == null) return current;   // 例如行李清單還沒建立：維持「還沒建立」
      return ids.map(function (id) { return strip(e[id]); });
    }
    if (k === 'set') { var s = byOrder(e); return (!s.length && current == null) ? current : s; }
    if (k === 'budget') {
      var b = Object.assign({}, current && typeof current === 'object' ? current : {});
      b.total = e.total !== undefined ? e.total : '';
      b.records = byOrder(e).filter(function (id) { return id.indexOf('r:') === 0; }).map(function (id) { return strip(e[id]); });
      return b;
    }
    return current;
  }

  /* ---------- 這支手機的同步狀態 ---------- */
  function lget(k, f) { try { var r = localStorage.getItem(P + k); return r === null ? f : JSON.parse(r); } catch (e) { return f; } }
  function lset(k, v) { try { if (v === undefined) localStorage.removeItem(P + k); else localStorage.setItem(P + k, JSON.stringify(v)); } catch (e) {} }

  var state = {
    status: 'off',          // off | idle | syncing | offline | error | needjoin | expired
    message: '',
    lastSync: lget('lastSync', ''),
    busy: false
  };
  var listeners = [];
  function emit() { listeners.forEach(function (fn) { try { fn(state); } catch (e) {} }); }
  function setStatus(s, msg) { state.status = s; state.message = msg || ''; emit(); }

  function session() { return lget('session', null); }
  function hid() { return lget('hid', ''); }
  function signedIn() { return !!session(); }
  function active() { return keyOk && signedIn() && !!hid(); }
  function userEmail() { var s = session(); return s && s.user ? s.user.email : ''; }

  /* ---------- 待上傳佇列 ---------- */
  function outbox() { return lget('outbox', {}); }
  var seq = Date.now();
  function queueEntry(key, item, value, deleted) {
    var o = outbox();
    o[key + '\u0000' + item] = { key: key, item_id: item, value: deleted ? null : value, deleted: !!deleted, seq: ++seq };
    lset('outbox', o);
  }
  function pendingCount() { return Object.keys(outbox()).length + Object.keys(lget('uploads', {})).length + lget('fileDeletes', []).length; }

  // Store 寫入時呼叫：比較前後差異，只把有變動的項目排進佇列
  function onLocalChange(key, prev, next) {
    if (!tracks(key) || !active()) return;
    var a = toEntries(key, prev), b = toEntries(key, next);
    Object.keys(b).forEach(function (id) { if (!(id in a) || !same(a[id], b[id])) queueEntry(key, id, b[id], false); });
    Object.keys(a).forEach(function (id) { if (!(id in b)) queueEntry(key, id, null, true); });
    schedule(1500);
  }

  /* ---------- 連線 ---------- */
  function friendly(err) {
    var m = (err && err.message) || String(err || '');
    if (/Failed to fetch|NetworkError|Load failed|network/i.test(m) || navigator.onLine === false) return '目前沒有網路，資料先存在手機，有網路會自動同步';
    if (/Invalid login credentials/i.test(m)) return 'Email 或密碼不正確';
    if (/Email not confirmed/i.test(m)) return '這個帳號還沒啟用，請到 Supabase 勾選 Auto Confirm 或確認信箱';
    if (/invalid or expired invitation/i.test(m)) return '邀請碼不正確或已過期，請在家庭小窩重新產生一組';
    if (/already in a household/i.test(m)) return '這個帳號已經加入一個家庭了';
    if (/okinawa_entries|relation .* does not exist|schema cache|Could not find/i.test(m)) return '資料庫還沒更新：請先在 Supabase 執行 okinawa_sync.sql';
    if (/Bucket not found/i.test(m)) return '照片空間還沒建立：請先在 Supabase 執行 okinawa_sync.sql';
    if (/row-level security|permission denied|42501|403/i.test(m)) return '權限不足：這個帳號可能不在同一個家庭';
    if (/should be at least|Password should/i.test(m)) return '新密碼至少要 6 個字';
    if (/same_password|different from the old/i.test(m)) return '新密碼不能跟舊密碼一樣';
    return m || '發生錯誤，請稍後再試';
  }
  function asError(res, body) {
    var msg = body && (body.msg || body.message || body.error_description || body.error) || ('HTTP ' + res.status);
    var e = new Error(msg); e.status = res.status; return e;
  }
  function call(method, path, body, headers, raw) {
    var h = Object.assign({ apikey: KEY }, headers || {});
    if (body !== undefined && !raw) h['Content-Type'] = 'application/json';
    return fetch(URL_BASE + path, { method: method, headers: h, body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)) })
      .then(function (res) {
        var ct = res.headers.get('content-type') || '';
        var parse = ct.indexOf('json') >= 0 ? res.json().catch(function () { return null; }) : res.text().catch(function () { return ''; });
        return parse.then(function (b) { if (!res.ok) throw asError(res, b); return b; });
      });
  }
  function saveSession(s) {
    if (!s || !s.access_token) return null;
    var out = { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || (Math.floor(Date.now() / 1000) + (s.expires_in || 3600)), user: { id: s.user.id, email: s.user.email } };
    lset('session', out); return out;
  }
  var refreshing = null;
  function token() {
    var s = session(); if (!s) return Promise.reject(new Error('還沒登入'));
    if (s.expires_at - 90 > Date.now() / 1000) return Promise.resolve(s.access_token);
    if (!refreshing) {
      refreshing = call('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh_token })
        .then(function (r) { return saveSession(Object.assign({ user: s.user }, r)).access_token; })
        .catch(function (e) {
          if (e.status === 400 || e.status === 401) { lset('session', undefined); setStatus('expired', '登入已過期，請重新登入（資料都還在手機裡）'); }
          throw e;
        })
        .then(function (t) { refreshing = null; return t; }, function (e) { refreshing = null; throw e; });
    }
    return refreshing;
  }
  function authed(method, path, body, headers, raw) {
    return token().then(function (t) { return call(method, path, body, Object.assign({ Authorization: 'Bearer ' + t }, headers || {}), raw); });
  }

  /* ---------- 登入／登出／家庭 ---------- */
  function signIn(email, password) {
    if (!keyOk) return Promise.reject(new Error('同步已停用（金鑰設定錯誤）'));
    return call('POST', '/auth/v1/token?grant_type=password', { email: email, password: password })
      .then(function (r) { saveSession(r); return loadHousehold(); })
      .then(function () { syncNow(); return state; })
      .catch(function (e) { throw new Error(friendly(e)); });
  }
  function loadHousehold() {
    var s = session();
    return authed('GET', '/rest/v1/household_members?select=household_id&user_id=eq.' + encodeURIComponent(s.user.id))
      .then(function (rows) {
        var h = rows && rows[0] && rows[0].household_id;
        if (h !== hid()) { lset('hid', h || undefined); lset('linked', undefined); lset('cursor', undefined); }
        if (!h) setStatus('needjoin', '這個帳號還沒加入家庭：請輸入家庭小窩的邀請碼');
        return h;
      });
  }
  function joinWithCode(code) {
    return authed('POST', '/rest/v1/rpc/accept_invitation', { p_code: code })
      .then(loadHousehold)
      .then(function () { syncNow(); })
      .catch(function (e) { throw new Error(friendly(e)); });
  }
  function changePassword(pw) {
    return authed('PUT', '/auth/v1/user', { password: pw }).catch(function (e) { throw new Error(friendly(e)); });
  }
  function signOut() {
    var s = session();
    if (s) call('POST', '/auth/v1/logout', {}, { Authorization: 'Bearer ' + s.access_token }).catch(function () {});
    ['session', 'hid', 'linked', 'cursor', 'outbox', 'uploads', 'fileDeletes', 'lastSync'].forEach(function (k) { lset(k, undefined); });
    state.lastSync = ''; setStatus('off');
  }

  /* ---------- 套用雲端的資料到手機 ---------- */
  function applyRows(rows, firstLink) {
    var byKey = {}, ob = outbox(), changed = false;
    rows.forEach(function (r) { if (tracks(r.key)) (byKey[r.key] = byKey[r.key] || []).push(r); });
    var photoRev = lget('photoRev', {}), uploads = lget('uploads', {});
    Object.keys(KINDS).forEach(function (key) {
      var list = byKey[key] || [];
      if (!list.length && !firstLink) return;
      var cur = Store.get(key, null), e = toEntries(key, cur), localOnly = firstLink ? clone(e) : null;
      if (firstLink) e = {};   // 第一次連線：以雲端為主，再把手機裡雲端沒有的項目補上去
      var dead = {}, legacy = [];
      list.forEach(function (r) {
        if (KINDS[key] === 'days' && r.item_id.indexOf(':') < 0) { if (!r.deleted && r.value) legacy.push(r); return; }
        if (!firstLink && ob[key + '\u0000' + r.item_id]) return;   // 這支手機有還沒上傳的修改：以手機為準
        if (r.deleted) { delete e[r.item_id]; dead[r.item_id] = true; } else e[r.item_id] = r.value;
        if (key === 'files' && !uploads[r.item_id]) {
          var rev = r.deleted ? null : r.value && r.value.rev;
          if (photoRev[r.item_id] && photoRev[r.item_id] !== rev) { Store.dropPhotoLocal(r.item_id); delete photoRev[r.item_id]; changed = true; }
        }
      });
      legacy.forEach(function (r) { Object.keys(r.value).forEach(function (f) { var id = r.item_id + ':' + f; if (f !== 'updatedAt' && !(id in e)) e[id] = r.value[f]; }); });
      if (firstLink) {
        var seen = {};
        if (key === 'packing') Object.keys(e).forEach(function (id) { seen[e[id].owner + '|' + e[id].name] = true; });
        Object.keys(localOnly).forEach(function (id) {
          if (id in e || dead[id]) return;
          if (key === 'packing' && seen[localOnly[id].owner + '|' + localOnly[id].name]) return;   // 同名行李項目不重複
          if (key === 'files') return;   // 照片索引由上傳流程重建
          var v = localOnly[id];
          if (v && typeof v === 'object' && typeof v._o === 'number') v._o += 10000;   // 手機獨有的項目排在後面
          e[id] = v; queueEntry(key, id, v, false);
        });
      }
      var next = fromEntries(key, e, cur);
      if (!same(next, cur)) { Store.setLocal(key, next); changed = true; }
    });
    lset('photoRev', photoRev);
    return changed;
  }

  function pullAll(since) {
    var h = hid(), out = [];
    function page(offset) {
      var q = '/rest/v1/' + TABLE + '?select=key,item_id,value,deleted,updated_at&household_id=eq.' + h +
        (since ? '&updated_at=gt.' + encodeURIComponent(since) : '') + '&order=updated_at.asc,key.asc,item_id.asc&limit=1000&offset=' + offset;
      return authed('GET', q).then(function (rows) {
        out = out.concat(rows || []);
        return rows && rows.length === 1000 ? page(offset + 1000) : out;
      });
    }
    return page(0);
  }

  function pushOutbox() {
    var o = outbox(), keys = Object.keys(o), h = hid();
    if (!keys.length) return Promise.resolve();
    var chunks = [];
    for (var i = 0; i < keys.length; i += 200) chunks.push(keys.slice(i, i + 200));
    return chunks.reduce(function (p, ks) {
      return p.then(function () {
        var snap = ks.map(function (k) { return o[k]; });
        var body = snap.map(function (x) { return { household_id: h, key: x.key, item_id: x.item_id, value: x.value, deleted: x.deleted }; });
        return authed('POST', '/rest/v1/' + TABLE + '?on_conflict=household_id,key,item_id', body, { Prefer: 'resolution=merge-duplicates,return=minimal' })
          .then(function () {
            var now = outbox();
            ks.forEach(function (k, n) { if (now[k] && now[k].seq === snap[n].seq) delete now[k]; });
            lset('outbox', now);
          });
      });
    }, Promise.resolve());
  }

  /* ---------- 照片 ---------- */
  var OK_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  function fileName(id, ext) { return String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100) + '.' + (ext || 'jpg'); }
  function objPath(id, ext) { return hid() + '/' + fileName(id, ext); }
  function encPath(p) { return p.split('/').map(encodeURIComponent).join('/'); }

  function onPhotoSaved(id) {
    if (!active()) return;
    var u = lget('uploads', {}); u[id] = true; lset('uploads', u);
    // 同一張（例如換掉 QR Code 截圖）如果有等著刪除的舊檔，取消刪除
    var del = lget('fileDeletes', []).filter(function (p) { return p.split('/')[1].replace(/\.\w+$/, '') !== fileName(id).replace(/\.\w+$/, ''); });
    lset('fileDeletes', del);
    schedule(1500);
  }
  function onPhotoDeleted(id) {
    if (!active()) return;
    var u = lget('uploads', {}); delete u[id]; lset('uploads', u);
    var f = Store.get('files', {})[id];
    if (f) {
      var d = lget('fileDeletes', []); d.push(objPath(id, f.ext)); lset('fileDeletes', d);
      Store.update('files', {}, function (m) { delete m[id]; });
    }
    var r = lget('photoRev', {}); delete r[id]; lset('photoRev', r);
    schedule(1500);
  }
  function pushFiles() {
    var dels = lget('fileDeletes', []);
    var p = dels.length
      ? authed('DELETE', '/storage/v1/object/' + BUCKET, { prefixes: dels }).then(function () {
          var now = lget('fileDeletes', []).filter(function (x) { return dels.indexOf(x) < 0; }); lset('fileDeletes', now);
        })
      : Promise.resolve();
    return p.then(function () {
      var ids = Object.keys(lget('uploads', {}));
      return ids.reduce(function (q, id) {
        return q.then(function () {
          return Store.getPhotoBlob(id).then(function (blob) {
            var u = lget('uploads', {});
            if (!blob) { delete u[id]; lset('uploads', u); return; }
            var ext = OK_TYPES[blob.type];
            if (!ext || blob.size > 5242880) { delete u[id]; lset('uploads', u); console.warn('照片格式或大小不支援上傳，只存在這支手機', id); return; }
            var prev = Store.get('files', {})[id];
            return authed('POST', '/storage/v1/object/' + BUCKET + '/' + encPath(objPath(id, ext)), blob, { 'Content-Type': blob.type, 'x-upsert': 'true', 'cache-control': '3600' }, true)
              .then(function () {
                var rev = Store.uid('r'), pr = lget('photoRev', {}); pr[id] = rev; lset('photoRev', pr);
                var now = lget('uploads', {}); delete now[id]; lset('uploads', now);
                if (prev && prev.ext && prev.ext !== ext) { var d = lget('fileDeletes', []); d.push(objPath(id, prev.ext)); lset('fileDeletes', d); }
                Store.update('files', {}, function (m) { m[id] = { rev: rev, ext: ext }; });
              });
          });
        });
      }, Promise.resolve());
    });
  }
  var downloading = {};
  function fetchPhoto(id) {
    if (!active() || navigator.onLine === false) return Promise.resolve(null);
    var f = Store.get('files', {})[id];
    if (!f || !f.rev) return Promise.resolve(null);
    if (downloading[id]) return downloading[id];
    downloading[id] = authed('POST', '/storage/v1/object/sign/' + BUCKET + '/' + encPath(objPath(id, f.ext)), { expiresIn: 600 })
      .then(function (r) {
        var u = r && (r.signedURL || r.signedUrl); if (!u) throw new Error('沒有拿到照片網址');
        return fetch(URL_BASE + '/storage/v1' + (u.charAt(0) === '/' ? u : '/' + u));
      })
      .then(function (res) { if (!res.ok) throw new Error('照片下載失敗'); return res.blob(); })
      .then(function (blob) {
        return Store.putPhotoLocal(id, blob).then(function () { var pr = lget('photoRev', {}); pr[id] = f.rev; lset('photoRev', pr); return blob; });
      })
      .catch(function (e) { console.warn('照片下載失敗', id, e); return null; })
      .then(function (b) { delete downloading[id]; return b; });
    return downloading[id];
  }

  /* ---------- 同步流程 ---------- */
  var timer = null, running = null, again = false;
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(syncNow, ms == null ? 0 : ms);
  }
  function syncNow() {
    if (!keyOk || !signedIn()) return Promise.resolve();
    if (running) { again = true; return running; }
    if (navigator.onLine === false) { setStatus('offline', pendingCount() ? '目前離線，' + pendingCount() + ' 項修改會在有網路時上傳' : '目前離線'); return Promise.resolve(); }
    setStatus('syncing');
    running = (hid() ? Promise.resolve(hid()) : loadHousehold())
      .then(function (h) {
        if (!h) return 'needjoin';
        var first = !lget('linked', false);
        var since = lget('cursor', '');
        // 先上傳（第一次連線要先下載合併，避免把舊資料蓋上去）
        var pre = first ? Promise.resolve() : pushOutbox().then(pushFiles).then(pushOutbox);
        return pre.then(function () {
          var from = first ? '' : (since ? new Date(new Date(since).getTime() - 120000).toISOString() : '');
          return pullAll(from);
        }).then(function (rows) {
          var changed = applyRows(rows, first);
          rows.forEach(function (r) { if (!since || r.updated_at > since) since = r.updated_at; });
          if (since) lset('cursor', since);
          if (first) {
            lset('linked', true);
            // 把手機裡原本就有、雲端還沒有的照片排進上傳佇列
            return Store.photoIds().then(function (ids) {
              var files = Store.get('files', {}), u = lget('uploads', {});
              ids.forEach(function (id) { if (!files[id]) u[id] = true; });
              lset('uploads', u);
              return pushOutbox().then(pushFiles).then(pushOutbox).then(function () { return changed; });
            });
          }
          // 剛上傳的照片會改到照片索引，再推一次
          return pushOutbox().then(function () { return changed; });
        });
      })
      .then(function (r) {
        if (r === 'needjoin') { setStatus('needjoin', '這個帳號還沒加入家庭：請輸入家庭小窩的邀請碼'); return; }
        state.lastSync = new Date().toISOString(); lset('lastSync', state.lastSync);
        setStatus('idle');
        if (r) refreshView();
      })
      .catch(function (e) {
        if (state.status === 'expired') return;
        setStatus(navigator.onLine === false ? 'offline' : 'error', friendly(e));
      })
      .then(function () {
        running = null;
        if (again) { again = false; schedule(500); }
      });
    return running;
  }

  // 有新資料時更新畫面；正在打字就先不要重畫，等離開輸入框
  var pendingRender = false;
  function refreshView() {
    var a = document.activeElement;
    if ((a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || document.querySelector('#sheet:not([hidden])')) { pendingRender = true; window.dispatchEvent(new Event('okinawa:data')); return; }
    pendingRender = false;
    if (window.App && App.rerender) App.rerender();
  }
  document.addEventListener('focusout', function () { if (pendingRender) setTimeout(refreshView, 300); });

  function start() {
    if (!keyOk || !signedIn()) { setStatus('off'); return; }
    // 舊版網站收到新格式的日記時會存成 '5:shenny' 這種欄位，更新後在這裡整理回來
    var jn = Store.get('journal', null);
    if (jn && Object.keys(jn).some(function (k) { return k.indexOf(':') > 0; })) Store.setLocal('journal', fromEntries('journal', toEntries('journal', jn), jn));
    setStatus(hid() ? 'idle' : 'needjoin');
    syncNow();
    setInterval(function () { if (document.visibilityState === 'visible') syncNow(); }, POLL_MS);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') syncNow(); });
    window.addEventListener('online', function () { syncNow(); });
    window.addEventListener('offline', function () { setStatus('offline', '目前離線，資料先存在手機'); });
  }
  var started = false;
  function ensureStarted() { if (!started && signedIn()) { started = true; start(); } }

  return {
    tracks: tracks, onLocalChange: onLocalChange, onPhotoSaved: onPhotoSaved, onPhotoDeleted: onPhotoDeleted, fetchPhoto: fetchPhoto,
    signIn: function (e, p) { return signIn(e, p).then(function (r) { ensureStarted(); return r; }); },
    signOut: signOut, joinWithCode: joinWithCode, changePassword: changePassword, syncNow: syncNow,
    start: ensureStarted, active: active, signedIn: signedIn, email: userEmail, pendingCount: pendingCount,
    state: function () { return state; }, on: function (fn) { listeners.push(fn); },
    _test: { toEntries: toEntries, fromEntries: fromEntries }
  };
})();
