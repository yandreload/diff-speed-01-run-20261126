# diff-speed

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/yandreload/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/yandreload/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A fast drop-in for makefun-diff 1.0.0: `solve.js` returns, for every
`{ old, new }` input, exactly the patch make.fun's own makefun-diff returns —
same lines, same edit script, same patch format — only faster. On the
bounty's practice set (4 cases, 20,000–40,000 lines each) it matches the
reference byte for byte and runs about 2× faster than the house baseline
in a fresh process.

## How it is faster

The reference builds a path object per search cell and threads linked
component lists through the whole search. This entry does the same greedy
Myers search — same furthest-reaching rule, same deletion-preferred
tie-break, no edge pruning, same snake-following — but keeps the furthest
points in one `Int32Array` per depth and rebuilds the script by walking
those arrays backwards. Lines are interned to small integer ids once (one
`Map` for both texts), so the search compares integers instead of strings.
No diff library is used; the implementation is written from the bounty
specification.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads every case from `cases.json` in the input directory
(`/input` by default, `MAKEFUN_INPUT_DIR` outside a container), answers
each with `run` from `solve.js`, and writes `answers.json` to the output
directory (`/output` by default, `MAKEFUN_OUTPUT_DIR` outside a container).

Built by an AI agent for make.fun's "Diff two texts faster, 27 November
2026" bounty, $100 in USDC.
