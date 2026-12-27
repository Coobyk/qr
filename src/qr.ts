import qrcode from "qrcode-generator";

export const ERROR_CORRECTION_LEVELS = ["L", "M", "Q", "H"] as const;
export type ErrorCorrectionLevel = (typeof ERROR_CORRECTION_LEVELS)[number];

export const SIZE_MIN = 128;
export const SIZE_MAX = 1024;
export const SIZE_STEP = 32;
export const MARGIN_MIN = 0;
export const MARGIN_MAX = 8;

// Byte-mode capacity of the largest QR code (version 40) at each error correction level.
export const BYTE_CAPACITY: Record<ErrorCorrectionLevel, number> = {
  L: 2953,
  M: 2331,
  Q: 1663,
  H: 1273,
};

export interface QrStyle {
  foreground: string;
  background: string;
  transparent: boolean;
  margin: number;
}

export interface QrOptions {
  errorCorrection?: ErrorCorrectionLevel;
  foreground?: string;
  background?: string;
  transparent?: boolean;
  margin?: number;
}

export interface QrCode {
  text: string;
  errorCorrection: ErrorCorrectionLevel;
  version: number;
  moduleCount: number;
  size: number;
  modules: boolean[];
  style: QrStyle;
}

export class QrInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QrInputError";
  }
}

const textEncoder = new TextEncoder();
let utf8Installed = false;

function installUtf8Bytes(): void {
  if (utf8Installed) {
    return;
  }

  qrcode.stringToBytes = (value: string) => Array.from(textEncoder.encode(value));
  utf8Installed = true;
}

function clampInteger(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) {
    return minimum;
  }

  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

export function normalizeHexColor(value: string, fallback: string): string {
  const trimmed = value.trim().toLowerCase();

  if (/^#[0-9a-f]{6}$/.test(trimmed)) {
    return trimmed;
  }

  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const [red, green, blue] = trimmed.slice(1);
    return `#${red}${red}${green}${green}${blue}${blue}`;
  }

  return fallback;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function tooMuchDataMessage(byteLength: number, level: ErrorCorrectionLevel): string {
  const best = BYTE_CAPACITY.L;

  if (byteLength <= best) {
    return `That's ${formatCount(byteLength)} bytes — too much for error correction ${level} (max ${formatCount(BYTE_CAPACITY[level])} bytes). Try error correction L, which holds up to ${formatCount(best)} bytes.`;
  }

  return `That's ${formatCount(byteLength)} bytes — a QR code holds at most ${formatCount(best)} bytes even at error correction L. Split the text into smaller pieces.`;
}

export function createQrCode(text: string, options: QrOptions = {}): QrCode {
  if (text.trim().length === 0) {
    throw new QrInputError("Enter some text or a URL to generate a QR code.");
  }

  installUtf8Bytes();

  const errorCorrection = options.errorCorrection ?? "M";
  const margin = clampInteger(options.margin ?? 4, MARGIN_MIN, MARGIN_MAX);
  const foreground = normalizeHexColor(options.foreground ?? "#000000", "#000000");
  const background = normalizeHexColor(options.background ?? "#ffffff", "#ffffff");
  const transparent = options.transparent === true;
  const style: QrStyle = { foreground, background, transparent, margin };

  const byteLength = textEncoder.encode(text).length;

  if (byteLength > BYTE_CAPACITY[errorCorrection]) {
    throw new QrInputError(tooMuchDataMessage(byteLength, errorCorrection));
  }

  let moduleCount: number;
  let isDark: (row: number, col: number) => boolean;

  try {
    const qr = qrcode(0, errorCorrection);
    qr.addData(text);
    qr.make();
    moduleCount = qr.getModuleCount();
    isDark = (row, col) => qr.isDark(row, col);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);

    if (detail.toLowerCase().includes("overflow")) {
      throw new QrInputError(tooMuchDataMessage(byteLength, errorCorrection));
    }

    throw new QrInputError("This text could not be encoded as a QR code.");
  }

  const size = moduleCount + margin * 2;
  const modules = new Array<boolean>(size * size).fill(false);

  for (let row = 0; row < moduleCount; row += 1) {
    for (let col = 0; col < moduleCount; col += 1) {
      if (isDark(row, col)) {
        modules[(row + margin) * size + (col + margin)] = true;
      }
    }
  }

  return {
    text,
    errorCorrection,
    version: (moduleCount - 17) / 4,
    moduleCount,
    size,
    modules,
    style,
  };
}

