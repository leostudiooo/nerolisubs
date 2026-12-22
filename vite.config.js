import { createHash } from "node:crypto";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
export default defineConfig({
  plugins: [
    vue(),
    {
      name: "offline-shell",
      apply: "build",
      enforce: "post",
      generateBundle: {
        order: "post",
        handler(_, bundle) {
          const files = Object.keys(bundle)
            .map((k) => k === "index.html" ? "/" : "/" + k)
            .concat([
              "/manifest.webmanifest",
              "/icon-192.png",
              "/icon-512.png",
            ]);
          const version = createHash("sha256")
            .update(
              JSON.stringify(files) + String(bundle["index.html"]?.source),
            )
            .digest("hex")
            .slice(0, 16);
          this.emitFile({
            type: "asset",
            fileName: "sw.js",
            source:
              'const CACHE="nerolisubs-' +
              version +
              '",FILES=' +
              JSON.stringify(files) +
              ";" +
              worker,
          });
        },
      },
    },
  ],
  clearScreen: false,
  server: { watch: { ignored: ["**/src-tauri/**"] } },
});

const worker = `
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES))))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith('nerolisubs-')&&k!==CACHE)await caches.delete(k)
 await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
 const u=new URL(event.request.url)
 if(event.request.method!=='GET'||u.origin!==location.origin)return
 const path=event.request.mode==='navigate'?'/':u.pathname
 if(FILES.includes(path))event.respondWith(caches.open(CACHE).then(async c=>await c.match(path)||fetch(event.request)))
})
`;
