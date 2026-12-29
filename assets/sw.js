/* 成长岛 PWA 离线缓存（Service Worker）
 *
 * 部署要求：本文件必须放在站点根目录、与 index.html 同级（文件名 sw.js），
 * 否则作用域只能覆盖子目录、管不到首页。部署包根目录已放一份，
 * assets/sw.js 是同一份源文件留档，改版时两处同步。
 *
 * 缓存策略：
 * - 首页（导航）：网络优先，3.5 秒没响应或断网时用缓存——家长更新后
 *   下次打开拿到新版，弱网/断网也能进。
 * - 图片/图标/manifest：预缓存核心图，其余 stale-while-revalidate，
 *   先用缓存秒开、后台悄悄更新。
 * - 语音 mp3 / 背景音乐：按需缓存（播过哪条存哪条），不预缓存 2944 条
 *   拖慢首开；单独一个长期缓存，版本更新不清掉已下载的语音。
 *   ⚠️ 因此改任何一条已发布语音的发音/内容时，必须给新文件换新文件名
 *   （如加 -v2 后缀或内容哈希）并同步改 index.html 里的引用，绝不能
 *   同名覆盖——老用户缓存里命中旧文件会一直听到旧录音（军师终审 P3）。
 *   没改的语音保持原名，继续复用长期缓存，不用重新下载。
 * - 存档在 localStorage，不经过这里，更新/清缓存都不影响进度。
 *
 * 发新版时把 CACHE_VERSION 改掉（日期+序号），旧缓存会在 activate 时清理。
 */
'use strict';

var CACHE_VERSION = '2026-12-29-1';
var CORE_CACHE = 'growth-island-core-' + CACHE_VERSION;
var RUNTIME_CACHE = 'growth-island-runtime-' + CACHE_VERSION;
var VOICE_CACHE = 'growth-island-voice-v1'; /* 长期保留，不随版本清理 */
var KEEP_CACHES = [CORE_CACHE, RUNTIME_CACHE, VOICE_CACHE];

