// Nonogram solver: exact DP line solving to a fixed point, then full
// depth-first search branching on whole lines (fewest placements first),
// with deterministic node budgets (never the wall clock, never randomness).
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt.
// Env overrides MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR for local runs.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
const INF_COUNT = 100000;

// Reused workspaces so line solving allocates nothing per call.
function makeLineWs(maxL, maxK) {
  return {
    filledBefore: new Int32Array(maxL + 1),
    emptyBefore: new Int32Array(maxL + 1),
    pref: new Uint8Array((maxK + 1) * (maxL + 1)),
    suff: new Uint8Array((maxK + 1) * (maxL + 2)),
    canEmpty: new Uint8Array(maxL),
    fillMark: new Int32Array(maxL + 1),
    countDp: new Float64Array((maxK + 1) * (maxL + 1)),
  };
}
let LINE_WS = null;

// ---------- parsing ----------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const parts = lines[0].trim().split(/\s+/);
  const width = Number(parts[0]);
  const height = Number(parts[1]);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y] ?? '0'));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x] ?? '0'));
  return { width, height, rows, cols };
}

// ---------- exact line DP ----------
// pref[j][i]: first j blocks fit in cells [0, i).
// suff[j][i]: blocks j..k-1 fit in cells [i, L).
function lineSolveOne(line, clue, out, ws) {
  ws = ws ?? LINE_WS;
  const L = line.length;
  const k = clue.length;
  const W = L + 1;
  // prefix counts: filledBefore[i], emptyBefore[i] over [0, i)
  const filledBefore = ws.filledBefore;
  const emptyBefore = ws.emptyBefore;
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const pref = ws.pref;
  for (let j = 0; j <= k; j++) pref[j * W] = j === 0 ? 1 : 0;
  for (let i = 0; i <= L; i++) pref[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (pref[j * W + i - 1] && line[i - 1] !== FILLED) ok = 1;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = pref[s] ? 1 : 0;
        else if (s >= 1 && line[s - 1] !== FILLED && pref[(j - 1) * W + s - 1]) ok = 1;
      }
      pref[j * W + i] = ok;
    }
  }
  if (!pref[k * W + L]) return false;
  const W2 = L + 2;
  const suff = ws.suff;
  for (let j = 0; j <= k; j++) { suff[j * W2 + L] = j === k ? 1 : 0; suff[j * W2 + L + 1] = 0; }
  for (let i = 0; i <= L; i++) suff[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && suff[j * W2 + i + 1]) ok = 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = suff[k * W2 + e] ? 1 : 0;
        else if (e < L && line[e] !== FILLED && suff[(j + 1) * W2 + e + 1]) ok = 1;
      }
      suff[j * W2 + i] = ok;
    }
  }
  const canEmpty = ws.canEmpty;
  canEmpty.fill(0);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (pref[j * W + c] && suff[j * W2 + c + 1]) { canEmpty[c] = 1; break; }
    }
  }
  const fillMark = ws.fillMark;
  fillMark.fill(0);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? !!pref[s] : (s >= 1 && line[s - 1] !== FILLED && !!pref[j * W + s - 1]);
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? !!suff[k * W2 + e] : (e < L && line[e] !== FILLED && !!suff[(j + 1) * W2 + e + 1]);
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (line[c] !== UNKNOWN) { out[c] = line[c]; continue; }
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Count placements of a line (capped), via the same prefix DP.
function countPlacements(line, clue, ws) {
  ws = ws ?? LINE_WS;
  const L = line.length;
  const k = clue.length;
  const W = L + 1;
  const dp = ws.countDp;
  for (let j = 0; j <= k; j++) dp[j * W] = j === 0 ? 1 : 0;
  const filledBefore = ws.filledBefore;
  for (let i = 0; i < L; i++) filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  const emptyBefore = ws.emptyBefore;
  for (let i = 0; i < L; i++) emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  for (let i = 0; i <= L; i++) dp[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let v = 0;
      if (line[i - 1] !== FILLED) v += dp[j * W + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) v += dp[s];
        else if (s >= 1 && line[s - 1] !== FILLED) v += dp[(j - 1) * W + s - 1];
      }
      dp[j * W + i] = Math.min(INF_COUNT, v);
    }
  }
  return dp[k * W + L];
}

