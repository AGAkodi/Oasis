import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { ATTRIBUTION, DISCLAIMER } from '@oasis/shared';
import { checkTradeTool } from './check.js';
import { getTrackRecordTool } from './track.js';
import {
  analyzeWalletTool,
  getRulebookTool,
  proposeRuleChangeTool,
  ToolError,
  type OasisDeps,
  type ToolResult,
} from './tools.js';
import { ICON_DATA_URI } from '../api/brand.js';

export const SERVER_NAME = 'oasis';
export const SERVER_VERSION = '0.1.0';

export const INSTRUCTIONS = [
  "Oasis grades a Solana wallet's past swaps using only data from before each trade, finds the",
  "trader's losing patterns and turns them into rules the trader signs into an on-chain rulebook.",
  'Tools: analyze_wallet (autopsy, patterns, proposed rules with backtests, scoreboard),',
  'get_rulebook (accepted, proposed and starter rules), propose_rule_change (a signing link;',
  'Oasis never signs or trades), check_trade (signed rules first, then the agents; the verdict is',
  'committed on Solana devnet before the outcome is known) and get_track_record (settled',
  "verdicts). Data by CoinGecko. Scores and verdicts are Oasis's own analysis, not CoinGecko data",
  'or financial advice.',
].join(' ');

const wallet = z.string().describe('Solana wallet address (base58)');

function ok(r: ToolResult): CallToolResult {
  return {
    content: [{ type: 'text', text: r.text }],
    structuredContent: r.json,
  };
}

function fail(e: unknown): CallToolResult {
  const message =
    e instanceof ToolError
      ? e.message
      : `Oasis hit an unexpected error: ${e instanceof Error ? e.message : String(e)}`;
  // Errors carry the attribution and disclaimer too: every tool output does (CLAUDE.md section 10).
  return {
    isError: true,
    content: [{ type: 'text', text: `${message}\n${ATTRIBUTION}. ${DISCLAIMER}` }],
  };
}

export function createOasisServer(deps: OasisDeps): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: 'Oasis',
      version: SERVER_VERSION,
      icons: [{ src: ICON_DATA_URI, mimeType: 'image/svg+xml', sizes: ['any'] }],
    },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'analyze_wallet',
    {
      title: 'Analyze wallet',
      description:
        "Autopsy of a Solana wallet's swaps: rebuilds each entry from pre-trade data, grades it with " +
        'Bull, Bear and Judge agents, mines losing patterns, proposes rules with backtests, and ' +
        'compares Actual vs Follow the Judge vs Hold SOL. Every number shows its sample size.',
      inputSchema: {
        wallet,
        lookback_days: z.number().int().min(1).max(90).optional().describe('Default 90, max 90'),
        max_positions: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Most recent closed positions to analyze. Default 50'),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      const token = extra._meta?.progressToken;
      let n = 0;
      const progress = async (stage: string, done: number, total: number) => {
        if (token === undefined) return;
        n++;
        await extra.sendNotification({
          method: 'notifications/progress',
          params: { progressToken: token, progress: n, message: `${stage} ${done}/${total}` },
        });
      };
      try {
        return ok(await analyzeWalletTool(deps, args, progress));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_rulebook',
    {
      title: 'Get rulebook',
      description:
        "A wallet's accepted and proposed rules with their backtests, the rules hash, and the on-chain version.",
      inputSchema: { wallet },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        return ok(await getRulebookTool(deps, args.wallet));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'propose_rule_change',
    {
      title: 'Propose rule change',
      description:
        'Returns a link where the trader signs adding or removing rules in their own wallet. Never signs anything.',
      inputSchema: {
        wallet,
        add: z.array(z.string()).optional().describe('Rule ids to add'),
        remove: z.array(z.string()).optional().describe('Rule ids to remove'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        return ok(await proposeRuleChangeTool(deps, args));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'check_trade',
    {
      title: 'Check trade',
      description:
        'Pre-trade check. Applies your signed rulebook in code first (a BLOCK rule decides without any ' +
        'model), otherwise runs Bull, Bear and Judge on live CoinGecko data. Each verdict is committed on ' +
        'Solana devnet before its outcome is known and settled after the horizon. Never executes trades.',
      inputSchema: {
        wallet,
        token_mint: z.string().describe('Solana token mint address'),
        side: z.enum(['BUY', 'SELL']),
        size_usd: z.number().positive().describe('Trade size in USD'),
        horizon_hours: z
          .number()
          .int()
          .min(1)
          .max(168)
          .optional()
          .describe('Settlement horizon in hours. Default 24, 1 to 168'),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        return ok(await checkTradeTool(deps, args));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_track_record',
    {
      title: 'Get track record',
      description:
        "Oasis's settled check_trade verdicts: hit rate with n, rules-decided against Judge-decided " +
        'checks, a hold-SOL comparison over the same windows, and any gaps in the on-chain sequence.',
      inputSchema: { wallet: wallet.optional() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        return ok(await getTrackRecordTool(deps, args));
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}
