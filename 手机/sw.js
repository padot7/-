const CACHE_NAME = 'tennis-score-v1';
const ASSETS = [
  'index.html',
  'index.css',
  'app.js',
  'manifest.json',
  'icon.svg'
];

// 安装 Service Worker，缓存所有静态资产
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('[Service Worker] Caching app shell assets');
        return cache.addAll(ASSETS);
      })
      .then(() => self.skipWaiting())
  );
});

// 激活 Service Worker，清理旧缓存
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            console.log('[Service Worker] Removing old cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 拦截请求，实施 Stale-While-Revalidate 缓存策略
self.addEventListener('fetch', event => {
  // 排除外网非 GET 请求，确保正常运行
  if (event.request.method !== 'GET') return;
  
  event.respondWith(
    caches.match(event.request)
      .then(cachedResponse => {
        if (cachedResponse) {
          // 异步从网络获取最新版本，并静默更新缓存
          fetch(event.request).then(networkResponse => {
            if (networkResponse.status === 200) {
              caches.open(CACHE_NAME).then(cache => {
                cache.put(event.request, networkResponse);
              });
            }
          }).catch(err => console.log('[Service Worker] Fetch failed (running offline):', err));
          
          return cachedResponse;
        }
        
        return fetch(event.request);
      })
  );
});
