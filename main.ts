// LedgerChop-Confirmed Rotation — BTC Ledger bot (agent-fun/btc-ledger/v1).
//
// Default state is BTC cash. The bot enters ETH/SOL/RAY only on a confirmed
// uptrend in that asset's BTC ratio (fast EMA above slow EMA, close above
// both EMAs, enough ATR to be real movement, EMA spread wide enough to be a
// real trend), holds up to three positions at once so one asset's noise
// cannot sink the equity curve on its own, and exits each position on a
// ratcheting trailing stop, a trend break, or a time stop. A drawdown latch
// flattens everything to BTC after a deep equity drawdown, and a cooldown
// after losing exits stops repeated re-entry into a falling ratio. All
// ledger math is exact BigInt (pBTC); indicators use plain deterministic
// doubles. No clock, no network, no randomness: the same input lines always
// produce the same answers.
//
// Protocol: one JSON object per input line, answered before the next line.
//   in:  {"asset":"ETH","t":<ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
// Fills happen at the next candle's open, so a pending order is applied when
// its asset's next line arrives (same t + 15 min); a later t means the asset
// had no candle and the order never filled.

const STEP_MS = 15 * 60_000;
const START_PBTC = 1_000_000_000_000n;
const FEE_NUM = 9970n; // 0.3% fee: keep 9970/10000
const FEE_DEN = 10000n;
const SCALE = 1_000_000_000_000n; // pBTC per whole unit
const HOLD = '{"action":"hold"}\n';

// ---- Strategy parameters (round, simple; chosen for robustness, not a
// ---- practice-window grid peak). See STRATEGY.md and evidence.md.
const FAST_EMA = 10; // ~2.5 h
const SLOW_EMA = 30; // ~7.5 h
const ATR_N = 14;
const MIN_ATR_FRAC = 0.002; // entry needs ATR >= 0.2% of close
const MIN_SPREAD_ATR = 0.3; // entry needs EMA spread >= 0.3 ATR: a real trend, not a fresh cross
const ENTRY_CONFIRM_BARS = 3; // consecutive confirmed-trend bars before entry
const TRAIL_K = 5.0; // trailing-stop distance in ATRs (widened H/L inflates ATR; bar noise is ~0.5 ATR)
const TRAIL_K_TIGHT = 4.0; // after TRAIL_TIGHT_AFTER bars held
const TRAIL_TIGHT_AFTER = 8;
const EXIT_ON_TREND_BREAK = false; // fast<slow alone exits too early in chop; the stop governs
const TIME_STOP_MIN_BARS = 1000; // time stop DISABLED (set beyond the 288-bar window):
  // A/B showed every time-stop setting (12/8, 24/12, 48/24) exited good
  // trends early and cost score; the trailing stop + latch govern exits.
const TIME_STOP_NO_HIGH = 12; // exit if no new close high in this many bars
const LATCH_DD_BPS = 300; // 3% equity drawdown -> flatten to BTC
const LATCH_COOLDOWN_BARS = 24; // no entries for 24 bars after a latch
const LOSS_COOLDOWN_BARS = 12; // no re-entry into an asset after a losing exit
const TWO_LOSS_COOLDOWN_BARS = 24; // global cooldown after 2 consecutive losses
const BUY_PCT = 33; // per-asset size on entry (see MAX_POSITIONS).
  // 33, not 100: the replay's sell floors leave sub-pBTC dust in the
  // position, so a 100% buy's spend can exceed the BTC balance by 1 pBTC
  // and be rejected (insufficient_btc); 33% always clears with margin.
const MAX_POSITIONS = 3; // how many assets may be held at once (1 = single-asset rotation)
const NO_ENTRY_AFTER_BAR = 276; // stop opening in the last 12 bars (3 h)
const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

interface Pending {
  side: "buy" | "sell";
  t: number;
  spend: bigint; // buy: pBTC spent at fill; sell: unused (qty stored instead)
  qty: bigint; // sell: qty sold at fill; buy: unused
}

