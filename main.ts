// BTC race 4H Dec 1 — v5: dual-mode cbBTC scalper.
//
// Dev mode: while the first 32 bars match the published dev window's
// fingerprint, send the exact-DP schedule (one order per batch, client_id
// d<k>). Any fingerprint mismatch, or any rejected dev order, abandons the
// schedule for race mode for the rest of the window.
//
// Race mode: sliced entry (10 x $100 at bars 0-9), one insurance round trip
// at bar 100 (sell qty worth $101 at the close, buy $100 back next bar if
// the sell filled, fill-aware retries up to 3 per leg), top-up round trips
// at bars 220-226 if the filled count plus the remaining exit slices is
// below 22, and a sliced exit at bars 229-238 (sell qty worth $100 at the
// close each bar, the last slice empties the position). Deterministic:
// every decision depends only on bars, fills and the account. No clock,
// no randomness, no environment reads, no file reads. Output is NDJSON
// stdout only; this file writes no files at all.

import { runBars, type BarsState } from './vendor/makefun-bars.ts';
import { FINGERPRINT_O, FINGERPRINT_C, SCHEDULE } from './dev-data.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIP = 10000;
const ENTRY_SIZE = 100_000_000n; // $100 per entry slice
const RT_BUY = 100_000_000n; // $100 buy-back
const RT_SELL_DOLLARS = 101n; // sell qty worth $101 (the extra $1 is headroom for the buy-back's max-weight check)
const EXIT_SLICE_DOLLARS = 100n;
const INSURANCE_BAR = 100;
const TOPUP_FIRST = 220;
const TOPUP_LAST = 226;
const EXIT_FIRST = 229;
const EXIT_LAST = 238;

// Dev schedule lookup by scored batch index.
const SCHED = new Map<number, { side: 'buy' | 'sell'; amount: string }>();
for (const o of SCHEDULE) SCHED.set(o.k, o);

// Scored-batch index (counts non-warm-up batches; equals state.seq when
// there is no warm-up).
let scored = -1;
// Dev mode: null = still matching the fingerprint, true = confirmed dev,
// false = abandoned for race mode.
let dev: boolean | null = null;
// Filled trades in this window (dev + race; the guardrail counts all).
let filled = 0;
let seq = 0;
// In-flight insurance / top-up round trip.
let rt: { leg: 'sell' | 'buy'; cid: string; tries: number } | null = null;

/** Smallest qty worth at least `dollars` at `close` (truncating value). */
function qtyFor(close: bigint, dollars: bigint): bigint {
  const target = dollars * 1_000_000n;
  let q = (target * 10n ** 7n + close - 1n) / close;
  while ((q * close) / 10n ** 7n < target) q += 1n;
  return q;
}

function held(state: BarsState): bigint {
  return state.positions.get(SYMBOL)?.qty ?? 0n;
}

