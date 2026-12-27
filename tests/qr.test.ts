import { describe, expect, test } from "bun:test";
import jsQR from "jsqr";
import {
  BYTE_CAPACITY,
  QrInputError,
  contrastRatio,
  createQrCode,
  isDarkAt,
  isFinderModule,
  logoGeometry,
  moduleEdges,
  normalizeHexColor,
  toFinderPath,
  toModulePath,
  toSvg,
  type QrCode,
} from "../src/qr.ts";

function rasterize(qr: QrCode, scale: number): { width: number; data: Uint8ClampedArray } {
  const width = qr.size * scale;
  const data = new Uint8ClampedArray(width * width * 4);

  for (let row = 0; row < qr.size; row += 1) {
    for (let col = 0; col < qr.size; col += 1) {
      const isDark = isDarkAt(qr, row, col) ? 0 : 255;

      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const offset = ((row * scale + dy) * width + (col * scale + dx)) * 4;
          data[offset] = isDark;
          data[offset + 1] = isDark;
          data[offset + 2] = isDark;
          data[offset + 3] = 255;
        }
      }
    }
  }

  return { width, data };
}

function finderPattern(): number[] {
  return [
    1, 1, 1, 1, 1, 1, 1,
    1, 0, 0, 0, 0, 0, 1,
    1, 0, 1, 1, 1, 0, 1,
    1, 0, 1, 1, 1, 0, 1,
    1, 0, 1, 1, 1, 0, 1,
    1, 0, 0, 0, 0, 0, 1,
    1, 1, 1, 1, 1, 1, 1,
  ];
}

describe("createQrCode", () => {
  test("round-trips through a real QR decoder", () => {
    const payloads = [
      "https://coobyk.com",
      "https://qr.coobyk.com/?text=hello%20world&size=512",
      "Hello, world!",
      "Zürich — 你好 👋",
      "0123456789",
      "a".repeat(300),
    ];

    for (const payload of payloads) {
      const qr = createQrCode(payload);
      const { width, data } = rasterize(qr, 6);
      const decoded = jsQR(data, width, width, { inversionAttempts: "dontInvert" });

      expect(decoded?.data).toBe(payload);
    }
  });

  test("respects the error correction level", () => {
    const payload = "https://coobyk.com/" + "x".repeat(200);
    const low = createQrCode(payload, { errorCorrection: "L" });
    const medium = createQrCode(payload, { errorCorrection: "M" });
    const high = createQrCode(payload, { errorCorrection: "H" });

    expect(low.errorCorrection).toBe("L");
    expect(low.version).toBeLessThanOrEqual(medium.version);
    expect(medium.version).toBeLessThanOrEqual(high.version);
    expect(high.version).toBeGreaterThan(low.version);
  });

  test("pads the matrix with the requested quiet zone", () => {
    const qr = createQrCode("quiet zone", { margin: 4 });

    expect(qr.size).toBe(qr.moduleCount + 8);
    expect(qr.modules).toHaveLength(qr.size * qr.size);
    expect(qr.version).toBe((qr.moduleCount - 17) / 4);

    for (let index = 0; index < qr.size; index += 1) {
      expect(isDarkAt(qr, 0, index)).toBe(false);
      expect(isDarkAt(qr, index, 0)).toBe(false);
      expect(isDarkAt(qr, qr.size - 1, index)).toBe(false);
      expect(isDarkAt(qr, index, qr.size - 1)).toBe(false);
    }

    const noMargin = createQrCode("quiet zone", { margin: 0 });
    expect(noMargin.size).toBe(noMargin.moduleCount);
  });

  test("places valid finder patterns in three corners", () => {
    const qr = createQrCode("finder patterns", { margin: 3 });
    const expected = finderPattern();
    const corners: Array<[number, number]> = [
      [qr.style.margin, qr.style.margin],
      [qr.style.margin, qr.style.margin + qr.moduleCount - 7],
      [qr.style.margin + qr.moduleCount - 7, qr.style.margin],
    ];

    for (const [top, left] of corners) {
      for (let row = 0; row < 7; row += 1) {
        for (let col = 0; col < 7; col += 1) {
          expect(isDarkAt(qr, top + row, left + col)).toBe(expected[row * 7 + col] === 1);
        }
      }
    }
  });

  test("clamps margin and normalizes colors", () => {
    const qr = createQrCode("clamp", {
      margin: 99,
      foreground: "#ABC",
      background: "not-a-color",
    });

    expect(qr.style.margin).toBe(8);
    expect(qr.style.foreground).toBe("#aabbcc");
    expect(qr.style.background).toBe("#ffffff");
  });

  test("rejects empty input with a friendly error", () => {
    expect(() => createQrCode("")).toThrow(QrInputError);
    expect(() => createQrCode("   \n\t")).toThrow(QrInputError);
  });

  test("rejects payloads that do not fit in a QR code", () => {
    expect(() => createQrCode("x".repeat(5000))).toThrow(QrInputError);
  });

  test("encodes payloads right at the byte capacity limit", () => {
    for (const level of ["L", "M", "Q", "H"] as const) {
      const qr = createQrCode("a".repeat(BYTE_CAPACITY[level]), { errorCorrection: level });
      expect(qr.version).toBe(40);
    }
  });

  test("suggests a lower level when the payload would fit there", () => {
    const payload = "a".repeat(2400);

    expect(() => createQrCode(payload, { errorCorrection: "M" })).toThrow(
      /2,400 bytes — too much for error correction M \(max 2,331 bytes\)\. Try error correction L/,
    );
    expect(() => createQrCode(payload, { errorCorrection: "L" })).not.toThrow();
  });

  test("explains when the payload is too large for any QR code", () => {
    expect(() => createQrCode("a".repeat(8000), { errorCorrection: "L" })).toThrow(
      /8,000 bytes — a QR code holds at most 2,953 bytes even at error correction L/,
    );
  });
});

