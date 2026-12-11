import { z } from 'zod';

/**
 * Response schemas, written from real Day 0 responses (server/fixtures). Required fields are
 * typed strictly so a shape change fails loudly; unknown extra fields are allowed (looseObject).
 * CoinGecko returns high-precision decimals as strings; they stay strings here and are parsed
 * where they are used.
 */
export const decimalString = z.string().regex(/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/, 'decimal string');
const isoTimestamp = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'ISO timestamp');

// /onchain/networks/solana/wallets/{address}/trades
export const walletTradeSchema = z.looseObject({
  id: z.string(),
  type: z.literal('trade'),
  attributes: z.looseObject({
    pool_address: z.string(),
    pool_dex: z.string(),
    block_number: z.number().int(),
    block_timestamp: isoTimestamp,
    tx_hash: z.string(),
    tx_from_address: z.string(),
    kind: z.enum(['buy', 'sell']),
    from_token_address: z.string(),
    to_token_address: z.string(),
    from_token_amount: decimalString,
    to_token_amount: decimalString,
    price_from_in_usd: decimalString.nullable(),
    price_to_in_usd: decimalString.nullable(),
    price_from_in_currency_token: decimalString.nullable(),
    price_to_in_currency_token: decimalString.nullable(),
    volume_in_usd: decimalString.nullable(),
    is_anomalous: z.boolean(),
  }),
});
export type WalletTrade = z.infer<typeof walletTradeSchema>;

export const walletTradesPageSchema = z.looseObject({
  data: z.array(walletTradeSchema),
  meta: z.looseObject({ next_cursor: z.string().nullable().optional() }).optional(),
});

// /onchain/wallets/{address}/pnl
export const walletPnlTokenSchema = z.looseObject({
  network: z.string(),
  address: z.string(),
  name: z.string().nullable(),
  symbol: z.string().nullable(),
  decimals: z.number().int().nullable(),
  realized_pnl_usd: decimalString.nullable(),
  unrealized_pnl_usd: decimalString.nullable(),
  average_buy_price_usd: decimalString.nullable(),
  average_sell_price_usd: decimalString.nullable(),
  total_buy_count: z.number().int(),
  total_sell_count: z.number().int(),
  total_buy_token_amount: decimalString.nullable(),
  total_sell_token_amount: decimalString.nullable(),
  total_buy_usd: decimalString.nullable(),
  total_sell_usd: decimalString.nullable(),
});
export type WalletPnlToken = z.infer<typeof walletPnlTokenSchema>;

export const walletPnlSchema = z.looseObject({
  data: z.looseObject({
    id: z.string(),
    type: z.literal('wallet_pnl'),
    attributes: z.looseObject({
      wallet_address: z.string(),
      total_realized_pnl_usd: decimalString.nullable(),
      total_unrealized_pnl_usd: decimalString.nullable(),
      total_tokens: z.number().int(),
      token_stats: z.array(walletPnlTokenSchema),
    }),
  }),
});
export type WalletPnl = z.infer<typeof walletPnlSchema>;

