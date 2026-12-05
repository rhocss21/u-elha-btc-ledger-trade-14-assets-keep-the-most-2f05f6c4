# Evidence — LedgerChop-Confirmed Rotation (u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

## Shipped version

- Entrypoint: `main.ts` (332 lines, sha256
  `640d1aeab4fbcb67568916ed1492dfcb04e62b5b9f8a801aeea91ab2a234358c`),
  Node 22 erasable TypeScript, stdlib only, BigInt exact ledger math.
- Design: default BTC cash; enter ETH/SOL/RAY only on confirmed uptrend
  (EMA 10 > EMA 30, close above both for 3 bars, spread ≥ 0.3 ATR,
  ATR ≥ 0.2% of close); up to 3 positions at 33% of holdings each; exit on a
  ratcheting trailing stop (5 ATR, 4 after 8 bars) or a 3% drawdown latch
  (24-bar cooldown, peak re-based on latch); loss cooldowns (12 bars per
  asset, 24 bars global after 2 consecutive losses); no time stop, no
  trend-break exit (both A/B'd out); no entries after bar 276.
- Full rules: see `STRATEGY.md`.

## Practice grade (kit grade-local, --driver process, 288 steps Dec 1–4 2026)

Run twice; both runs byte-identical:

| | Run 1 | Run 2 |
|---|---|---|
| score_pbtc | 1,034,844,156,872 (1.0348 BTC) | 1,034,844,156,872 |
| final_pbtc | 1,057,315,400,358 (1.0573 BTC) | same |
| drawdown_ppm | 21,253 (2.13%) | same |
| trades / rejected | 9 / 0 | 9 / 0 |
| fees_pbtc | 12,030,478,083 (0.0120 BTC) | same |
| action_log_sha256 | 27278bb847b3314cfaca62aa303fba6430714378319e0e6e895eafd823f48d27 | identical |
| result_sha256 | b864028bec0d957060f584ba124af37d0d736a927fa902d0d7a4e4cb068e214b | identical |

Baselines (coordinator-measured): momentum 620,892,344,722 pBTC
(0.621 BTC, 440 trades, 0.232 BTC fees, 21.20% DD); hold 1,000,000,000,000
pBTC (1.000 BTC, 0 trades — prize-ineligible). **This entry beats both:
+66.7% over momentum, +3.48% over hold, with DD 2.13% (< 5% gate).**
Grade-local wall time ~2.6 s per run (limit 300 s). My independent Python
replay harness (exact port of the kit's `LedgerEngine`, in
`/tmp/btc-ledger-fixtures/harness.py`) reproduces the grade-local numbers to
the pBTC before every grade-local run.

Practice trades (9 fills): RAY 47→89 (−0.46%), SOL 79→190 (−0.74%),
RAY 118→143 (−0.09%), then three positions held to the end — ETH 134→end
(+8.7%), RAY 232→end (+6.7%), SOL 234→end (+6.0%) — plus their closing
liquidations. The three closed round trips all lost a little; the gain is
entirely the hold-to-end of confirmed trends (see falsification below).

## Adverse fixtures (synthetic candles, exact-rules harness)

Feeds synthetic 288-step windows to the bot and scores with the kit's exact
ledger rules. All three assets follow the same synthetic ratio path per
fixture (worst case: fully correlated).

| Fixture | Path | Score (BTC) | Final (BTC) | DD | Trades |
|---|---|---|---|---|---|
| flat | constant ratios | 1.0000 | 1.0000 | 0.00% | 0 |
| down25 | linear −25% | 1.0000 | 1.0000 | 0.00% | 0 |
| whipsaw | alternating ±2%/bar | 1.0000 | 1.0000 | 0.00% | 0 |
| uptrend | linear +10% | 1.0769 | 1.0801 | 0.30% | 3 |
| breakout_fail | +8% rally, then −15% slide | 1.0149 | 1.0316 | 1.62% | 6 |
| crash20 | flat, −20% in 20 bars, flat | 1.0000 | 1.0000 | 0.00% | 0 |
| rally_trap | −10%, +6% bounce, −10% (dip-buy trap) | 1.0044 | 1.0206 | 1.59% | 6 |
| crash_held | +15% rally, −20% crash in 20 bars, flat | 1.0459 | 1.0769 | 2.87% | 6 |
| chop_up | +6% drift, ±1.5% noise | 1.0290 | 1.0582 | 2.76% | 3 |

Read: the bot never trades a flat, falling or whipsaw market (0 trades, no
fee bleed); it never buys the dip (down25 / rally_trap: entries only after a
confirmed bounce, exits on the stop, at most 6 trades, no repeated re-entry
after losses); when it is holding through a crash it exits with DD capped at
2.87% (latch 3% + fill slippage) and still finishes above 1.04. No fixture
scores below 1.0000.

## Parameter A/B (practice score / DD / trades; fixtures in the table above)

Parameters are round numbers; the grid below is a robustness check, not a
peak hunt — the shipped variant wins on practice AND on the fixture mean.

| Variant | Practice score | Final | DD | Trades | Fixture mean* |
|---|---|---|---|---|---|
| V1 single-asset, k=1.5 stop, trend-break exit | 0.8965 | 0.9487 | 5.50% | 14 | — |
| V2 wide stop k=3, spread 0.3 | 0.9038 | 0.9529 | 5.14% | 10 | — |
| V9 high-stop k=4 (latch bug still present) | 0.9089 | 0.9616 | 5.49% | 6 | — |
| V11 latch fixed, single 99%, k=4 | 0.9531 | 1.0078 | 5.43% | 9 | — |
| V15 multi 3×33%, k=4, time stop 24/12 | 0.9470 | 0.9894 | 4.29% | 14 | — |
| V17 multi 2×50%, k=4 | 0.9825 | 1.0105 | 2.78% | 10 | — |
| V18 multi 3×33%, latch 3%, time stop 24/12 | 0.9909 | 1.0226 | 3.10% | 15 | — |
| V20 multi 3×33%, latch 3%, NO time stop, EMA 12/36, k=4 | 1.0280 | 1.0497 | 2.07% | 9 | 1.0315 |
| V27 EMA 10/30, k=4 | 1.0219 | 1.0484 | 2.53% | 11 | 1.0342 |
| V34 **SHIPPED: EMA 10/30, k=5/4, no time stop** | **1.0348** | **1.0573** | **2.13%** | **9** | **1.0343** |
| V35 EMA 10/30, k=5/4, confirm 2 bars | 1.0342 | 1.0570 | 2.15% | 9 | 1.0342 |
| V22 V20 + trend-break exit (fast<slow) | 0.9858 | 1.0167 | 3.03% | 12 | — |
| V14 latch fixed, spread filter off | 0.8490 | 0.9273 | 8.45% | 13 | — |
| V24 V20 + latch 2% | 1.0054 | 1.0267 | 2.08% | 10 | — |
| V32 EMA 10/30, buy 40% | 0.9947 | 1.0250 | 2.95% | 10 | — |

\* Fixture mean = mean score over practice + uptrend + breakout_fail +
rally_trap + crash_held + chop_up (the six non-trivial scenarios).

Decisions from the table: the time stop and the trend-break exit both cost
score and were removed; the spread ≥ 0.3 ATR filter is load-bearing
(removing it: 0.8490, DD 8.45%); a 2% latch churns (1.0054) while 3% and 4%
are identical on practice, so 3% was kept as the tighter crash protection;
EMA 10/30 beats 12/36 and 15/48 on both practice and fixtures; buy 33% beats
40% (40% concentrates drawdown: DD 2.95% vs 2.13%).

## Falsification: delete-best-trade

The shipped practice run has only three closed round trips, **all losing**
(RAY −0.0009, RAY −0.0046, SOL −0.0074 BTC). The +5.73% final gain comes
entirely from the three positions still held at the window end. Deleting the
best (least-bad) round trip from the replay — forcing its buy and sell
decisions to hold — **improves** the score to 1.0366 BTC (final 1.0581,
DD 2.04%, 7 trades). The result is not concentrated in any single trade; it
is the hold-to-end of confirmed trends minus small stop-outs. Removing the
best trade does not collapse the score.

## Bugs found and fixed during validation

1. **Trailing stop degenerated into a slow-EMA exit.** `max(slow EMA,
   close − k·ATR)` is usually the slow EMA in chop, so the bot exited whenever
   close < slow EMA and churned (14 trades, 0.897). Fixed: stop = highest
   close since entry − k·ATR, ratcheting up only.
2. **Drawdown latch oscillated forever.** The latch re-armed on the same
   drawdown after its cooldown because equity is flat in BTC, so the bot
   bought on the release bar and sold on the next bar. Fixed: the peak is
   re-based to current equity when the latch fires (applied at the next step,
   so all held assets still flatten on the latch step).
3. **100% buys rejected by 1 pBTC of dust.** The replay's sell floors leave
   sub-pBTC dust in a closed position, so a 100% buy's spend can exceed the
   BTC balance by 1 pBTC (`insufficient_btc`). Fixed: 33% buys per asset.
4. **Time stop churned good trends** (exits at ~25 bars in a choppy uptrend).
   Removed after A/B (24/12 → 48/24 → off; off won).

## No-edge disclaimer

The practice window is one 3-day window in which alt/BTC ratios happened to
rise ~7–10%. The final window (Dec 11–14) is fresh and may be the opposite
regime; nothing here claims an out-of-sample edge. The entry is designed to
survive the opposite regime (it sits in BTC through downtrends and whipsaw,
caps a crash at ~3% drawdown, never buys a dip) rather than to maximise the
practice number. Practice score 1.0348 BTC is a development measurement, not
a forecast of the final score.
