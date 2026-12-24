import { defineConfig } from "vite";
import { SERVER_PORT } from "@car-sumo/shared";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/socket.io": {
        target: `http://127.0.0.1:${SERVER_PORT}`,
        ws: true,
      },
    },
  },
});
