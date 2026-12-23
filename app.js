const $ = (id) => document.getElementById(id);

const API_BASE = "https://lichess.org/api/games/user/";
const STOCKFISH_JS = "./stockfish.js";
const STOCKFISH_WASM = "https://cdn.jsdelivr.net/npm/fairy-stockfish-nnue.wasm@1.1.12/stockfish.wasm";
const RACING_KINGS_NNUE = "racingkings-636b95f085e3.nnue";
const RACING_KINGS_NNUE_BYTES = 47721376;

let chess = null;
let games = [];
let selectedGame = 0;
let selectedPly = 0;
let loadController = null;

let engine = null;
let enginePromise = null;
let engineReady = false;
let nnueLoaded = false;
let engineWaiters = [];
let activeSearch = null;
let engineScriptPromise = null;
const engineCache = new Map();

let analysisBusy = false;
let cancelRequested = false;

const lower = (s) => String(s || "").trim().toLowerCase();
const userKey = (s) => lower(s).replace(/\s+\([^)]*\)\s*$/, "");
const fenKey = (fen) => String(fen || "").trim().split(/\s+/).slice(0, 5).join(" ");
const fmt = (n) => Number.isFinite(n) ? n.toFixed(2) : "—";

function setText(id, value) {
  $(id).textContent = value == null ? "" : String(value);
}

function setEngineBadge(value, tone) {
  const badge = $("engineBadge");
  badge.textContent = value;
  badge.className = "status-pill" + (tone ? " " + tone : "");
}

function buildApiUrl() {
  const username = $("username").value.trim();
  const opponent = $("opponent").value.trim();
  const params = new URLSearchParams({
    vs: opponent,
    rated: "true",
    tags: "true",
    clocks: "true",
    evals: "true",
    opening: "false",
    literate: "false",
    perfType: "racingKings",
    max: "1000",
    sort: "dateDesc"
  });
  return API_BASE + encodeURIComponent(username) + "?" + params.toString();
}

function updateApiLink() {
  $("apiLink").href = buildApiUrl();
}

async function loadChessLibraries() {
  setText("loadStatus", "Loading the PGN and Racing Kings rules libraries…");
  const [pgn, san, fen, util] = await Promise.all([
    import("https://esm.sh/chessops@0.15.1/pgn"),
    import("https://esm.sh/chessops@0.15.1/san"),
    import("https://esm.sh/chessops@0.15.1/fen"),
    import("https://esm.sh/chessops@0.15.1/util")
  ]);
  chess = {
    parsePgn: pgn.parsePgn,
    startingPosition: pgn.startingPosition,
    parseSan: san.parseSan,
    makeFen: fen.makeFen,
    makeUci: util.makeUci
  };
  if (!chess.parsePgn || !chess.startingPosition || !chess.parseSan || !chess.makeFen || !chess.makeUci) {
    throw new Error("The chess library loaded, but one or more required functions are missing.");
  }
}

