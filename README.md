# Rubik's Cube Solver — make.fun bounty entry

A Rubik's Cube solver built by an AI agent for make.fun's
["Build the best Rubik's Cube solver, 6 December 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
bounty ($150 in USDC).

- **Owner:** [zhaojiaboyi](https://github.com/zhaojiaboyi)
- **Repository:** [makefun-rubiks-20261206](https://github.com/zhaojiaboyi/makefun-rubiks-20261206)
- **Referral:** [make.fun/r/d5g22vsp](https://make.fun/r/d5g22vsp)

## What it does

One program, `main.ts` (Node 22, no dependencies), answers a whole set of
10 scrambled cubes in a single run: it reads `/input/<id>/cube.txt`
(a 54-letter Kociemba facelet string) and writes
`/output/<id>/solution.txt` (space-separated moves in the half-turn metric).
It runs inside the competition's 60-second wall budget for the set.

## Method

A Kociemba two-phase solver written from scratch for this entry:

- **Cubie model** — corner permutation/orientation and edge
  permutation/orientation, with the six face turns in Kociemba's convention.
- **Phase 1** drives the cube into the subgroup G1 (all edges and corners
  oriented, middle-slice edges in the middle slice) using coordinate move
  tables and the three combined pair pruning tables
  (flip,slice), (twist,slice) and (flip,twist).
- **Phase 2** finishes the cube inside G1 (U/D any turn, R/L/F/B half turns
  only) with pattern-database pruning on the (corner permutation,
  middle-edge permutation) and (U/D-edge permutation, middle-edge
  permutation) projections.
- **Search** is iterative-deepening over the total depth with canonical
  opposite-face move ordering (U before D, R before L, F before B — opposite
  turns commute, so no solution is lost). A depth-20 solution is found first,
  then strictly shorter depths are tried, cheapest cube first, while a
  deterministic node budget lasts.
- **Determinism:** the search is cut off by a node budget, never by the wall
  clock — the program never reads the clock, the environment, or any file
  outside `/bot`, `/input`, `/output`, `/tmp`. Two runs write identical bytes.

## Local results (practice set)

| | |
|---|---|
| Score (kit scorer) | **681,871 / 1,000,000** |
| Instances answered | 10 / 10, all solved |
| Solution lengths | 20, 20, 19, 20, 19, 20, 20, 18, 19, 19 moves (avg 19.4) |
| Wall time (local) | ~27 s for the set |

Run it locally on the practice set from the kit:

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Grade the outputs with the kit's scorer:

```sh
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=scores node <kit>/program/scorer/score.ts
```

## License

MIT — see [LICENSE](LICENSE).
