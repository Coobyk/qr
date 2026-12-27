import {
  ERROR_CORRECTION_LEVELS,
  QrInputError,
  contrastRatio,
  createQrCode,
  drawToCanvas,
  normalizeHexColor,
  toSvg,
  type ErrorCorrectionLevel,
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

interface GeneratorState {
  text: string;
  errorCorrection: ErrorCorrectionLevel;
  size: number;
  margin: number;
  foreground: string;
  background: string;
  transparent: boolean;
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
    status.textContent = "No QR code to copy yet.";
    setActionsEnabled(false);
    return;
  }

  currentQr = qr;
  currentIsSample = isSample;

  preview.hidden = false;
  previewError.hidden = true;
  preview.innerHTML = toSvg(qr);
  preview.classList.toggle("is-sample", isSample);
  previewDims.textContent = `${qr.moduleCount} × ${qr.moduleCount}`;

  status.textContent = isSample
    ? "Sample preview — start typing to generate your own."
    : `v${qr.version} · ${qr.size} × ${qr.size} modules with quiet zone · ECC ${qr.errorCorrection} · ${state.size} px export`;

  setActionsEnabled(!isSample);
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
  let png: Promise<Blob>;

  try {
    drawToCanvas(currentQr, canvas, state.size);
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
