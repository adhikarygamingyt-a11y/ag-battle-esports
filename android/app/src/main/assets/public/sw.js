/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  importScripts("/push-sw.js");
  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "ab94189dc43ad2c3c56188cedc27c2aa"
  }, {
    "url": "pwa-512x512.png",
    "revision": "f633c7f9cdc91a58f925ac7120799935"
  }, {
    "url": "pwa-192x192.png",
    "revision": "bfd2d8ab6fa96113323fe10305670db8"
  }, {
    "url": "push-sw.js",
    "revision": "33993da754f9fa053069affe450c8e31"
  }, {
    "url": "offline.html",
    "revision": "14eeae10422210fa523de4da1fcfd9ea"
  }, {
    "url": "index.html",
    "revision": "a0f8f1a518c63f5cdee1180028ca00ba"
  }, {
    "url": "firebase-messaging-sw.js",
    "revision": "34596f414914167716a28902c3535362"
  }, {
    "url": "favicon.ico",
    "revision": "e91a769b870f493a72b1621592e836a2"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "bca36f82ee27977bc0a9724b0abef12a"
  }, {
    "url": "admin.html",
    "revision": "c942c983d429c9695b54781136e7351f"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/web-Bw_pmYuV.js",
    "revision": null
  }, {
    "url": "assets/web-Bb7EcI8G.js",
    "revision": null
  }, {
    "url": "assets/web-54IQL6iG.js",
    "revision": null
  }, {
    "url": "assets/src-aSmiu3bQ.js",
    "revision": null
  }, {
    "url": "assets/src-Boob-dSq.css",
    "revision": null
  }, {
    "url": "assets/main-D7WlRLU1.js",
    "revision": null
  }, {
    "url": "assets/admin-eGGE_0L_.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "bca36f82ee27977bc0a9724b0abef12a"
  }, {
    "url": "favicon.ico",
    "revision": "e91a769b870f493a72b1621592e836a2"
  }, {
    "url": "firebase-messaging-sw.js",
    "revision": "34596f414914167716a28902c3535362"
  }, {
    "url": "offline.html",
    "revision": "14eeae10422210fa523de4da1fcfd9ea"
  }, {
    "url": "push-sw.js",
    "revision": "33993da754f9fa053069affe450c8e31"
  }, {
    "url": "pwa-192x192.png",
    "revision": "bfd2d8ab6fa96113323fe10305670db8"
  }, {
    "url": "pwa-512x512.png",
    "revision": "f633c7f9cdc91a58f925ac7120799935"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "ab94189dc43ad2c3c56188cedc27c2aa"
  }, {
    "url": "manifest.webmanifest",
    "revision": "63caf49028a077ebc9851d48224c7dce"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/admin(?:\/.*)?$/, /^\/admin\.html/, /^\/download(?:\/.*)?$/, /^\/ag-battle-apk-download(?:\/.*)?$/, /^\/apk(?:\/.*)?$/, /^\/download-apk(?:\/.*)?$/, /^\/get-app(?:\/.*)?$/, /^\/privacy(?:-policy)?(?:\/.*)?$/, /^\/terms(?:-and-conditions)?(?:\/.*)?$/, /^\/about(?:-us)?(?:\/.*)?$/, /^\/faqs?(?:\/.*)?$/, /^\/push-sw\.js$/, /^\/firebase-messaging-sw\.js$/, /^\/\.well-known\//, /^\/manifest\.webmanifest$/, /^\/capacitor\.config\.json$/]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
