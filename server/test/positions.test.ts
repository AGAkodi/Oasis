import { describe, expect, it } from 'vitest';
import type { WalletTrade } from '../src/coingecko/schemas.js';
import { buildPositions, tradeToLegs, type TradeInput } from '../src/ingest/positions.js';
import { toTradeRow } from '../src/ingest/syncTrades.js';
import { fixture } from './helpers.js';

const WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ'; // public demo wallet
const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function realTrades(): TradeInput[] {
  const raw = [0, 1, 2].flatMap(
    (i) => (fixture(`day0/wallet_trades_w${i}_p0.json`) as { data: WalletTrade[] }).data,
  );
  return raw.map((t) => toTradeRow(WALLET, t) as TradeInput);
}

describe('buildPositions on the real Day 0 fixture (hand-computed values)', () => {
  const real = realTrades();
  const { positions, stats } = buildPositions(WALLET, real);
  const byToken = (prefix: string) => positions.filter((p) => p.token.startsWith(prefix));

  it('excludes and counts anomalous trades', () => {
    expect(stats.trades).toBe(114);
    expect(stats.anomalous_excluded).toBe(5);
  });

  it('pairs a SOL round trip (biddm3N7) correctly', () => {
    // buy: 112308.495478 tokens x $0.000567061819666311 = $63.6858598097
    // sell: 112308.495478 tokens x $0.000721731808370634 = $81.0566135367
    // pnl = 81.0566135367 - 63.6858598097 = $17.370753727; hold 01:30:35 -> 02:10:39 = 40.0667 min
    const [p] = byToken('biddm3N7');
    expect(byToken('biddm3N7')).toHaveLength(1);
    expect(p!.status).toBe('CLOSED');
    expect(p!.size_usd).toBeCloseTo(63.6858598097, 6);
    expect(p!.proceeds_usd).toBeCloseTo(81.0566135367, 6);
    expect(p!.realized_pnl_usd).toBeCloseTo(17.370753727, 6);
    expect(p!.hold_minutes).toBeCloseTo(40.0667, 3);
    expect(p!.entry_price_usd).toBeCloseTo(0.000567061819666311, 15);
    expect(p!.entry_trade_ids).toHaveLength(1);
    expect(p!.exit_trade_ids).toHaveLength(1);
  });

  it('pairs a second SOL round trip (DoX47oVJ)', () => {
    // 24841737.359925 x 0.00000278829445535 = $69.266078542; x 0.00000326914493144 = $81.211239778
    const [p] = byToken('DoX47oVJ');
    expect(p!.realized_pnl_usd).toBeCloseTo(11.945161236, 6);
    expect(p!.hold_minutes).toBeCloseTo(13.0167, 3);
  });

  it('pairs a USDC round trip (92KpGmwM)', () => {
    // 11683167.803566 x 0.00000588661777217 = $68.774343228; x 0.0000081731572352 = $95.488367464
    const [p] = byToken('92KpGmwM');
    expect(p!.size_usd).toBeCloseTo(68.774343228, 6);
    expect(p!.realized_pnl_usd).toBeCloseTo(26.714024236, 6);
  });

  it('never reports PnL for open positions', () => {
    for (const p of positions.filter((x) => x.status === 'OPEN')) {
      expect(p.realized_pnl_usd).toBeNull();
      expect(p.exit_ts).toBeNull();
    }
  });
});

// Synthetic inputs with round numbers, to test the pairing rules in isolation. Not market data.
let n = 0;
function swap(
  from: string,
  to: string,
  fromAmt: number,
  toAmt: number,
  fromPx: number | null,
  toPx: number | null,
): TradeInput {
  n++;
  return {
    id: `t${String(n).padStart(3, '0')}`,
    ts: 1_000_000 + n * 60,
    from_token: from,
    to_token: to,
    from_amount: String(fromAmt),
    to_amount: String(toAmt),
    price_from_usd: fromPx === null ? null : String(fromPx),
    price_to_usd: toPx === null ? null : String(toPx),
    volume_usd: null,
    pool_address: 'POOL',
    is_anomalous: false,
  };
}

