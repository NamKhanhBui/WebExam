import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("pdfjs-dist")) return "vendor-pdf";
          if (id.includes("xlsx") || id.includes("mammoth") || id.includes("jszip")) {
            return "vendor-office";
          }
          if (id.includes("katex")) return "vendor-katex";
          if (id.includes("firebase") || id.includes("@firebase")) return "vendor-firebase";
          if (
            id.includes("react-router") ||
            id.includes("react-dom") ||
            id.includes("/react/") ||
            id.includes("\\react\\")
          ) {
            return "vendor-react";
          }
          return undefined;
        }
      }
    }
  }
});
