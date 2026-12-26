import path from "node:path";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

export function startStaticServer(distDir: string, port = 4173) {
  const root = path.resolve(distDir);

  return Bun.serve({
    port,
    async fetch(request) {
      const url = new URL(request.url);
      let pathname: string;

      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return new Response("Bad request", { status: 400 });
      }

      if (pathname.endsWith("/")) {
        pathname += "index.html";
      }

      const filePath = path.resolve(root, `.${pathname}`);

      if (filePath !== root && !filePath.startsWith(root + path.sep)) {
        return new Response("Forbidden", { status: 403 });
      }

      const file = Bun.file(filePath);

      if (!(await file.exists())) {
        return new Response("Not found", {
          status: 404,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }

      const headers = new Headers({ "cache-control": "no-cache" });
      const type = MIME_TYPES[path.extname(filePath).toLowerCase()];

      if (type !== undefined) {
        headers.set("content-type", type);
      }

      return new Response(file, { headers });
    },
  });
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dir, "..");
  const server = startStaticServer(path.join(root, "dist"), Number(process.env.PORT ?? 4173));
  console.log(`Serving dist/ at http://localhost:${server.port}`);
}
