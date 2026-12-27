import {
  ERROR_CORRECTION_LEVELS,
  MODULE_SHAPES,
  QrInputError,
  contrastRatio,
  createQrCode,
  drawToCanvas,
  normalizeHexColor,
  toSvg,
  type ErrorCorrectionLevel,
  type ModuleShape,
  type QrCode,
} from "./qr.ts";

const SAMPLE_TEXT = "https://qr.coobyk.com";

const ECC_HINTS: Record<ErrorCorrectionLevel, string> = {
  L: "7% recovery",
  M: "15% recovery",
  Q: "25% recovery",
  H: "30% recovery",
};

function queryElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);

  if (element === null) {
    throw new Error(`Missing element: ${selector}`);
  }

  return element;
}

const content = queryElement<HTMLTextAreaElement>("#content");
const contentCount = queryElement<HTMLSpanElement>("#content-count");
const eccChips = Array.from(document.querySelectorAll<HTMLButtonElement>("#ecc-chips .chip"));
const eccHint = queryElement<HTMLSpanElement>("#ecc-hint");
const sizeInput = queryElement<HTMLInputElement>("#size");
const sizeValue = queryElement<HTMLOutputElement>("#size-value");
const marginInput = queryElement<HTMLInputElement>("#margin");
const marginValue = queryElement<HTMLOutputElement>("#margin-value");
const foregroundInput = queryElement<HTMLInputElement>("#foreground");
const foregroundValue = queryElement<HTMLSpanElement>("#foreground-value");
const backgroundInput = queryElement<HTMLInputElement>("#background");
const backgroundValue = queryElement<HTMLSpanElement>("#background-value");
const transparentInput = queryElement<HTMLInputElement>("#transparent");
const presets = Array.from(document.querySelectorAll<HTMLButtonElement>("#presets .preset"));
const contrastValue = queryElement<HTMLSpanElement>("#contrast-value");
const contrastWarning = queryElement<HTMLParagraphElement>("#contrast-warning");
const preview = queryElement<HTMLDivElement>("#preview");
const previewError = queryElement<HTMLParagraphElement>("#preview-error");
const previewDims = queryElement<HTMLSpanElement>("#preview-dims");
const status = queryElement<HTMLParagraphElement>("#status");
const copyPngButton = queryElement<HTMLButtonElement>("#copy-png");
const copySvgButton = queryElement<HTMLButtonElement>("#copy-svg");
const copyFeedback = queryElement<HTMLParagraphElement>("#copy-feedback");
const shapeChips = Array.from(document.querySelectorAll<HTMLButtonElement>("#shape-chips .chip"));
const gradientInput = queryElement<HTMLInputElement>("#gradient");
const gradientField = queryElement<HTMLDivElement>("#gradient-field");
const gradientEndInput = queryElement<HTMLInputElement>("#gradient-end");
const gradientEndValue = queryElement<HTMLSpanElement>("#gradient-end-value");
const logoInput = queryElement<HTMLInputElement>("#logo-input");
const logoThemeInput = queryElement<HTMLInputElement>("#logo-theme");
const logoRemoveButton = queryElement<HTMLButtonElement>("#logo-remove");
const logoName = queryElement<HTMLSpanElement>("#logo-name");

interface LogoState {
  name: string;
  image: HTMLImageElement;
  canvases: Map<string, HTMLCanvasElement>;
}

let logo: LogoState | null = null;

interface GeneratorState {
  text: string;
  errorCorrection: ErrorCorrectionLevel;
  size: number;
  margin: number;
  foreground: string;
  background: string;
  transparent: boolean;
  shape: ModuleShape;
  gradient: boolean;
  gradientEnd: string;
  logoThemed: boolean;
}

function defaultShape(): ModuleShape {
  const pressed = shapeChips.find((chip) => chip.getAttribute("aria-pressed") === "true");
  const candidate = pressed?.dataset.shape;

  if (candidate !== undefined && (MODULE_SHAPES as readonly string[]).includes(candidate)) {
    return candidate as ModuleShape;
  }

  return "square";
}

