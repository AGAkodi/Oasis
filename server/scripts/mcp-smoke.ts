/**
 * pnpm mcp:smoke <wallet>
 * Drive the Oasis MCP server over stdio with the official MCP SDK client (the same transport
 * Claude Desktop uses), call the three tools, and save analyze_wallet's output to
 * docs/examples/analyze_wallet.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const wallet = process.argv[2];
if (!wallet) {
  console.error('usage: pnpm mcp:smoke <wallet>');
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const serverDir = join(here, '..');
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['--import', 'tsx', join(serverDir, 'src', 'mcp', 'main.ts')],
  cwd: serverDir,
  stderr: 'ignore',
});
const client = new Client({ name: 'oasis-smoke', version: '0.1.0' });
await client.connect(transport);

const text = (r: Awaited<ReturnType<Client['callTool']>>) =>
  (r.content as { type: string; text: string }[]).map((c) => c.text).join('\n');

try {
  const { tools } = await client.listTools();
  console.log(`Server: ${client.getServerVersion()?.name} ${client.getServerVersion()?.version}`);
  console.log(`Tools: ${tools.map((t) => t.name).join(', ')}\n`);

  const analyze = await client.callTool(
    { name: 'analyze_wallet', arguments: { wallet } },
    undefined,
    {
      timeout: 15 * 60_000,
      resetTimeoutOnProgress: true,
      onprogress: (p) => console.log(`  progress ${p.progress}: ${p.message ?? ''}`),
    },
  );
  console.log(`\nanalyze_wallet${analyze.isError ? ' (error)' : ''}:\n${text(analyze)}\n`);
  const out = join(serverDir, '..', 'docs', 'examples');
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, 'analyze_wallet.json'),
    JSON.stringify(
      {
        tool: 'analyze_wallet',
        arguments: { wallet },
        called_at: new Date().toISOString(),
        client: 'MCP TypeScript SDK client over stdio',
        result: analyze,
      },
      null,
      2,
    ) + '\n',
  );

  const rb = await client.callTool({ name: 'get_rulebook', arguments: { wallet } });
  console.log(`get_rulebook:\n${text(rb)}\n`);

  const proposed = (analyze.structuredContent as { proposed_rules?: { rule: { id: string } }[] })
    ?.proposed_rules;
  const first = proposed?.[0];
  if (first) {
    const change = await client.callTool({
      name: 'propose_rule_change',
      arguments: { wallet, add: [first.rule.id] },
    });
    console.log(`propose_rule_change:\n${text(change)}\n`);
  }
} finally {
  await client.close();
}
