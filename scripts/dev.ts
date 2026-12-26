import { watch } from "node:fs";
import path from "node:path";
import { buildProject, distDir } from "./build.ts";
import { startStaticServer } from "./server.ts";

const root = path.resolve(import.meta.dir, "..");

await buildProject();

const server = startStaticServer(distDir, Number(process.env.PORT ?? 4173));
console.log(`Dev server: http://localhost:${server.port}`);

let timer: ReturnType<typeof setTimeout> | null = null;

function scheduleRebuild(): void {
  if (timer !== null) {
    clearTimeout(timer);
  }

  timer = setTimeout(() => {
    buildProject().catch((error) => console.error(error));
  }, 80);
}

for (const target of ["src", "index.html", "public"]) {
  watch(path.join(root, target), { recursive: true }, scheduleRebuild);
}
