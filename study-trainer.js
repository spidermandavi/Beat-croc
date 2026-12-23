import {
  loadStudyRules,
  buildStudyTimeline,
  expandFenBoard,
  PIECE_GLYPHS
} from "./study-common.js";

const $ = (id) => document.getElementById(id);
const REPOSITORY_CONTENTS_URL = "https://api.github.com/repos/spidermandavi/Beat-croc/contents/studies?ref=main";

let repositoryVariants = [];
let localVariants = [];
let repositoryFileCount = 0;
let session = null;
let lastVariantKey = null;
let timerInterval = null;
let opponentTimeout = null;

function setStatus(message, tone = "") {
  const element = $("repositoryStatus");
  element.textContent = message;
  element.className = "training-status" + (tone ? " " + tone : "");
}

function setPracticeStatus(message, tone = "") {
  const element = $("practiceStatus");
  element.textContent = message;
  element.className = "practice-hint" + (tone ? " " + tone : "");
}

function allVariants() {
  return repositoryVariants.concat(localVariants);
}

function variantKey(source, lineId, branch) {
  return source + "::" + lineId + "::" + branch;
}

function compilePack(pack, sourceName, sourceType) {
  if (!pack || pack.format !== "beat-croc-study-pack" || !Array.isArray(pack.lines)) {
    throw new Error("This is not a Beat Croc study pack. Expected format 'beat-croc-study-pack' with a lines array.");
  }

  const output = [];
  const warnings = [];

  for (let lineIndex = 0; lineIndex < pack.lines.length; lineIndex++) {
    const line = pack.lines[lineIndex];
    const color = line && String(line.color || "").toLowerCase();
    if (color !== "white" && color !== "black") {
      warnings.push("Skipped " + (line && line.name ? line.name : "line " + (lineIndex + 1)) + ": color must be white or black.");
      continue;
    }
    const baseId = String(line.id || "line-" + (lineIndex + 1));
    const label = String(line.name || "Untitled line");

    if (Array.isArray(line.mainline) && line.mainline.length) {
      try {
        output.push({
          key: variantKey(sourceName, baseId, "main"),
          lineId: baseId,
          name: label,
          color,
          branch: "Mainline",
          weight: 1,
          sourceName,
          sourceType,
          steps: buildStudyTimeline(line.mainline, color)
        });
      } catch (error) {
        warnings.push(label + " · mainline: " + (error.message || String(error)));
      }
    } else {
      warnings.push(label + ": no mainline moves.");
    }

    const sidelines = Array.isArray(line.sidelines) ? line.sidelines : [];
    sidelines.forEach((side, sideIndex) => {
      const moves = Array.isArray(side) ? side : side && side.moves;
      if (!Array.isArray(moves) || !moves.length) return;
      try {
        const requestedWeight = Array.isArray(side) ? 0.4 : Number(side.weight);
        const totalSidelineWeight = Number.isFinite(requestedWeight) && requestedWeight > 0
          ? Math.min(0.4, requestedWeight)
          : 0.4;
        output.push({
          key: variantKey(sourceName, baseId, "side-" + (sideIndex + 1)),
          lineId: baseId,
          name: label,
          color,
          branch: "Sideline " + (sideIndex + 1),
          weight: totalSidelineWeight / Math.max(1, sidelines.length),
          sourceName,
          sourceType,
          steps: buildStudyTimeline(moves, color)
        });
      } catch (error) {
        warnings.push(label + " · sideline " + (sideIndex + 1) + ": " + (error.message || String(error)));
      }
    });
  }

  return { variants: output, warnings };
}

