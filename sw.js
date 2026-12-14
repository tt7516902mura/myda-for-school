/* Service Worker：オフライン対応
 *
 * ・自分のサイトのファイル … ネットワーク優先。つながらない/遅いときだけ端末内のコピーを使う
 * ・Firebase SDK… 端末内のコピー優先
 * ・Googleフォント … 端末内のコピーを先に出して、裏で更新
 * ・Firestore・認証などの通信には一切触れません
 *
 * CACHE と PRECACHE は `npm run build` が自動で書き換えます。
*/
// BEGIN GENERATED
const CACHE = 'myda-b4d2eb0f94';
const PRECACHE = [
  "/assets/actions.js",
  "/assets/class.js",
  "/assets/classinfo.js",
  "/assets/dark-boot.js",
  "/assets/dash-stub.js",
  "/assets/dash.css",
  "/assets/dash.js",
  "/assets/firebase-config.js",
  "/assets/icons/apple-touch-icon.png",
  "/assets/icons/favicon-32.png",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/icons/icon-maskable-512.png",
  "/assets/login.css",
  "/assets/login.js",
  "/assets/sw-register.js",
  "/assets/tailwind.css",
  "/assets/teacher-lib.js",
  "/assets/teacher.js",
  "/assets/tools.css",
  "/assets/tools.js",
  "/manifest.json"
];
// END GENERATED

const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE)
            .then((cache) => cache.addAll(PRECACHE))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k.startsWith('myda-') && k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);

    if (url.origin === 'https://www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
        event.respondWith(cacheFirst(req));
        return;
    }
    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
        event.respondWith(staleWhileRevalidate(req));
        return;
    }
    if (url.origin !== self.location.origin) return;   // Firestore・認証など：触らない
    if (url.pathname === '/sw.js') return;
    event.respondWith(networkFirst(req));
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// リダイレクトの応答や、エラー応答は保存しない
const cacheable = (res) => res && res.ok && !res.redirected && (res.type === 'basic' || res.type === 'cors');

async function networkFirst(req) {
    const cache = await caches.open(CACHE);
    const net = fetch(req).then((res) => {
        if (cacheable(res)) cache.put(req, res.clone());
        return res;
    });
    net.catch(() => {});   // 先にキャッシュを返したときの未処理エラーを防ぐ
    try {
        const first = await Promise.race([net, delay(NETWORK_TIMEOUT_MS).then(() => null)]);
        if (first) return first;
    } catch (err) { /* オフライン：下でキャッシュを探す */ }
    const hit = await matchOffline(cache, req);
    return hit || net;   // キャッシュが無ければ、ネットワークの結果を待つ
}

// /dash/index.html は本番では /dash/ に転送されるため、両方の形で探す
async function matchOffline(cache, req) {
    let hit = await cache.match(req);
    if (hit) return hit;
    if (req.mode === 'navigate') {
        const path = new URL(req.url).pathname;
        const candidates = [path.replace(/index\.html$/, ''), path.replace(/\/$/, '') + '/index.html', path.replace(/\/$/, '')];
        for (const c of candidates) {
            hit = await cache.match(c);
            if (hit) return hit;
        }
    }
    return null;
}

async function cacheFirst(req) {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
    return res;
}

async function staleWhileRevalidate(req) {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    const net = fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
    });
    net.catch(() => {});
    return hit || net;
}
