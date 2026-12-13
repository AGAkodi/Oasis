/**
 * Oasis MCP server entry point.
 *   stdio (local):            tsx src/mcp/main.ts
 *   Streamable HTTP (hosted): tsx src/mcp/main.ts --http [--port 3000]   -> POST/GET/DELETE /mcp
 * stdout is reserved for MCP in stdio mode; logs go to stderr.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { healthChecker } from '../api/health.js';
import { createLlm } from '../agents/llm.js';
import { OasisChain, PROGRAM_ID, agentKeypair } from '../chain/client.js';
import { commitWith, settleWith } from '../chain/commit.js';
import { startSettler } from '../jobs/settler.js';
import { ApiError, apiAccept, apiRecord, apiRules } from '../api/web.js';
import { createCoinGeckoClient } from '../coingecko/index.js';
import { loadConfig } from '../config.js';
import { openDb } from '../db/index.js';
import { createLogger } from '../log.js';
import { createOasisServer } from './server.js';
import type { OasisDeps } from './tools.js';
import { FAVICON_ICO_BASE64, ICON_SVG } from '../api/brand.js';

const log = createLogger({ component: 'mcp' });
const config = loadConfig();
const cacheDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.cache');
const { db, close, checkpoint } = await openDb(config.DATABASE_URL);

let llm: OasisDeps['llm'];
try {
  llm = createLlm(config, log);
} catch (e) {
  log.warn('LLM not configured; analyze_wallet will skip grading', {
    error: (e as Error).message,
  });
}
let chain: OasisDeps['chain'];
let commit: OasisDeps['commit'];
let settle: ReturnType<typeof settleWith> | undefined;
if (config.OASIS_PROGRAM_ID) {
  if (config.OASIS_PROGRAM_ID !== PROGRAM_ID.toBase58()) {
    log.warn('OASIS_PROGRAM_ID does not match the bundled IDL; on-chain reads disabled', {
      env: config.OASIS_PROGRAM_ID,
      idl: PROGRAM_ID.toBase58(),
    });
  } else {
    // Reads need no signer; the agent key is used only when present (commit/settle in phase 8).
    const agent = agentKeypair(config);
    const signer = agent ?? Keypair.generate();
    const oc = new OasisChain(config.SOLANA_RPC_URL, signer);
    chain = {
      readRulebook: (wallet) => oc.readRulebook(new PublicKey(wallet)),
      nextSeq: (wallet) => oc.nextSeq(new PublicKey(wallet)),
    };
    if (agent) {
      commit = commitWith(oc);
      settle = settleWith(oc);
    }
  }
}
const deps: OasisDeps = {
  db,
  cg: createCoinGeckoClient(config, cacheDir),
  config,
  llm,
  log,
  checkpoint,
  chain,
  commit,
};

const shutdown = async () => {
  await close().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const args = process.argv.slice(2);
if (!args.includes('--http')) {
  await createOasisServer(deps).connect(new StdioServerTransport());
  log.info('oasis MCP server on stdio');
} else {
  // The hosted server also runs the settler (TODO.md phase 9).
  if (settle) {
    startSettler(
      {
        db,
        cg: deps.cg,
        settle,
        defaultCostPct: config.SETTLE_COST_PCT,
        graceHours: config.SETTLE_PRICE_GRACE_HOURS,
        log,
      },
      config.SETTLER_INTERVAL_MINUTES,
    );
    log.info('settler started', { every_minutes: config.SETTLER_INTERVAL_MINUTES });
  } else {
    log.warn('settler not started: no program id or agent key');
  }
  const rpc = new Connection(config.SOLANA_RPC_URL, 'confirmed');
  const health = healthChecker({ db, cg: deps.cg, rpcSlot: () => rpc.getSlot() });
  const portArg = args[args.indexOf('--port') + 1];
  const port = Number(process.env.PORT ?? (args.includes('--port') ? portArg : 3000));
  const sessions = new Map<string, StreamableHTTPServerTransport>();

  const readJson = (req: IncomingMessage) =>
    new Promise<unknown>((resolve, reject) => {
      let body = '';
      req.on('data', (c: Buffer) => {
        body += c.toString('utf8');
        if (body.length > 1_000_000) reject(new Error('body too large'));
      });
      req.on('end', () => {
        try {
          resolve(body ? JSON.parse(body) : undefined);
        } catch (e) {
          reject(e as Error);
        }
      });
      req.on('error', reject);
    });

  createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/favicon.ico' || url.pathname === '/icon.svg') {
      // The Oasis icon, so clients that show a server's site icon (MCP connectors) find it.
      const ico = url.pathname === '/favicon.ico';
      res
        .writeHead(200, {
          'content-type': ico ? 'image/x-icon' : 'image/svg+xml',
          'cache-control': 'public, max-age=86400',
        })
        .end(ico ? Buffer.from(FAVICON_ICO_BASE64, 'base64') : ICON_SVG);
      return;
    }
    if (url.pathname === '/health') {
      const h = await health();
      res
        .writeHead(h.ok ? 200 : 503, { 'content-type': 'application/json' })
        .end(JSON.stringify(h));
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      // Web app API: CORS only for the configured web origin.
      const origin = req.headers.origin;
      const cors: Record<string, string> =
        config.WEB_ORIGIN && origin === config.WEB_ORIGIN
          ? {
              'access-control-allow-origin': origin,
              'access-control-allow-methods': 'GET, POST, OPTIONS',
              'access-control-allow-headers': 'content-type',
              vary: 'origin',
            }
          : {};
      const send = (status: number, body: unknown) =>
        res
          .writeHead(status, { 'content-type': 'application/json', ...cors })
          .end(JSON.stringify(body));
      if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end();
      try {
        if (req.method === 'GET' && url.pathname === '/api/rules')
          return send(200, await apiRules(deps, url.searchParams));
        if (req.method === 'GET' && url.pathname === '/api/record')
          return send(200, await apiRecord(deps, url.searchParams));
        if (req.method === 'POST' && url.pathname === '/api/rules/accepted') {
          const out = await apiAccept(deps, await readJson(req));
          await checkpoint();
          return send(200, out);
        }
        return send(404, { error: 'Not found' });
      } catch (e) {
        if (e instanceof ApiError) return send(e.status, { error: e.message });
        log.error('api error', { path: url.pathname, error: (e as Error).message });
        return send(500, { error: 'Internal error' });
      }
    }
    if (url.pathname !== '/mcp') {
      res.writeHead(404).end();
      return;
    }
    try {
      const sid = req.headers['mcp-session-id'];
      const existing = typeof sid === 'string' ? sessions.get(sid) : undefined;
      if (req.method === 'POST') {
        const body = await readJson(req);
        if (existing) return void (await existing.handleRequest(req, res, body));
        if (!isInitializeRequest(body)) {
          res.writeHead(400, { 'content-type': 'application/json' }).end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: 'No valid session. Send initialize first.' },
              id: null,
            }),
          );
          return;
        }
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            sessions.set(id, transport);
          },
        });
        transport.onclose = () => {
          if (transport.sessionId) sessions.delete(transport.sessionId);
        };
        await createOasisServer(deps).connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }
      if ((req.method === 'GET' || req.method === 'DELETE') && existing) {
        await existing.handleRequest(req, res);
        return;
      }
      res.writeHead(400).end('Missing or unknown mcp-session-id');
    } catch (e) {
      log.error('mcp http error', { error: (e as Error).message });
      if (!res.headersSent) res.writeHead(500).end();
    }
  }).listen(port, () => log.info('oasis MCP server on HTTP', { port, path: '/mcp' }));
}