function updateAvailable() {
  const variants = allVariants();
  const white = variants.filter((item) => item.color === "white").length;
  const black = variants.filter((item) => item.color === "black").length;
  $("whiteCount").textContent = "White: " + white + " line variants";
  $("blackCount").textContent = "Black: " + black + " line variants";
  const sourceNames = new Set(variants.map((item) => item.sourceName));
  $("sourceCount").textContent = sourceNames.size + " JSON files";
  const selectedColor = $("trainingColor").value;
  const available = variants.filter((item) => item.color === selectedColor);
  $("startBtn").disabled = available.length === 0;
  if (available.length) {
    $("startBtn").textContent = "Start random " + selectedColor + " line";
  } else {
    $("startBtn").textContent = "No " + selectedColor + " lines available";
  }
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return await response.json();
}

async function loadRepositoryStudies() {
  $("reloadStudiesBtn").disabled = true;
  repositoryVariants = [];
  repositoryFileCount = 0;
  updateAvailable();
  setStatus("Looking for JSON files in the GitHub studies/ folder…");

  try {
    const listing = await fetchJson(REPOSITORY_CONTENTS_URL);
    if (!Array.isArray(listing)) throw new Error("GitHub did not return a folder listing.");
    const jsonFiles = listing.filter((item) => item && item.type === "file" && /\.json$/i.test(item.name));
    const loaded = [];
    const failed = [];

    for (const item of jsonFiles) {
      try {
        const pack = await fetchJson(item.download_url);
        const compiled = compilePack(pack, item.name, "GitHub");
        loaded.push(...compiled.variants);
        failed.push(...compiled.warnings);
        repositoryFileCount++;
      } catch (error) {
        failed.push(item.name + ": " + (error.message || String(error)));
      }
    }

    repositoryVariants = loaded;
    updateAvailable();
    const message = jsonFiles.length
      ? "Loaded " + repositoryFileCount + " JSON file(s) from GitHub · " + repositoryVariants.length + " playable line variant(s)."
      : "The studies/ folder is ready, but it contains no JSON study packs yet. Export one from Import moves and upload it there.";
    setStatus(message + (failed.length ? " " + failed.length + " warning(s): " + failed.slice(0, 3).join(" | ") : ""), failed.length ? "error" : "success");
  } catch (error) {
    setStatus("Could not load the GitHub studies folder: " + (error.message || String(error)) + ". You can still add JSON files from your device below.", "error");
  } finally {
    $("reloadStudiesBtn").disabled = false;
  }
}

async function loadLocalFiles(files) {
  let added = 0;
  const warnings = [];
  for (const file of files) {
    try {
      const pack = JSON.parse(await file.text());
      const compiled = compilePack(pack, file.name, "This device");
      localVariants = localVariants.filter((item) => item.sourceName !== file.name).concat(compiled.variants);
      added++;
      warnings.push(...compiled.warnings);
    } catch (error) {
      warnings.push(file.name + ": " + (error.message || String(error)));
    }
  }
  updateAvailable();
  const message = "Loaded " + added + " local JSON file(s)." + (warnings.length ? " " + warnings.slice(0, 4).join(" | ") : "");
  setStatus(message, warnings.length ? "error" : "success");
}

function chooseVariant(excludeKey) {
  const color = $("trainingColor").value;
  const candidates = allVariants().filter((item) => item.color === color && item.key !== excludeKey);
  if (!candidates.length) return null;
  const totalWeight = candidates.reduce((sum, item) => sum + item.weight, 0);
  let target = Math.random() * totalWeight;
  for (const item of candidates) {
    target -= item.weight;
    if (target <= 0) return item;
  }
  return candidates[candidates.length - 1];
}

function clearSessionTimers() {
  if (timerInterval) clearInterval(timerInterval);
  if (opponentTimeout) clearTimeout(opponentTimeout);
  timerInterval = null;
  opponentTimeout = null;
}

function formatTime(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return String(minutes).padStart(2, "0") + ":" + String(remainder).padStart(2, "0");
}

function updateTimer() {
  if (!session || !session.active) return;
  const remaining = Math.max(0, session.deadline - performance.now());
  $("timer").textContent = formatTime(remaining);
  if (remaining <= 0) finishSession(false);
}

