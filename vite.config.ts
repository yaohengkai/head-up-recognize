import { defineConfig, type Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

/**
 * ONNX Runtime dynamically imports its wasm loader .mjs. Vite's dev server
 * would otherwise intercept a runtime import from /public and reject it.
 * Production (and Vite preview) serves the file as a plain static asset.
 */
function serveOrtLoader(): Plugin {
  return {
    name: "serve-ort-wasm-loader",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = request.url?.split("?")[0];
        if (pathname !== "/models/ort/ort-wasm-simd-threaded.mjs") {
          next();
          return;
        }
        response.setHeader("Content-Type", "text/javascript; charset=utf-8");
        fs.createReadStream(
          path.resolve(
            "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs"
          )
        ).pipe(response);
      });
    }
  };
}

export default defineConfig({
  plugins: [
    react(),
    serveOrtLoader(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null,
      includeAssets: [
        "icons/apple-touch-icon.png",
        "icons/favicon.svg"
      ],
      manifest: {
        name: "抬头率 · 课堂专注度观察",
        short_name: "抬头率",
        description: "在 iPhone 上本机实时识别阶梯教室抬头率，画面不出手机。",
        lang: "zh-CN",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#0a0c0a",
        theme_color: "#0a0c0a",
        categories: ["education", "productivity"],
        icons: [
          {
            src: "icons/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "icons/icon-512-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable"
          }
        ]
      },
      workbox: {
        globPatterns: [
          "**/*.{js,css,html,svg,png,ico,webmanifest}"
        ],
        globIgnores: ["models/**"],
        maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
        navigateFallback: "index.html",
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes("/models/"),
            handler: "CacheFirst",
            options: {
              cacheName: "headup-model-runtime-v3",
              expiration: {
                maxEntries: 8,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: { statuses: [0, 200] }
            }
          }
        ]
      }
    })
  ],
  server: {
    host: "0.0.0.0",
    port: 5173
  },
  preview: {
    host: "0.0.0.0",
    port: 4173
  },
  build: {
    target: "es2022",
    sourcemap: false
  }
});
