import { loadStudyRules, extractStudyBranches, buildStudyTimeline, safeFileSlug } from "./study-common.js";

const $ = (id) => document.getElementById(id);
const entries = [];
let rulesReady = false;
let ocrWorkerPromise = null;
let generatedJson = "";
let lastPackName = "";

function setStatus(id, message, tone = "") {
  const element = $(id);
  element.textContent = message;
  element.className = "status-message" + (tone ? " " + tone : "");
}

function makeId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "line-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
}

function invalidateExport() {
  generatedJson = "";
  $("downloadBtn").disabled = true;
  $("jsonOutput").hidden = true;
  setStatus("buildStatus", "Changes detected. Validate and build the JSON again.");
}

function updateCounts() {
  $("lineCount").value = entries.length + (entries.length === 1 ? " image added" : " images added");
  $("readAllBtn").disabled = entries.length === 0;
  $("buildBtn").disabled = entries.length === 0 || !rulesReady;
}

function createCard(file) {
  const entry = {
    id: makeId(),
    file,
    url: URL.createObjectURL(file),
    element: document.createElement("article"),
    nameInput: null,
    colorSelect: null,
    textarea: null,
    status: null,
    ocrButton: null
  };
  entry.element.className = "png-card";

  const head = document.createElement("div");
  head.className = "png-card-head";
  const preview = document.createElement("img");
  preview.className = "png-preview";
  preview.src = entry.url;
  preview.alt = "Preview of " + file.name;
  const heading = document.createElement("div");
  heading.className = "png-heading";
  const fileName = document.createElement("strong");
  fileName.textContent = file.name || "Pasted image";
  const fileMeta = document.createElement("span");
  fileMeta.textContent = Math.max(1, Math.round(file.size / 1024)) + " KB · image source";
  heading.append(fileName, fileMeta);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "secondary-button";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => {
    URL.revokeObjectURL(entry.url);
    const index = entries.indexOf(entry);
    if (index >= 0) entries.splice(index, 1);
    entry.element.remove();
    invalidateExport();
    updateCounts();
  });
  head.append(preview, heading, remove);

  const fields = document.createElement("div");
  fields.className = "study-fields";
  const nameLabel = document.createElement("label");
  nameLabel.textContent = "Line name";
  entry.nameInput = document.createElement("input");
  entry.nameInput.type = "text";
  entry.nameInput.value = file.name.replace(/\.(png|jpe?g|webp|gif|heic|heif)$/i, "");
  entry.nameInput.autocomplete = "off";
  nameLabel.append(entry.nameInput);
  const colorLabel = document.createElement("label");
  colorLabel.textContent = "The color you play";
  entry.colorSelect = document.createElement("select");
  entry.colorSelect.innerHTML = '<option value="white">White</option><option value="black">Black</option>';
  entry.colorSelect.value = $("defaultColor").value;
  colorLabel.append(entry.colorSelect);
  fields.append(nameLabel, colorLabel);

  const notationLabel = document.createElement("label");
  notationLabel.textContent = "Recognized move notation · edit this before exporting";
  entry.textarea = document.createElement("textarea");
  entry.textarea.className = "study-textarea";
  entry.textarea.spellcheck = false;
  entry.textarea.placeholder = "Example: 1. e4 e5 2. Nf3 (2. Nc3) Nc6 3. Bc4 ...";
  entry.textarea.value = "";
  notationLabel.append(entry.textarea);

  const actions = document.createElement("div");
  actions.className = "study-card-actions";
  entry.ocrButton = document.createElement("button");
  entry.ocrButton.type = "button";
  entry.ocrButton.className = "secondary-button";
  entry.ocrButton.textContent = "Read image with OCR";
  entry.ocrButton.addEventListener("click", () => readOne(entry));
  entry.status = document.createElement("span");
  entry.status.className = "study-card-status";
  entry.status.textContent = "Not read yet. You can also paste or type the notation.";
  actions.append(entry.ocrButton, entry.status);

  for (const control of [entry.nameInput, entry.colorSelect, entry.textarea]) {
    control.addEventListener("input", invalidateExport);
    control.addEventListener("change", invalidateExport);
  }

  entry.element.append(head, fields, notationLabel, actions);
  $("imageCards").append(entry.element);
  entries.push(entry);
}

async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const tesseract = await import("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/+esm");
      if (!tesseract || typeof tesseract.createWorker !== "function") {
        throw new Error("The OCR library did not expose createWorker().");
      }
      return await tesseract.createWorker("eng");
    })().catch(error => { ocrWorkerPromise = null; throw error; });
  }
  return await ocrWorkerPromise;
}

