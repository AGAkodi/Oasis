/**
 * pnpm settle
 * Run the settler once: settle every committed verdict past its horizon on devnet.
 */
import { join } from 'node:path';
import { OasisChain, agentKeypair } from '../src/chain/client.js';
import { settleWith } from '../src/chain/commit.js';
import { createCoinGeckoClient } from '../src/coingecko/index.js';
import { loadConfig } from '../src/config.js';

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}
import { openDb } from '../src/db/index.js';
import { settleDue } from '../src/jobs/settler.js';
import { createLogger } from '../src/log.js';

const config = loadConfig();
if (!/devnet/.test(config.SOLANA_RPC_URL)) {
  console.error('Refusing: SOLANA_RPC_URL is not a devnet endpoint.');
  process.exit(2);
}
const oc = new OasisChain(
  config.SOLANA_RPC_URL,
  agentKeypair(config) ??
    fail('Set AGENT_KEYPAIR_PATH or AGENT_KEYPAIR_JSON (the devnet agent key).'),
);
const handle = await openDb(config.DATABASE_URL);
try {
  const reports = await settleDue({
    db: handle.db,
    cg: createCoinGeckoClient(config, join(import.meta.dirname, '..', '.cache')),
    settle: settleWith(oc),
    defaultCostPct: config.SETTLE_COST_PCT,
    graceHours: config.SETTLE_PRICE_GRACE_HOURS,
    log: createLogger({ component: 'settle' }),
  });
  if (!reports.length) console.log('Nothing due.');
  for (const r of reports) {
    console.log(
      `#${r.seq} ${r.status}${r.result ? ` ${r.result}` : ''}${r.return_pct != null ? ` return ${r.return_pct.toFixed(2)}%` : ''}${r.settled_tx ? ` https://explorer.solana.com/tx/${r.settled_tx}?cluster=devnet` : ''}${r.error ? ` ${r.error}` : ''}`,
    );
  }
} finally {
  await handle.close();
}
