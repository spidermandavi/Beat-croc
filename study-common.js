let chessApi = null;
let chessPromise = null;

export async function loadStudyRules() {
  if (chessApi) return chessApi;
  if (chessPromise) return await chessPromise;
  chessPromise = (async () => {
    const [pgn, san, fen, util] = await Promise.all([
      import("https://esm.sh/chessops@0.15.1/pgn"),
      import("https://esm.sh/chessops@0.15.1/san"),
      import("https://esm.sh/chessops@0.15.1/fen"),
      import("https://esm.sh/chessops@0.15.1/util")
    ]);
    chessApi = {
      startingPosition: pgn.startingPosition,
      parseSan: san.parseSan,
      makeFen: fen.makeFen,
      makeUci: util.makeUci
    };
    return chessApi;
  })();
  try {
    return await chessPromise;
  } finally {
    chessPromise = null;
  }
}

function tokenizeMoves(text) {
  const cleaned = String(text || "")
    .replace(/\r/g, "\n")
    .replace(/^\s*\[[^\n]*\]\s*$/gm, " ")
    .replace(/\{[^}]*\}/gs, " ")
    .replace(/;[^\n]*/g, " ")
    .replace(/\$\d+/g, " ")
    .replace(/[×]/g, "x")
    .replace(/[–−]/g, "-");
  const rawTokens = cleaned.match(/[()[\]]|[^\s()[\]]+/g) || [];
  const tokens = [];

  for (let raw of rawTokens) {
    if (raw === "(" || raw === ")" || raw === "[" || raw === "]") {
      tokens.push(raw);
      continue;
    }

    raw = raw.replace(/^\d+\.(?:\.\.)?/, "");
    raw = raw.replace(/[!?]+$/g, "");
    raw = raw.replace(/[,;]+$/g, "");
    raw = raw.replace(/^0-0-0$/i, "O-O-O").replace(/^0-0$/i, "O-O");

    if (!raw) continue;
    if (/^\.+$/.test(raw) || /^\d+\.(?:\.\.)?$/.test(raw)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(raw)) continue;
    if (/^\$\d+$/.test(raw) || /^e\.?p\.?$/i.test(raw)) continue;
    if (/^(white|black|racing\s*kings)$/i.test(raw)) continue;
    tokens.push(raw);
  }
  return tokens;
}

export function extractStudyBranches(text) {
  const tokens = tokenizeMoves(text);
  const mainline = [];
  const sidelines = [];
  let active = mainline;
  const stack = [];

  for (const token of tokens) {
    if (token === "(" || token === "[") {
      const parent = active;
      const base = active.length ? active.slice(0, -1) : active.slice();
      stack.push({ parent, baseLength: base.length });
      active = base;
      continue;
    }

    if (token === ")" || token === "]") {
      if (!stack.length) continue;
      const branch = active.slice();
      const frame = stack.pop();
      if (branch.length > frame.baseLength) sidelines.push(branch);
      active = frame.parent;
      continue;
    }

    active.push(token);
  }

  const unique = [];
  const seen = new Set();
  for (const branch of sidelines) {
    const key = branch.join(" ");
    if (key && !seen.has(key) && key !== mainline.join(" ")) {
      seen.add(key);
      unique.push(branch);
    }
  }

  return { mainline, sidelines: unique };
}

function newRacingKingsPosition() {
  const headers = new Map([["Variant", "Racing Kings"]]);
  const start = chessApi.startingPosition(headers);
  if (!start || typeof start.unwrap !== "function") {
    throw new Error("Could not create the Racing Kings starting position.");
  }
  return start.unwrap();
}

export function buildStudyTimeline(moves, color) {
  if (!chessApi) throw new Error("The Racing Kings rules library is not ready.");
  if (!Array.isArray(moves) || !moves.length) throw new Error("No moves were found.");

  const position = newRacingKingsPosition();
  const timeline = [];

  for (let index = 0; index < moves.length; index++) {
    const san = String(moves[index] || "").trim();
    if (!san) continue;

    const turnBefore = position.turn;
    const beforeFen = chessApi.makeFen(position.toSetup());
    let move;
    try {
      move = chessApi.parseSan(position, san);
    } catch (error) {
      throw new Error("Move " + (index + 1) + " (" + san + ") is not legal: " + (error.message || String(error)));
    }
    if (!move) throw new Error("Move " + (index + 1) + " (" + san + ") is not legal in Racing Kings.");

    const uci = chessApi.makeUci(move);
    const from = typeof move.from === "number" ? move.from : null;
    const to = typeof move.to === "number" ? move.to : null;
    position.play(move);

    timeline.push({
      san,
      uci,
      from,
      to,
      turnBefore,
      own: (turnBefore === "white") === (color === "white"),
      beforeFen,
      afterFen: chessApi.makeFen(position.toSetup())
    });
  }

  if (!timeline.some((step) => step.own)) {
    throw new Error("This line contains no moves for the selected color.");
  }
  return timeline;
}

export function expandFenBoard(fen) {
  const rows = String(fen || "").split(/\s+/)[0].split("/");
  return rows.map((row) => {
    const expanded = [];
    for (const character of row) {
      if (/^[1-8]$/.test(character)) {
        for (let index = 0; index < Number(character); index++) expanded.push("");
      } else {
        expanded.push(character);
      }
    }
    return expanded;
  });
}

export const PIECE_GLYPHS = {
  K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟"
};

export function safeFileSlug(value) {
  return String(value || "study-pack")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "study-pack";
}
