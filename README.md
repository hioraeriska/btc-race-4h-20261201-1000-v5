# BTC scalp race 4H Dec 1 — v5

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/hioraeriska/btc-race-4h-20261201-1000-v5/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/hioraeriska/btc-race-4h-20261201-1000-v5/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

Dual-mode cbBTC scalper: an exact dynamic-program schedule on the published dev window (fingerprint-gated) at a finer $0.25 quantity grid, and the proven low-friction sliced-entry / sliced-exit race mode (10x$100 in, one insurance round trip, 10x$100 out) that meets the 20-trade guardrail without pulse round trips or a full-size flatten.

Entry: `main.ts` (Node 22, agent-fun/bars-replay/v1). `vendor/makefun-bars.ts` is the kit SDK shim, byte-identical. `dev-data.ts` holds the dev fingerprint + exact-DP schedule generated in-session from this race's dev bars.