describe('buildPositions rules (synthetic)', () => {
  it('pairs lots FIFO across partial exits', () => {
    // buy 100 @ $1, buy 100 @ $2, sell 150 @ $2 (FIFO cost 100 + 50x2 = 200, pnl +100) -> PARTIAL
    const t1 = [
      swap(SOL, 'TKN', 1, 100, 100, 1),
      swap(SOL, 'TKN', 2, 100, 100, 2),
      swap('TKN', SOL, 150, 3, 2, 100),
    ];
    const a = buildPositions('W', t1).positions;
    expect(a).toHaveLength(1);
    expect(a[0]!.status).toBe('PARTIAL');
    expect(a[0]!.sold_qty).toBe(150);
    expect(a[0]!.realized_pnl_usd).toBeCloseTo(100, 9);

    // then sell the last 50 @ $1 (cost 50x2 = 100, pnl -50) -> CLOSED, total pnl +50
    const b = buildPositions('W', [...t1, swap('TKN', SOL, 50, 0.5, 1, 100)]).positions;
    expect(b).toHaveLength(1);
    expect(b[0]!.status).toBe('CLOSED');
    expect(b[0]!.size_usd).toBeCloseTo(300, 9);
    expect(b[0]!.entry_price_usd).toBeCloseTo(1.5, 9);
    expect(b[0]!.exit_price_usd).toBeCloseTo(350 / 200, 9);
    expect(b[0]!.realized_pnl_usd).toBeCloseTo(50, 9);
    expect(b[0]!.entry_trade_ids).toHaveLength(2);
    expect(b[0]!.exit_trade_ids).toHaveLength(2);
  });

  it('opens a new position after a full exit', () => {
    const res = buildPositions('W', [
      swap(SOL, 'TKN', 1, 10, 100, 10),
      swap('TKN', SOL, 10, 1, 10, 100),
      swap(SOL, 'TKN', 1, 10, 100, 10),
    ]).positions;
    expect(res.map((p) => p.status)).toEqual(['CLOSED', 'OPEN']);
  });

  it('treats a token-to-token swap as a sell of one and a buy of the other', () => {
    const legs = tradeToLegs(swap('AAA', 'BBB', 10, 20, 3, 1.5));
    expect(legs.map((l) => [l.side, l.token, l.qty, l.usd])).toEqual([
      ['SELL', 'AAA', 10, 30],
      ['BUY', 'BBB', 20, 30],
    ]);
    expect(tradeToLegs(swap(SOL, USDC, 1, 100, 100, 1))).toEqual([]);
  });

  it('records a sell with no earlier buy as unmatched, with no position or PnL', () => {
    const res = buildPositions('W', [swap('TKN', SOL, 10, 1, 10, 100)]);
    expect(res.positions).toEqual([]);
    expect(res.stats.unmatched_sells).toEqual([
      { trade_id: expect.any(String), token: 'TKN', qty: 10, usd: 100 },
    ]);
  });

  it('records the excess of an oversized sell as unmatched', () => {
    const res = buildPositions('W', [
      swap(SOL, 'TKN', 1, 10, 100, 10),
      swap('TKN', SOL, 15, 1.5, 10, 100),
    ]);
    expect(res.positions[0]!.status).toBe('CLOSED');
    expect(res.positions[0]!.realized_pnl_usd).toBeCloseTo(0, 9);
    expect(res.stats.unmatched_sells[0]!.qty).toBe(5);
  });

  it('closes when the remainder is dust (<= 0.5% of quantity bought)', () => {
    const res = buildPositions('W', [
      swap(SOL, 'TKN', 1, 1000, 100, 0.1),
      swap('TKN', SOL, 996, 1, 0.1, 99.6),
    ]);
    expect(res.positions[0]!.status).toBe('CLOSED');
    const notDust = buildPositions('W', [
      swap(SOL, 'TKN', 1, 1000, 100, 0.1),
      swap('TKN', SOL, 990, 1, 0.1, 99),
    ]);
    expect(notDust.positions[0]!.status).toBe('PARTIAL');
  });

  it('leaves PnL null when a price is missing instead of estimating it', () => {
    const res = buildPositions('W', [
      swap(SOL, 'TKN', 1, 10, 100, null),
      swap('TKN', SOL, 10, 1, 10, 100),
    ]);
    expect(res.positions[0]!.size_usd).toBeNull();
    expect(res.positions[0]!.realized_pnl_usd).toBeNull();
  });

  it('excludes anomalous trades unless asked', () => {
    const t = { ...swap(SOL, 'TKN', 1, 10, 100, 10), is_anomalous: true };
    expect(buildPositions('W', [t]).positions).toHaveLength(0);
    expect(buildPositions('W', [t], { includeAnomalous: true }).positions).toHaveLength(1);
  });
});
