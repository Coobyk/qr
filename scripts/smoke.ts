import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import jsQR from "jsqr";
import { chromium } from "playwright";
import { startStaticServer } from "./server.ts";

const root = path.resolve(import.meta.dir, "..");
const distDir = path.join(root, "dist");
const artifactsDir = path.resolve(process.env.SMOKE_ARTIFACTS ?? path.join(root, "tests", "artifacts"));
const payload = "https://coobyk.com";

async function locateChromium(): Promise<string | undefined> {
  const configured = process.env.CHROMIUM_PATH;

  if (configured !== undefined && configured.length > 0) {
    return configured;
  }

  const cacheDir = path.join(process.env.HOME ?? "", ".cache", "ms-playwright");

  try {
    const matches = await Array.fromAsync(
      new Bun.Glob("chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell").scan({
        cwd: cacheDir,
        onlyFiles: true,
      }),
    );

    if (matches.length > 0) {
      return path.join(cacheDir, matches.sort().at(-1) as string);
    }
  } catch {
    // Fall back to Playwright's bundled browser lookup.
  }

  return undefined;
}

async function run(): Promise<void> {
  await mkdir(artifactsDir, { recursive: true });

  const server = startStaticServer(distDir, 0);
  const baseUrl = `http://localhost:${server.port}/`;
  const consoleErrors: string[] = [];
  const browser = await chromium.launch({
    executablePath: await locateChromium(),
    chromiumSandbox: false,
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 1000 },
      acceptDownloads: true,
    });
    const page = await context.newPage();

    page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(`console: ${message.text()}`);
      }
    });

    const response = await page.goto(baseUrl, { waitUntil: "networkidle" });

    assert.equal(response?.status(), 200, "index should respond 200");
    assert.match(await page.title(), /QR Generator/);
    assert.equal(await page.locator("#preview svg").count(), 1, "sample preview should render");
    assert.equal(await page.locator("#download-png").isDisabled(), true, "downloads start disabled");

    await page.fill("#content", payload);
    await page.waitForSelector("#download-png:not([disabled])");

    assert.match(await page.locator("#status").innerText(), /ECC M/);
    const mediumDims = await page.locator("#preview-dims").innerText();
    assert.match(mediumDims, /^\d+ × \d+$/);
    assert.equal(
      await page.locator("#preview svg path").count(),
      1,
      "preview should contain the QR path",
    );

    await page.click('#ecc-chips [data-ecc="H"]');
    assert.match(await page.locator("#status").innerText(), /ECC H/);
    assert.notEqual(await page.locator("#preview-dims").innerText(), mediumDims, "ECC H should change the matrix");

    await page.fill("#size", "1024");
    assert.equal(await page.locator("#size-value").innerText(), "1024 px");

    await page.fill("#margin", "2");
    assert.equal(await page.locator("#margin-value").innerText(), "2 modules");

    await page.click('#presets .preset:has-text("Inverted")');
    assert.equal(await page.locator("#foreground-value").textContent(), "#ffffff");
    assert.equal(await page.locator("#background-value").textContent(), "#000000");

    await page.click('#presets .preset:has-text("Classic")');
    assert.equal(await page.locator("#foreground-value").textContent(), "#000000");
    assert.equal(await page.locator("#background-value").textContent(), "#ffffff");

    await page.check("#transparent");
    assert.equal(await page.locator("#preview svg rect").count(), 0, "transparent preview should drop the rect");
    assert.equal(await page.locator("#background").isDisabled(), true);
    await page.uncheck("#transparent");
    assert.equal(await page.locator("#preview svg rect").count(), 1);

    await page.fill("#foreground", "#aaaaaa");
    assert.equal(await page.locator("#contrast-warning").isVisible(), true, "low contrast should warn");
    await page.fill("#foreground", "#000000");
    assert.equal(await page.locator("#contrast-warning").isVisible(), false);

    const typography = await page.evaluate(() => {
      const smallText = Array.from(
        document.querySelectorAll(".control-label, .chip, .btn, .panel-bar, .color-label, .hint, .hero-meta"),
      );
      const uppercase = smallText
        .filter((element) => getComputedStyle(element).textTransform === "uppercase")
        .map((element) => element.textContent?.trim() ?? "");

      return {
        uppercase,
        fonts: [
          document.fonts.check('16px "Geist"'),
          document.fonts.check('13px "Geist Mono"'),
          document.fonts.check('16px "Geist Pixel"'),
        ],
      };
    });

    assert.deepEqual(typography.uppercase, [], "small labels must not be all caps");
    assert.ok(
      typography.fonts.every(Boolean),
      "Geist, Geist Mono and Geist Pixel should all be loaded",
    );

    await page.screenshot({ path: path.join(artifactsDir, "desktop.png"), fullPage: true });

    const [svgDownload] = await Promise.all([page.waitForEvent("download"), page.click("#download-svg")]);
    const svgPath = path.join(artifactsDir, "qr-code.svg");
    await svgDownload.saveAs(svgPath);
    const svgText = await readFile(svgPath, "utf8");

    assert.match(svgText, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.ok(svgText.includes('width="1024"'), "svg should carry the chosen pixel size");
    assert.ok(svgText.includes('height="1024"'), "svg should carry the chosen pixel size");
    assert.match(svgText, /viewBox="0 0 \d+ \d+"/);
    assert.ok(svgText.includes('fill="#000000"'));
    assert.ok(svgText.includes('fill="#ffffff"'));

    const [pngDownload] = await Promise.all([page.waitForEvent("download"), page.click("#download-png")]);
    const pngPath = path.join(artifactsDir, "qr-code.png");
    await pngDownload.saveAs(pngPath);
    const pngBytes = await readFile(pngPath);

    assert.equal(pngBytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "PNG magic bytes");
    assert.equal(pngBytes.readUInt32BE(16), 1024, "PNG width");
    assert.equal(pngBytes.readUInt32BE(20), 1024, "PNG height");

    const raster = await page.evaluate(async (base64: string) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();

      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 512;
      const context = canvas.getContext("2d");

      if (context === null) {
        throw new Error("Canvas 2D context is not available");
      }

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 512, 512);
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, 512, 512);

      const pixels = context.getImageData(0, 0, 512, 512).data;
      let binary = "";

      for (let offset = 0; offset < pixels.length; offset += 0x4000) {
        binary += String.fromCharCode(...pixels.subarray(offset, offset + 0x4000));
      }

      return { width: 512, height: 512, data: btoa(binary) };
    }, pngBytes.toString("base64"));

    const rawBytes = Uint8Array.from(atob(raster.data), (char) => char.charCodeAt(0));
    const decoded = jsQR(new Uint8ClampedArray(rawBytes.buffer), raster.width, raster.height);

    assert.equal(decoded?.data, payload, "downloaded PNG should decode back to the input text");

    await page.goto(`${baseUrl}?text=${encodeURIComponent(payload)}`, { waitUntil: "networkidle" });
    assert.equal(await page.inputValue("#content"), payload, "text query parameter should prefill the input");
    assert.equal(await page.locator("#download-png").isDisabled(), false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.fill("#content", payload);
    await page.waitForSelector("#download-png:not([disabled])");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `mobile layout overflows horizontally by ${overflow}px`);

    const previewBox = await page.locator("#preview-frame").boundingBox();
    assert.ok(previewBox !== null && previewBox.width > 200, "preview should be visible on mobile");

    await page.screenshot({ path: path.join(artifactsDir, "mobile.png"), fullPage: true });

    assert.deepEqual(consoleErrors, [], "browser console should stay error free");

    console.log("Smoke check passed:");
    console.log("  · page renders and generates a QR code from input");
    console.log("  · ECC, size, margin, color presets, transparency, contrast warning all work");
    console.log("  · SVG download is 1024×1024 and well-formed");
    console.log("  · PNG download is 1024×1024 and decodes back to the input text");
    console.log("  · ?text= deep link prefills the input");
    console.log("  · mobile viewport (390px) has no horizontal overflow");
    console.log(`  · screenshots + downloads written to ${artifactsDir}`);
  } finally {
    await browser.close();
    server.stop(true);
  }
}

await run();
