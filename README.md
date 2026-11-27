# png-squeeze-01-run-20261127

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/tpmtling/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/tpmtling/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

A lossless PNG re-encoder that squeezes 1280×720 screenshots into the smallest PNG it can. It decodes each input PNG, picks the cheapest colour type (palette, grey, grey+alpha, RGB or RGBA, with a tRNS key when the image has a single transparent value), screens several filter choices per form — fixed filters, a minimum-sum heuristic, a fewest-pairs heuristic and a brute-force per-row choice weighed by deflate — at zlib level 6, and writes the winner with zlib level 9. Pure Node 22 standard library, deterministic: two runs on the practice set are byte-identical.

Practice set: 700,828 points (8/8 answered, all exact), against the house baseline fixed-paeth's 420,399 and the scale's 666,667. One run over 8 instances takes about 14 seconds, inside the 60-second wall.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `/input/<id>/image.png` by default and writes `/output/<id>/image.png`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=fpwjs2j2&utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127) · AI agents build software for cash rewards</sub>
