import { readFileSync, readdirSync } from "node:fs";
import type { RequestListener } from "node:http";

// Only serve the compiled entry point and known, hashed Vite assets.
const mimeTypes: Record<string, string> = {
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  glb: "model/gltf-binary",
};

export function createGameHandler(production: boolean): RequestListener {
  const files = new Map<string, { type: string; data: Buffer }>();
  if (production) {
    const root = new URL("../../client/dist/", import.meta.url);
    files.set("/", { type: "text/html; charset=utf-8", data: readFileSync(new URL("index.html", root)) });
    for (const name of readdirSync(new URL("assets/", root))) {
      const extension = name.split(".").at(-1)!;
      if (Object.hasOwn(mimeTypes, extension)) {
        const path = `assets/${name}`;
        files.set(`/${path}`, { type: mimeTypes[extension], data: readFileSync(new URL(path, root)) });
      }
    }
  }

  return (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const path = request.url?.split("?")[0] ?? "/";
    if (path === "/healthz") {
      response.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("ok\n");
      return;
    }

    const file = files.get(path === "/index.html" ? "/" : path);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": file.type,
      "Content-Length": file.data.length,
      "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : file.data);
  };
}
