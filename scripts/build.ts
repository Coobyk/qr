import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
export const distDir = path.join(root, "dist");

async function bundleEntry(entry: string, naming: string): Promise<void> {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir: path.join(distDir, "assets"),
    naming,
    target: "browser",
    minify: true,
  });

  if (!result.success) {
    for (const log of result.logs) {
      console.error(log);
    }

    throw new Error(`Bundling failed for ${entry}`);
  }
}

export async function buildProject(): Promise<void> {
  const started = performance.now();

  await rm(distDir, { recursive: true, force: true });
  await mkdir(path.join(distDir, "assets"), { recursive: true });

  await bundleEntry(path.join(root, "src/app.ts"), "app.js");
  await cp(path.join(root, "src/styles.css"), path.join(distDir, "assets", "styles.css"));
  await cp(path.join(root, "index.html"), path.join(distDir, "index.html"));
  await cp(path.join(root, "public"), distDir, { recursive: true });

  const files = (await Array.fromAsync(new Bun.Glob("**/*").scan(distDir))).sort();
  const elapsed = Math.round(performance.now() - started);

  console.log(`Built ${files.length} files into dist/ in ${elapsed}ms`);

  for (const file of files) {
    console.log(`  ${file}`);
  }
}

if (import.meta.main) {
  await buildProject();
}
