import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("@codemirror") || id.includes("/codemirror/")) return "vendor-codemirror";
          if (id.includes("@xterm")) return "vendor-xterm";
          if (id.includes("sql-formatter") || id.includes("node-sql-parser")) return "vendor-sql";
          if (id.includes("/react/") || id.includes("/react-dom/")) return "vendor-react";
        },
      },
    },
  },
});