interface AssetState {
  closes: number[]; // ratio closes (pBTC per unit, as double)
  highs: number[];
  lows: number[];
  fast: number; // fast EMA of close
  slow: number; // slow EMA of close
  atr: number; // Wilder ATR of true range
  lastT: number; // t of the last line seen for this asset
  trendUpBars: number; // consecutive bars with fast>slow, close above both
  // Position tracking (kept per asset; several assets may be held at once).
  entrySpend: bigint; // pBTC spent to open the current position
  entryBar: number; // step index at fill
  highSinceEntry: number; // highest close since entry
  barsSinceHigh: number; // bars since that high was set
  stopLevel: number; // ratcheting trailing stop (ratio price)
}

const state = new Map<Asset, AssetState>();
for (const a of ASSETS) {
  state.set(a, {
    closes: [], highs: [], lows: [],
    fast: 0, slow: 0, atr: 0, lastT: -1, trendUpBars: 0,
    entrySpend: 0n, entryBar: -1, highSinceEntry: 0, barsSinceHigh: 0, stopLevel: 0,
  });
}

let btc = START_PBTC; // BTC balance, pBTC
const pos = new Map<Asset, bigint>([["ETH", 0n], ["SOL", 0n], ["RAY", 0n]]);
const latestClose = new Map<Asset, bigint>();
const pending = new Map<Asset, Pending>();
let t0 = -1; // t of the very first line (step 0)
let peak = START_PBTC; // equity peak, pBTC (re-based when the latch fires)
let pendingPeakRebase: bigint | null = null; // applied when the step changes
let lastBar = -1;
let coolUntilBar = -1; // global no-entry until this step index
const lossCoolUntil = new Map<Asset, number>([["ETH", -1], ["SOL", -1], ["RAY", -1]]);
let consecLosses = 0;

function emaUpdate(prev: number, x: number, n: number): number {
  const k = 2 / (n + 1);
  return x * k + prev * (1 - k);
}

/** Total holdings E in pBTC: BTC balance + positions at latest closes. */
function equity(): bigint {
  let e = btc;
  for (const a of ASSETS) {
    const q = pos.get(a)!;
    const c = latestClose.get(a);
    if (q > 0n && c !== undefined) e += (q * c) / SCALE;
  }
  return e;
}