// Marginal filled probability per cell of a line, from placement counts
// (forward/backward count DP, doubles). Used only to order branches.
function lineMarginals(line, clue) {
  const L = line.length;
  const k = clue.length;
  const W = L + 1;
  const filledBefore = new Int32Array(W);
  const emptyBefore = new Int32Array(W);
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const fwd = new Float64Array((k + 1) * W);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let v = 0;
      if (line[i - 1] !== FILLED) v += fwd[j * W + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) v += fwd[s];
        else if (s >= 1 && line[s - 1] !== FILLED) v += fwd[(j - 1) * W + s - 1];
      }
      fwd[j * W + i] = v;
    }
  }
  const total = fwd[k * W + L];
  const W2 = L + 2;
  const bwd = new Float64Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let v = 0;
      if (line[i] !== FILLED) v += bwd[j * W2 + i + 1];
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        if (j === k - 1) v += bwd[k * W2 + e];
        else if (e < L && line[e] !== FILLED) v += bwd[(j + 1) * W2 + e + 1];
      }
      bwd[j * W2 + i] = v;
    }
  }
  const out = new Float64Array(L);
  if (total <= 0) return out;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) { out[c] = 1; continue; }
    if (line[c] === EMPTY) { out[c] = 0; continue; }
    let fc = 0;
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let st = 0; st + len <= L; st++) {
        if (c < st || c >= st + len) continue;
        if (!noEmpty(st, st + len)) continue;
        const e = st + len;
        const left = j === 0 ? fwd[st] : (st >= 1 && line[st - 1] !== FILLED ? fwd[j * W + st - 1] : 0);
        if (!left) continue;
        const right = j === k - 1 ? bwd[k * W2 + e] : (e < L && line[e] !== FILLED ? bwd[(j + 1) * W2 + e + 1] : 0);
        fc += left * right;
      }
    }
    out[c] = Math.min(1, Math.max(0, fc / total));
  }
  return out;
}

// Enumerate all placements of a line as arrays of block starts.
function enumPlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const starts = new Array(k);
  const rec = (j, pos) => {
    if (out.length >= cap) return;
    if (j === k) {
      // remaining cells must contain no FILLED
      for (let c = pos; c < L; c++) if (line[c] === FILLED) return;
      out.push(starts.slice());
      return;
    }
    const len = clue[j];
    // minimum space needed for remaining blocks after this one
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = pos; s + len + rest <= L; s++) {
      if (s > pos && line[s - 1] === FILLED) break; // separator cell cannot be filled
      let ok = true;
      for (let c = s; c < s + len; c++) if (line[c] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      if (s > 0 && line[s - 1] === FILLED) continue;
      const e = s + len;
      if (e < L && line[e] === FILLED) continue;
      starts[j] = s;
      rec(j + 1, e + 1);
      if (out.length >= cap) return;
    }
  };
  rec(0, 0);
  return out;
}

