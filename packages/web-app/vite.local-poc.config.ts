import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const webAppRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: webAppRoot,
  plugins: [
    react(),
    {
      name: "local-poc-root-redirect",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const pathname = request.url?.split("?", 1)[0];
          if (pathname === "/" || pathname === "/index.html") {
            response.writeHead(302, { Location: "/local-poc.html" });
            response.end();
            return;
          }
          next();
        });
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 5176,
    strictPort: true,
    proxy: {
      "/local-poc-api": {
        target: "http://127.0.0.1:8008",
        rewrite: (path) => path.replace(/^\/local-poc-api/, ""),
      },
    },
  },
  build: {
    rollupOptions: {
      input: path.resolve(webAppRoot, "local-poc.html"),
    },
  },
});
