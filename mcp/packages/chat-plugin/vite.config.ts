import { defineConfig } from "vite";

const WS_URI = process.env.CHAT_WS_URL || "ws://localhost:4501";

export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: {
        plugin: "src/plugin.ts",
        index: "./index.html"
      },
      output: {
        entryFileNames: "[name].js"
      }
    }
  },
  define: {
    CHAT_SERVER_WEBSOCKET_URL: JSON.stringify(WS_URI)
  }
});