// ---------- propagation ----------
// grid: Uint8Array row-major. Returns 'solved' | 'stuck' | 'contradiction'.
function propagate(puz, grid, budget, initRows = null, initCols = null) {
  const W = puz.width;
  const H = puz.height;
  const rowDirty = initRows ?? new Uint8Array(H).fill(1);
  const colDirty = initCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let work = 0;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) { rowBuf[x] = grid[y * W + x]; if (rowBuf[x] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      if (++work > budget.work) return { status: 'stuck', work };
      budget.workUsed++;
      if (!lineSolveOne(rowBuf, puz.rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) { grid[y * W + x] = rowOut[x]; colDirty[x] = 1; more = true; }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) { colBuf[y] = grid[y * W + x]; if (colBuf[y] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      if (++work > budget.work) return { status: 'stuck', work };
      budget.workUsed++;
      if (!lineSolveOne(colBuf, puz.cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) { grid[y * W + x] = colOut[y]; rowDirty[y] = 1; more = true; }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: 'solved', work };
}

function countUnknown(grid) {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

// ---------- DFS ----------
// Branch on the line with the fewest placements (>1). If that count is
// small, try each placement; otherwise branch on a single cell.
function solve(puz, nodeBudget) {
  const W = puz.width;
  const H = puz.height;
  const budget = { work: 100000000, workUsed: 0, trials: 0, nodes: 0, nodeLimit: nodeBudget };
  const maxK = Math.max(1, ...puz.rows.map((r) => r.length), ...puz.cols.map((c) => c.length));
  LINE_WS = makeLineWs(Math.max(W, H), maxK);
  const start = new Uint8Array(W * H);
  const lineBuf = new Int8Array(Math.max(W, H));

  const dfs = (grid, initRows = null, initCols = null) => {
    if (budget.nodes >= budget.nodeLimit) return null;
    budget.nodes++;
    const r = propagate(puz, grid, budget, initRows, initCols);
    if (r.status === 'solved') return grid;
    if (r.status === 'contradiction') return null;
    // choose the line with the fewest unknown cells (cheap scan); only
    // that line gets a placement count.
    let best = null; // {isRow, idx, count, line}
    let bestUnk = Infinity;
    const scan = (isRow, idx, get) => {
      let unk = 0;
      let first = -1;
      for (let i = 0; i < (isRow ? W : H); i++) {
        const v = get(i);
        if (v === UNKNOWN) { unk++; if (first < 0) first = i; }
      }
      if (unk > 0 && unk < bestUnk) { bestUnk = unk; best = { isRow, idx, first }; }
    };
    for (let y = 0; y < H; y++) scan(true, y, (x) => grid[y * W + x]);
    for (let x = 0; x < W; x++) scan(false, x, (y) => grid[y * W + x]);
    if (best) {
      const L = best.isRow ? W : H;
      const lineArr = new Int8Array(L);
      for (let i = 0; i < L; i++) lineArr[i] = best.isRow ? grid[best.idx * W + i] : grid[i * W + best.idx];
      const clue = best.isRow ? puz.rows[best.idx] : puz.cols[best.idx];
      best.count = countPlacements(lineArr, clue);
      best.line = lineArr;
    }
    if (!best) return null; // stuck with no branchable line (should not happen)
    if (best.count <= 40) {
      const clue = best.isRow ? puz.rows[best.idx] : puz.cols[best.idx];
      const placements = enumPlacements(best.line, clue, 40);
      const marg = lineMarginals(best.line, clue);
      const scoreOf = (starts) => {
        const vals = new Int8Array(best.line.length).fill(EMPTY);
        for (let j = 0; j < clue.length; j++) for (let c = starts[j]; c < starts[j] + clue[j]; c++) vals[c] = FILLED;
        let sc = 0;
        for (let c = 0; c < vals.length; c++) {
          const m = Math.min(0.99, Math.max(0.01, marg[c]));
          sc += vals[c] === FILLED ? Math.log(m) : Math.log(1 - m);
        }
        return sc;
      };
      placements.sort((a, b) => scoreOf(b) - scoreOf(a));
      for (const starts of placements) {
        const g = grid.slice();
        // apply placement to the line
        const L = best.line.length;
        const vals = new Int8Array(L).fill(EMPTY);
        for (let j = 0; j < clue.length; j++) {
          for (let c = starts[j]; c < starts[j] + clue[j]; c++) vals[c] = FILLED;
        }
        if (best.isRow) {
          for (let x = 0; x < W; x++) g[best.idx * W + x] = vals[x];
        } else {
          for (let y = 0; y < H; y++) g[y * W + best.idx] = vals[y];
        }
        const dr = new Uint8Array(H);
        const dc = new Uint8Array(W);
        if (best.isRow) { dr[best.idx] = 1; dc.fill(1); } else { dc[best.idx] = 1; dr.fill(1); }
        const sol = dfs(g, dr, dc);
        if (sol) return sol;
        if (budget.nodes >= budget.nodeLimit) return null;
      }
      return null;
    }
    // cell branch: unknown cell of the best line whose marginal is closest
    // to 0.5 (most informative split); try the more likely value first.
    const clue2 = best.isRow ? puz.rows[best.idx] : puz.cols[best.idx];
    const marg2 = lineMarginals(best.line, clue2);
    let cell = -1;
    let cellMarg = 0.5;
    let bestDist = Infinity;
    if (best.isRow) {
      for (let x = 0; x < W; x++) {
        if (grid[best.idx * W + x] !== UNKNOWN) continue;
        const d = Math.abs(marg2[x] - 0.5);
        if (d < bestDist) { bestDist = d; cell = best.idx * W + x; cellMarg = marg2[x]; }
      }
    } else {
      for (let y = 0; y < H; y++) {
        if (grid[y * W + best.idx] !== UNKNOWN) continue;
        const d = Math.abs(marg2[y] - 0.5);
        if (d < bestDist) { bestDist = d; cell = y * W + best.idx; cellMarg = marg2[y]; }
      }
    }
    if (cell < 0) return null;
    for (const v of cellMarg >= 0.5 ? [FILLED, EMPTY] : [EMPTY, FILLED]) {
      const g = grid.slice();
      g[cell] = v;
      const dr = new Uint8Array(H); dr[(cell / W) | 0] = 1;
      const dc = new Uint8Array(W); dc[cell % W] = 1;
      const sol = dfs(g, dr, dc);
      if (sol) return sol;
      if (budget.nodes >= budget.nodeLimit) return null;
    }
    return null;
  };

  // Root: propagate, then DFS.
  const g0 = start;
  const r0 = propagate(puz, g0, budget);
  if (r0.status === 'solved') return g0;
  if (r0.status === 'contradiction') return null;
  return dfs(g0);
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puz = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const cells = puz.width * puz.height;
  // Node budget scales with size. Large puzzles get a small budget on
  // purpose: they are line-ambiguous and burn nodes without solving, so
  // the total across the set stays well inside the 60s wall on practice
  // (measured ~22s, see README).
  const nodeBudget = cells <= 900 ? 4000 : cells <= 2500 ? 4000 : 1000;
  const sol = solve(puz, nodeBudget);
  const grid = sol ?? new Uint8Array(cells);
  const out = [];
  for (let y = 0; y < puz.height; y++) {
    let row = '';
    for (let x = 0; x < puz.width; x++) row += grid[y * puz.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out.join('\n') + '\n');
}