// /onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}
// Each candle: [unix_seconds_open, open, high, low, close, volume_usd]. Newest first.
export const candleSchema = z.tuple([
  z.number().int(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
]);
export type CandleTuple = z.infer<typeof candleSchema>;

const ohlcvTokenMeta = z.looseObject({ address: z.string(), symbol: z.string().nullable() });
export const ohlcvSchema = z.looseObject({
  data: z.looseObject({
    attributes: z.looseObject({ ohlcv_list: z.array(candleSchema) }),
  }),
  meta: z.looseObject({ base: ohlcvTokenMeta, quote: ohlcvTokenMeta }).optional(),
});

// /onchain/networks/solana/pools/{pool}
export const poolDataSchema = z.looseObject({
  id: z.string(),
  type: z.literal('pool'),
  attributes: z.looseObject({
    address: z.string(),
    name: z.string(),
    pool_created_at: isoTimestamp.nullable(),
    base_token_price_usd: decimalString.nullable(),
    quote_token_price_usd: decimalString.nullable(),
    reserve_in_usd: decimalString.nullable(),
    fdv_usd: decimalString.nullable(),
    market_cap_usd: decimalString.nullable(),
    volume_usd: z.looseObject({ h1: decimalString.nullable(), h24: decimalString.nullable() }),
  }),
  relationships: z.looseObject({
    base_token: z.looseObject({ data: z.looseObject({ id: z.string() }) }),
    quote_token: z.looseObject({ data: z.looseObject({ id: z.string() }) }),
    dex: z.looseObject({ data: z.looseObject({ id: z.string() }) }).optional(),
  }),
});
export const poolSchema = z.looseObject({ data: poolDataSchema });
export type Pool = z.infer<typeof poolSchema>;

// /onchain/networks/solana/tokens/{address}/pools (top pools for a token)
export const tokenPoolsSchema = z.looseObject({ data: z.array(poolDataSchema) });

// /onchain/networks/solana/tokens/{address}/info
export const tokenInfoSchema = z.looseObject({
  data: z.looseObject({
    id: z.string(),
    type: z.literal('token'),
    attributes: z.looseObject({
      address: z.string(),
      name: z.string().nullable(),
      symbol: z.string().nullable(),
      decimals: z.number().int().nullable(),
      gt_score: z.number().nullable(),
      gt_score_details: z
        .looseObject({
          pool: z.number().nullable(),
          transaction: z.number().nullable(),
          creation: z.number().nullable(),
          info: z.number().nullable(),
          holders: z.number().nullable(),
        })
        .nullable(),
      holders: z
        .looseObject({
          count: z.number().int().nullable(),
          distribution_percentage: z
            .looseObject({
              top_10: decimalString.nullable(),
              '11_20': decimalString.nullable(),
              '21_40': decimalString.nullable(),
              rest: decimalString.nullable(),
            })
            .nullable(),
          last_updated: isoTimestamp.nullable(),
        })
        .nullable(),
      // Observed as "yes" / "no" strings, not addresses.
      mint_authority: z.string().nullable(),
      freeze_authority: z.string().nullable(),
      is_honeypot: z.union([z.boolean(), z.string()]).nullable(),
    }),
  }),
});
export type TokenInfo = z.infer<typeof tokenInfoSchema>;

// /onchain/networks/solana/tokens/{address}/holders_chart
// Points are [ISO timestamp, holder_count] at daily resolution.
export const holdersChartSchema = z.looseObject({
  data: z.looseObject({
    attributes: z.looseObject({
      token_holders_list: z.array(z.tuple([isoTimestamp, z.number().int()])),
    }),
  }),
});

// /onchain/networks/solana/tokens/{address}/top_holders
export const topHoldersSchema = z.looseObject({
  data: z.looseObject({
    attributes: z.looseObject({
      last_updated_at: isoTimestamp.nullable(),
      holders: z.array(
        z.looseObject({
          rank: z.number().int(),
          address: z.string(),
          label: z.string().nullable(),
          amount: decimalString,
          percentage: decimalString.nullable(),
          value: decimalString.nullable(),
        }),
      ),
    }),
  }),
});

// /onchain/simple/networks/solana/token_price/{addresses}
export const tokenPriceSchema = z.looseObject({
  data: z.looseObject({
    attributes: z.looseObject({
      token_prices: z.record(z.string(), decimalString.nullable()),
      total_reserve_in_usd: z.record(z.string(), decimalString.nullable()).optional(),
    }),
  }),
});

// /coins/solana/market_chart/range
const timeValue = z.tuple([z.number(), z.number()]);
export const marketChartRangeSchema = z.looseObject({
  prices: z.array(timeValue),
  market_caps: z.array(timeValue),
  total_volumes: z.array(timeValue),
});

// /onchain/networks/solana/tokens/{token}/top_traders (used once, to find the demo wallet)
export const topTradersSchema = z.looseObject({
  data: z.looseObject({
    attributes: z.looseObject({
      traders: z.array(
        z.looseObject({
          address: z.string(),
          label: z.string().nullable(),
          type: z.string().nullable(),
          realized_pnl_usd: decimalString.nullable(),
          total_buy_count: z.number().int(),
          total_sell_count: z.number().int(),
        }),
      ),
    }),
  }),
});