function defaultErrorCorrection(): ErrorCorrectionLevel {
  const pressed = eccChips.find((chip) => chip.getAttribute("aria-pressed") === "true");
  const candidate = pressed?.dataset.ecc;

  if (candidate !== undefined && (ERROR_CORRECTION_LEVELS as readonly string[]).includes(candidate)) {
    return candidate as ErrorCorrectionLevel;
  }

  return "M";
}

const state: GeneratorState = {
  text: content.value,
  errorCorrection: defaultErrorCorrection(),
  size: Number(sizeInput.value),
  margin: Number(marginInput.value),
  foreground: normalizeHexColor(foregroundInput.value, "#000000"),
  background: normalizeHexColor(backgroundInput.value, "#ffffff"),
  transparent: transparentInput.checked,
  shape: defaultShape(),
  gradient: gradientInput.checked,
  gradientEnd: normalizeHexColor(gradientEndInput.value, "#3b82f6"),
  logoThemed: logoThemeInput.checked,
};

let currentQr: QrCode | null = null;
let currentIsSample = true;

function setActionsEnabled(enabled: boolean): void {
  copyPngButton.disabled = !enabled;
  copySvgButton.disabled = !enabled;
}

function formatContrast(ratio: number): string {
  return ratio >= 10 ? ratio.toFixed(0) : ratio.toFixed(1);
}

function updateControls(): void {
  contentCount.textContent = `${state.text.length} char${state.text.length === 1 ? "" : "s"}`;
  sizeValue.textContent = `${state.size} px`;
  marginValue.textContent = `${state.margin} module${state.margin === 1 ? "" : "s"}`;
  foregroundValue.textContent = state.foreground;
  backgroundValue.textContent = state.background;
  eccHint.textContent = ECC_HINTS[state.errorCorrection];

  for (const chip of eccChips) {
    chip.setAttribute("aria-pressed", String(chip.dataset.ecc === state.errorCorrection));
  }

  for (const preset of presets) {
    const matches = preset.dataset.fg === state.foreground && preset.dataset.bg === state.background;
    preset.setAttribute("aria-pressed", String(matches));
  }

  for (const chip of shapeChips) {
    chip.setAttribute("aria-pressed", String(chip.dataset.shape === state.shape));
  }

  gradientField.hidden = !state.gradient;
  gradientEndValue.textContent = state.gradientEnd;

  const contrast = contrastRatio(state.foreground, state.background);
  contrastValue.textContent = `${formatContrast(contrast)}:1`;
  contrastWarning.hidden = contrast >= 3;
  contrastWarning.textContent =
    contrast >= 3 ? "" : "// low contrast — some scanners may struggle to read this code";
}

function render(): void {
  updateControls();

  const isSample = state.text.trim().length === 0;
  let qr: QrCode;

  try {
    qr = createQrCode(isSample ? SAMPLE_TEXT : state.text, {
      errorCorrection: state.errorCorrection,
      margin: state.margin,
      foreground: state.foreground,
      background: state.background,
      transparent: state.transparent,
      shape: state.shape,
      gradientEnd: state.gradient ? state.gradientEnd : null,
    });
  } catch (error) {
    currentQr = null;
    currentIsSample = false;
    preview.replaceChildren();
    preview.hidden = true;
    previewError.hidden = false;
    previewError.textContent =
      error instanceof QrInputError ? error.message : "Something went wrong while generating this QR code.";
    previewDims.textContent = "— × —";
    status.hidden = true;
    setActionsEnabled(false);
    return;
  }

  currentQr = qr;
  currentIsSample = isSample;

  preview.hidden = false;
  previewError.hidden = true;
  status.hidden = false;
  preview.innerHTML = toSvg(qr, undefined, logoOptions());
  preview.classList.toggle("is-sample", isSample);
  previewDims.textContent = `${qr.moduleCount} × ${qr.moduleCount}`;

  status.textContent = isSample
    ? "Sample preview — start typing to generate your own."
    : `v${qr.version} · ${qr.size} × ${qr.size} modules with quiet zone · ECC ${qr.errorCorrection} · ${state.size} px export`;

  setActionsEnabled(!isSample);
}