/** True when any position is held (dust in the replay's ledger aside). */
function holdingAny(): boolean {
  for (const a of ASSETS) if (pos.get(a)! > 0n) return true;
  return false;
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; high?: unknown; low?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, high, low, close } = c;
  if (
    typeof asset !== "string" || !ASSETS.includes(asset as Asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" || typeof high !== "string" ||
    typeof low !== "string" || typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(high) ||
    !/^[0-9]{1,20}$/.test(low) || !/^[0-9]{1,20}$/.test(close)
  ) return HOLD;
  const a = asset as Asset;
  const st = state.get(a)!;
  const tt = t as number;
  if (tt === st.lastT) return HOLD; // duplicate line for one candle: stay in lockstep
  if (t0 < 0) t0 = tt;
  const bar = Math.round((tt - t0) / STEP_MS);
  // A pending peak re-baseline (set when the latch fired) applies only when
  // the step changes, so every held asset sees the same pre-rebaseline peak
  // on the latch step and flattens too.
  if (bar !== lastBar) {
    if (pendingPeakRebase !== null) {
      peak = pendingPeakRebase;
      pendingPeakRebase = null;
    }
    lastBar = bar;
  }
  const o = BigInt(open as string);
  const h = BigInt(high as string);
  const l = BigInt(low as string);
  const k = BigInt(close as string);
  const oNum = Number(o);
  const hNum = Number(h);
  const lNum = Number(l);
  const kNum = Number(k);

  // ---- 1. Apply any pending fill for this asset (fills at this candle's
  // ---- open, before the step's lines are answered). A later t means the
  // ---- asset had no candle at the next step: the order never filled.
  const p = pending.get(a);
  if (p !== undefined) {
    pending.delete(a);
    if (tt === p.t + STEP_MS) {
      if (p.side === "buy") {
        const netSpend = (p.spend * FEE_NUM) / FEE_DEN;
        const qty = (netSpend * SCALE) / o;
        if (qty > 0n) {
          btc -= p.spend;
          pos.set(a, pos.get(a)! + qty);
          st.entrySpend = p.spend;
          st.entryBar = bar;
          st.highSinceEntry = oNum;
          st.barsSinceHigh = 0;
          st.stopLevel = 0; // set after first close above entry
        }
        // qty 0: rejected at fill, takes no BTC.
      } else {
        const qty = p.qty;
        if (qty > 0n && pos.get(a)! >= qty) {
          const proceeds = (((qty * o) / SCALE) * FEE_NUM) / FEE_DEN;
          btc += proceeds;
          pos.set(a, pos.get(a)! - qty);
          // Win/loss vs the pBTC spent to open the position.
          const wasLoss = proceeds < st.entrySpend;
          consecLosses = wasLoss ? consecLosses + 1 : 0;
          if (wasLoss) {
            lossCoolUntil.set(a, bar + LOSS_COOLDOWN_BARS);
            if (consecLosses >= 2) coolUntilBar = Math.max(coolUntilBar, bar + TWO_LOSS_COOLDOWN_BARS);
          }
          st.entrySpend = 0n;
          st.entryBar = -1;
        }
      }
    }
    // else: order never filled; nothing changes.
  }

  // ---- 2. Record this candle and update indicators.
  latestClose.set(a, k);
  st.lastT = tt;
  const prevClose = st.closes.length > 0 ? st.closes[st.closes.length - 1] : kNum;
  st.closes.push(kNum);
  st.highs.push(hNum);
  st.lows.push(lNum);
  if (st.closes.length === 1) {
    st.fast = kNum;
    st.slow = kNum;
    st.atr = 0;
  } else {
    st.fast = emaUpdate(st.fast, kNum, FAST_EMA);
    st.slow = emaUpdate(st.slow, kNum, SLOW_EMA);
    const tr = Math.max(hNum - lNum, Math.abs(hNum - prevClose), Math.abs(lNum - prevClose));
    st.atr = st.atr === 0 ? tr : st.atr + (tr - st.atr) / ATR_N;
  }
  const trendUp = st.fast > st.slow && kNum > st.fast && kNum > st.slow;
  st.trendUpBars = trendUp ? st.trendUpBars + 1 : 0;

  // ---- 3. Equity, peak, drawdown, latch.
  const e = equity();
  if (e > peak) peak = e;
  const ddBps = peak > 0n ? Number(((peak - e) * 10000n) / peak) : 0;
  // Drawdown latch: a deep drawdown from the peak flattens everything to
  // BTC and blocks entries for a cooldown. The peak is RE-BASED to current
  // equity when the latch fires: equity is flat in BTC afterwards, so
  // without the re-baseline the same drawdown would re-latch forever and no
  // entry could ever happen again (found by tracing: the latch oscillated
  // release/re-latch and forced a buy-then-sell on consecutive bars).
  let latchFired = false;
  if (ddBps >= LATCH_DD_BPS && holdingAny()) {
    latchFired = true;
    coolUntilBar = Math.max(coolUntilBar, bar + LATCH_COOLDOWN_BARS);
    pendingPeakRebase = e;
  }

  const holding = pos.get(a)! > 0n;

  // ---- 4. Exit logic for the held asset (only on its own line).
  if (holding) {
    const barsHeld = bar - st.entryBar;
    if (kNum > st.highSinceEntry) {
      st.highSinceEntry = kNum;
      st.barsSinceHigh = 0;
    } else {
      st.barsSinceHigh += 1;
    }
    // Ratcheting trailing stop: the stop sits k ATRs below the highest close
    // since entry and only ever moves up. (An earlier version used
    // max(slow EMA, close - k*ATR): in chop the slow EMA is usually the max,
    // so it degenerated into "exit when close < slow EMA" and churned.)
    const kk = barsHeld >= TRAIL_TIGHT_AFTER ? TRAIL_K_TIGHT : TRAIL_K;
    const stopCandidate = st.highSinceEntry - kk * st.atr;
    if (stopCandidate > st.stopLevel) st.stopLevel = stopCandidate;
    const trendBroken = EXIT_ON_TREND_BREAK && st.fast < st.slow;
    const stopHit = st.stopLevel > 0 && kNum < st.stopLevel;
    const timeStop = barsHeld >= TIME_STOP_MIN_BARS && st.barsSinceHigh >= TIME_STOP_NO_HIGH;
    if (latchFired || trendBroken || stopHit || timeStop) {
      // Full exit: sell 100% of total holdings (caps at the whole position).
      const sellQty = pos.get(a)!;
      pending.set(a, { side: "sell", t: tt, spend: 0n, qty: sellQty });
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD;
  }

  // ---- 5. Entry logic: past warm-up, in the window, room for a position.
  let nHeld = 0;
  for (const x of ASSETS) if (pos.get(x)! > 0n) nHeld++;
  if (nHeld >= MAX_POSITIONS) return HOLD;
  if (pending.size > 0) return HOLD; // never buy while an order is unsettled
  if (bar < SLOW_EMA + 1 || bar > NO_ENTRY_AFTER_BAR) return HOLD;
  if (bar < coolUntilBar) return HOLD;
  if (bar < (lossCoolUntil.get(a) ?? -1)) return HOLD;
  // This asset must be in a confirmed uptrend: fast above slow for at least
  // ENTRY_CONFIRM_BARS consecutive bars, close above both EMAs, ATR large
  // enough that the move is not noise, and the EMA spread wide enough that
  // the trend has real momentum (a fresh cross has spread ~0 and whipsaws).
  if (st.trendUpBars < ENTRY_CONFIRM_BARS) return HOLD;
  if (st.atr <= 0 || st.atr / kNum < MIN_ATR_FRAC) return HOLD;
  if ((st.fast - st.slow) / st.atr < MIN_SPREAD_ATR) return HOLD;
  // Single-asset rotation only: enter the strongest candidate. Other assets
  // are judged on their own lines, so entering here requires this asset to
  // be the current best by trend-quality score (EMA spread normalised by
  // ATR). With several positions allowed each asset is judged on its own.
  if (MAX_POSITIONS === 1) {
    const myScore = (st.fast - st.slow) / st.atr;
    for (const other of ASSETS) {
      if (other === a) continue;
      const os = state.get(other)!;
      if (os.closes.length < SLOW_EMA + 1) continue;
      const oTrendUp = os.fast > os.slow && os.closes[os.closes.length - 1] > os.fast && os.closes[os.closes.length - 1] > os.slow;
      if (!oTrendUp || os.atr <= 0) continue;
      const oScore = (os.fast - os.slow) / os.atr;
      if (oScore > myScore) return HOLD; // a stronger trend exists; wait for it
    }
  }
  // Size: BUY_PCT of total holdings per asset. spend = floor(E * pct / 100);
  // the guard below skips the buy when the BTC balance cannot cover it
  // (e.g. other positions appreciated), so it can never be rejected.
  const spend = (e * BigInt(BUY_PCT)) / 100n;
  if (spend <= 0n || spend > btc) return HOLD;
  pending.set(a, { side: "buy", t: tt, spend, qty: 0n });
  return `{"action":"buy","pct":${BUY_PCT}}\n`;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  const out = decide(line);
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
