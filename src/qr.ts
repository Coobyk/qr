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

export const MODULE_SHAPES = ["square", "rounded", "dots"] as const;
export type ModuleShape = (typeof MODULE_SHAPES)[number];

export const LOGO_FRACTION = 0.2;
export const LOGO_PAD_RATIO = 1.24;

export interface QrStyle {
  foreground: string;
  background: string;
  transparent: boolean;
  margin: number;
  shape: ModuleShape;
  gradientEnd: string | null;
}

export interface QrOptions {
  errorCorrection?: ErrorCorrectionLevel;
  foreground?: string;
  background?: string;
  transparent?: boolean;
  margin?: number;
  shape?: ModuleShape;
  gradientEnd?: string | null;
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

export interface LogoPlacement {
  logo: { x: number; y: number; size: number };
  pad: { x: number; y: number; size: number; radius: number };
}

export type LogoImage = HTMLImageElement | HTMLCanvasElement;

export interface SvgLogo {
  href: string;
  fraction?: number;
}

export interface SvgOptions {
  logo?: SvgLogo;
}

export interface CanvasLogo {
  image: LogoImage;
  fraction?: number;
}

export interface CanvasOptions {
  logo?: CanvasLogo;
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
  const shape = options.shape !== undefined && MODULE_SHAPES.includes(options.shape) ? options.shape : "square";
  const gradientEnd =
    options.gradientEnd === undefined || options.gradientEnd === null
      ? null
      : normalizeHexColor(options.gradientEnd, foreground);
  const style: QrStyle = { foreground, background, transparent, margin, shape, gradientEnd };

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

export function isFinderModule(qr: QrCode, row: number, col: number): boolean {
  const localRow = row - qr.style.margin;
  const localCol = col - qr.style.margin;

  if (localRow < 0 || localCol < 0 || localRow >= qr.moduleCount || localCol >= qr.moduleCount) {
    return false;
  }

  const top = localRow < 7;
  const bottom = localRow >= qr.moduleCount - 7;
  const left = localCol < 7;
  const right = localCol >= qr.moduleCount - 7;

  return (top && left) || (top && right) || (bottom && left);
}

function roundToHundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundedRectPath(x: number, y: number, width: number, height: number, radius: number): string {
  const corner = Math.max(0, Math.min(radius, width / 2, height / 2));

  if (corner === 0) {
    return `M${x} ${y}h${width}v${height}h-${width}z`;
  }

  const horizontal = width - corner * 2;
  const vertical = height - corner * 2;

  return [
    `M${x + corner} ${y}`,
    `h${horizontal}`,
    `a${corner} ${corner} 0 0 1 ${corner} ${corner}`,
    `v${vertical}`,
    `a${corner} ${corner} 0 0 1 -${corner} ${corner}`,
    `h-${horizontal}`,
    `a${corner} ${corner} 0 0 1 -${corner} -${corner}`,
    `v-${vertical}`,
    `a${corner} ${corner} 0 0 1 ${corner} -${corner}`,
    "z",
  ].join("");
}

function circlePath(centerX: number, centerY: number, radius: number): string {
  return `M${centerX - radius} ${centerY}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 -${radius * 2} 0z`;
}

const BLOB_RADIUS = 0.5;
const BLOB_INNER_RADIUS = 0.22;

interface GridVertex {
  x: number;
  y: number;
}

interface GridEdge extends GridVertex {
  dir: number;
}

interface BlobCorner {
  entryX: number;
  entryY: number;
  exitX: number;
  exitY: number;
  radius: number;
  sweep: 0 | 1;
}

function roundedLoopPath(loop: GridVertex[]): string {
  const count = loop.length;
  const corners: BlobCorner[] = [];

  for (let index = 0; index < count; index += 1) {
    const previous = loop[(index - 1 + count) % count] as GridVertex;
    const current = loop[index] as GridVertex;
    const next = loop[(index + 1) % count] as GridVertex;
    const inX = Math.sign(current.x - previous.x);
    const inY = Math.sign(current.y - previous.y);
    const outX = Math.sign(next.x - current.x);
    const outY = Math.sign(next.y - current.y);

    if (inX === outX && inY === outY) {
      continue;
    }

    const lengthIn = Math.abs(current.x - previous.x) + Math.abs(current.y - previous.y);
    const lengthOut = Math.abs(next.x - current.x) + Math.abs(next.y - current.y);
    const clockwise = inX * outY - inY * outX > 0;
    const cornerRadius = Math.min(clockwise ? BLOB_RADIUS : BLOB_INNER_RADIUS, lengthIn / 2, lengthOut / 2);

    corners.push({
      entryX: current.x - inX * cornerRadius,
      entryY: current.y - inY * cornerRadius,
      exitX: current.x + outX * cornerRadius,
      exitY: current.y + outY * cornerRadius,
      radius: cornerRadius,
      sweep: clockwise ? 1 : 0,
    });
  }

  if (corners.length === 0) {
    return "";
  }

  const last = corners[corners.length - 1] as BlobCorner;
  const commands: string[] = [`M${last.exitX} ${last.exitY}`];

  for (const corner of corners) {
    commands.push(`L${corner.entryX} ${corner.entryY}`);
    commands.push(
      `A${corner.radius} ${corner.radius} 0 0 ${corner.sweep} ${corner.exitX} ${corner.exitY}`,
    );
  }

  commands.push("Z");
  return commands.join("");
}

export function toBlobPath(qr: QrCode): string {
  const grid = qr.size;
  const stride = grid + 1;
  const vertexId = (x: number, y: number): number => y * stride + x;
  const edgeId = (fromX: number, fromY: number, toX: number, toY: number): string =>
    `${vertexId(fromX, fromY)}>${vertexId(toX, toY)}`;
  const outgoing = new Map<number, GridEdge[]>();
  const isBlob = (row: number, col: number): boolean => isDarkAt(qr, row, col) && !isFinderModule(qr, row, col);

  const addEdge = (x: number, y: number, toX: number, toY: number, dir: number): void => {
    const id = vertexId(x, y);
    const list = outgoing.get(id) ?? [];
    list.push({ x: toX, y: toY, dir });
    outgoing.set(id, list);
  };

  for (let row = 0; row < grid; row += 1) {
    for (let col = 0; col < grid; col += 1) {
      if (!isBlob(row, col)) {
        continue;
      }

      if (!isBlob(row - 1, col)) addEdge(col, row, col + 1, row, 0);
      if (!isBlob(row, col + 1)) addEdge(col + 1, row, col + 1, row + 1, 1);
      if (!isBlob(row + 1, col)) addEdge(col + 1, row + 1, col, row + 1, 2);
      if (!isBlob(row, col - 1)) addEdge(col, row + 1, col, row, 3);
    }
  }

  const visited = new Set<string>();
  const parts: string[] = [];

  for (const [startId, edges] of outgoing) {
    for (const first of edges) {
      const startX = startId % stride;
      const startY = Math.floor(startId / stride);

      if (visited.has(edgeId(startX, startY, first.x, first.y))) {
        continue;
      }

      const loop: GridVertex[] = [];
      let currentX = startX;
      let currentY = startY;
      let next: GridEdge = first;

      while (true) {
        visited.add(edgeId(currentX, currentY, next.x, next.y));
        loop.push({ x: currentX, y: currentY });
        currentX = next.x;
        currentY = next.y;

        if (currentX === startX && currentY === startY) {
          break;
        }

        const options = outgoing.get(vertexId(currentX, currentY)) ?? [];
        let chosen: GridEdge | undefined;

        for (const turn of [1, 0, 3]) {
          const wanted = (next.dir + turn) % 4;
          chosen = options.find(
            (option) => option.dir === wanted && !visited.has(edgeId(currentX, currentY, option.x, option.y)),
          );

          if (chosen !== undefined) {
            break;
          }
        }

        if (chosen === undefined) {
          break;
        }

        next = chosen;
      }

      if (loop.length >= 4) {
        parts.push(roundedLoopPath(loop));
      }
    }
  }

  return parts.join("");
}

export function toModulePath(qr: QrCode): string {
  const parts: string[] = [];

  if (qr.style.shape === "square") {
    for (let row = 0; row < qr.size; row += 1) {
      let col = 0;

      while (col < qr.size) {
        if (!isDarkAt(qr, row, col) || isFinderModule(qr, row, col)) {
          col += 1;
          continue;
        }

        let end = col + 1;

        while (end < qr.size && isDarkAt(qr, row, end) && !isFinderModule(qr, row, end)) {
          end += 1;
        }

        const width = end - col;
        parts.push(`M${col} ${row}h${width}v1h-${width}z`);
        col = end;
      }
    }

    return parts.join("");
  }

  if (qr.style.shape === "rounded") {
    return toBlobPath(qr);
  }

  for (let row = 0; row < qr.size; row += 1) {
    for (let col = 0; col < qr.size; col += 1) {
      if (!isDarkAt(qr, row, col) || isFinderModule(qr, row, col)) {
        continue;
      }

      parts.push(circlePath(col + 0.5, row + 0.5, 0.47));
    }
  }

  return parts.join("");
}

export function toFinderPath(qr: QrCode): string {
  const radii: [number, number, number] =
    qr.style.shape === "square" ? [0, 0, 0] : qr.style.shape === "rounded" ? [1.6, 1, 0.7] : [2.1, 1.5, 0.8];
  const origins: Array<[number, number]> = [
    [qr.style.margin, qr.style.margin],
    [qr.style.margin, qr.style.margin + qr.moduleCount - 7],
    [qr.style.margin + qr.moduleCount - 7, qr.style.margin],
  ];

  return origins
    .map(([x, y]) =>
      [
        roundedRectPath(x, y, 7, 7, radii[0]),
        roundedRectPath(x + 1, y + 1, 5, 5, radii[1]),
        roundedRectPath(x + 2, y + 2, 3, 3, radii[2]),
      ].join(""),
    )
    .join("");
}

export function logoGeometry(size: number, fraction = LOGO_FRACTION): LogoPlacement {
  const span = size * fraction;
  const padSpan = span * LOGO_PAD_RATIO;

  return {
    logo: { x: (size - span) / 2, y: (size - span) / 2, size: span },
    pad: { x: (size - padSpan) / 2, y: (size - padSpan) / 2, size: padSpan, radius: padSpan * 0.16 },
  };
}

export function toSvg(qr: QrCode, pixelSize?: number, options: SvgOptions = {}): string {
  const rendering = qr.style.shape === "square" ? "crispEdges" : "geometricPrecision";
  const attributes = [
    'xmlns="http://www.w3.org/2000/svg"',
    `viewBox="0 0 ${qr.size} ${qr.size}"`,
    `shape-rendering="${rendering}"`,
    'role="img"',
    'aria-label="QR code"',
  ];

  if (pixelSize !== undefined && Number.isFinite(pixelSize) && pixelSize > 0) {
    const rounded = Math.round(pixelSize);
    attributes.push(`width="${rounded}"`, `height="${rounded}"`);
  }

  const parts = [`<svg ${attributes.join(" ")}>`];
  const gradientEnd = qr.style.gradientEnd;
  const fill = gradientEnd === null ? qr.style.foreground : "url(#qr-gradient)";

  if (gradientEnd !== null) {
    parts.push(
      `<defs><linearGradient id="qr-gradient" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${qr.style.foreground}"/>` +
        `<stop offset="1" stop-color="${gradientEnd}"/>` +
        `</linearGradient></defs>`,
    );
  }

  if (!qr.style.transparent) {
    parts.push(`<rect width="${qr.size}" height="${qr.size}" fill="${qr.style.background}"/>`);
  }

  parts.push(
    `<path fill="${fill}" fill-rule="evenodd" d="${toModulePath(qr)}${toFinderPath(qr)}"/>`,
  );

  if (options.logo !== undefined) {
    const placement = logoGeometry(qr.size, options.logo.fraction);
    const { pad, logo } = placement;
    parts.push(
      `<rect x="${roundToHundredths(pad.x)}" y="${roundToHundredths(pad.y)}" ` +
        `width="${roundToHundredths(pad.size)}" height="${roundToHundredths(pad.size)}" ` +
        `rx="${roundToHundredths(pad.radius)}" fill="${qr.style.background}"/>`,
      `<image href="${options.logo.href}" x="${roundToHundredths(logo.x)}" y="${roundToHundredths(logo.y)}" ` +
        `width="${roundToHundredths(logo.size)}" height="${roundToHundredths(logo.size)}" ` +
        `preserveAspectRatio="xMidYMid meet"/>`,
    );
  }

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

export function drawToCanvas(
  qr: QrCode,
  canvas: HTMLCanvasElement,
  pixelSize: number,
  options: CanvasOptions = {},
): void {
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

  context.save();
  context.scale(canvasSize / qr.size, canvasSize / qr.size);

  const gradientEnd = qr.style.gradientEnd;

  if (gradientEnd === null) {
    context.fillStyle = qr.style.foreground;
  } else {
    const gradient = context.createLinearGradient(0, 0, qr.size, qr.size);
    gradient.addColorStop(0, qr.style.foreground);
    gradient.addColorStop(1, gradientEnd);
    context.fillStyle = gradient;
  }

  context.fill(new Path2D(`${toModulePath(qr)}${toFinderPath(qr)}`), "evenodd");

  if (options.logo !== undefined) {
    const { pad, logo } = logoGeometry(qr.size, options.logo.fraction);

    context.fillStyle = qr.style.background;
    context.beginPath();
    context.roundRect(pad.x, pad.y, pad.size, pad.size, pad.radius);
    context.fill();

    const image = options.logo.image;
    const naturalWidth = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
    const naturalHeight = image instanceof HTMLImageElement ? image.naturalHeight : image.height;

    if (naturalWidth > 0 && naturalHeight > 0) {
      const scale = Math.min(logo.size / naturalWidth, logo.size / naturalHeight);
      const drawWidth = naturalWidth * scale;
      const drawHeight = naturalHeight * scale;

      context.drawImage(
        image,
        logo.x + (logo.size - drawWidth) / 2,
        logo.y + (logo.size - drawHeight) / 2,
        drawWidth,
        drawHeight,
      );
    }
  }

  context.restore();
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
