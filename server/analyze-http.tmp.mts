import { writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const [url, wallet, out] = process.argv.slice(2) as [string, string, string];
const c = new Client({ name: 'analyze', version: '0' });
await c.connect(new StreamableHTTPClientTransport(new URL(url)));
const r = await c.callTool({ name: 'analyze_wallet', arguments: { wallet } }, undefined, {
  timeout: 30 * 60_000,
  resetTimeoutOnProgress: true,
  onprogress: (p) => console.log(`progress ${p.progress}: ${p.message ?? ''}`),
});
console.log((r.content as { text: string }[]).map((x) => x.text).join('\n'));
writeFileSync(out, JSON.stringify(r.structuredContent ?? null, null, 2));
await c.close();