async function readOne(entry) {
  if (!entry || !entries.includes(entry)) return;
  entry.ocrButton.disabled = true;
  entry.status.className = "study-card-status";
  entry.status.textContent = "Loading OCR and reading the image…";
  try {
    const worker = await getOcrWorker();
    const result = await worker.recognize(entry.file);
    const text = result && result.data ? String(result.data.text || "").trim() : "";
    if (!text) throw new Error("No readable move text was found. Type or paste the notation into the text box.");
    entry.textarea.value = text;
    entry.status.textContent = "OCR finished. Check piece letters, move numbers, and brackets before exporting.";
    entry.status.className = "study-card-status success";
    invalidateExport();
  } catch (error) {
    entry.status.textContent = "OCR failed: " + (error.message || String(error)) + " You can still enter the moves manually.";
    entry.status.className = "study-card-status error";
  } finally {
    entry.ocrButton.disabled = false;
  }
}

async function readAll() {
  $("readAllBtn").disabled = true;
  let completed = 0;
  for (const entry of entries) {
    if (entry.textarea.value.trim()) continue;
    await readOne(entry);
    completed++;
  }
  $("readAllBtn").disabled = entries.length === 0;
  setStatus("importStatus", "OCR checked " + completed + " image(s). Review the recognized notation in each card before building the JSON.");
}

function validateEntry(entry) {
  const notation = entry.textarea.value.trim();
  if (!notation) throw new Error("No move notation. Run OCR or enter the moves manually.");
  const extracted = extractStudyBranches(notation);
  if (!extracted.mainline.length) {
    throw new Error("No mainline moves were found. Use SAN notation such as 1. e4 e5 2. Nf3.");
  }

  buildStudyTimeline(extracted.mainline, entry.colorSelect.value);
  for (let index = 0; index < extracted.sidelines.length; index++) {
    try {
      buildStudyTimeline(extracted.sidelines[index], entry.colorSelect.value);
    } catch (error) {
      throw new Error("Sideline " + (index + 1) + ": " + (error.message || String(error)));
    }
  }

  return {
    id: entry.id,
    name: entry.nameInput.value.trim() || entry.file.name.replace(/\.(png|jpe?g|webp|gif|heic|heif)$/i, ""),
    sourceImage: entry.file.name,
    color: entry.colorSelect.value,
    mainline: extracted.mainline,
    sidelines: extracted.sidelines.map((moves) => ({ moves, weight: 0.4 }))
  };
}

function buildJson() {
  if (!entries.length) return;
  const validLines = [];
  const failures = [];

  for (const entry of entries) {
    try {
      const line = validateEntry(entry);
      validLines.push(line);
      entry.status.textContent = "Valid · " + line.mainline.length + " mainline moves · " + line.sidelines.length + " sideline(s)";
      entry.status.className = "study-card-status success";
    } catch (error) {
      entry.status.textContent = error.message || String(error);
      entry.status.className = "study-card-status error";
      failures.push(entry.file.name + ": " + (error.message || String(error)));
    }
  }

  if (!validLines.length) {
    setStatus("buildStatus", "Nothing could be exported. Correct the move notation in the cards and try again. " + failures.join(" | "), "error");
    return;
  }

  const packName = $("packName").value.trim() || "racing-kings-study-pack";
  const pack = {
    format: "beat-croc-study-pack",
    version: 1,
    name: packName,
    createdAt: new Date().toISOString(),
    lines: validLines
  };
  generatedJson = JSON.stringify(pack, null, 2);
  lastPackName = safeFileSlug(packName);
  $("jsonPreview").textContent = generatedJson;
  $("jsonOutput").hidden = false;
  $("downloadBtn").disabled = false;

  if (failures.length) {
    setStatus("buildStatus", "Built " + validLines.length + " valid line(s). " + failures.length + " image(s) were skipped; fix their errors and rebuild to include them.", "error");
  } else {
    setStatus("buildStatus", "Success. " + validLines.length + " line(s) validated for Racing Kings. Download the JSON and upload it into the repository's studies/ folder.", "success");
  }
}