function appendHistory(step, index) {
  const item = document.createElement("div");
  item.className = "practice-history-item" + (step.own ? " own" : "");
  const moveNo = Math.floor(index / 2) + 1;
  const movePrefix = step.turnBefore === "white" ? moveNo + "." : moveNo + "...";
  const side = document.createElement("span");
  side.textContent = movePrefix + " " + step.san;
  const player = document.createElement("span");
  player.textContent = step.own ? "You" : "Opponent";
  item.append(side, player);
  $("practiceHistory").append(item);
}

function renderPracticeBoard() {
  if (!session) return;
  const board = $("practiceBoard");
  board.replaceChildren();
  const rows = expandFenBoard(session.fen);

  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const squareIndex = session.color === "white"
        ? (7 - y) * 8 + x
        : y * 8 + (7 - x);
      const file = squareIndex % 8;
      const rankIndex = Math.floor(squareIndex / 8);
      const piece = rows[7 - rankIndex][file] || "";
      const square = document.createElement("button");
      square.type = "button";
      square.className = "practice-square " + (((file + (7 - rankIndex)) % 2) ? "dark" : "light");
      square.setAttribute("aria-label", String.fromCharCode(97 + file) + (rankIndex + 1));
      square.dataset.square = String(squareIndex);
      square.disabled = !session.active || !session.waitingForUser;
      if (session.selectedFrom === squareIndex) square.classList.add("selected");

      if (piece) {
        const glyph = document.createElement("span");
        glyph.className = "piece " + (piece === piece.toUpperCase() ? "white-piece" : "black-piece");
        glyph.textContent = PIECE_GLYPHS[piece] || piece;
        square.append(glyph);
      }
      if (x === 0) {
        const rank = document.createElement("small");
        rank.className = "rank-label";
        rank.textContent = String(rankIndex + 1);
        square.append(rank);
      }
      if (y === 7) {
        const fileLabel = document.createElement("small");
        fileLabel.className = "file-label";
        fileLabel.textContent = String.fromCharCode(97 + file);
        square.append(fileLabel);
      }
      square.addEventListener("click", () => handleSquareClick(squareIndex));
      board.append(square);
    }
  }
}

function startSession(variant) {
  clearSessionTimers();
  session = {
    variant,
    steps: variant.steps,
    color: variant.color,
    ply: 0,
    fen: variant.steps[0].beforeFen,
    selectedFrom: null,
    waitingForUser: false,
    active: true,
    wrongAttempts: 0,
    startedAt: performance.now(),
    deadline: performance.now() + Number($("timeLimit").value) * 1000
  };
  lastVariantKey = variant.key;
  $("practicePanel").hidden = false;
  $("lineTitle").textContent = variant.name;
  $("lineSubtitle").textContent = variant.branch + " · You play " + (variant.color === "white" ? "White" : "Black") + " · " + variant.steps.filter((step) => step.own).length + " move(s) for you";
  $("practiceHistory").replaceChildren();
  $("movePrompt").textContent = "Get ready";
  $("retryBtn").hidden = true;
  $("continueBtn").hidden = true;
  $("timer").textContent = formatTime(Number($("timeLimit").value) * 1000);
  setPracticeStatus("Your opponent's moves will be played automatically. Click the piece you want to move, then its destination. A wrong attempt does not advance the line; the same timer keeps running.");
  renderPracticeBoard();

  timerInterval = setInterval(updateTimer, 100);
  updateTimer();
  advanceToNextMove();
  $("practicePanel").scrollIntoView({ behavior: "smooth", block: "start" });
}