describe("toSvg", () => {
  test("emits a scalable svg with a background and path", () => {
    const qr = createQrCode("https://coobyk.com", {
      margin: 2,
      foreground: "#111111",
      background: "#eeeeee",
    });
    const svg = toSvg(qr);

    expect(svg).toStartWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}"`);
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain(`<rect width="${qr.size}" height="${qr.size}" fill="#eeeeee"/>`);
    expect(svg).toContain(`<path fill="#111111" fill-rule="evenodd" d="`);
    expect(svg).not.toContain("width=\"512\"");
  });

  test("sets pixel dimensions when asked", () => {
    const qr = createQrCode("pixels");
    const svg = toSvg(qr, 512);

    expect(svg).toContain('width="512"');
    expect(svg).toContain('height="512"');
  });

  test("omits the background rectangle when transparent", () => {
    const qr = createQrCode("transparent", { transparent: true });
    const svg = toSvg(qr);

    expect(svg).not.toContain("<rect");
    expect(svg).toContain("<path");
  });

  test("module path paints every non-finder dark module", () => {
    const qr = createQrCode("path", { margin: 1 });
    const path = toModulePath(qr);
    let painted = 0;

    for (const match of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      painted += Number(match[3]);
    }

    let expected = 0;

    for (let row = 0; row < qr.size; row += 1) {
      for (let col = 0; col < qr.size; col += 1) {
        if (isDarkAt(qr, row, col) && !isFinderModule(qr, row, col)) {
          expected += 1;
        }
      }
    }

    expect(painted).toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });

  test("shapes change the module and finder geometry", () => {
    const square = createQrCode("shapes", { shape: "square", margin: 4 });
    const rounded = createQrCode("shapes", { shape: "rounded", margin: 4 });
    const dots = createQrCode("shapes", { shape: "dots", margin: 4 });

    expect(rounded.style.shape).toBe("rounded");
    expect(toModulePath(square)).not.toContain("a");
    expect(toModulePath(square)).not.toContain("A");
    expect(toModulePath(rounded)).toMatch(/A0\.5 0\.5 0 0 1/);
    expect(toModulePath(rounded)).toMatch(/A0\.22 0\.22 0 0 0/);
    expect(toModulePath(rounded)).toContain("L");
    expect(toModulePath(dots)).toContain("a");
    expect(toFinderPath(square)).toContain("M4 4h7v7h-7z");
    expect(toFinderPath(rounded)).toContain("a");
    expect(toFinderPath(dots)).toContain("a");
    expect(toSvg(rounded)).toContain('shape-rendering="geometricPrecision"');
    expect(toSvg(square)).toContain('shape-rendering="crispEdges"');
  });
});

describe("gradients and logos", () => {
  test("adds a linear gradient when gradientEnd is set", () => {
    const qr = createQrCode("gradient", { foreground: "#111111", gradientEnd: "#3366ff" });
    const svg = toSvg(qr);

    expect(svg).toContain('<linearGradient id="qr-gradient"');
    expect(svg).toContain('<stop offset="0" stop-color="#111111"/>');
    expect(svg).toContain('<stop offset="1" stop-color="#3366ff"/>');
    expect(svg).toContain('fill="url(#qr-gradient)"');
    expect(createQrCode("gradient").style.gradientEnd).toBeNull();
  });

  test("embeds a centred logo with a background pad", () => {
    const qr = createQrCode("logo", { background: "#ffffff", margin: 4 });
    const svg = toSvg(qr, 512, { logo: { href: "data:image/png;base64,AAAA" } });
    const placement = logoGeometry(qr.size);

    expect(svg).toContain('<image href="data:image/png;base64,AAAA"');
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(placement.logo.x + placement.logo.size / 2).toBeCloseTo(qr.size / 2, 6);
    expect(placement.pad.x + placement.pad.size / 2).toBeCloseTo(qr.size / 2, 6);
    expect(placement.pad.size).toBeGreaterThan(placement.logo.size);
    expect(svg).toContain(`width="${Math.round(placement.logo.size * 100) / 100}"`);
  });

  test("omits logo markup when no logo is supplied", () => {
    expect(toSvg(createQrCode("no logo"))).not.toContain("<image");
  });
});

describe("moduleEdges", () => {
  test("spans the full pixel size without gaps or overlaps", () => {
    const edges = moduleEdges(29, 512);

    expect(edges).toHaveLength(30);
    expect(edges[0]).toBe(0);
    expect(edges[29]).toBe(512);

    for (let index = 1; index < edges.length; index += 1) {
      expect((edges[index] ?? 0) - (edges[index - 1] ?? 0)).toBeGreaterThanOrEqual(17);
    }
  });
});

describe("normalizeHexColor", () => {
  test("expands shorthand and fills lowercase", () => {
    expect(normalizeHexColor("#ABCDEF", "#000000")).toBe("#abcdef");
    expect(normalizeHexColor("#abc", "#000000")).toBe("#aabbcc");
  });

  test("falls back for invalid input", () => {
    expect(normalizeHexColor("red", "#123456")).toBe("#123456");
    expect(normalizeHexColor("#12345", "#123456")).toBe("#123456");
    expect(normalizeHexColor("", "#123456")).toBe("#123456");
  });
});

describe("contrastRatio", () => {
  test("matches the WCAG extremes", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  test("flags mid-gray combinations as low contrast", () => {
    expect(contrastRatio("#aaaaaa", "#ffffff")).toBeLessThan(3);
  });
});
