// Funziona anche senza internet: conserva l'app sul telefono.
const V='scanner-pdf-v1';
const FILES=['./','index.html','app.js','manifest.webmanifest','vendor/jspdf.umd.min.js',
 'fonts/inter-latin-400-normal.woff2','fonts/inter-latin-600-normal.woff2','fonts/space-grotesk-latin-700-normal.woff2',
 'icons/icon-192.png','icons/icon-512.png','icons/maskable-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
  e.respondWith(caches.open(V).then(async c=>{
    const hit=await c.match(r,{ignoreSearch:true});
    const net=fetch(r).then(res=>{if(res.ok)c.put(r,res.clone());return res}).catch(()=>hit);
    return hit||net;
  }));
});
