import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
export const distDir = path.join(root, "dist");
const assetsDir = path.join(distDir, "assets");

async function bundleEntry(entry: string, naming: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir: assetsDir,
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

  const output = result.outputs[0];

  if (output === undefined) {
    throw new Error(`Bundling produced no output for ${entry}`);
  }

  return output.path;
}

async function contentHash(filePath: string): Promise<string> {
  const bytes = new Uint8Array(await Bun.file(filePath).arrayBuffer());
  return createHash("sha256").update(bytes).digest("hex").slice(0, 10);
}

export async function buildProject(): Promise<void> {
  const started = performance.now();

  await rm(distDir, { recursive: true, force: true });
  await mkdir(assetsDir, { recursive: true });

  // Hash the asset filenames so /assets/* can be cached immutably without
  // deploys serving stale JS or CSS from the edge.
  const bundledJs = await bundleEntry(path.join(root, "src/app.ts"), "app.js");
  const jsName = `app.${await contentHash(bundledJs)}.js`;
  await rename(bundledJs, path.join(assetsDir, jsName));

  const cssPath = path.join(assetsDir, "styles.css");
  await cp(path.join(root, "src/styles.css"), cssPath);
  const cssName = `styles.${await contentHash(cssPath)}.css`;
  await rename(cssPath, path.join(assetsDir, cssName));

  const htmlSource = await readFile(path.join(root, "index.html"), "utf8");
  const html = htmlSource
    .replace('href="/assets/styles.css"', `href="/assets/${cssName}"`)
    .replace('src="/assets/app.js"', `src="/assets/${jsName}"`);

  if (!html.includes(cssName) || !html.includes(jsName)) {
    throw new Error("index.html does not reference the hashed asset entries");
  }

  await writeFile(path.join(distDir, "index.html"), html);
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