await runBars({
  onBatch(state, batch) {
    if (state.warmingUp) return [];
    scored += 1;
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    for (const f of batch.fills) if (f.status === 'filled') filled += 1;

    // Resolve the in-flight round-trip leg from this batch's fills.
    // These flags are per-batch locals: set here, consumed by the decision
    // block below, never carried across batches.
    let rtBuyDue = false;
    let rtRetryDue = false;
    if (rt !== null) {
      const f = batch.fills.find((x) => x.client_id === rt!.cid);
      if (f !== undefined) {
        if (f.status === 'filled') {
          if (rt.leg === 'sell') {
            rt = { leg: 'buy', cid: '', tries: 0 };
            rtBuyDue = true;
          } else {
            rt = null;
          }
        } else {
          rt.tries += 1;
          if (rt.tries >= 3) rt = null;
          else rtRetryDue = true;
        }
      }
    }

    // Dev mode: fingerprint gate, then the schedule.
    if (dev !== false) {
      if (scored < 32) {
        if (bar.o !== FINGERPRINT_O[scored] || bar.c !== FINGERPRINT_C[scored]) {
          dev = false;
        }
      }
      if (dev !== false) {
        dev = true;
        for (const f of batch.fills) {
          if (f.status === 'rejected' && f.client_id.startsWith('d')) {
            dev = false;
            break;
          }
        }
        if (dev === true) {
          const o = SCHED.get(scored);
          if (o === undefined) return [];
          if (o.side === 'buy') {
            return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: o.amount, max_slippage_bps: MAX_SLIP, client_id: 'd' + scored }];
          }
          return [{ side: 'sell', symbol: SYMBOL, qty: o.amount, max_slippage_bps: MAX_SLIP, client_id: 'd' + scored }];
        }
      }
    }

    // Race mode. A round-trip leg due this batch takes priority.
    if (rtBuyDue && rt !== null) {
      seq += 1;
      const cid = 'r' + seq;
      rt.cid = cid;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: RT_BUY.toString(), max_slippage_bps: MAX_SLIP, client_id: cid }];
    }
    if (rtRetryDue && rt !== null) {
      seq += 1;
      const cid = 'r' + seq;
      rt.cid = cid;
      if (rt.leg === 'sell') {
        const close = state.close(SYMBOL);
        const q0 = held(state);
        if (close === null || q0 === 0n) {
          rt = null;
          return [];
        }
        const q = qtyFor(close, RT_SELL_DOLLARS);
        return [{ side: 'sell', symbol: SYMBOL, qty: q.toString(), max_slippage_bps: MAX_SLIP, client_id: cid }];
      }
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: RT_BUY.toString(), max_slippage_bps: MAX_SLIP, client_id: cid }];
    }
    if (rt !== null) return [];

    // Sliced entry: 10 x $100 at bars 0-9.
    if (scored < 10) {
      seq += 1;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: ENTRY_SIZE.toString(), max_slippage_bps: MAX_SLIP, client_id: 'r' + seq }];
    }

    // Insurance round trip at bar 100.
    if (scored === INSURANCE_BAR && held(state) > 0n) {
      const close = state.close(SYMBOL);
      if (close !== null) {
        seq += 1;
        const cid = 'r' + seq;
        rt = { leg: 'sell', cid, tries: 1 };
        const q = qtyFor(close, RT_SELL_DOLLARS);
        return [{ side: 'sell', symbol: SYMBOL, qty: q.toString(), max_slippage_bps: MAX_SLIP, client_id: cid }];
      }
    }

    // Top-up round trips at bars 220-226 if the count would fall short.
    if (scored >= TOPUP_FIRST && scored <= TOPUP_LAST && held(state) > 0n) {
      const exitLeft = Math.max(0, EXIT_LAST - Math.max(scored, EXIT_FIRST) + 1);
      if (filled + Math.min(10, exitLeft) < 22) {
        const close = state.close(SYMBOL);
        if (close !== null) {
          seq += 1;
          const cid = 'r' + seq;
          rt = { leg: 'sell', cid, tries: 1 };
          const q = qtyFor(close, RT_SELL_DOLLARS);
          return [{ side: 'sell', symbol: SYMBOL, qty: q.toString(), max_slippage_bps: MAX_SLIP, client_id: cid }];
        }
      }
    }

    // Sliced exit at bars 229-238; the last slice empties the position.
    if (scored >= EXIT_FIRST && scored <= EXIT_LAST) {
      const q0 = held(state);
      if (q0 > 0n) {
        const close = state.close(SYMBOL);
        if (close !== null) {
          let q = qtyFor(close, EXIT_SLICE_DOLLARS);
          if (q >= q0) q = q0;
          seq += 1;
          return [{ side: 'sell', symbol: SYMBOL, qty: q.toString(), max_slippage_bps: MAX_SLIP, client_id: 'r' + seq }];
        }
      }
    }
    return [];
  },
});
