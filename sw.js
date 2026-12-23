/* 離線支援：打開過一次網站後，沒網路也能看行程。
   修改網站檔案後，把 VERSION 數字加 1，手機才會拿到新版。 */
var VERSION = 'okinawa-love-v110';
var SHELL = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'js/data.js', 'js/store.js', 'js/sync.js', 'js/ui.js', 'js/app.js',
  'js/pages/home.js', 'js/pages/transport.js', 'js/pages/food.js', 'js/pages/tools.js', 'js/pages/memories.js',
  'icons/icon.svg', 'images/stays/azat.jpg', 'images/stays/azat-room-1.jpg', 'images/stays/azat-room-2.jpg', 'images/stays/azat-room-3.jpg', 'images/stays/azat-room-4.jpg', 'images/stays/azat-room-5.jpg', 'images/stays/azat-room-6.jpg', 'images/stays/blisstia.jpg', 'images/stays/blisstia-room-1.jpg', 'images/stays/blisstia-room-2.jpg', 'images/stays/blisstia-room-3.jpg', 'images/stays/blisstia-room-4.jpg', 'images/stays/blisstia-room-5.jpg', 'images/stays/blisstia-room-6.jpg', 'images/stays/blisstia-room-7.jpg', 'images/stays/blisstia-room-8.jpg', 'images/stays/blisstia-room-9.jpg', 'images/stays/blisstia-room-10.jpg', 'images/stays/yukurina.jpg', 'images/stays/yukurina-room-1.jpg', 'images/stays/yukurina-room-2.jpg', 'images/stays/yukurina-room-3.jpg', 'images/stays/yukurina-room-4.jpg', 'images/stays/yukurina-room-5.jpg', 'images/stays/yukurina-room-6.jpg', 'images/stays/torifito.jpg', 'images/stays/torifito-room-1.jpg', 'images/stays/torifito-room-2.jpg', 'images/stays/torifito-room-3.jpg', 'images/stays/torifito-room-4.jpg', 'images/stays/torifito-room-5.jpg', 'images/stays/torifito-room-6.jpg', 'images/stays/torifito-room-7.jpg', 'images/stays/torifito-room-8.jpg', 'images/stays/torifito-room-9.jpg', 'icons/icon-192.png', 'icons/icon-512.png',
  'images/list/711-matcha.jpg', 'images/list/711-nama-choco.jpg', 'images/list/711-pudding.jpg', 'images/list/botanist.jpg', 'images/list/flipper.jpg', 'images/list/hajimari-cave.jpg', 'images/list/kokuto-chocolat.jpg', 'images/list/kouri-ocean-tower.jpg', 'images/list/lawson-milk-tea.jpg', 'images/list/mille-mele.jpg', 'images/list/minatogawa.jpg', 'images/list/motobu-genki.jpg', 'images/list/ryukyu-beach-club.jpg', 'images/list/tenkaippin-cup.jpg', 'images/list/lawson-mochi-roll.jpg', 'images/list/lawson-yogurt.jpg', 'images/list/lawson-ham-cheese.jpg', 'images/list/lawson-ramen.jpg', 'images/list/lawson-choco-bread.jpg', 'images/list/lawson-chips.jpg', 'images/list/lawson-pineapple.jpg',
  'images/list/churaumi.jpg', 'images/list/sesoko.jpg', 'images/list/senaga.jpg', 'images/list/americanvillage.jpg', 'images/list/naminoue.jpg', 'images/list/daruma.jpg', 'images/list/it-d2-3.jpg', 'images/list/it-d6-1.jpg', 'images/list/it-d6-5.jpg', 'images/list/it-d6-a.jpg', 'images/list/it-d6-b.jpg',
  'images/list/nakama.jpg', 'images/list/itoman.jpg', 'images/list/urizun.jpg', 'images/list/buchi.jpg', 'images/list/shrimp.jpg', 'images/list/isshin.jpg', 'images/list/poco.jpg', 'images/list/zhyvago.jpg', 'images/list/aw.jpg', 'images/list/hama.jpg', 'images/list/kokuto.jpg', 'images/list/pork.jpg', 'images/list/rise.jpg', 'images/list/tsubaki.jpg', 'images/list/jam.jpg', 'images/list/mokulele.jpg', 'images/list/hamanoya.jpg', 'images/list/yanbaru.jpg', 'images/list/yukuruba.jpg', 'images/list/fukugiya.jpg', 'images/list/topu.jpg', 'images/list/morningbowls.jpg', 'images/list/jun.jpg', 'images/list/donki.jpg', 'images/list/parco.jpg'
];

