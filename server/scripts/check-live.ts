/**
 * pnpm check:live <wallet> <mint>:<side>:<size_usd>:<horizon_hours> [...]
 * Run real check_trade calls through the Oasis MCP server over stdio (the transport Claude Desktop
 * uses). Each call commits a verdict on devnet. Saves every result to docs/examples/check_trade_*.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [wallet, ...specs] = process.argv.slice(2);
if (!wallet || !specs.length) {
  console.error('usage: pnpm check:live <wallet> <mint>:<BUY|SELL>:<size_usd>:<horizon_hours> ...');
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const serverDir = join(here, '..');
const outDir = join(serverDir, '..', 'docs', 'examples');
mkdirSync(outDir, { recursive: true });

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['--import', 'tsx', join(serverDir, 'src', 'mcp', 'main.ts')],
  cwd: serverDir,
  stderr: 'ignore',
});
const client = new Client({ name: 'oasis-check-live', version: '0.1.0' });
await client.connect(transport);

try {
  for (const spec of specs) {
    const [token_mint, side, size, horizon] = spec.split(':');
    const r = await client.callTool(
      {
        name: 'check_trade',
        arguments: {
          wallet,
          token_mint,
          side,
          size_usd: Number(size),
          horizon_hours: Number(horizon),
        },
      },
      undefined,
      { timeout: 15 * 60_000 },
    );
    const text = (r.content as { type: string; text: string }[]).map((c) => c.text).join('\n');
    console.log(`\n=== ${spec}${r.isError ? ' (error)' : ''}\n${text}`);
    if (!r.isError && r.structuredContent) {
      const sc = r.structuredContent as { verdict_seq: number | null; check_id: string };
      const name = `check_trade_${sc.verdict_seq ?? sc.check_id.slice(6, 14)}.json`;
      writeFileSync(join(outDir, name), JSON.stringify(r.structuredContent, null, 2) + '\n');
    }
  }
} finally {
  await client.close();
}
