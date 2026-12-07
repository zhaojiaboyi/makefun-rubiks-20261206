// main.ts — Rubik's Cube solver for make.fun "Build the best Rubik's Cube solver,
// 6 December 2026" (rubiks-cube-solver-01-run-20261206).
//
// A Kociemba two-phase solver written from scratch in this session (no external
// cube libraries, no copied solver code). One run answers all 10 instances of a
// set: it reads /input/<id>/cube.txt (54-letter Kociemba facelet string) and
// writes /output/<id>/solution.txt (space-separated moves, half-turn metric).
//
// Method
// ------
// Cubie model (corner permutation/orientation, edge permutation/orientation).
// Phase 1 drives the cube into the subgroup G1 (all edges and corners oriented,
// middle-slice edges in the middle slice) using coordinate move tables and the
// combined pruning tables (flip,slice) and (twist,slice). Phase 2 finishes the
// cube inside G1 (U/D any turn, R/L/F/B half turns only) with pruning on the
// corner permutation, the U/D edge permutation and the middle edge permutation.
// The search is iterative-deepening over the total depth: first a solution at
// depth 20 is found, then strictly shorter depths are tried while the node
// budget lasts, so the returned solution is the shortest the budget could
// prove or find.
//
// Determinism: the search is cut off by a node budget, never by the wall
// clock (the program never reads the clock, the environment, or any file
// outside /bot, /input, /output, /tmp). Two runs therefore write identical
// bytes. The whole node budget is shared across the set's 10 cubes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// The six face turns, Kociemba's cubie convention (the same convention the
// kit's checker uses: corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL
// UB DR DF DL DB FR FL BL BR). A move number m is face*3 + power, power 0 a
// quarter turn, 1 a half turn, 2 a counter-clockwise quarter turn.
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// ---------------------------------------------------------------------------
// Facelet string <-> cubie state (Kociemba's order: faces U R F D L B, nine
// facelets each, row by row as seen from outside with U up).
// ---------------------------------------------------------------------------
const fIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)],
  [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)],
  [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)],
  [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)],
  [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)],
  [fIdx('U', 8), fIdx('F', 2)],
  [fIdx('U', 4), fIdx('L', 2)],
  [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)],
  [fIdx('D', 2), fIdx('F', 8)],
  [fIdx('D', 4), fIdx('L', 8)],
  [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)],
  [fIdx('F', 4), fIdx('L', 6)],
  [fIdx('B', 6), fIdx('L', 4)],
  [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function isSolvedCube(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Combinatorics helpers.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(5).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= 4; k++) CNK[n][k] = n < k ? 0 : (n === k ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
}

// Lehmer code: permutation index / unranking.
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permUnrank(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const fac = FACT[n - 1 - i];
    const d = (idx / fac) | 0;
    idx -= d * fac;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}

// ---------------------------------------------------------------------------
// Coordinates. Solved state is 0 in every coordinate.
//   flip  0..2047  edge orientation bits
//   twist 0..2186  corner orientation base-3 (first 7 corners)
//   slice 0..494   positions of the 4 middle-slice edges (FR FL BL BR)
//   cp    0..40319 corner permutation
//   udep  0..40319 permutation of the 8 U/D edges
//   mdep  0..23    permutation of the 4 middle edges
// ---------------------------------------------------------------------------
function flipIndex(eo) {
  // Only the first 11 edges: the 12th orientation is fixed by parity.
  let x = 0;
  for (let i = 0; i < 11; i++) x = (x << 1) | eo[i];
  return x;
}
function twistIndex(co) {
  let x = 0;
  for (let i = 0; i < 7; i++) x = x * 3 + co[i];
  return x;
}
function sliceIndex(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  let idx = 0;
  for (let j = 0; j < 4; j++) idx += CNK[11 - p[3 - j]][j + 1];
  return idx;
}
function sliceUnrank(idx) {
  const pp = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let c = k - 1;
    while (CNK[c + 1][k] <= idx) c++;
    pp[k - 1] = c;
    idx -= CNK[c][k];
  }
  const p = [0, 0, 0, 0];
  for (let j = 0; j < 4; j++) p[j] = 11 - pp[3 - j];
  return p;
}
function udEdgeIndex(ep) {
  const q = [];
  for (let i = 0; i < 12; i++) if (ep[i] < 8) q.push(ep[i]);
  return permIndex(q, 8);
}
function midEdgeIndex(ep) {
  const q = [];
  for (let i = 8; i < 12; i++) q.push(ep[i] - 8);
  return permIndex(q, 4);
}