// 照片和字型放在固定的快取，網站更新時不用重新下載；照片換了檔案，看到時會在背景換成新的
var KEEP = 'okinawa-love-keep';
function isImg(u) { return /^images\//.test(u); }
var CORE = SHELL.filter(function (u) { return !isImg(u); }), IMGS = SHELL.filter(isImg);

self.addEventListener('install', function (e) {
  // 網站本體（程式、樣式）一定要存好；照片各自存，訊號差時少一張也不會讓整個離線功能失敗（沒存到的，看過一次就會補存）
  var req = function (u) { return new Request(u, { cache: 'reload' }); };
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(CORE.map(req)); }).then(function () {
    return caches.open(KEEP);
  }).then(function (k) {
    return Promise.all(IMGS.map(function (u) {
      return k.match(u).then(function (hit) {
        if (hit) return;
        // 舊版快取裡已經有的直接搬過來，沒有的才下載
        return caches.match(u).then(function (old) { return old ? k.put(u, old) : k.add(req(u)); });
      }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('message', function (e) {
  if (e.data === 'offline-status' && e.source) {
    Promise.all([VERSION, KEEP].map(function (n) { return caches.open(n).then(function (c) { return c.keys(); }); })).then(function (r) {
      var have = {}; r[0].concat(r[1]).forEach(function (k) { have[k.url.split('?')[0].replace(self.registration.scope, '')] = 1; });
      var core = CORE.filter(function (u) { return u !== './'; }), imgs = IMGS;
      e.source.postMessage({ type: 'offline-status', version: VERSION,
        coreOk: core.every(function (u) { return have[u]; }),
        imgHave: imgs.filter(function (u) { return have[u]; }).length, imgTotal: imgs.length });
    });
  }
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return /^okinawa-love-/.test(k) && k !== VERSION && k !== KEEP; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return caches.open(KEEP); }).then(function (c) {
    // 清掉已經不用的照片
    return c.keys().then(function (ks) {
      return Promise.all(ks.map(function (k) {
        var p = k.url.split('?')[0].replace(self.registration.scope, '');
        return isImg(p) && IMGS.indexOf(p) < 0 ? c.delete(k) : null;
      }));
    });
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  // 天氣、匯率、Supabase 同步：一律走網路，Service Worker 不攔截
  if (/open-meteo\.com|er-api\.com|supabase\.co/.test(url.hostname)) return;
  // 照片：先用存好的（快、省流量），背景再跟 GitHub 確認有沒有換過
  if (url.origin === location.origin && isImg(req.url.replace(self.registration.scope, ''))) {
    e.respondWith(caches.open(KEEP).then(function (cache) {
      return cache.match(req).then(function (hit) {
        var net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
          if (res && res.ok) return cache.put(req, res.clone()).then(function () { return res; });
          return res;
        });
        if (hit) { e.waitUntil(net.catch(function () {})); return hit; }
        return net.catch(function () { return cache.match(req, { ignoreSearch: true }).then(function (h) { return h || Response.error(); }); });
      });
    }));
    return;
  }
  // 網站檔案：有網路就拿最新版（更新馬上看得到），沒網路才用快取
  if (url.origin === location.origin) {
    e.respondWith(caches.open(VERSION).then(function (cache) {
      var fromCache = function () { return cache.match(req).then(function (hit) { return hit || cache.match('index.html'); }); };
      // no-cache：每次都跟 GitHub 確認有沒有新版，不用等瀏覽器自己的 10 分鐘快取
      var net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      });
      // 訊號很差時，等 3 秒還沒回應就先用快取（新版會在背景存好，下次打開就是新的）
      var timeout = new Promise(function (resolve) { setTimeout(resolve, 3000); }).then(fromCache);
      return Promise.race([net.catch(fromCache), timeout.then(function (hit) { return hit || net; })]);
    }));
    return;
  }
  // 字型：先用快取
  if (/fonts\.(googleapis|gstatic)\.com/.test(url.hostname)) {
    e.respondWith(caches.open(KEEP).then(function (cache) {
      return cache.match(req).then(function (hit) {
        return hit || fetch(req).then(function (res) { if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()); return res; });
      });
    }));
  }
});
