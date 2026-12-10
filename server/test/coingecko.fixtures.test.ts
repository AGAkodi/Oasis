import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as s from '../src/coingecko/schemas.js';
import { FIXTURES, fixture } from './helpers.js';

const SCHEMAS: [RegExp, z.ZodType][] = [
  [/^wallet_trades_/, s.walletTradesPageSchema],
  [/^wallet_pnl/, s.walletPnlSchema],
  [/^pool_ohlcv_/, s.ohlcvSchema],
  [/^pool\.json$/, s.poolSchema],
  [/^token_info/, s.tokenInfoSchema],
  [/^holders_chart_/, s.holdersChartSchema],
  [/^top_holders/, s.topHoldersSchema],
  [/^token_price/, s.tokenPriceSchema],
  [/^sol_market_chart_range/, s.marketChartRangeSchema],
  [/^top_traders/, s.topTradersSchema],
];

describe('day0 fixtures (real CoinGecko responses)', () => {
  const files = readdirSync(join(FIXTURES, 'day0')).filter(
    (f) => f.endsWith('.json') && f !== 'manifest.json',
  );

  it('exist for every endpoint Oasis uses', () => {
    for (const [re] of SCHEMAS)
      expect(
        files.some((f) => re.test(f)),
        String(re),
      ).toBe(true);
  });

  for (const file of files) {
    it(`${file} matches its schema`, () => {
      const entry = SCHEMAS.find(([re]) => re.test(file));
      expect(entry, `no schema for ${file}`).toBeDefined();
      const result = entry![1].safeParse(fixture(`day0/${file}`));
      expect(
        result.success,
        result.success ? '' : JSON.stringify(result.error.issues.slice(0, 3)),
      ).toBe(true);
    });
  }
});