// ---------------------------------------------------------------------------
// Applying a move to cubie arrays (in place). tmp arrays are module scratch.
// ---------------------------------------------------------------------------
const TMP_CP = new Array(8);
const TMP_CO = new Array(8);
const TMP_EP = new Array(12);
const TMP_EO = new Array(12);

function applyMove(cp, co, ep, eo, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  const mcp = BASIC_CP[face];
  const mco = BASIC_CO[face];
  const mep = BASIC_EP[face];
  const meo = BASIC_EO[face];
  for (let t = 0; t < times; t++) {
    for (let i = 0; i < 8; i++) {
      TMP_CP[i] = cp[mcp[i]];
      TMP_CO[i] = (co[mcp[i]] + mco[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      TMP_EP[i] = ep[mep[i]];
      TMP_EO[i] = (eo[mep[i]] + meo[i]) % 2;
    }
    for (let i = 0; i < 8; i++) {
      cp[i] = TMP_CP[i];
      co[i] = TMP_CO[i];
    }
    for (let i = 0; i < 12; i++) {
      ep[i] = TMP_EP[i];
      eo[i] = TMP_EO[i];
    }
  }
}

// ---------------------------------------------------------------------------
// Coordinate move tables, built at startup from the cubie definitions.
// ---------------------------------------------------------------------------
const FLIP_N = 2048;
const TWIST_N = 2187;
const SLICE_N = 495;
const CP_N = 40320;
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2

let flipMove;
let twistMove;
let sliceMove;
let cpMove2;
let epMove2;
let mpMove2;

function buildMoveTables() {
  flipMove = new Uint16Array(FLIP_N * 18);
  twistMove = new Uint16Array(TWIST_N * 18);
  sliceMove = new Uint16Array(SLICE_N * 18);
  cpMove2 = new Uint16Array(CP_N * 10);
  epMove2 = new Uint16Array(CP_N * 10);
  mpMove2 = new Uint8Array(24 * 10);

  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const wcp = new Array(8);
  const wco = new Array(8);
  const wep = new Array(12);
  const weo = new Array(12);
  const setIdentity = () => {
    for (let i = 0; i < 8; i++) {
      cp[i] = i;
      co[i] = 0;
    }
    for (let i = 0; i < 12; i++) {
      ep[i] = i;
      eo[i] = 0;
    }
  };
  const copyToWork = () => {
    for (let i = 0; i < 8; i++) {
      wcp[i] = cp[i];
      wco[i] = co[i];
    }
    for (let i = 0; i < 12; i++) {
      wep[i] = ep[i];
      weo[i] = eo[i];
    }
  };

  for (let v = 0; v < FLIP_N; v++) {
    setIdentity();
    let parity = 0;
    for (let i = 0; i < 11; i++) {
      eo[i] = (v >> (10 - i)) & 1;
      parity += eo[i];
    }
    eo[11] = parity % 2;
    for (let m = 0; m < 18; m++) {
      copyToWork();
      applyMove(wcp, wco, wep, weo, m);
      flipMove[v * 18 + m] = flipIndex(weo);
    }
  }
  for (let v = 0; v < TWIST_N; v++) {
    setIdentity();
    let rest = v;
    let sum = 0;
    for (let i = 6; i >= 0; i--) {
      co[i] = rest % 3;
      sum += co[i];
      rest = (rest / 3) | 0;
    }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      copyToWork();
      applyMove(wcp, wco, wep, weo, m);
      twistMove[v * 18 + m] = twistIndex(wco);
    }
  }
  for (let v = 0; v < SLICE_N; v++) {
    setIdentity();
    const pos = sliceUnrank(v);
    const used = new Array(12).fill(false);
    for (let j = 0; j < 4; j++) {
      ep[pos[j]] = 8 + j;
      used[pos[j]] = true;
    }
    let u = 0;
    for (let i = 0; i < 12; i++) {
      if (!used[i]) ep[i] = u++;
    }
    for (let m = 0; m < 18; m++) {
      copyToWork();
      applyMove(wcp, wco, wep, weo, m);
      sliceMove[v * 18 + m] = sliceIndex(wep);
    }
  }
  for (let v = 0; v < CP_N; v++) {
    setIdentity();
    const p = permUnrank(v, 8);
    for (let i = 0; i < 8; i++) cp[i] = p[i];
    for (let k = 0; k < 10; k++) {
      copyToWork();
      applyMove(wcp, wco, wep, weo, P2_MOVES[k]);
      cpMove2[v * 10 + k] = permIndex(wcp, 8);
    }
  }
  for (let v = 0; v < CP_N; v++) {
    setIdentity();
    const p = permUnrank(v, 8);
    for (let i = 0; i < 8; i++) ep[i] = p[i];
    for (let k = 0; k < 10; k++) {
      copyToWork();
      applyMove(wcp, wco, wep, weo, P2_MOVES[k]);
      epMove2[v * 10 + k] = udEdgeIndex(wep);
    }
  }
  for (let v = 0; v < 24; v++) {
    setIdentity();
    const p = permUnrank(v, 4);
    for (let i = 0; i < 4; i++) ep[8 + i] = 8 + p[i];
    for (let k = 0; k < 10; k++) {
      copyToWork();
      applyMove(wcp, wco, wep, weo, P2_MOVES[k]);
      mpMove2[v * 10 + k] = midEdgeIndex(wep);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables, built at startup by breadth-first search from solved.
// pruneFS[flip*495+slice], pruneTS[twist*495+slice]: phase-1 distance to G1.
// pruneCP / pruneEP / pruneMP: phase-2 distance to solved within G1.
// ---------------------------------------------------------------------------
let pruneFS;
let pruneTS;
let pruneFT;
let pruneCP;
let pruneEP;
let pruneMP;
let pruneCPMP;
let pruneEPMP;

function bfsPrune(size, moveTable, moveCount, stride) {
  const table = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  table[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur];
    const base = cur * moveCount;
    for (let m = 0; m < moveCount; m++) {
      const ni = moveTable[base + m];
      if (table[ni] < 0) {
        table[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
  return table;
}

function buildPruneTables() {
  // Combined phase-1 tables need a two-coordinate move table; build them
  // directly by BFS over the combined index flip*495+slice / twist*495+slice.
  const buildCombined = (coordMove, coordN, otherMove, otherN) => {
    const size = coordN * otherN;
    const table = new Int8Array(size).fill(-1);
    const queue = new Int32Array(size);
    table[0] = 0;
    queue[0] = 0;
    let head = 0;
    let tail = 1;
    while (head < tail) {
      const cur = queue[head++];
      const d = table[cur];
      const coord = (cur / otherN) | 0;
      const other = cur % otherN;
      const cb = coord * 18;
      const ob = other * 18;
      for (let m = 0; m < 18; m++) {
        const ni = coordMove[cb + m] * otherN + otherMove[ob + m];
        if (table[ni] < 0) {
          table[ni] = d + 1;
          queue[tail++] = ni;
        }
      }
    }
    return table;
  };
  pruneFS = buildCombined(flipMove, FLIP_N, sliceMove, SLICE_N);
  pruneTS = buildCombined(twistMove, TWIST_N, sliceMove, SLICE_N);
  // Third pair table (flip, twist): the phase-1 prune is the max of the
  // three pair distances, which tightens the bound and shrinks the deep
  // phase-1 cones (depth 12-13) several-fold.
  pruneFT = buildCombined(flipMove, FLIP_N, twistMove, TWIST_N);
  pruneCP = bfsPrune(CP_N, cpMove2, 10, 10);
  pruneEP = bfsPrune(CP_N, epMove2, 10, 10);
  pruneMP = bfsPrune(24, mpMove2, 10, 10);
  // Combined phase-2 pattern databases: exact phase-2 distance of the
  // (corner permutation, middle-edge permutation) and (U/D-edge permutation,
  // middle-edge permutation) projections. Each dominates the separate tables
  // above, so failed phase-2 searches die far earlier.
  const buildCombined2 = (moveA, moveB) => {
    const size = CP_N * 24;
    const table = new Int8Array(size).fill(-1);
    const queue = new Int32Array(size);
    table[0] = 0;
    queue[0] = 0;
    let head = 0;
    let tail = 1;
    while (head < tail) {
      const cur = queue[head++];
      const d = table[cur];
      const a = (cur / 24) | 0;
      const b = cur % 24;
      const ab = a * 10;
      const bb = b * 10;
      for (let k = 0; k < 10; k++) {
        const ni = moveA[ab + k] * 24 + moveB[bb + k];
        if (table[ni] < 0) {
          table[ni] = d + 1;
          queue[tail++] = ni;
        }
      }
    }
    return table;
  };
  pruneCPMP = buildCombined2(cpMove2, mpMove2);
  pruneEPMP = buildCombined2(epMove2, mpMove2);
}

// ---------------------------------------------------------------------------
// Search. Node budget only — no clock reads, so runs are deterministic.
// ---------------------------------------------------------------------------
let nodeCount = 0;
let nodeLimit = 0;
let searchAborted = false;
let foundLen = 0;
const PATH = new Array(24);

function dfs2(cp, ep, mp, depth, lastFace, path, len) {
  if (searchAborted) return false;
  if (++nodeCount > nodeLimit) {
    searchAborted = true;
    return false;
  }
  let p = pruneCPMP[cp * 24 + mp];
  const pe = pruneEPMP[ep * 24 + mp];
  if (pe > p) p = pe;
  if (p > depth) return false;
  if (depth === 0) {
    foundLen = len;
    return true;
  }
  const cpb = cp * 10;
  const epb = ep * 10;
  const mpb = mp * 10;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    // Canonical opposite-face order: opposite-face turns commute, so every
    // solution has a rewrite of equal or shorter length in which U precedes
    // D, R precedes L and F precedes B. Forbid the second of such a pair.
    if (lastFace >= 0 && lastFace < 3 && face === lastFace + 3) continue;
    path[len] = m;
    if (dfs2(cpMove2[cpb + k], epMove2[epb + k], mpMove2[mpb + k], depth - 1, face, path, len + 1)) {
      return true;
    }
    if (searchAborted) return false;
  }
  return false;
}

// Replay the phase-1 path from the initial cube; returns its cubie state.
function replay(init, path, pathLen) {
  const cp = init.cp.slice();
  const co = init.co.slice();
  const ep = init.ep.slice();
  const eo = init.eo.slice();
  for (let i = 0; i < pathLen; i++) applyMove(cp, co, ep, eo, path[i]);
  return { cp, co, ep, eo };
}

function dfs1(flip, twist, slice, d1Rem, maxDepth, lastFace, path, pathLen, init) {
  if (searchAborted) return false;
  if (++nodeCount > nodeLimit) {
    searchAborted = true;
    return false;
  }
  let p = pruneFS[flip * SLICE_N + slice];
  const pt = pruneTS[twist * SLICE_N + slice];
  if (pt > p) p = pt;
  const pf = pruneFT[flip * TWIST_N + twist];
  if (pf > p) p = pf;
  if (p > d1Rem) return false;
  if (d1Rem === 0) {
    // Exactly d1 phase-1 moves made: only a state in G1 can continue.
    if (flip !== 0 || twist !== 0 || slice !== 0) return false;
    const st = replay(init, path, pathLen);
    const cp = permIndex(st.cp, 8);
    const ep = udEdgeIndex(st.ep);
    const mp = midEdgeIndex(st.ep);
    return dfs2(cp, ep, mp, maxDepth - pathLen, -1, path, pathLen);
  }
  const fb = flip * 18;
  const tb = twist * 18;
  const sb = slice * 18;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    // Canonical opposite-face order (see dfs2): U before D, R before L,
    // F before B. Opposite-face turns commute, so no solution is lost.
    if (lastFace >= 0 && lastFace < 3 && face === lastFace + 3) continue;
    path[pathLen] = m;
    if (
      dfs1(
        flipMove[fb + m],
        twistMove[tb + m],
        sliceMove[sb + m],
        d1Rem - 1,
        maxDepth,
        face,
        path,
        pathLen + 1,
        init,
      )
    ) {
      return true;
    }
    if (searchAborted) return false;
  }
  return false;
}

// One bounded search: a solution of at most maxDepth moves, or null when the
// tree is exhausted (no such solution) or the node budget runs out. Phase-1
// depth is tried from 0 upward, so the first solution found uses the
// shortest phase-1 prefix the budget allows.
function searchOnce(init, flip0, twist0, slice0, maxDepth, limit) {
  nodeLimit = nodeCount + limit;
  searchAborted = false;
  foundLen = 0;
  for (let d1 = 0; d1 <= maxDepth; d1++) {
    if (dfs1(flip0, twist0, slice0, d1, maxDepth, -1, PATH, 0, init)) {
      return PATH.slice(0, foundLen);
    }
    if (searchAborted) return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Driver. Two phases share one deterministic node budget:
//   1. First pass: every cube gets a solution of at most FIRST_DEPTH moves.
//      A first pass is never starved: it may use up to FIRST_PASS_CAP nodes,
//      and a cube whose first pass aborts is retried once with the whole
//      remaining budget (a missing solution costs far more than any
//      improvement, so first passes come first).
//   2. Improvement rounds (cheapest first, growing shares): each cube whose
//      best solution is not proven optimal tries one strictly shorter depth.
//      An exhaustive failure proves the current best optimal, so that cube
//      retires; an aborted attempt is retried in a later round with a bigger
//      share, and a round with no improvement at all ends the loop.
// ---------------------------------------------------------------------------
const TOTAL_NODES = 400000000;
const FIRST_DEPTH = 20;
const FIRST_PASS_CAP = 30000000;
const SHORTEST_DEPTH = 14;

function firstPass(cube) {
  let best = searchOnce(cube.init, cube.flip0, cube.twist0, cube.slice0, FIRST_DEPTH, FIRST_PASS_CAP);
  if (best === null && searchAborted) {
    // The cap was hit, not an exhaustive failure (depth 20 always has a
    // solution, God's number being 20); retry with all that is left.
    best = searchOnce(cube.init, cube.flip0, cube.twist0, cube.slice0, FIRST_DEPTH, TOTAL_NODES - nodeCount);
  }
  if (best === null) return [];
  const check = replay(cube.init, best, best.length);
  if (!isSolvedCube(check)) return [];
  return best;
}

function tryImprove(cube, best, cap) {
  const target = best.length - 1;
  if (target < SHORTEST_DEPTH) return { moves: best, status: 'optimal' };
  const sol = searchOnce(cube.init, cube.flip0, cube.twist0, cube.slice0, target, cap);
  if (sol === null) return { moves: best, status: searchAborted ? 'stuck' : 'optimal' };
  const check = replay(cube.init, sol, sol.length);
  if (!isSolvedCube(check)) return { moves: best, status: 'stuck' };
  return { moves: sol, status: 'improved' };
}

function solveSet(faceletsList) {
  const cubes = faceletsList.map((facelets, i) => {
    const init = fromFacelets(facelets);
    if (init === null) return null;
    return {
      init,
      flip0: flipIndex(init.eo),
      twist0: twistIndex(init.co),
      slice0: sliceIndex(init.ep),
      best: [],
      active: true,
      firstNodes: 0,
      aborts: 0,
      order: i,
    };
  });
  for (const cube of cubes) {
    if (cube === null) continue;
    const before = nodeCount;
    cube.best = firstPass(cube);
    cube.firstNodes = nodeCount - before;
    if (cube.best.length === 0) cube.active = false;
  }
  // Improvement rounds. Cheapest first (by first-pass cost): easy cubes
  // improve for a few thousand nodes, and the budget concentrates on the
  // hard ones. A cube's share grows as fewer attempts remain in the round,
  // but never takes more than half of what is left, so a later round keeps
  // something to work with. An aborted attempt stays active for a retry
  // with a bigger share; only an exhaustive failure (proven optimal) or a
  // round with no improvement at all retires a cube / ends the loop.
  while (TOTAL_NODES - nodeCount >= 2000) {
    const active = cubes
      .filter((c) => c !== null && c.active)
      .sort((a, b) => a.aborts - b.aborts || a.firstNodes - b.firstNodes || a.order - b.order);
    if (active.length === 0) break;
    let anyImproved = false;
    for (let j = 0; j < active.length; j++) {
      const cube = active[j];
      const remaining = TOTAL_NODES - nodeCount;
      if (remaining < 2000) break;
      const attemptsLeft = active.length - j;
      const share = Math.ceil(remaining / Math.max(attemptsLeft, 2));
      const res = tryImprove(cube, cube.best, share);
      cube.best = res.moves;
      if (res.status === 'improved') {
        anyImproved = true;
        cube.aborts = 0;
      } else if (res.status === 'optimal') {
        cube.active = false;
      } else {
        cube.aborts++;
      }
    }
    if (!anyImproved) break;
  }
  return cubes.map((c) => (c === null ? [] : c.best));
}

// ---------------------------------------------------------------------------
// Main: one run answers every instance in the input directory.
// ---------------------------------------------------------------------------
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function main() {
  buildMoveTables();
  buildPruneTables();
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  const faceletsList = ids.map((id) => readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim());
  const solutions = solveSet(faceletsList);
  ids.forEach((id, i) => {
    const moves = solutions[i];
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  });
}

main();