var PRECACHE = [
  './',
  './index.html',
  'assets/manifest.webmanifest',
  'assets/icon-192.png',
  'assets/icon-512.png',
  'assets/apple-touch-icon.png',
  'assets/island-bg.webp',
  'assets/partner-fox-1.webp', 'assets/partner-fox-2.webp', 'assets/partner-fox-3.webp',
  'assets/partner-bear-1.webp', 'assets/partner-bear-2.webp', 'assets/partner-bear-3.webp',
  'assets/partner-rabbit-1.webp', 'assets/partner-rabbit-2.webp', 'assets/partner-rabbit-3.webp',
  'assets/building-garden.webp', 'assets/building-bookhouse.webp', 'assets/building-studio.webp',
  'assets/building-treehouse.webp', 'assets/building-lighthouse.webp', 'assets/building-castle.webp',
  'assets/plane.webp',
  'assets/cloud-monster-1.webp', 'assets/cloud-monster-2.webp', 'assets/cloud-monster-3.webp',
  'assets/windmill-blades.webp',
  'assets/dessert-strawberry-daifuku.webp', 'assets/dessert-blueberry-tart.webp',
  'assets/dessert-peach-jelly.webp', 'assets/dessert-mango-mousse.webp',
  'assets/dessert-matcha-mochi.webp', 'assets/dessert-lemon-tart.webp',
  'assets/dessert-cherry-pudding.webp', 'assets/dessert-coconut-jelly.webp',
  'assets/dessert-orange-jelly.webp', 'assets/dessert-pumpkin-pudding.webp',
  'assets/dessert-taro-cake.webp', 'assets/dessert-grape-candy.webp',
  'assets/outfit-starclip.webp', 'assets/outfit-scarf.webp', 'assets/outfit-partyhat.webp',
  'assets/outfit-badge.webp', 'assets/outfit-cape.webp', 'assets/outfit-crown.webp',
  'assets/medal-leaf.webp', 'assets/medal-star.webp', 'assets/medal-sun.webp',
  'assets/trophy-gold.webp', 'assets/trophy-silver.webp', 'assets/trophy-bronze.webp',
  'assets/mingzi-qr.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CORE_CACHE).then(function (cache) {
      /* 逐个存、失败不拖垮整个安装（弱网下个别图没下完，运行时还会补） */
      return Promise.all(PRECACHE.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* 单个失败忽略 */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (name) {
        return KEEP_CACHES.indexOf(name) < 0 ? caches.delete(name) : Promise.resolve(false);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

function isAudio(url) {
  return /\.mp3($|\?)/i.test(url.pathname);
}

function fetchWithTimeout(request, ms) {
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { reject(new Error('timeout')); }, ms);
    fetch(request).then(function (res) {
      clearTimeout(timer);
      resolve(res);
    }, function (err) {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/* 导航：网络优先（保证拿到新版），超时/断网回退缓存首页 */
function handleNavigate(request, event) {
  return fetchWithTimeout(request, 3500).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      event.waitUntil(caches.open(CORE_CACHE).then(function (cache) {
        return cache.put('./index.html', copy);
      }).catch(function () { /* 缓存写失败不影响打开 */ }));
    }
    return res;
  }).catch(function () {
    return caches.match('./index.html', { ignoreSearch: true }).then(function (cached) {
      return cached || caches.match('./', { ignoreSearch: true });
    }).then(function (cached) {
      if (cached) return cached;
      return new Response(
        '<!doctype html><meta charset="utf-8"><title>成长岛</title>' +
        '<p style="font-family:sans-serif;padding:24px;line-height:1.8">暂时连不上网络，' +
        '成长岛还没在这台设备上缓存过。请连上网络打开一次，之后断网也能玩。</p>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    });
  });
}

/* 音频：缓存优先、按需存。处理 Range 请求（iOS Safari 播 mp3 会发）：
   缓存里存完整文件，命中时按 Range 切片回 206。 */
function rangeResponse(request, response) {
  var range = request.headers.get('range');
  if (!range) return Promise.resolve(response);
  var match = /bytes=(\d*)-(\d*)/.exec(range);
  if (!match) return Promise.resolve(response);
  return response.clone().arrayBuffer().then(function (buf) {
    var total = buf.byteLength;
    var start = match[1] === '' ? Math.max(0, total - parseInt(match[2], 10)) : parseInt(match[1], 10);
    var end = match[1] !== '' && match[2] !== '' ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
    if (start > end || start >= total) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': 'bytes */' + total }
      });
    }
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: {
        'Content-Type': response.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes'
      }
    });
  }).catch(function () { return response; });
}

function handleAudio(request, event) {
  return caches.open(VOICE_CACHE).then(function (cache) {
    return cache.match(request.url, { ignoreSearch: true }).then(function (cached) {
      if (cached) return rangeResponse(request, cached);
      /* 未缓存：去掉 Range 头拉完整文件存下来，再按需切片返回 */
      return fetch(request.url).then(function (res) {
        if (res && res.ok) {
          /* 绑 waitUntil：不绑的话响应返回后 SW 可能被回收，语音存一半 */
          event.waitUntil(cache.put(request.url, res.clone()).catch(function () { /* 存不下就只播不存 */ }));
        }
        return rangeResponse(request, res);
      });
    });
  });
}

/* 图片等静态资源：先用缓存，后台更新（stale-while-revalidate） */
function handleStatic(request, event) {
  return caches.match(request, { ignoreSearch: true }).then(function (cached) {
    var network = fetch(request).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(RUNTIME_CACHE).then(function (cache) {
          cache.put(request, copy);
        }).catch(function () { /* 忽略 */ });
      }
      return res;
    }).catch(function () { return cached; });
    if (cached) {
      event.waitUntil(network.catch(function () { /* 后台更新失败忽略 */ }));
      return cached;
    }
    return network;
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; /* 跨域请求不拦截 */

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(request, event));
  } else if (isAudio(url)) {
    event.respondWith(handleAudio(request, event));
  } else {
    event.respondWith(handleStatic(request, event));
  }
});
