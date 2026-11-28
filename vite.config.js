import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "node:path";

export default defineConfig({
  build: {
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, "index.html"), command: resolve(import.meta.dirname, "command.html") },
    },
  },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "icon-192.png", "icon-512.png"],
      manifest: {
        name: "AfterShock — emergency reports without signal",
        short_name: "AfterShock",
        description: "Report emergencies with no signal. On-device AI when available, cloud AI with signal, offline rules on any phone.",
        theme_color: "#111418",
        background_color: "#111418",
        display: "standalone",
        start_url: "/",
        lang: "en",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // The whole app shell is cached so it opens with no network at all.
        globPatterns: ["**/*.{js,css,html,svg,png}"],
        navigateFallback: "/index.html",
        // The command center is online-only (live map): never served by the citizen app fallback.
        navigateFallbackDenylist: [/^\/command/],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
});
