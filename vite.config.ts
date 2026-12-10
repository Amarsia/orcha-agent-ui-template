import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { appConfig, type AppConfig } from "./config/app";
import { applyHtmlMeta } from "./server/lib/html-meta";

const root = path.resolve(import.meta.dirname);

function htmlMetaPlugin(): Plugin {
  return {
    name: "orcha-html-meta",
    async transformIndexHtml(html, ctx) {
      let cfg: AppConfig = appConfig;
      if (ctx.server) {
        try {
          const mod = await ctx.server.ssrLoadModule(path.join(root, "config", "app.ts"));
          if (mod?.appConfig) cfg = mod.appConfig as AppConfig;
        } catch {
          // Fall back to config loaded at startup
        }
      }
      const title = cfg.agentLabel ? `${cfg.name} — ${cfg.agentLabel}` : cfg.name;
      return applyHtmlMeta(html, {
        title,
        description: cfg.description,
        icon: cfg.icon,
      });
    },
  };
}

export default defineConfig({
  root: path.join(root, "web"),
  publicDir: path.join(root, "web", "public"),
  plugins: [react(), tailwindcss(), htmlMetaPlugin()],
  resolve: {
    alias: {
      "@": root,
    },
  },
  build: {
    outDir: path.join(root, "dist", "client"),
    emptyOutDir: true,
  },
  server: {
    port: 3000,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
    },
  },
});