function evalFromComments(comments) {
  const text = (comments || []).join(" ");
  const match = text.match(/\[%eval\s+(#?-?\d+(?:\.\d+)?)/i);
  if (!match) return null;
  if (match[1].includes("#")) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function parseOneGame(game, username) {
  const headers = game.headers;
  const whiteName = headers.get("White") || "";
  const blackName = headers.get("Black") || "";
  const meWhite = userKey(whiteName) === userKey(username);
  const meBlack = userKey(blackName) === userKey(username);
  if (!meWhite && !meBlack) throw new Error("The PGN player tags do not match the requested username.");

  const variant = headers.get("Variant") || "Racing Kings";
  if (!/racing\s*kings|racingkings/i.test(variant)) {
    throw new Error("This file contains a non-Racing-Kings game.");
  }
  if (!headers.get("Variant")) headers.set("Variant", "Racing Kings");

  const start = chess.startingPosition(headers).unwrap();
  const pos = start;
  const white = meWhite;
  const states = [{
    fen: chess.makeFen(pos.toSetup()),
    san: "Start",
    own: false,
    moveNo: 0,
    turnBefore: pos.turn,
    eval: null
  }];

  let moveIndex = 0;
  for (const node of game.moves.mainline()) {
    const move = chess.parseSan(pos, node.san);
    if (!move) throw new Error("Illegal move in PGN: " + node.san);
    const turnBefore = pos.turn;
    const beforeFen = chess.makeFen(pos.toSetup());
    const own = (turnBefore === "white") === white;
    const uci = chess.makeUci(move);
    const from = typeof move.from === "number" ? move.from : null;
    const to = typeof move.to === "number" ? move.to : null;
    pos.play(move);
    moveIndex += 1;
    states.push({
      fen: chess.makeFen(pos.toSetup()),
      preFen: beforeFen,
      san: node.san,
      uci,
      from,
      to,
      own,
      moveNo: Math.ceil(moveIndex / 2),
      turnBefore,
      eval: evalFromComments(node.comments)
    });
  }

  return {
    headers,
    white,
    states,
    date: headers.get("UTCDate") || headers.get("Date") || "Unknown date",
    result: headers.get("Result") || "*",
    site: headers.get("Site") || "",
    opponent: white ? blackName : whiteName
  };
}

function updateStats() {
  let wins = 0, losses = 0, draws = 0, userMoves = 0;
  for (const game of games) {
    if (game.result === "1/2-1/2") draws++;
    else if (game.result === "1-0" || game.result === "0-1") {
      const whiteWon = game.result === "1-0";
      if (whiteWon === game.white) wins++;
      else losses++;
    }
    userMoves += game.states.filter((s) => s.own).length;
  }
  $("stats").replaceChildren();
  const items = [
    ["Games", games.length],
    ["Wins", wins],
    ["Losses", losses],
    ["Draws", draws],
    ["Your moves", userMoves]
  ];
  for (const item of items) {
    const card = document.createElement("div");
    card.className = "stat-card";
    const value = document.createElement("strong");
    value.textContent = item[1];
    const label = document.createElement("span");
    label.textContent = item[0];
    card.append(value, label);
    $("stats").append(card);
  }
}

function fillGameSelector() {
  const select = $("gameSelect");
  select.replaceChildren();
  games.forEach((game, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    const color = game.white ? "White" : "Black";
    option.textContent = game.date + " · " + color + " · " + game.result + " · vs " + game.opponent;
    select.append(option);
  });
  select.value = String(selectedGame);
}

function ingestPgn(raw, sourceName) {
  if (!chess) throw new Error("The PGN parser is not ready yet.");
  if (!raw || !raw.trim()) throw new Error("The PGN file is empty.");
  const records = chess.parsePgn(raw);
  if (!records.length) throw new Error("No PGN games were found in the response.");
  const parsed = [];
  const failures = [];
  const username = $("username").value.trim();
  for (const record of records) {
    try {
      const item = parseOneGame(record, username);
      if (item.states.length > 1) parsed.push(item);
    } catch (error) {
      failures.push(error.message || String(error));
    }
  }
  if (!parsed.length) {
    const detail = failures.length ? " First issue: " + failures[0] : "";
    throw new Error("No readable Racing Kings games for " + username + " were found in " + (sourceName || "the PGN") + "." + detail);
  }
  games = parsed;
  selectedGame = 0;
  selectedPly = 0;
  updateStats();
  fillGameSelector();
  $("dashboard").hidden = false;
  $("priorities").replaceChildren();
  setText("priorityIntro", "Run Fairy-Stockfish analysis to identify the recurring mistakes in these games.");
  setText("analysisStatus", "Not analyzed yet. Select an analysis depth and run the engine.");
  $("analysisProgress").value = 0;
  $("analysisProgress").max = 1;
  const skippedText = failures.length ? " " + failures.length + " unsupported or unreadable game(s) were skipped." : "";
  setText("loadStatus", "Loaded " + games.length + " Racing Kings game(s) from " + (sourceName || "Lichess") + "." + skippedText);
  showGame();
  rankPriorities();
}

async function readResponseText(response) {
  if (!response.body || !response.body.getReader) return await response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks = [];
  let loaded = 0;
  const total = Number(response.headers.get("content-length")) || 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    chunks.push(part.value);
    loaded += part.value.length;
    const progress = total ? " (" + Math.round(loaded * 100 / total) + "%)" : "";
    setText("loadStatus", "Downloading PGN from Lichess…" + progress);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return decoder.decode(bytes);
}

async function loadGames() {
  const username = $("username").value.trim();
  const opponent = $("opponent").value.trim();
  if (!username || !opponent) {
    setText("loadStatus", "Enter both Lichess usernames first.");
    return;
  }
  updateApiLink();
  $("loadBtn").disabled = true;
  $("cancelLoadBtn").hidden = false;
  loadController = new AbortController();
  try {
    setText("loadStatus", "Requesting rated Racing Kings games from Lichess…");
    const response = await fetch(buildApiUrl(), {
      method: "GET",
      headers: { Accept: "application/x-chess-pgn" },
      signal: loadController.signal,
      cache: "no-store"
    });
    if (!response.ok) {
      const reason = (await response.text()).slice(0, 240);
      throw new Error("Lichess returned HTTP " + response.status + (reason ? ": " + reason : ""));
    }
    const pgn = await readResponseText(response);
    setText("loadStatus", "PGN downloaded. Parsing game records…");
    ingestPgn(pgn, "Lichess API");
  } catch (error) {
    if (error.name === "AbortError") {
      setText("loadStatus", "Loading cancelled.");
    } else {
      setText("loadStatus", "Could not load directly: " + (error.message || String(error)) + " You can use the PGN upload option below.");
    }
  } finally {
    $("loadBtn").disabled = false;
    $("cancelLoadBtn").hidden = true;
    loadController = null;
  }
}

async function uploadPgn(file) {
  if (!file) return;
  $("uploadBtn").disabled = true;
  try {
    setText("loadStatus", "Reading " + file.name + "…");
    const raw = await file.text();
    ingestPgn(raw, file.name);
  } catch (error) {
    setText("loadStatus", "Could not read PGN: " + (error.message || String(error)));
  } finally {
    $("uploadBtn").disabled = false;
    $("pgnFile").value = "";
  }
}

function expandFenBoard(fen) {
  const rows = fen.split(/\s+/)[0].split("/");
  return rows.map((row) => {
    const expanded = [];
    for (const char of row) {
      if (/^[1-8]$/.test(char)) {
        for (let i = 0; i < Number(char); i++) expanded.push("");
      } else {
        expanded.push(char);
      }
    }
    return expanded;
  });
}

const PIECES = {
  K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟︎"
};

function renderBoard(state) {
  const board = $("board");
  board.replaceChildren();
  const rows = expandFenBoard(state.fen);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const squareIndex = (7 - y) * 8 + x;
      const piece = rows[y][x] || "";
      const cell = document.createElement("div");
      cell.className = "square " + (((x + y) % 2) ? "dark" : "light");
      if (squareIndex === state.from || squareIndex === state.to) cell.classList.add("last-move");
      if (piece) {
        const glyph = document.createElement("span");
        glyph.className = "piece " + (piece === piece.toUpperCase() ? "white-piece" : "black-piece");
        glyph.textContent = PIECES[piece] || piece;
        cell.append(glyph);
      }
      if (x === 0) {
        const rank = document.createElement("small");
        rank.className = "rank-label";
        rank.textContent = String(8 - y);
        cell.append(rank);
      }
      if (y === 7) {
        const file = document.createElement("small");
        file.className = "file-label";
        file.textContent = "abcdefgh"[x];
        cell.append(file);
      }
      board.append(cell);
    }
  }
}

function moveLabel(state) {
  return (state.turnBefore === "white" ? state.moveNo + ". " : state.moveNo + "... ") + state.san;
}

function formatWhiteEval(result) {
  if (!result || !Number.isFinite(result.whiteScore)) return "Evaluation unavailable";
  if (result.scoreType === "mate") {
    const side = result.scoreValue > 0 ? "side to move mates in " : "side to move is mated in ";
    return side + Math.abs(result.scoreValue) + " (engine perspective)";
  }
  return "White " + (result.whiteScore > 0 ? "+" : "") + fmt(result.whiteScore);
}

function showGame() {
  if (!games.length) return;
  const game = games[selectedGame];
  const state = game.states[selectedPly];
  renderBoard(state);
  setText("gameTitle", game.date + " · " + (game.white ? "You played White" : "You played Black"));
  setText("positionLabel", "Ply " + selectedPly + " / " + (game.states.length - 1) + " · " + (state.turnBefore === "white" ? "White" : "Black") + " to move");
  $("moves").replaceChildren();
  for (let i = 1; i < game.states.length; i++) {
    const move = game.states[i];
    const button = document.createElement("button");
    button.className = "move-button" + (i === selectedPly ? " active" : "") + (move.own ? " own-move" : "");
    button.textContent = moveLabel(move);
    button.addEventListener("click", () => {
      selectedPly = i;
      showGame();
    });
    $("moves").append(button);
  }

  $("firstBtn").disabled = selectedPly === 0;
  $("prevBtn").disabled = selectedPly === 0;
  $("nextBtn").disabled = selectedPly >= game.states.length - 1;
  $("lastBtn").disabled = selectedPly >= game.states.length - 1;

  const detail = $("moveDetail");
  detail.replaceChildren();
  if (selectedPly === 0) {
    detail.textContent = "Starting position. Move through the game or run the engine on this position.";
  } else {
    const played = game.states[selectedPly];
    const line = document.createElement("p");
    line.textContent = (played.own ? "Your move: " : "Opponent move: ") + moveLabel(played) + " (" + played.uci + ")";
    detail.append(line);
    if (played.engineAnalysis) {
      const analysis = played.engineAnalysis;
      const recommendation = document.createElement("p");
      recommendation.textContent = "Fairy-Stockfish best before your move: " + (analysis.bestmove || "unknown") + " · estimated loss: " + fmt(analysis.loss) + " pawns · depth " + analysis.depth;
      detail.append(recommendation);
      const scores = document.createElement("p");
      scores.className = "muted";
      scores.textContent = "Before: " + formatWhiteEval(analysis.before) + " · After: " + formatWhiteEval(analysis.after);
      detail.append(scores);
    } else if (played.own) {
      const waiting = document.createElement("p");
      waiting.className = "muted";
      waiting.textContent = "This move has not been analyzed yet. Use “Analyze my moves” to compare it with Fairy-Stockfish.";
      detail.append(waiting);
    }
  }

  const site = game.site;
  $("lichessGameLink").hidden = !/^https:\/\/lichess\.org\/[A-Za-z0-9]{8}/.test(site);
  if (!$("lichessGameLink").hidden) $("lichessGameLink").href = site;

  if (state.positionAnalysis) {
    setText("positionEngineResult", "Best move: " + state.positionAnalysis.bestmove + " · " + formatWhiteEval(state.positionAnalysis) + " · depth " + state.positionAnalysis.depth);
  } else {
    setText("positionEngineResult", "No single-position engine result yet.");
  }
}

function jumpTo(gameIndex, ply) {
  selectedGame = Math.max(0, Math.min(games.length - 1, gameIndex));
  selectedPly = Math.max(0, Math.min(games[selectedGame].states.length - 1, ply));
  $("gameSelect").value = String(selectedGame);
  showGame();
}

function normalizeInfoScore(type, value, fen) {
  const sideSign = fen.split(/\s+/)[1] === "w" ? 1 : -1;
  if (type === "mate") {
    const sideScore = Math.sign(value) * (100 - Math.min(Math.abs(value) * 0.1, 10));
    return sideScore * sideSign;
  }
  return (value / 100) * sideSign;
}

function parseInfoLine(line, fen) {
  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  if (!depthMatch || !scoreMatch) return null;
  const depth = Number(depthMatch[1]);
  const scoreType = scoreMatch[1];
  const scoreValue = Number(scoreMatch[2]);
  const nodesMatch = line.match(/\bnodes\s+(\d+)/);
  const pvMatch = line.match(/\bpv\s+(.+)$/);
  return {
    depth,
    scoreType,
    scoreValue,
    whiteScore: normalizeInfoScore(scoreType, scoreValue, fen),
    nodes: nodesMatch ? Number(nodesMatch[1]) : null,
    pv: pvMatch ? pvMatch[1].trim() : ""
  };
}

function onEngineLine(rawLine) {
  const line = String(rawLine || "").trim();
  if (!line) return;

  if (activeSearch && line.startsWith("info ")) {
    const info = parseInfoLine(line, activeSearch.fen);
    if (info && (!activeSearch.lastInfo || info.depth >= activeSearch.lastInfo.depth)) {
      activeSearch.lastInfo = info;
      if (typeof activeSearch.onProgress === "function") activeSearch.onProgress(info);
    }
  }

  if (activeSearch && line.startsWith("bestmove ")) {
    const job = activeSearch;
    activeSearch = null;
    clearTimeout(job.timer);
    const parts = line.split(/\s+/);
    const info = job.lastInfo || {};
    job.resolve({
      bestmove: parts[1] || "",
      depth: info.depth || job.depth,
      scoreType: info.scoreType || null,
      scoreValue: Number.isFinite(info.scoreValue) ? info.scoreValue : null,
      whiteScore: Number.isFinite(info.whiteScore) ? info.whiteScore : null,
      nodes: info.nodes || null,
      pv: info.pv || ""
    });
  }

  for (let i = engineWaiters.length - 1; i >= 0; i--) {
    const waiter = engineWaiters[i];
    waiter.lines.push(line);
    if (waiter.test(line)) {
      engineWaiters.splice(i, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(waiter.lines);
    }
  }
}

function waitForEngineLine(test, timeoutMs) {
  return new Promise((resolve, reject) => {
    const waiter = { test, lines: [], resolve, reject, timer: null };
    waiter.timer = setTimeout(() => {
      const index = engineWaiters.indexOf(waiter);
      if (index >= 0) engineWaiters.splice(index, 1);
      reject(new Error("Fairy-Stockfish did not respond in time."));
    }, timeoutMs || 45000);
    engineWaiters.push(waiter);
  });
}

async function commandAndWait(command, test, timeoutMs) {
  const response = waitForEngineLine(test, timeoutMs);
  engine.postMessage(command);
  return await response;
}

function loadScript(url) {
  if (window.Stockfish) return Promise.resolve();
  if (engineScriptPromise) return engineScriptPromise;
  engineScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load the local Fairy-Stockfish JavaScript file. Make sure stockfish.js is published beside index.html."));
    document.head.append(script);
  }).catch((error) => {
    engineScriptPromise = null;
    throw error;
  });
  return engineScriptPromise;
}

async function downloadEngineWasm() {
  const response = await fetch(STOCKFISH_WASM, { mode: "cors", cache: "force-cache" });
  if (!response.ok) throw new Error("Could not download Fairy-Stockfish WebAssembly (HTTP " + response.status + ").");
  if (!response.body || !response.body.getReader) {
    setText("engineLoadStatus", "Downloading Fairy-Stockfish WebAssembly…");
    return await response.arrayBuffer();
  }
  const total = Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    chunks.push(part.value);
    loaded += part.value.length;
    const message = total ? "Downloading Fairy-Stockfish WebAssembly… " + Math.round(loaded * 100 / total) + "%" : "Downloading Fairy-Stockfish WebAssembly… " + Math.round(loaded / 1048576) + " MB";
    setText("engineLoadStatus", message);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

async function ensureEngine() {
  if (engineReady) return;
  if (enginePromise) return await enginePromise;
  enginePromise = (async () => {
    if (!window.isSecureContext) {
      throw new Error("The engine needs HTTPS. Open the GitHub Pages website, not a local file.");
    }
    if (!window.crossOriginIsolated || typeof SharedArrayBuffer !== "function") {
      throw new Error("This browser tab is not cross-origin isolated yet. The included GitHub Pages service worker should enable this; refresh once, then try again. Private browsing or strict browser settings may block it.");
    }
    setEngineBadge("Loading engine…", "loading");
    setText("engineLoadStatus", "Loading Fairy-Stockfish JavaScript…");
    await loadScript(STOCKFISH_JS);
    if (typeof window.Stockfish !== "function") {
      throw new Error("The Fairy-Stockfish loader downloaded, but its Stockfish() factory was not found.");
    }
    const wasmBinary = await downloadEngineWasm();
    setText("engineLoadStatus", "Starting the Fairy-Stockfish engine…");
    engine = await window.Stockfish({ wasmBinary });
    if (!engine || typeof engine.postMessage !== "function" || typeof engine.addMessageListener !== "function") {
      throw new Error("The downloaded engine did not expose the expected UCI interface.");
    }
    engine.addMessageListener(onEngineLine);
    const uciLines = await commandAndWait("uci", (line) => line === "uciok", 60000);
    const uciText = uciLines.join("\n").toLowerCase();
    if (!uciText.includes("racingkings")) {
      throw new Error("This Fairy-Stockfish build does not advertise the Racing Kings variant.");
    }
    engine.postMessage("setoption name UCI_Variant value racingkings");
    if (uciText.includes("option name threads ")) engine.postMessage("setoption name Threads value 1");
    if (uciText.includes("option name hash ")) engine.postMessage("setoption name Hash value 96");
    if (uciText.includes("option name use nnue ")) engine.postMessage("setoption name Use NNUE value false");
    if (uciText.includes("option name multipv ")) engine.postMessage("setoption name MultiPV value 1");
    await commandAndWait("isready", (line) => line === "readyok", 60000);
    engine.postMessage("ucinewgame");
    await commandAndWait("isready", (line) => line === "readyok", 60000);
    engineReady = true;
    setEngineBadge("Fairy-Stockfish · classical", "success");
    $("currentAnalyzeBtn").disabled = analysisBusy;
    $("nnueUploadBtn").disabled = analysisBusy;
    setText("engineLoadStatus", "Ready · Racing Kings variant · classical evaluation active until the official NNUE file is loaded · 1 thread.");
    setText("nnueStatus", "Engine ready. To enable the stronger Racing Kings NNUE evaluation, download the official network and load the .nnue file below.");
  })();
  try {
    await enginePromise;
  } catch (error) {
    engineReady = false;
    engine = null;
    setEngineBadge("Engine unavailable", "error");
    setText("engineLoadStatus", error.message || String(error));
    throw error;
  } finally {
    enginePromise = null;
  }
}

function runEngineSearch(fen, depth, onProgress) {
  return new Promise((resolve, reject) => {
    if (!engineReady || !engine) {
      reject(new Error("Fairy-Stockfish is not ready."));
      return;
    }
    if (activeSearch) {
      reject(new Error("The engine is already analyzing another position."));
      return;
    }
    const job = { fen, depth, onProgress, lastInfo: null, resolve, reject, timer: null };
    job.timer = setTimeout(() => {
      if (activeSearch !== job) return;
      engine.postMessage("stop");
      activeSearch = null;
      reject(new Error("The engine search timed out. Try a lower depth."));
    }, 180000);
    activeSearch = job;
    try {
      engine.postMessage("position fen " + fen);
      engine.postMessage("go depth " + depth);
    } catch (error) {
      clearTimeout(job.timer);
      activeSearch = null;
      reject(error);
    }
  });
}

async function cachedSearch(fen, depth, onProgress) {
  const key = String(fen).trim() + "|depth=" + depth;
  if (engineCache.has(key)) return await engineCache.get(key);
  const promise = runEngineSearch(fen, depth, onProgress);
  engineCache.set(key, promise);
  try {
    const result = await promise;
    engineCache.set(key, result);
    return result;
  } catch (error) {
    engineCache.delete(key);
    throw error;
  }
}


async function loadRacingKingsNnue(file) {
  if (!file) return;
  if (analysisBusy) throw new Error("Wait for the current analysis to finish before changing the evaluation network.");
  analysisBusy = true;
  $("analyzeBtn").disabled = true;
  $("currentAnalyzeBtn").disabled = true;
  $("nnueUploadBtn").disabled = true;
  try {
    if (!engineReady) await ensureEngine();
    if (!engine || !engine.FS || typeof engine.FS.writeFile !== "function") {
      throw new Error("The engine does not expose its virtual file system, so the NNUE network cannot be installed.");
    }
    if (!file.name.toLowerCase().includes("racingkings") || !file.name.toLowerCase().endsWith(".nnue")) {
      throw new Error("Please choose the official file named " + RACING_KINGS_NNUE + ".");
    }
    if (file.size !== RACING_KINGS_NNUE_BYTES) {
      throw new Error("The selected file is " + file.size.toLocaleString() + " bytes; the official Racing Kings NNUE must be exactly " + RACING_KINGS_NNUE_BYTES.toLocaleString() + " bytes.");
    }
    setText("nnueStatus", "Reading the 45.5 MiB Racing Kings network…");
    const buffer = await file.arrayBuffer();
    const data = new Uint8Array(buffer);
    if (data.byteLength !== RACING_KINGS_NNUE_BYTES) {
      throw new Error("The network file size changed while it was being read. Please download it again.");
    }
    setText("nnueStatus", "Installing the network into Fairy-Stockfish…");
    engine.FS.writeFile("/" + RACING_KINGS_NNUE, data);
    engine.postMessage("setoption name EvalFile value /" + RACING_KINGS_NNUE);
    engine.postMessage("setoption name Use NNUE value true");
    await commandAndWait("isready", (line) => line === "readyok", 120000);
    engine.postMessage("ucinewgame");
    await commandAndWait("isready", (line) => line === "readyok", 120000);
    nnueLoaded = true;
    engineCache.clear();
    for (const game of games) {
      for (const state of game.states) {
        delete state.engineAnalysis;
        delete state.positionAnalysis;
      }
    }
    rankPriorities();
    setEngineBadge("Fairy-Stockfish + NNUE", "success");
    setText("engineLoadStatus", "Ready · Racing Kings NNUE loaded · 1 thread.");
    setText("nnueStatus", "Official Racing Kings NNUE successfully loaded. New analysis uses the neural-network evaluation. Previous analysis results were cleared so they are not mixed with the older classical evaluation.");
    setText("analysisStatus", "NNUE is now active. Run the analysis again to calculate the positions with the stronger network.");
    setText("positionEngineResult", "NNUE active. Analyze this position to get an updated result.");
  } finally {
    analysisBusy = false;
    $("analyzeBtn").disabled = false;
    $("currentAnalyzeBtn").disabled = !engineReady;
    $("nnueUploadBtn").disabled = !engineReady;
  }
}
function showManualResult(result, depth) {
  if (!result || !result.bestmove || result.bestmove === "(none)") {
    setText("positionEngineResult", "The engine did not return a legal move.");
    return;
  }
  setText("positionEngineResult", "Fairy-Stockfish: " + result.bestmove + " · " + formatWhiteEval(result) + " · depth " + result.depth + " · " + (result.nodes ? result.nodes.toLocaleString() + " nodes" : "nodes unavailable"));
}

async function analyzeCurrentPosition() {
  if (!games.length || analysisBusy) return;
  analysisBusy = true;
  $("currentAnalyzeBtn").disabled = true;
  $("nnueUploadBtn").disabled = true;
  $("analyzeBtn").disabled = true;
  try {
    await ensureEngine();
    const fen = games[selectedGame].states[selectedPly].fen;
    setText("positionEngineResult", "Analyzing current position…");
    const depth = Number($("singleDepth").value);
    const result = await cachedSearch(fen, depth, (info) => {
      setText("positionEngineResult", "Searching… depth " + info.depth + " · " + (info.nodes ? info.nodes.toLocaleString() + " nodes" : ""));
    });
    games[selectedGame].states[selectedPly].positionAnalysis = result;
    showManualResult(result, depth);
  } catch (error) {
    setText("positionEngineResult", "Engine analysis failed: " + (error.message || String(error)));
  } finally {
    analysisBusy = false;
    $("currentAnalyzeBtn").disabled = !engineReady;
    $("nnueUploadBtn").disabled = !engineReady;
    $("analyzeBtn").disabled = false;
  }
}

function buildAnalysisTasks(gameList) {
  const tasks = [];
  for (const game of gameList) {
    for (let i = 1; i < game.states.length; i++) {
      const state = game.states[i];
      if (!state.own) continue;
      tasks.push({ game, state, index: i, beforeFen: state.preFen, afterFen: state.fen });
    }
  }
  return tasks;
}

async function analyzeMyMoves() {
  if (!games.length || analysisBusy) return;
  const requested = $("gameLimit").value;
  const count = requested === "all" ? games.length : Math.min(games.length, Number(requested));
  const gameList = games.slice(0, count);
  const tasks = buildAnalysisTasks(gameList);
  if (!tasks.length) {
    setText("analysisStatus", "No moves by the selected username were found in these games.");
    return;
  }

  const positions = new Map();
  for (const task of tasks) {
    positions.set(String(task.beforeFen).trim(), task.beforeFen);
    positions.set(String(task.afterFen).trim(), task.afterFen);
  }

  const depth = Number($("bulkDepth").value);
  const entries = Array.from(positions.entries());
  const results = new Map();
  analysisBusy = true;
  cancelRequested = false;
  $("analyzeBtn").disabled = true;
  $("cancelAnalysisBtn").hidden = false;
  $("currentAnalyzeBtn").disabled = true;
  $("nnueUploadBtn").disabled = true;
  $("analysisProgress").max = entries.length;
  $("analysisProgress").value = 0;
  setText("analysisStatus", "Preparing Fairy-Stockfish… " + tasks.length + " of your moves · " + entries.length + " unique positions · depth " + depth + ".");
  try {
    await ensureEngine();
    let done = 0;
    for (const [key, fen] of entries) {
      if (cancelRequested) break;
      const wasCached = engineCache.has(String(fen).trim() + "|depth=" + depth);
      const result = await cachedSearch(fen, depth, (info) => {
        setText("analysisStatus", "Analyzing position " + (done + 1) + " / " + entries.length + " · depth " + info.depth + " · " + (info.nodes ? info.nodes.toLocaleString() + " nodes" : "searching"));
      });
      results.set(key, result);
      done++;
      $("analysisProgress").value = done;
      setText("analysisStatus", (wasCached ? "Reused cached result · " : "Analyzed · ") + done + " / " + entries.length + " unique positions · depth " + depth + ".");
    }

    let completed = 0;
    for (const task of tasks) {
      const before = results.get(String(task.beforeFen).trim());
      const after = results.get(String(task.afterFen).trim());
      if (!before || !after || before.scoreType === "mate" || after.scoreType === "mate" || !Number.isFinite(before.whiteScore) || !Number.isFinite(after.whiteScore)) continue;
      const userSign = task.game.white ? 1 : -1;
      const loss = Math.max(0, before.whiteScore * userSign - after.whiteScore * userSign);
      task.state.engineAnalysis = {
        before,
        after,
        bestmove: before.bestmove,
        loss,
        depth
      };
      completed++;
    }
    rankPriorities();
    if (cancelRequested) {
      setText("analysisStatus", "Stopped by user. " + completed + " moves received usable evaluations; run analysis again to finish the remaining positions.");
    } else {
      setText("analysisStatus", "Finished. " + completed + " of " + tasks.length + " of your moves evaluated across " + gameList.length + " game(s) · depth " + depth + ".");
    }
    showGame();
  } catch (error) {
    setText("analysisStatus", "Analysis failed: " + (error.message || String(error)));
  } finally {
    analysisBusy = false;
    cancelRequested = false;
    $("analyzeBtn").disabled = false;
    $("cancelAnalysisBtn").hidden = true;
    $("currentAnalyzeBtn").disabled = !engineReady;
    $("nnueUploadBtn").disabled = !engineReady;
    setEngineBadge(engineReady ? (nnueLoaded ? "Fairy-Stockfish + NNUE" : "Fairy-Stockfish · classical") : "Engine unavailable", engineReady ? "success" : "error");
  }
}

function groupPriorities() {
  const phase = $("phaseFilter").value;
  const threshold = Number($("lossThreshold").value);
  const map = new Map();
  for (let gi = 0; gi < games.length; gi++) {
    const game = games[gi];
    for (let i = 1; i < game.states.length; i++) {
      const state = game.states[i];
      const analysis = state.engineAnalysis;
      if (!state.own || !analysis) continue;
      if (phase === "opening" && state.moveNo > 10) continue;
      if (phase === "later" && state.moveNo <= 10) continue;
      if (analysis.loss < threshold) continue;
      const key = fenKey(state.preFen) + "|" + state.uci;
      if (!map.has(key)) {
        map.set(key, {
          moveNo: state.moveNo,
          played: state.san,
          uci: state.uci,
          bestCounts: new Map(),
          items: [],
          lossSum: 0,
          maxLoss: 0
        });
      }
      const group = map.get(key);
      group.items.push({ gi, ply: i, loss: analysis.loss });
      group.lossSum += analysis.loss;
      group.maxLoss = Math.max(group.maxLoss, analysis.loss);
      const best = analysis.bestmove || "unknown";
      group.bestCounts.set(best, (group.bestCounts.get(best) || 0) + 1);
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    b.items.length - a.items.length ||
    (b.lossSum / b.items.length) - (a.lossSum / a.items.length)
  );
}

function rankPriorities() {
  const root = $("priorities");
  root.replaceChildren();
  let analyzed = 0;
  for (const game of games) analyzed += game.states.filter((s) => s.engineAnalysis).length;
  if (!analyzed) {
    setText("priorityIntro", "No engine analysis yet. Run “Analyze my moves” to rank recurring mistakes by frequency, then average evaluation loss.");
    return;
  }
  const groups = groupPriorities();
  if (!groups.length) {
    setText("priorityIntro", "No repeated mistakes meet this threshold in the selected phase. Try a lower loss threshold or a different phase.");
    return;
  }
  setText("priorityIntro", groups.length + " recurring mistake pattern(s), ranked by frequency first and average evaluation loss second.");
  groups.slice(0, 40).forEach((group, index) => {
    const row = document.createElement("div");
    row.className = "priority-row";
    const info = document.createElement("div");
    info.className = "priority-info";
    const title = document.createElement("strong");
    title.textContent = (index + 1) + ". Move " + group.moveNo + " · " + group.played + " (" + group.uci + ")";
    const best = Array.from(group.bestCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    const summary = document.createElement("span");
    summary.textContent = group.items.length + " occurrence(s) · avg loss " + fmt(group.lossSum / group.items.length) + " pawns · max " + fmt(group.maxLoss) + " · engine choice most often " + (best ? best[0] : "unknown");
    info.append(title, summary);
    const button = document.createElement("button");
    button.className = "secondary-button";
    button.textContent = "Study";
    button.addEventListener("click", () => {
      jumpTo(group.items[0].gi, group.items[0].ply);
      $("boardPanel").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    row.append(info, button);
    root.append(row);
  });
}

function cancelAnalysis() {
  if (!analysisBusy) return;
  cancelRequested = true;
  setText("analysisStatus", "Stopping after the current engine search…");
  if (engine && activeSearch) engine.postMessage("stop");
}

function bindEvents() {
  $("loadBtn").addEventListener("click", loadGames);
  $("cancelLoadBtn").addEventListener("click", () => {
    if (loadController) loadController.abort();
  });
  $("uploadBtn").addEventListener("click", () => $("pgnFile").click());
  $("pgnFile").addEventListener("change", (event) => uploadPgn(event.target.files && event.target.files[0]));
  $("username").addEventListener("input", updateApiLink);
  $("opponent").addEventListener("input", updateApiLink);
  $("username").addEventListener("keydown", (event) => { if (event.key === "Enter") loadGames(); });
  $("opponent").addEventListener("keydown", (event) => { if (event.key === "Enter") loadGames(); });
  $("gameSelect").addEventListener("change", () => jumpTo(Number($("gameSelect").value), 0));

  $("firstBtn").addEventListener("click", () => jumpTo(selectedGame, 0));
  $("prevBtn").addEventListener("click", () => jumpTo(selectedGame, selectedPly - 1));
  $("nextBtn").addEventListener("click", () => jumpTo(selectedGame, selectedPly + 1));
  $("lastBtn").addEventListener("click", () => jumpTo(selectedGame, games[selectedGame].states.length - 1));

  $("nnueUploadBtn").addEventListener("click", () => $("nnueFile").click());
  $("nnueFile").addEventListener("change", async (event) => {
    const file = event.target.files && event.target.files[0];
    try {
      await loadRacingKingsNnue(file);
    } catch (error) {
      setText("nnueStatus", "Could not load NNUE: " + (error.message || String(error)));
    } finally {
      event.target.value = "";
    }
  });
  $("engineLoadBtn").addEventListener("click", async () => {
    $("engineLoadBtn").disabled = true;
    try {
      await ensureEngine();
    } catch (error) {
      setText("engineLoadStatus", error.message || String(error));
    } finally {
      $("engineLoadBtn").disabled = false;
    }
  });
  $("currentAnalyzeBtn").addEventListener("click", analyzeCurrentPosition);
  $("analyzeBtn").addEventListener("click", analyzeMyMoves);
  $("cancelAnalysisBtn").addEventListener("click", cancelAnalysis);
  $("phaseFilter").addEventListener("change", rankPriorities);
  $("lossThreshold").addEventListener("change", rankPriorities);
}

bindEvents();
updateApiLink();
setEngineBadge("Not loaded", "");
setText("loadStatus", "Loading the analysis libraries…");

loadChessLibraries().then(() => {
  $("loadBtn").disabled = false;
  $("uploadBtn").disabled = false;
  setText("loadStatus", "Ready. Enter the usernames and load the rated Racing Kings games.");
}).catch((error) => {
  setText("loadStatus", "The PGN parser could not load: " + (error.message || String(error)) + ". Check the connection to esm.sh and refresh the page.");
  $("loadBtn").disabled = true;
  $("uploadBtn").disabled = true;
});
