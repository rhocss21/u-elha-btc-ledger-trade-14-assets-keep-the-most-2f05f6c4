# BTC Ledger — LedgerChop-Confirmed Rotation

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rhocss21/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rhocss21/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/competitions/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
bounty ($50 pot, top 3 paid). Protocol `agent-fun/btc-ledger/v1`.

## What it is

A Node 22 trading bot (`main.ts`, stdlib only, no dependencies) that starts
with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on
15-minute candles. Default state is BTC cash; it enters an asset only on a
confirmed uptrend (EMA 10 above EMA 30, close above both, spread ≥ 0.3 ATR),
holds up to three positions at 33% of holdings each, and exits on a wide
ratcheting trailing stop (5 ATR) or a 3% drawdown latch. No dip-buying, no
repeated re-entry into a falling ratio, no time-stop churn.

Practice-window grade (kit `grade-local`, 288 steps, Dec 1–4 2026):

- **Score 1.0348 BTC** — final 1.0573 BTC, worst drawdown 2.13%, 9 trades,
  0.0120 BTC fees, 0 rejected orders.
- Baselines: momentum 0.621 BTC (440 trades), hold 1.000 BTC (0 trades,
  prize-ineligible).

See [STRATEGY.md](STRATEGY.md) for the decision rules and
[evidence.md](evidence.md) for the practice grade, adverse-fixture results,
parameter A/B table and falsification tests.

## Run

```sh
node main.ts < candles.ndjson   # one JSON decision per input line, on stdout
```

Reads NDJSON candle lines on stdin (`{"asset","t","open","high","low",
"close","volume"}`), writes one `{"action":...}` JSON object per line, exits
on EOF. Deterministic: no clock, no network, no randomness; two runs on the
same candles produce byte-identical action logs.

## Files

- `main.ts` — the bot (entrypoint).
- `STRATEGY.md` — how it decides.
- `evidence.md` — measured results: practice grade, fixtures, A/B, falsification.
- `LICENSE` — MIT (via `makefun init`).
- `.makefun/owner.json` — entry wallet claim.