function advanceToNextMove() {
  if (!session || !session.active) return;
  if (session.ply >= session.steps.length) {
    finishSession(true);
    return;
  }
  const step = session.steps[session.ply];
  if (step.own) {
    session.waitingForUser = true;
    session.selectedFrom = null;
    $("movePrompt").textContent = "Your turn · " + (session.color === "white" ? "White" : "Black");
    renderPracticeBoard();
    setPracticeStatus("Play your next move on the board.");
    return;
  }

  session.waitingForUser = false;
  session.selectedFrom = null;
  $("movePrompt").textContent = "Opponent is moving…";
  renderPracticeBoard();
  setPracticeStatus("Opponent plays " + step.san + "…");
  opponentTimeout = setTimeout(() => {
    if (!session || !session.active) return;
    session.fen = step.afterFen;
    appendHistory(step, session.ply);
    session.ply++;
    renderPracticeBoard();
    advanceToNextMove();
  }, 300);
}

function wrongAttempt(message) {
  if (!session || !session.active) return;
  session.wrongAttempts++;
  session.selectedFrom = null;
  renderPracticeBoard();
  setPracticeStatus(message || "Incorrect move. Try again; your time is still running.", "error");
}

function handleSquareClick(squareIndex) {
  if (!session || !session.active || !session.waitingForUser) return;
  const step = session.steps[session.ply];
  if (!step || !step.own) return;

  if (session.selectedFrom === null) {
    if (squareIndex !== step.from) {
      wrongAttempt("That is not the correct piece for this move. Try again.");
      return;
    }
    session.selectedFrom = squareIndex;
    renderPracticeBoard();
    setPracticeStatus("Piece selected. Now choose its destination square.");
    return;
  }

  if (squareIndex === session.selectedFrom) {
    session.selectedFrom = null;
    renderPracticeBoard();
    setPracticeStatus("Selection cleared. Choose the piece for your move.");
    return;
  }

  if (session.selectedFrom === step.from && squareIndex === step.to) {
    session.fen = step.afterFen;
    appendHistory(step, session.ply);
    session.ply++;
    session.selectedFrom = null;
    session.waitingForUser = false;
    renderPracticeBoard();
    setPracticeStatus("Correct move: " + step.san, "success");
    advanceToNextMove();
    return;
  }

  wrongAttempt("Incorrect destination. Try again; no move was made.");
}

function finishSession(success) {
  if (!session || !session.active) return;
  session.active = false;
  session.waitingForUser = false;
  clearSessionTimers();
  renderPracticeBoard();
  if (success) {
    $("movePrompt").textContent = "Line completed";
    setPracticeStatus("Excellent. You completed the full line with " + session.wrongAttempts + " incorrect attempt(s). The next line will be different.", "success");
    $("continueBtn").hidden = false;
    $("retryBtn").hidden = false;
  } else {
    $("movePrompt").textContent = "Time is up";
    setPracticeStatus("The timer ran out before the line was complete. Restart this line or choose another one.", "error");
    $("retryBtn").hidden = false;
    $("continueBtn").hidden = false;
  }
}

function startRandomLine(excludeLast = true) {
  const excludeKey = excludeLast ? lastVariantKey : null;
  const variant = chooseVariant(excludeKey);
  if (!variant) {
    const color = $("trainingColor").value;
    setPracticeStatus("There is no other " + color + " line available. Add another line or sideline to continue; Beat Croc will not repeat the line you just trained.", "error");
    $("practicePanel").hidden = false;
    return;
  }
  startSession(variant);
}

$("startBtn").addEventListener("click", () => startRandomLine(Boolean(lastVariantKey)));
$("continueBtn").addEventListener("click", () => startRandomLine(true));
$("retryBtn").addEventListener("click", () => {
  if (session) startSession(session.variant);
});
$("trainingColor").addEventListener("change", updateAvailable);
$("reloadStudiesBtn").addEventListener("click", loadRepositoryStudies);
$("studyFiles").addEventListener("change", async (event) => {
  const files = Array.from(event.target.files || []);
  if (files.length) await loadLocalFiles(files);
  event.target.value = "";
});

async function initialize() {
  try {
    await loadStudyRules();
    await loadRepositoryStudies();
  } catch (error) {
    setStatus("Could not initialize Racing Kings move training: " + (error.message || String(error)), "error");
  }
}

updateAvailable();
initialize();