function logoCanvas(state: LogoState, color: string | null): HTMLCanvasElement {
  const key = color ?? "plain";
  const cached = state.canvases.get(key);

  if (cached !== undefined) {
    return cached;
  }

  const scale = Math.min(1, 256 / Math.max(state.image.naturalWidth, state.image.naturalHeight));
  const width = Math.max(1, Math.round(state.image.naturalWidth * scale));
  const height = Math.max(1, Math.round(state.image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");

  if (context === null) {
    throw new Error("Canvas 2D context is not available in this browser.");
  }

  context.drawImage(state.image, 0, 0, width, height);

  if (color !== null) {
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
  }

  state.canvases.set(key, canvas);
  return canvas;
}

function currentLogoCanvas(): HTMLCanvasElement | null {
  if (logo === null) {
    return null;
  }

  return logoCanvas(logo, state.logoThemed ? state.foreground : null);
}

function logoOptions(): { logo?: { href: string } } {
  const canvas = currentLogoCanvas();

  if (canvas === null) {
    return {};
  }

  return { logo: { href: canvas.toDataURL("image/png") } };
}

const COPY_FEEDBACK_MS = 3000;
const copyLabels = new Map<HTMLButtonElement, string>([
  [copyPngButton, copyPngButton.textContent ?? "Copy PNG"],
  [copySvgButton, copySvgButton.textContent ?? "Copy SVG"],
]);
let feedbackTimer: number | undefined;

function showFeedback(message: string): void {
  copyFeedback.textContent = message;
  copyFeedback.hidden = false;

  if (feedbackTimer !== undefined) {
    window.clearTimeout(feedbackTimer);
  }

  feedbackTimer = window.setTimeout(() => {
    copyFeedback.hidden = true;
  }, COPY_FEEDBACK_MS);
}

function flashCopied(button: HTMLButtonElement, message: string): void {
  button.textContent = "Copied";

  window.setTimeout(() => {
    button.textContent = copyLabels.get(button) ?? button.textContent;
  }, 1600);

  showFeedback(message);
}

async function copyPng(): Promise<void> {
  if (currentQr === null || currentIsSample) {
    return;
  }

  if (typeof ClipboardItem === "undefined" || navigator.clipboard?.write === undefined) {
    showFeedback("This browser can't copy images — try Copy SVG instead.");
    return;
  }

  const canvas = document.createElement("canvas");
  const logoImage = currentLogoCanvas();
  let png: Promise<Blob>;

  try {
    drawToCanvas(currentQr, canvas, state.size, logoImage === null ? {} : { logo: { image: logoImage } });
    png = new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob === null) {
          reject(new Error("PNG encoding failed"));
          return;
        }

        resolve(blob);
      }, "image/png");
    });
  } catch {
    showFeedback("Could not render the PNG in this browser.");
    return;
  }

  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    flashCopied(copyPngButton, `Copied a ${state.size} × ${state.size} PNG to the clipboard.`);
  } catch {
    png.catch(() => undefined);
    showFeedback("Clipboard access was blocked — check your browser permissions.");
  }
}

async function copySvg(): Promise<void> {
  if (currentQr === null || currentIsSample) {
    return;
  }

  try {
    await navigator.clipboard.writeText(toSvg(currentQr, state.size));
    flashCopied(copySvgButton, `Copied the ${state.size} px SVG to the clipboard.`);
  } catch {
    showFeedback("Clipboard access was blocked — check your browser permissions.");
  }
}

function syncUrl(): void {
  try {
    const url = new URL(window.location.href);

    if (state.text.trim().length > 0) {
      url.searchParams.set("text", state.text);
    } else {
      url.searchParams.delete("text");
    }

    window.history.replaceState(null, "", url);
  } catch {
    // History updates are a convenience only; ignore failures (sandboxed iframes, file://).
  }
}

