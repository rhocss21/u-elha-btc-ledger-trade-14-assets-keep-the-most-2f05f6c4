# Strategy: LedgerChop-Confirmed Rotation

## Goal

Maximise `score = final BTC × (1 − worst drawdown)` on the 288 fifteen-minute
candles of ETH, SOL and RAY quoted in BTC. The score punishes drawdown as
hard as it rewards gains, so the bot is built to **hold confirmed trends and
sit in BTC the rest of the time** — not to trade often. On the practice
window the momentum baseline made 440 trades, paid 0.232 BTC in fees and
scored 0.621 BTC; this bot makes 9 trades, pays 0.012 BTC in fees and scores
1.035 BTC.

## State

Default state is **BTC cash**. The bot tracks, per asset, the ratio closes
(pBTC per unit), a fast EMA (10 bars, ~2.5 h), a slow EMA (30 bars, ~7.5 h)
and a Wilder ATR (14 bars) of the true range. It also tracks its own ledger
exactly as the replay does: BTC balance and position quantities in BigInt
pBTC, pending orders (a buy/sell fills at the asset's next candle open), total
holdings E, the equity peak, and the drawdown from that peak. All ledger math
is exact integer math; indicators use deterministic doubles. No clock, no
network, no randomness — the same input lines always give the same answers.

## Entry (per asset, judged on its own line)

An asset is bought only when **all** of these hold:

1. **Confirmed uptrend**: fast EMA above slow EMA, close above both EMAs, for
   at least 3 consecutive bars (the cross bar plus two confirmation bars).
2. **Real momentum**: EMA spread ≥ 0.3 × ATR — a fresh cross has spread ≈ 0
   and whipsaws; the spread must have widened.
3. **Real movement**: ATR ≥ 0.2% of close, so flat candles do not trigger.
4. **No cooldown**: no entry into an asset for 12 bars after a losing exit
   there; no entry anywhere for 24 bars after two consecutive losing exits;
   no entry for 24 bars after a drawdown latch.
5. **Room and window**: fewer than 3 positions held, no order still pending,
   past the 30-bar warm-up, and before bar 276 (no new entries in the last
   3 hours — a late entry has no time to pay for its fees).

Size is **33% of total holdings per asset** (up to 3 positions, so at most
~99% invested). 33, not 100: the replay's sell floors leave sub-pBTC dust in
a closed position, so a 100% buy's spend can exceed the BTC balance by 1 pBTC
and be rejected; 33% always clears. A buy that the balance cannot cover is
skipped, never forced.

## Exit (per asset, on its own line)

A held position is sold in full (100%) when **any** of these fires:

- **Trailing stop**: the stop sits 5 ATRs below the highest close since
  entry (4 ATRs after 8 bars held) and only ever moves up. The distance is
  deliberately wide — bar noise is ~0.5 ATR and the high/low are widened
  ratios, so a tighter stop exits on noise. (An earlier version used
  `max(slow EMA, close − k·ATR)`; in chop the slow EMA is usually the max, so
  it degenerated into "exit when close < slow EMA" and churned.)
- **Drawdown latch**: equity drawdown from the peak ≥ 3% flattens **all**
  positions to BTC and blocks entries for 24 bars. The peak is re-based to
  current equity when the latch fires — equity is flat in BTC afterwards, so
  without the re-baseline the same drawdown would re-latch forever and no
  entry could ever happen again (found by tracing: the latch oscillated and
  forced a buy-then-sell on consecutive bars).
- **Trend break** (exit on fast < slow) is **off**: A/B showed it exits good
  trends early in chop. The trailing stop governs instead.
- **Time stop** is **off** (set beyond the window): every time-stop setting
  tested (12/8, 24/12, 48/24 bars) exited good trends early and cost score.

## What it does not do

- No dip-buying: entries need a confirmed uptrend, never a falling price.
  After a losing exit the asset is cooling down; after two consecutive losses
  everything is cooling down. The bot cannot re-enter a falling ratio
  repeatedly (the failure mode of the last BTC race).
- No rotation churn: positions are exited by their own stop/latch only, never
  to chase a stronger asset the same step.
- No orders on the last step (they never fill) and no orders while another
  order is still pending (a buy's spend never comes from a sell that has not
  filled yet).

## Parameters (round numbers, chosen for robustness, not a grid peak)

| Parameter | Value |
|---|---|
| Fast / slow EMA | 10 / 30 bars |
| ATR period | 14 bars |
| Entry: min ATR, min spread, confirm bars | 0.2% of close, 0.3 ATR, 3 bars |
| Trailing stop | 5 ATR, tightening to 4 ATR after 8 bars |
| Drawdown latch / cooldown | 3% / 24 bars |
| Loss cooldown (per asset / two-loss global) | 12 / 24 bars |
| Buy size / max positions | 33% of holdings / 3 |
| No new entries after bar | 276 |

See `evidence.md` for the practice grade, the adverse-fixture results, the
parameter A/B table and the delete-best-trade falsification.