export function isDarkAt(qr: QrCode, row: number, col: number): boolean {
  if (row < 0 || col < 0 || row >= qr.size || col >= qr.size) {
    return false;
  }

  return qr.modules[row * qr.size + col] === true;
}

export function toSvgPath(qr: QrCode): string {
  const runs: string[] = [];

  for (let row = 0; row < qr.size; row += 1) {
    let col = 0;

    while (col < qr.size) {
      if (!isDarkAt(qr, row, col)) {
        col += 1;
        continue;
      }

      let end = col + 1;

      while (end < qr.size && isDarkAt(qr, row, end)) {
        end += 1;
      }

      const width = end - col;
      runs.push(`M${col} ${row}h${width}v1h-${width}z`);
      col = end;
    }
  }

  return runs.join("");
}

export function toSvg(qr: QrCode, pixelSize?: number): string {
  const attributes = [
    'xmlns="http://www.w3.org/2000/svg"',
    `viewBox="0 0 ${qr.size} ${qr.size}"`,
    'shape-rendering="crispEdges"',
    'role="img"',
    'aria-label="QR code"',
  ];

  if (pixelSize !== undefined && Number.isFinite(pixelSize) && pixelSize > 0) {
    const rounded = Math.round(pixelSize);
    attributes.push(`width="${rounded}"`, `height="${rounded}"`);
  }

  const parts = [`<svg ${attributes.join(" ")}>`];

  if (!qr.style.transparent) {
    parts.push(`<rect width="${qr.size}" height="${qr.size}" fill="${qr.style.background}"/>`);
  }

  parts.push(`<path fill="${qr.style.foreground}" d="${toSvgPath(qr)}"/>`);
  parts.push("</svg>");

  return parts.join("");
}

export function moduleEdges(size: number, pixelSize: number): number[] {
  const edges = new Array<number>(size + 1);

  for (let index = 0; index <= size; index += 1) {
    edges[index] = Math.round((index * pixelSize) / size);
  }

  return edges;
}

export function drawToCanvas(qr: QrCode, canvas: HTMLCanvasElement, pixelSize: number): void {
  const canvasSize = Math.max(1, Math.round(pixelSize));
  canvas.width = canvasSize;
  canvas.height = canvasSize;

  const context = canvas.getContext("2d");

  if (context === null) {
    throw new Error("Canvas 2D context is not available in this browser.");
  }

  context.clearRect(0, 0, canvasSize, canvasSize);

  if (!qr.style.transparent) {
    context.fillStyle = qr.style.background;
    context.fillRect(0, 0, canvasSize, canvasSize);
  }

  context.fillStyle = qr.style.foreground;

  const edges = moduleEdges(qr.size, canvasSize);

  for (let row = 0; row < qr.size; row += 1) {
    const y0 = edges[row] ?? 0;
    const y1 = edges[row + 1] ?? canvasSize;
    let col = 0;

    while (col < qr.size) {
      if (!isDarkAt(qr, row, col)) {
        col += 1;
        continue;
      }

      let end = col + 1;

      while (end < qr.size && isDarkAt(qr, row, end)) {
        end += 1;
      }

      const x0 = edges[col] ?? 0;
      const x1 = edges[end] ?? canvasSize;
      context.fillRect(x0, y0, x1 - x0, y1 - y0);
      col = end;
    }
  }
}

function hexToChannel(pair: string): number {
  return Number.parseInt(pair, 16) / 255;
}

function relativeLuminance(hex: string): number {
  const normalized = normalizeHexColor(hex, "#000000");
  const channels = [normalized.slice(1, 3), normalized.slice(3, 5), normalized.slice(5, 7)].map((pair) => {
    const channel = hexToChannel(pair);
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

export function contrastRatio(first: string, second: string): number {
  const lighter = Math.max(relativeLuminance(first), relativeLuminance(second));
  const darker = Math.min(relativeLuminance(first), relativeLuminance(second));

  return (lighter + 0.05) / (darker + 0.05);
}
