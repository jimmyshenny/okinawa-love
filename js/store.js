/* =========================================================
   資料保存：一般資料存在 localStorage，照片存在 IndexedDB
   登入同步後（js/sync.js），每次寫入會自動排進上傳佇列；
   其他檔案只透過 Store.get / Store.set 存取資料。
   ========================================================= */
window.Store = (function () {
  'use strict';
  var PREFIX = 'okinawa-love:';

  function get(key, fallback) {
    try {
      var raw = localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function setLocal(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); return true; }
    catch (e) { console.warn('儲存失敗', e); return false; }
  }
  // 一般寫入：存在手機，並通知同步（只同步兩人共用的資料，畫面設定之類不會上傳）
  function set(key, value) {
    var S = window.Sync, track = S && S.tracks(key), prev = track ? get(key, null) : null;
    var ok = setLocal(key, value);
    if (ok && track) { try { S.onLocalChange(key, prev, value); } catch (e) { console.warn('同步排程失敗', e); } }
    return ok;
  }
  function update(key, fallback, fn) {
    var v = get(key, fallback); var r = fn(v); set(key, r === undefined ? v : r); return r === undefined ? v : r;
  }
  function allKeys() {
    var out = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) out.push(k.slice(PREFIX.length));
    }
    return out;
  }
  function uid(p) { return (p || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ---------- 照片（IndexedDB） ---------- */
  var dbPromise = null;
  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('此瀏覽器不支援 IndexedDB')); return; }
      var req = indexedDB.open('okinawa-love-photos', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('photos'); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction('photos', mode); var s = t.objectStore('photos');
        var r = fn(s);
        t.oncomplete = function () { resolve(r && r.result); };
        t.onerror = function () { reject(t.error); };
      });
    });
  }
  var urlCache = {};
  function dropUrl(id) { if (urlCache[id]) { URL.revokeObjectURL(urlCache[id]); delete urlCache[id]; } }
  // 只存在手機（從雲端下載回來的照片用這個，不會再上傳一次）
  function putPhotoLocal(id, blob) { persistPhotos(); dropUrl(id); return tx('readwrite', function (s) { return s.put(blob, id); }); }
  function putPhoto(id, blob) {
    return putPhotoLocal(id, blob).then(function (r) { if (window.Sync) Sync.onPhotoSaved(id); return r; });
  }
  function getPhotoUrl(id) {
    if (urlCache[id]) return Promise.resolve(urlCache[id]);
    return tx('readonly', function (s) { return s.get(id); }).then(function (blob) {
      // 手機裡沒有：如果已登入同步，從雲端下載（之後就存在手機，離線也看得到）
      if (!blob && window.Sync) return Sync.fetchPhoto(id);
      return blob;
    }).then(function (blob) {
      if (!blob) return '';
      if (!urlCache[id]) urlCache[id] = URL.createObjectURL(blob);
      return urlCache[id];
    });
  }
  function getPhotoBlob(id) { return tx('readonly', function (s) { return s.get(id); }); }
  function photoIds() { return tx('readonly', function (s) { return s.getAllKeys(); }).then(function (k) { return k || []; }).catch(function () { return []; }); }
  function dropPhotoLocal(id) { dropUrl(id); return tx('readwrite', function (s) { return s.delete(id); }).catch(function () {}); }
  function deletePhoto(id) {
    dropUrl(id);
    return tx('readwrite', function (s) { return s.delete(id); }).then(function (r) { if (window.Sync) Sync.onPhotoDeleted(id); return r; });
  }

  // 壓縮照片：長邊最多 1600px，JPEG 品質 0.82
  function compressImage(file, maxSide) {
    maxSide = maxSide || 1600;
    return new Promise(function (resolve, reject) {
      var img = new Image(); var url = URL.createObjectURL(file);
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, scale = Math.min(1, maxSide / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(h * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('壓縮失敗')); }, 'image/jpeg', 0.82);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('無法讀取這張照片')); };
      img.src = url;
    });
  }

  /* ---------- 備份 / 還原 ---------- */
  function blobToDataUrl(b) {
    return new Promise(function (res) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.readAsDataURL(b); });
  }
  function exportAll(includePhotos) {
    var data = {}; allKeys().forEach(function (k) { data[k] = get(k); });
    var out = { app: 'okinawa-love', version: 1, exportedAt: new Date().toISOString(), data: data, photos: {} };
    if (!includePhotos) return Promise.resolve(out);
    var photos = get('photos', []).concat([{ id: 'vjw:shenny' }, { id: 'vjw:jimmy' }]);  // 入境 QR Code 截圖也一起備份
    var foodEdits = get('food.edits', {});
    get('food.custom', []).concat(Object.keys(foodEdits).map(function (k) { return foodEdits[k]; }))  // 口袋清單自己上傳的照片
      .forEach(function (x) { if (x && x.photoId) photos.push({ id: x.photoId }); });
    return Promise.all(photos.map(function (p) {
      return getPhotoBlob(p.id).then(function (b) { return b || (window.Sync ? Sync.fetchPhoto(p.id) : null); })  // 還沒下載到手機的照片，先從雲端拿
        .then(function (b) { if (b) return blobToDataUrl(b).then(function (d) { out.photos[p.id] = d; }); });
    })).then(function () { return out; });
  }
  function importAll(obj) {
    if (!obj || obj.app !== 'okinawa-love' || !obj.data) return Promise.reject(new Error('這不是本網站的備份檔'));
    Object.keys(obj.data).forEach(function (k) { set(k, obj.data[k]); });
    var ids = Object.keys(obj.photos || {});
    return Promise.all(ids.map(function (id) {
      return fetch(obj.photos[id]).then(function (r) { return r.blob(); }).then(function (b) { return putPhoto(id, b); });
    }));
  }

  // 請瀏覽器把資料（尤其是照片）標成「要保留」，降低 iPhone Safari 久沒打開就清掉的機會
  function persistPhotos() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        return navigator.storage.persisted().then(function (ok) { return ok || navigator.storage.persist(); }).catch(function () { return false; });
      }
    } catch (e) {}
    return Promise.resolve(false);
  }

  return {
    get: get, set: set, setLocal: setLocal, update: update, uid: uid, persistPhotos: persistPhotos,
    putPhoto: putPhoto, putPhotoLocal: putPhotoLocal, getPhotoUrl: getPhotoUrl, getPhotoBlob: getPhotoBlob, photoIds: photoIds,
    deletePhoto: deletePhoto, dropPhotoLocal: dropPhotoLocal, compressImage: compressImage,
    exportAll: exportAll, importAll: importAll
  };
})();