function downloadJson() {
  if (!generatedJson) return;
  const blob = new Blob([generatedJson], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = lastPackName + ".json";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let pastedCount = 0;

function uniqueImageFiles(files) {
  const seen = new Set();
  return files.filter(file => {
    if (!file) return false;
    const imageLike = (file.type && file.type.startsWith("image/")) || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(file.name || "");
    if (!imageLike) return false;
    const key = [file.name || "", file.size, file.type, file.lastModified || 0].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function imagesFromClipboard(clipboardData) {
  if (!clipboardData) return [];
  const found = [];

  for (const file of Array.from(clipboardData.files || [])) {
    if (file.type && file.type.startsWith("image/")) found.push(file);
  }
  for (const item of Array.from(clipboardData.items || [])) {
    if (item.kind === "file" && item.type && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) found.push(file);
    }
  }

  // Some iPad browsers expose a copied image as an <img> in HTML instead of a File.
  const html = clipboardData.getData("text/html");
  if (html) {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    for (const image of Array.from(parsed.images || [])) {
      const src = image.getAttribute("src") || "";
      if (!src.startsWith("data:image/")) continue;
      try {
        const response = await fetch(src);
        const blob = await response.blob();
        if (blob.type.startsWith("image/")) {
          found.push(new File([blob], "pasted-" + (++pastedCount) + ".png", {type: blob.type}));
        }
      } catch {
        // Keep checking other clipboard representations.
      }
    }
  }
  return uniqueImageFiles(found);
}

async function imagesInsertedIntoPasteZone() {
  const found = [];
  for (const image of Array.from(zone.querySelectorAll("img"))) {
    const src = image.currentSrc || image.src || "";
    if (!src.startsWith("data:image/") && !src.startsWith("blob:")) continue;
    try {
      const response = await fetch(src);
      const blob = await response.blob();
      if (blob.type.startsWith("image/")) {
        found.push(new File([blob], "pasted-" + (++pastedCount) + ".png", {type: blob.type}));
      }
    } catch {
      // Ignore images the browser does not expose as readable blobs.
    }
  }
  return uniqueImageFiles(found);
}

function addImages(files) {
  const images = uniqueImageFiles(Array.from(files || []));
  if (!images.length) {
    setStatus("importStatus", "No image found. Choose an image from Photos or Files, or try pasting it again.", "error");
    return;
  }
  for (const file of images) {
    const named = file.name ? file : new File([file], "pasted-" + (++pastedCount) + ".png", {type: file.type || "image/png"});
    createCard(named);
  }
  updateCounts();
  invalidateExport();
  setStatus("importStatus", "Added " + images.length + " image(s). Read with OCR or enter notation manually.", "success");
}

const zone = $("pasteZone");
const pasteZonePrompt = zone.innerHTML;

$("pngFiles").addEventListener("change", event => {
  addImages(event.target.files);
  event.target.value = "";
});

// Desktop keyboard paste and iPadOS long-press > Paste both target this editable box.
zone.addEventListener("paste", async event => {
  const images = await imagesFromClipboard(event.clipboardData);
  if (images.length) {
    event.preventDefault();
    addImages(images);
    zone.innerHTML = pasteZonePrompt;
    return;
  }

  // Safari on iPad may insert the clipboard image into the editable area instead of
  // exposing it through clipboardData. Inspect the inserted image after the paste.
  window.setTimeout(async () => {
    const inserted = await imagesInsertedIntoPasteZone();
    zone.innerHTML = pasteZonePrompt;
    if (inserted.length) {
      addImages(inserted);
    } else {
      setStatus("importStatus", "No image was available to paste. On iPad, copy the picture in Photos, then tap and hold in the box and choose Paste — or use Choose from Photos / Files.");
    }
  }, 120);
});

$("pasteBtn").addEventListener("click", async () => {
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
      throw new Error("Image clipboard reading is not available in this browser.");
    }
    const items = await navigator.clipboard.read();
    const images = [];
    for (const item of items) {
      const type = item.types.find(value => value.startsWith("image/"));
      if (type) {
        const blob = await item.getType(type);
        images.push(new File([blob], "pasted-" + (++pastedCount) + ".png", {type}));
      }
    }
    if (!images.length) throw new Error("No image in clipboard");
    addImages(images);
  } catch {
    zone.focus();
    setStatus("importStatus", "On iPad: copy the image in Photos, then tap and hold inside the paste box and choose Paste. You can also tap Choose from Photos / Files.");
  }
});

zone.addEventListener("input", () => {
  // Keep the drop/paste target as an instruction area, not a place for move text.
  if (!zone.querySelector("img")) zone.innerHTML = pasteZonePrompt;
});

zone.addEventListener("dragover", event => { event.preventDefault(); zone.classList.add("dragging"); });
zone.addEventListener("dragleave", () => zone.classList.remove("dragging"));
zone.addEventListener("drop", event => {
  event.preventDefault();
  zone.classList.remove("dragging");
  addImages(event.dataTransfer.files);
  zone.innerHTML = pasteZonePrompt;
});

$("defaultColor").addEventListener("change", () => {
  for (const entry of entries) {
    entry.colorSelect.value = $("defaultColor").value;
  }
  invalidateExport();
});

$("readAllBtn").addEventListener("click", readAll);
$("buildBtn").addEventListener("click", buildJson);
$("downloadBtn").addEventListener("click", downloadJson);
$("packName").addEventListener("input", invalidateExport);

loadStudyRules().then(() => {
  rulesReady = true;
  updateCounts();
  setStatus("importStatus", "Racing Kings rules loaded. Choose PNG files to start.");
}).catch((error) => {
  setStatus("importStatus", "Could not load the Racing Kings rules library: " + (error.message || String(error)), "error");
  $("buildBtn").disabled = true;
});

updateCounts();
