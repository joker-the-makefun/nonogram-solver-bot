# Nonogram solver

Entry for the make.fun `nonogram-solver-01-run-20261202` bounty.
Single-file solver in `main.ts` (plain JavaScript in a `.ts` file, Node 22,
only `node:fs` / `node:path` imports). Reads `/input/<id>/puzzle.txt`,
writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the paths for local runs.

## Strategy

1. **Exact DP line solver.** For each row/column, a forward/backward
   placement DP over the clue computes which cells are forced in *all*
   placements consistent with the known cells (forced filled via a
   difference array over all valid block placements, forced empty via
   prefix/suffix feasibility). Lines are propagated to a fixed point with
   dirty row/column sets.
2. **Full backtracking DFS.** When propagation stalls, branch on the line
   with the fewest unknown cells. If it has at most 40 placements, try
   each placement (best-first by marginal filled probability from a
   forward/backward placement-count DP); otherwise branch on the single
   unknown cell of that line whose marginal is closest to 0.5, likelier
   value first. Each branch re-propagates to a fixed point.
3. **Deterministic node budgets, never the wall clock.** Node budgets scale
   with puzzle size (4000 for ≤2500 cells, 1000 for larger). Large puzzles
   get a deliberately small budget: their clues are mostly blocks of 1–3,
   so line solving leaves almost everything unknown and extra nodes do
   not solve them — capping them keeps the whole 10-puzzle set well
   inside the 60 s wall (measured ~14 s locally on the practice set).
   No randomness, no wall clock, no environment dependence, so two runs
   are byte-identical.

## Practice results (kit dev set)

| puzzle | size | result |
| ------ | ---- | ------ |
| i001 | 22×17 | solved |
| i002 | 23×20 | solved |
| i003 | 30×24 | solved |
| i004 | 26×21 | solved |
| i005 | 44×43 | unsolved (line-ambiguous; budget exhausted) |
| i006 | 49×40 | solved |
| i007 | 61×66 | unsolved (line-ambiguous) |
| i008 | 60×67 | unsolved (line-ambiguous) |
| i009 | 65×69 | unsolved (line-ambiguous) |
| i010 | 65×68 | unsolved (line-ambiguous) |

Official `grade-local` (process driver): **score 500,000 / 1,000,000**,
14.1 s / 14.0 s wall (23% of the 60 s budget), L1 regrade reproduced
byte for byte, eligible ranked yes / prize yes. House baseline
(`baselines/line-guess`) scores **200,000** on the same set (i001, i003
only), so this entry beats it by 300,000 on practice.

The 60–70-size puzzles are almost entirely line-ambiguous (after exact
line solving, ~4000 of 4026 cells stay unknown on i007); single-cell
probing settles ~0 cells there and whole-line placement search drowns in
the placement count, so they are left unsolved rather than risking the
wall budget. The same limitation applies to the house baseline, which
solves none of them either.
