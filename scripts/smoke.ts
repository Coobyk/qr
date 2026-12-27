import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import jsQR from "jsqr";
import { chromium, type Page } from "playwright";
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


async function logoCenterPixel(page: Page): Promise<{ pixel: number[]; png: boolean }> {
  return page.evaluate(async () => {
    const href = document.querySelector("#preview svg image")?.getAttribute("href") ?? "";
    const image = new Image();
    image.src = href;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");

    if (context === null) {
      throw new Error("Canvas 2D context is not available");
    }

    context.drawImage(image, 0, 0);
    const pixel = context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
    return {
      pixel: [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0, pixel[3] ?? 0],
      png: href.startsWith("data:image/png"),
    };
  });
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
      permissions: ["clipboard-read", "clipboard-write"],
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
    assert.equal(
      await page.inputValue("#content"),
      "https://qr.coobyk.com",
      "content should be prefilled with the default URL",
    );
    assert.equal(await page.locator("#preview svg").count(), 1, "preview should render");
    assert.equal(await page.locator("#copy-png").isDisabled(), false, "copy buttons should be enabled for the default text");

    await page.fill("#content", "");
    assert.equal(await page.locator("#copy-png").isDisabled(), true, "empty content should disable copy");
    assert.equal(
      await page.locator("#preview").evaluate((element) => element.classList.contains("is-sample")),
      true,
      "empty content should show the faded sample preview",
    );
    assert.equal(await page.locator("#status").isVisible(), false, "sample state should hide the status line");

    assert.equal(
      await page.locator("#advanced").evaluate((element) => (element as HTMLDetailsElement).open),
      false,
      "advanced options should start collapsed",
    );

    await page.click("#advanced summary");
    assert.equal(
      await page.locator("#advanced").evaluate((element) => (element as HTMLDetailsElement).open),
      true,
      "advanced options should open when the summary is clicked",
    );

    await page.fill("#content", payload);
    await page.waitForSelector("#copy-png:not([disabled])");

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

    await page.click('#shape-chips [data-shape="rounded"]');
    const roundedPath = (await page.locator("#preview svg path").getAttribute("d")) ?? "";
    assert.match(roundedPath, /A0\.5 0\.5 0 0 1/, "rounded style should use round outer arcs");
    assert.match(roundedPath, /A0\.5 0\.5 0 0 0/, "rounded style should round inner corners too");
    assert.ok(roundedPath.includes("L"), "rounded blobs should include fillet lines");

    const roundedCanvas = await page.evaluate(async () => {
      const svg = document.querySelector("#preview svg");

      if (svg === null) {
        throw new Error("No preview SVG");
      }

      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.outerHTML)}`;
      await image.decode();

      const canvas = document.createElement("canvas");
      canvas.width = 400;
      canvas.height = 400;
      const context = canvas.getContext("2d");

      if (context === null) {
        throw new Error("Canvas 2D context is not available");
      }

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 400, 400);
      context.drawImage(image, 0, 0, 400, 400);

      const pixels = context.getImageData(0, 0, 400, 400).data;
      let binary = "";

      for (let offset = 0; offset < pixels.length; offset += 0x4000) {
        binary += String.fromCharCode(...pixels.subarray(offset, offset + 0x4000));
      }

      return btoa(binary);
    });

    const roundedBytes = Uint8Array.from(atob(roundedCanvas), (char) => char.charCodeAt(0));
    const roundedDecoded = jsQR(new Uint8ClampedArray(roundedBytes.buffer), 400, 400);
    assert.equal(roundedDecoded?.data, payload, "rounded blob style should still scan");

    await page.check("#gradient");
    assert.equal(await page.locator("#gradient-field").isVisible(), true);
    const gradientMarkup = await page.locator("#preview svg").innerHTML();
    assert.ok(gradientMarkup.includes("<linearGradient"), "gradient should define a linearGradient");
    assert.ok(gradientMarkup.includes('fill="url(#qr-gradient)"'));
    await page.uncheck("#gradient");

    await page.click('#shape-chips [data-shape="dots"]');
    assert.ok(
      (await page.locator("#preview svg path").getAttribute("d"))?.includes("a"),
      "dots style should use arcs",
    );
    await page.click('#shape-chips [data-shape="square"]');

    await page.setInputFiles("#logo-input", path.join(root, "tests", "fixtures", "logo.svg"));
    await page.waitForSelector("#preview svg image");
    assert.equal(await page.locator("#logo-name").innerText(), "logo.svg");
    assert.match(await page.locator("#status").innerText(), /ECC H/);
    assert.equal(
      await page.locator('#ecc-chips [data-ecc="H"]').getAttribute("aria-pressed"),
      "true",
      "adding a logo should raise error correction to H",
    );

    const foregroundHex = (await page.locator("#foreground-value").textContent()) ?? "#000000";
    const foregroundRgb = [
      Number.parseInt(foregroundHex.slice(1, 3), 16),
      Number.parseInt(foregroundHex.slice(3, 5), 16),
      Number.parseInt(foregroundHex.slice(5, 7), 16),
      255,
    ];

    const themed = await logoCenterPixel(page);
    assert.deepEqual(themed.pixel, foregroundRgb, "themed logo should be tinted with the QR foreground");
    assert.equal(themed.png, true, "logo should be embedded as a PNG data URL");

    await page.uncheck("#logo-theme");
    const plain = await logoCenterPixel(page);
    assert.deepEqual(plain.pixel, [255, 0, 0, 255], "unthemed logo keeps its own color");
    await page.check("#logo-theme");

    await page.fill("#content", "a".repeat(8000));
    await page.waitForSelector("#preview-error:not([hidden])");
    assert.match(await page.locator("#preview-error").innerText(), /2,953/);
    assert.equal(await page.locator("#copy-png").isDisabled(), true);
    assert.equal(await page.locator("#preview").isVisible(), false);
    assert.equal(await page.locator("#status").isVisible(), false);

    const frameBox = await page.locator("#preview-frame").boundingBox();
    const errorBox = await page.locator("#preview-error").boundingBox();

    assert.ok(frameBox !== null && errorBox !== null, "error and frame should be visible");

    const offsetX = Math.abs(frameBox.x + frameBox.width / 2 - (errorBox.x + errorBox.width / 2));
    const offsetY = Math.abs(frameBox.y + frameBox.height / 2 - (errorBox.y + errorBox.height / 2));
    assert.ok(offsetX < 2 && offsetY < 2, `error message should be centered (dx=${offsetX}, dy=${offsetY})`);

    await page.screenshot({ path: path.join(artifactsDir, "error-state.png"), fullPage: true });

    await page.fill("#content", payload);
    await page.waitForSelector("#copy-png:not([disabled])");

    await page.screenshot({ path: path.join(artifactsDir, "desktop.png"), fullPage: true });

    await page.click("#copy-svg");
    await page.waitForSelector("#copy-feedback:not([hidden])");
    const copiedSvg = await page.evaluate(() => navigator.clipboard.readText());

    assert.match(copiedSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.ok(copiedSvg.includes('width="1024"'), "svg should carry the chosen pixel size");
    assert.ok(copiedSvg.includes('height="1024"'), "svg should carry the chosen pixel size");
    assert.match(copiedSvg, /viewBox="0 0 \d+ \d+"/);
    assert.ok(copiedSvg.includes('fill="#000000"'));
    assert.ok(copiedSvg.includes('fill="#ffffff"'));
    assert.match(await page.locator("#copy-feedback").innerText(), /SVG/);

    await page.click("#copy-png");
    await page.waitForFunction(() => document.querySelector("#copy-feedback")?.textContent?.includes("PNG"));
    const copiedPng = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();

      for (const item of items) {
        if (!item.types.includes("image/png")) {
          continue;
        }

        const blob = await item.getType("image/png");
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";

        for (let offset = 0; offset < bytes.length; offset += 0x4000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x4000));
        }

        return btoa(binary);
      }

      return null;
    });

    assert.ok(copiedPng !== null, "clipboard should contain an image/png item");
    const pngBytes = Buffer.from(copiedPng, "base64");
    await writeFile(path.join(artifactsDir, "copied.png"), pngBytes);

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

    assert.equal(decoded?.data, payload, "copied PNG should decode back to the input text");

    await page.goto(`${baseUrl}?text=${encodeURIComponent(payload)}`, { waitUntil: "networkidle" });
    assert.equal(await page.inputValue("#content"), payload, "text query parameter should prefill the input");
    assert.equal(await page.locator("#copy-png").isDisabled(), false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.fill("#content", payload);
    await page.waitForSelector("#copy-png:not([disabled])");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `mobile layout overflows horizontally by ${overflow}px`);

    const previewBox = await page.locator("#preview-frame").boundingBox();
    assert.ok(previewBox !== null && previewBox.width > 200, "preview should be visible on mobile");

    const controlsPanelBox = await page.locator(".controls-panel").boundingBox();
    const previewPanelBox = await page.locator(".preview-panel").boundingBox();
    assert.ok(
      controlsPanelBox !== null && previewPanelBox !== null && controlsPanelBox.y < previewPanelBox.y,
      "on mobile the content panel should appear above the preview",
    );

    await page.screenshot({ path: path.join(artifactsDir, "mobile.png"), fullPage: true });

    assert.deepEqual(consoleErrors, [], "browser console should stay error free");

    console.log("Smoke check passed:");
    console.log("  · page renders and generates a QR code from input");
    console.log("  · ECC, size, margin, color presets, transparency, contrast warning all work");
    console.log("  · rounded/dots shapes, gradient fill and centered logo (tinted to the QR color) work");
    console.log("  · Copy SVG puts a well-formed 1024px SVG on the clipboard");
    console.log("  · Copy PNG puts a 1024×1024 PNG on the clipboard that decodes back to the input text");
    console.log("  · ?text= deep link prefills the input");
    console.log("  · mobile viewport (390px) has no horizontal overflow");
    console.log(`  · screenshots + copied PNG written to ${artifactsDir}`);
  } finally {
    await browser.close();
    server.stop(true);
  }
}

await run();
