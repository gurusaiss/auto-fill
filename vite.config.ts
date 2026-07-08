import { defineConfig } from "vite";
import replace from "@rollup/plugin-replace";
import { resolve } from "path";
import { copyFileSync, mkdirSync, existsSync, readdirSync } from "fs";

// No React plugin: the extension has no React entry points anymore.
// Auto-Fill / Chat / Profile UI is plain DOM in the content script; the
// service worker has no UI at all.

export default defineConfig({
  plugins: [
    // Replace `import.meta.url` references in the bundle. Chrome content
    // scripts are loaded as CLASSIC SCRIPTS — they cannot parse `import.meta`
    // syntactically even when the surrounding code path never executes. PDF.js
    // contains one such reference in a Node-only branch; substituting a string
    // literal lets Chrome parse the file without changing runtime behaviour.
    replace({
      preventAssignment: true,
      delimiters: ["", ""],          // exact-string replace (not word boundary)
      "import.meta.url": '"file:///"',
    }) as never,
    {
      // Copy public/ files to dist/ after build
      name: "copy-public",
      closeBundle() {
        const publicDir = resolve(__dirname, "public");
        const distDir = resolve(__dirname, "dist");

        // Copy manifest.json
        copyFileSync(
          resolve(publicDir, "manifest.json"),
          resolve(distDir, "manifest.json")
        );

        // Copy icons/
        const iconsDir = resolve(distDir, "icons");
        if (!existsSync(iconsDir)) mkdirSync(iconsDir, { recursive: true });
        const srcIcons = resolve(publicDir, "icons");
        if (existsSync(srcIcons)) {
          for (const f of readdirSync(srcIcons)) {
            copyFileSync(resolve(srcIcons, f), resolve(iconsDir, f));
          }
        }
      },
    },
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // The extension has TWO entry points only: a content script that
        // every page loads, and a service-worker background. The action
        // button toggles the in-page panel via chrome.action.onClicked —
        // there is intentionally NO popup HTML (manifest has no
        // default_popup), so we don't bundle one.
        content: resolve(__dirname, "src/content/index.ts"),
        background: resolve(__dirname, "src/background/service-worker.ts"),
      },
      output: {
        entryFileNames: (chunk) => {
          if (chunk.name === "content") return "content/index.js";
          if (chunk.name === "background") return "background/service-worker.js";
          return "assets/[name]-[hash].js";
        },
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: (asset) => {
          if (asset.name?.endsWith(".css")) return "assets/[name]-[hash].css";
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
});