content.addEventListener("input", () => {
  state.text = content.value;
  render();
});

content.addEventListener("change", syncUrl);

for (const chip of eccChips) {
  chip.addEventListener("click", () => {
    const candidate = chip.dataset.ecc;

    if (candidate !== undefined && (ERROR_CORRECTION_LEVELS as readonly string[]).includes(candidate)) {
      state.errorCorrection = candidate as ErrorCorrectionLevel;
      render();
    }
  });
}

sizeInput.addEventListener("input", () => {
  state.size = Number(sizeInput.value);
  render();
});

marginInput.addEventListener("input", () => {
  state.margin = Number(marginInput.value);
  render();
});

foregroundInput.addEventListener("input", () => {
  state.foreground = normalizeHexColor(foregroundInput.value, state.foreground);
  render();
});

backgroundInput.addEventListener("input", () => {
  state.background = normalizeHexColor(backgroundInput.value, state.background);
  render();
});

for (const preset of presets) {
  preset.addEventListener("click", () => {
    const fg = preset.dataset.fg;
    const bg = preset.dataset.bg;

    if (fg === undefined || bg === undefined) {
      return;
    }

    state.foreground = normalizeHexColor(fg, state.foreground);
    state.background = normalizeHexColor(bg, state.background);
    foregroundInput.value = state.foreground;
    backgroundInput.value = state.background;
    render();
  });
}

transparentInput.addEventListener("change", () => {
  state.transparent = transparentInput.checked;
  backgroundInput.disabled = state.transparent;
  render();
});

for (const chip of shapeChips) {
  chip.addEventListener("click", () => {
    const candidate = chip.dataset.shape;

    if (candidate !== undefined && (MODULE_SHAPES as readonly string[]).includes(candidate)) {
      state.shape = candidate as ModuleShape;
      render();
    }
  });
}

gradientInput.addEventListener("change", () => {
  state.gradient = gradientInput.checked;
  render();
});

gradientEndInput.addEventListener("input", () => {
  state.gradientEnd = normalizeHexColor(gradientEndInput.value, state.gradientEnd);
  render();
});

logoThemeInput.addEventListener("change", () => {
  state.logoThemed = logoThemeInput.checked;
  render();
});

logoInput.addEventListener("change", () => {
  const file = logoInput.files?.[0];

  if (file !== undefined) {
    void loadLogo(file);
  }
});

logoRemoveButton.addEventListener("click", () => {
  logo = null;
  logoInput.value = "";
  logoName.textContent = "None";
  logoRemoveButton.disabled = true;
  render();
});

async function loadLogo(file: File): Promise<void> {
  if (!file.type.startsWith("image/")) {
    showFeedback("That file isn't an image.");
    logoInput.value = "";
    return;
  }

  try {
    const image = await decodeLogo(file);
    logo = { name: file.name, image, canvases: new Map() };
    logoName.textContent = file.name;
    logoRemoveButton.disabled = false;

    if (state.errorCorrection === "L" || state.errorCorrection === "M") {
      state.errorCorrection = "H";
    }

    render();
    showFeedback("Logo added — error correction set to H so it still scans.");
  } catch {
    logoInput.value = "";
    showFeedback("Could not read that image.");
  }
}

function decodeLogo(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);

      if (image.naturalWidth === 0 || image.naturalHeight === 0) {
        reject(new Error("Image has no dimensions"));
        return;
      }

      resolve(image);
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image could not be decoded"));
    };

    image.src = url;
  });
}

copySvgButton.addEventListener("click", () => {
  void copySvg();
});

copyPngButton.addEventListener("click", () => {
  void copyPng();
});

const initialText = new URLSearchParams(window.location.search).get("text");

if (initialText !== null) {
  state.text = initialText;
  content.value = initialText;
}

backgroundInput.disabled = state.transparent;
render();
