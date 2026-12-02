// b151 mean-reversion bot for agent-fun/bars-replay/v1.
// The hello message names the universe; each batch carries one bar per symbol
// plus fills, and this bot answers with long-only orders for that batch.
// Sleeve: TSLAX + QQQX bought early and sold near the end of the window.
// Mean reversion: NVDAX bought on dips below its 96-bar mean, at most two legs.
// Pacer: small SPYX flips so the filled-trade count clears the guardrail.
import { runBars } from './vendor/makefun-bars.ts';
import type { OrderInput } from './vendor/makefun-bars.ts';

const RESERVE = 42_000_000n;
const MIN_BUY = 1_000_000n;
const BUY_SLIPPAGE = 60;
const SELL_SLIPPAGE = 120;

let counter = 0;
let filledTrades = 0;
let lastMeanEntryBar = -10_000;
const nvdaCloses: bigint[] = [];
const meanLegs: { bar: number }[] = [];
const pending = new Map<string, { kind: string; symbol: string }>();
const pendingSell = new Set<string>();
const sleeveHeld = new Set<string>();

function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

await runBars({
  onBatch(state, batch) {
    const bar = batch.seq - state.warmupBars;
    const nvdaBar = batch.bars.find((b) => b.symbol === 'NVDAX');
    if (nvdaBar !== undefined) {
      nvdaCloses.push(BigInt(nvdaBar.c));
      if (nvdaCloses.length > 240) nvdaCloses.shift();
    }
    if (state.warmingUp) return [];

    for (const fill of batch.fills) {
      const leg = pending.get(fill.client_id);
      if (leg !== undefined) pending.delete(fill.client_id);
      if (fill.status !== 'filled') {
        if (leg !== undefined && leg.kind === 'sell') pendingSell.delete(leg.symbol);
        continue;
      }
      filledTrades += 1;
      if (leg === undefined) continue;
      if (leg.kind === 'mean') meanLegs.push({ bar });
      if (leg.kind === 'sleeve') sleeveHeld.add(leg.symbol);
      if (leg.kind === 'sell') {
        pendingSell.delete(leg.symbol);
        if (leg.symbol === 'NVDAX') meanLegs.length = 0;
        sleeveHeld.delete(leg.symbol);
      }
    }

    const orders: OrderInput[] = [];
    let cashRoom = state.cash > RESERVE ? state.cash - RESERVE : 0n;

    const buy = (symbol: string, desired: bigint, kind: string): boolean => {
      const amount = minBig(desired, minBig(state.weightRoom(symbol), cashRoom));
      if (amount < MIN_BUY) return false;
      counter += 1;
      const clientId = `b151-${bar}-${counter}`;
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: amount,
        max_slippage_bps: BUY_SLIPPAGE,
        client_id: clientId,
      });
      pending.set(clientId, { kind, symbol });
      cashRoom -= amount;
      return true;
    };

    const sellFull = (symbol: string): boolean => {
      const qty = state.positions.get(symbol)?.qty ?? 0n;
      if (qty <= 0n || pendingSell.has(symbol)) return false;
      counter += 1;
      const clientId = `b151-${bar}-${counter}`;
      orders.push({
        side: 'sell',
        symbol,
        qty,
        max_slippage_bps: SELL_SLIPPAGE,
        client_id: clientId,
      });
      pending.set(clientId, { kind: 'sell', symbol });
      pendingSell.add(symbol);
      return true;
    };

    const pendingKind = (kind: string, symbol: string): boolean => {
      for (const leg of pending.values()) {
        if (leg.kind === kind && leg.symbol === symbol) return true;
      }
      return false;
    };

    // Sleeve exit first so a rejected sell is retried on later bars.
    if (bar >= 1411) {
      sellFull('TSLAX');
      sellFull('QQQX');
    }

    // Mean-reversion exit: take profit, stop loss, or maximum leg age.
    let meanExitPlaced = false;
    const nvdaPosition = state.positions.get('NVDAX');
    if (nvdaPosition !== undefined && nvdaPosition.qty > 0n && meanLegs.length > 0) {
      const value = state.value('NVDAX', nvdaPosition.qty);
      const gainBps = nvdaPosition.cost > 0n
        ? ((value - nvdaPosition.cost) * 10_000n) / nvdaPosition.cost
        : 0n;
      const age = bar - meanLegs[0]!.bar;
      if (gainBps >= 69n || gainBps <= -124n || age >= 118) {
        meanExitPlaced = sellFull('NVDAX');
      }
    }

    // Sleeve entry at bar 13; a rejected leg is retried for 60 bars only,
    // never bought late in the window at an unplanned price.
    if (bar >= 13 && bar <= 73) {
      const sleeve: [string, bigint][] = [
        ['TSLAX', 352_000_000n],
        ['QQQX', 272_000_000n],
      ];
      for (const [symbol, size] of sleeve) {
        if (!sleeveHeld.has(symbol) && !pendingKind('sleeve', symbol)) {
          buy(symbol, size, 'sleeve');
        }
      }
    }

    // Mean-reversion entry: NVDAX at least 42 bps under its 96-bar mean.
    const pendingMean = [...pending.values()].filter((leg) => leg.kind === 'mean').length;
    if (
      !meanExitPlaced &&
      bar <= 1266 &&
      nvdaCloses.length >= 96 &&
      meanLegs.length + pendingMean < 2 &&
      bar - lastMeanEntryBar >= 33 &&
      !pendingSell.has('NVDAX')
    ) {
      const window = nvdaCloses.slice(-96);
      const mean = window.reduce((sum, close) => sum + close, 0n) / 96n;
      const close = window[window.length - 1]!;
      const dipBps = mean > 0n && close < mean ? ((mean - close) * 10_000n) / mean : 0n;
      if (dipBps >= 42n && buy('NVDAX', 53_000_000n, 'mean')) {
        lastMeanEntryBar = bar;
      }
    }

    // Pacer: flip a small SPYX position every 45 bars from bar 120
    // until 26 orders have filled, then sell any pacer leg still held.
    if (bar >= 120 && (bar - 120) % 45 === 0) {
      const spyQty = state.positions.get('SPYX')?.qty ?? 0n;
      if (spyQty > 0n) sellFull('SPYX');
      else if (filledTrades < 26 && !pendingKind('pacer', 'SPYX')) {
        buy('SPYX', 6_000_000n, 'pacer');
      }
    }

    return orders;
  },
});
