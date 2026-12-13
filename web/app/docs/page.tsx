import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CopyButton } from '../connect-mcp';
import { PROGRAM_ID, SERVER_URL, explorerAddr, explorerTx } from '@/lib/env';

export const metadata: Metadata = {
  title: 'Docs · Oasis',
  description:
    'How Oasis works: the MCP tools, point-in-time features, the rule format, the agents and grounding, the Solana program, settlement and limits.',
};

const MCP_URL = `${SERVER_URL}/mcp`;
const REPO = 'https://github.com/AGAkodi/Oasis';
const DEMO_WALLET = 'CrasLJ9ywroFd2RN32qC4b2rdCu2tX5CSyBEFnuGSabJ';
const RECORD_WALLET = '2ATNJdEuoGH2PSsBjVJUUNAZmeMBfi3ZQG8cMvJtLq8M';
// The first verdict committed for RECORD_WALLET (docs/examples/check_trade_block.json).
const BLOCK_TX =
  '42DVk5NWBLxn1nkKbphSmqWDqkgHoy8n2jYSBdjwcmTdyQpxUR8iwHpFr7n2ozCdmhTTt5E1Jwx78aoukc9raS5f';

const TOC: { id: string; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'quick-start', label: 'Quick start' },
  { id: 'tools', label: 'MCP tools' },
  { id: 'autopsy', label: 'Autopsy' },
  { id: 'features', label: 'Features and bands' },
  { id: 'agents', label: 'Agents and grounding' },
  { id: 'rules', label: 'Rules' },
  { id: 'signing', label: 'Signing a rulebook' },
  { id: 'check-trade', label: 'check_trade' },
  { id: 'program', label: 'On-chain program' },
  { id: 'settlement', label: 'Settlement' },
  { id: 'track-record', label: 'Track record' },
  { id: 'coingecko', label: 'CoinGecko API' },
  { id: 'limits', label: 'Limits' },
  { id: 'self-host', label: 'Run it yourself' },
  { id: 'attribution', label: 'Attribution' },
];

function Code({ children }: { children: string }) {
  return (
    <div className="lp-code">
      <pre>{children}</pre>
      <CopyButton text={children} />
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="dc-section">
      <h2>
        <a href={`#${id}`}>{title}</a>
      </h2>
      {children}
    </section>
  );
}

const ext = { target: '_blank', rel: 'noopener noreferrer' } as const;

export default function DocsPage() {
  return (
    <div className="docs">
      <aside className="dc-toc" aria-label="On this page">
        <p className="dc-toc-h">On this page</p>
        <ol>
          {TOC.map((t) => (
            <li key={t.id}>
              <a href={`#${t.id}`}>{t.label}</a>
            </li>
          ))}
        </ol>
      </aside>

      <article className="dc-body">
        <header className="dc-head">
          <p className="dc-eyebrow">Documentation</p>
          <h1>Oasis docs</h1>
          <p className="dc-lead">
            Oasis is an MCP server for Solana traders. It reads a wallet’s real swap history from
            CoinGecko, rebuilds the market at each entry using only data from before that entry, and
            has Bull, Bear and Judge agents grade it. It turns the trader’s losing patterns into
            rules the trader signs into an on-chain rulebook, and checks every new trade against
            those rules before it is made. Every check is committed on Solana devnet before its
            outcome is known, then settled.
          </p>
        </header>

        <Section id="overview" title="Overview">
          <p>The loop has three steps.</p>
          <ol className="dc-steps">
            <li>
              <strong>Autopsy.</strong> <code>analyze_wallet</code> pairs the wallet’s swaps into
              positions, rebuilds the market at each entry from pre-entry data only, grades each
              entry, and finds the feature bands where the trader keeps losing.
            </li>
            <li>
              <strong>Rulebook.</strong> Losing bands become proposed rules, each with its sample
              size and a backtest. The trader signs the rules they accept into a rulebook account on
              Solana from their own wallet.
            </li>
            <li>
              <strong>Guard.</strong> <code>check_trade</code> runs the signed rules in code first.
              A BLOCK rule decides without calling any model. Otherwise the agents weigh in. The
              verdict is committed on devnet before the outcome is known and settled when its
              horizon ends.
            </li>
          </ol>
          <p>
            Oasis never executes trades, never holds funds and never asks for a private key. The
            only transaction a trader signs is their own rulebook update.
          </p>
        </Section>

        <Section id="quick-start" title="Quick start">
          <p>Oasis runs as a hosted MCP server over Streamable HTTP. There is no sign-up or key.</p>
          <div className="lp-url dc-url">
            <span className="lp-url-label">MCP URL</span>
            <code>{MCP_URL}</code>
            <CopyButton text={MCP_URL} />
          </div>

          <h3>Claude Code</h3>
          <Code>{`claude mcp add --transport http oasis ${MCP_URL}`}</Code>

          <h3>Claude (claude.ai or the desktop app)</h3>
          <p>Settings → Connectors → Add custom connector, and paste the MCP URL.</p>

          <h3>Claude Desktop config file</h3>
          <p>
            In <code>claude_desktop_config.json</code>, through <code>mcp-remote</code>:
          </p>
          <Code>{`{
  "mcpServers": {
    "oasis": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "${MCP_URL}"]
    }
  }
}`}</Code>

          <h3>Cursor</h3>
          <p>
            In <code>.cursor/mcp.json</code>:
          </p>
          <Code>{`{
  "mcpServers": {
    "oasis": { "url": "${MCP_URL}" }
  }
}`}</Code>

          <h3>First prompts</h3>
          <ul>
            <li>
              “Analyze wallet <code>{DEMO_WALLET}</code> with Oasis.” This is a public demo wallet
              with real swap history.
            </li>
            <li>“Show the rulebook for my wallet.”</li>
            <li>“Check a $50 buy of &lt;token mint&gt; for wallet &lt;your wallet&gt;.”</li>
            <li>“Show Oasis’s track record.”</li>
          </ul>
        </Section>

        <Section id="tools" title="MCP tools">
          <p>
            Every tool returns readable text plus structured JSON. Every output, errors included,
            carries <code>attribution: &quot;Data by CoinGecko&quot;</code> and a disclaimer that
            scores and verdicts are Oasis’s own analysis, not CoinGecko data or financial advice.
          </p>

          <h3>
            <code>analyze_wallet</code>
          </h3>
          <p>
            The autopsy. Syncs the wallet’s swaps, pairs them into positions with PnL, builds
            point-in-time features for each entry, grades entries with the agents, mines losing
            patterns, proposes rules with backtests and builds the scoreboard. Sends progress
            notifications while it runs.
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Input</th>
                  <th>Type</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>wallet</code>
                  </td>
                  <td>string</td>
                  <td>Solana wallet address (base58)</td>
                </tr>
                <tr>
                  <td>
                    <code>lookback_days</code>
                  </td>
                  <td>integer, optional</td>
                  <td>1 to 90. Default 90</td>
                </tr>
                <tr>
                  <td>
                    <code>max_positions</code>
                  </td>
                  <td>integer, optional</td>
                  <td>Most recent closed positions to analyze, 1 to 200. Default 50</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>
            <code>get_rulebook</code>
          </h3>
          <p>
            Input: <code>wallet</code>. Returns the wallet’s accepted, proposed and starter rules
            with their backtests, the hash of the accepted rules, and the on-chain rulebook (its
            address, version and whether its hash matches the accepted rules).
          </p>

          <h3>
            <code>propose_rule_change</code>
          </h3>
          <p>
            Inputs: <code>wallet</code>, <code>add</code> (rule ids, optional), <code>remove</code>{' '}
            (rule ids, optional). Checks the change, computes the new rule set and its hash, and
            returns a link to the signing page. It never signs anything.
          </p>

          <h3>
            <code>check_trade</code>
          </h3>
          <p>
            The pre-trade guard. Returns PROCEED, CAUTION or BLOCK with the rules that fired, the
            agents’ claims, the features and evidence, similar past positions, the evidence hash and
            the on-chain commit. Details in <a href="#check-trade">check_trade</a>.
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Input</th>
                  <th>Type</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>wallet</code>
                  </td>
                  <td>string</td>
                  <td>The trader’s wallet; its signed rulebook is applied</td>
                </tr>
                <tr>
                  <td>
                    <code>token_mint</code>
                  </td>
                  <td>string</td>
                  <td>Solana token mint address</td>
                </tr>
                <tr>
                  <td>
                    <code>side</code>
                  </td>
                  <td>BUY or SELL</td>
                  <td></td>
                </tr>
                <tr>
                  <td>
                    <code>size_usd</code>
                  </td>
                  <td>number</td>
                  <td>Trade size in USD, above 0</td>
                </tr>
                <tr>
                  <td>
                    <code>horizon_hours</code>
                  </td>
                  <td>integer, optional</td>
                  <td>Settlement horizon, 1 to 168. Default 24</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>
            <code>get_track_record</code>
          </h3>
          <p>
            Input: <code>wallet</code> (optional; all wallets when left out). Returns committed and
            settled verdicts with explorer links, the hit rate with n, the hit rate by who decided
            (a signed rule, the Judge or the fallback), following the verdicts against holding SOL,
            and any gaps in the on-chain sequence.
          </p>
        </Section>

        <Section id="autopsy" title="Autopsy">
          <h3>Swaps to positions</h3>
          <p>
            Swaps come from CoinGecko’s wallet trades endpoint over the last 90 days, fetched in
            30-day windows with cursor paging. A run reads at most 6,000 swaps. For very active
            wallets the newest span is used and the output states the span it covered. Trades that
            CoinGecko flags as anomalous are excluded and counted in the report.
          </p>
          <p>
            Swaps are paired into positions against the quote tokens wrapped SOL, USDC and USDT.
            Realized PnL is FIFO: proceeds of the matched quantity minus the cost of that quantity.
            A sell with no recorded buy has no cost basis, so it is kept as an unmatched sell and
            gets no PnL. A win is a realized PnL above 0. Positions with no realized PnL are left
            out of every count, and every count shows its n.
          </p>
          <p>
            Oasis computes PnL itself. CoinGecko’s wallet PnL endpoint is used only as a cross-check
            during sync and is not shown to users.
          </p>

          <h3>Grading</h3>
          <p>
            Each closed position’s entry is graded GOOD_ENTRY, BAD_ENTRY or UNCLEAR by the Judge
            after the Bull and Bear agents argue it (see <a href="#agents">Agents and grounding</a>
            ). A run stops grading after a time budget (240 seconds by default) and reports how many
            positions are left; calling again continues.
          </p>

          <h3>Patterns</h3>
          <p>
            Every closed position is placed in one band for each of the five features below. For
            each band Oasis counts n, wins, win rate and total PnL. The weakest bands become
            proposed rules (see <a href="#rules">Rules</a>).
          </p>

          <h3>Scoreboard</h3>
          <p>Three numbers over the same closed positions:</p>
          <ul>
            <li>
              <strong>Actual:</strong> the sum of realized PnL.
            </li>
            <li>
              <strong>Follow the Judge:</strong> only the positions the Judge graded GOOD_ENTRY are
              taken; the rest count as 0. Graded and ungraded counts are shown.
            </li>
            <li>
              <strong>Hold SOL:</strong> each position’s size times SOL’s return over the same
              holding window, summed.
            </li>
          </ul>
        </Section>

        <Section id="features" title="Features and bands">
          <p>
            Five features describe every entry. Percent features are in percent units: 45 means
            +45%. Bands are half-open, <code>[min, max)</code>.
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Feature</th>
                  <th>How it is computed</th>
                  <th>Bands</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>pool_age_hours</code>
                  </td>
                  <td>Entry time minus the pool’s creation time</td>
                  <td>under 6 h · 6 to 24 h · 1 to 7 days · over 7 days</td>
                </tr>
                <tr>
                  <td>
                    <code>ret_1h_prior</code>
                  </td>
                  <td>
                    Close of the last hourly candle that ended before entry, over the close one hour
                    earlier, minus 1
                  </td>
                  <td>under −10% · −10% to 10% · 10% to 50% · over 50%</td>
                </tr>
                <tr>
                  <td>
                    <code>ret_24h_prior</code>
                  </td>
                  <td>The same over 24 hours</td>
                  <td>under −20% · −20% to 20% · 20% to 100% · over 100%</td>
                </tr>
                <tr>
                  <td>
                    <code>size_vs_hourly_vol</code>
                  </td>
                  <td>Position size over the pool’s volume in the clock hour before entry</td>
                  <td>under 1% · 1% to 5% · 5% to 20% · over 20%</td>
                </tr>
                <tr>
                  <td>
                    <code>holder_count</code>
                  </td>
                  <td>
                    Holder count from CoinGecko’s holders chart for a period that ended before entry
                  </td>
                  <td>under 500 · 500 to 2,000 · 2,000 to 10,000 · over 10,000</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>Point in time</h3>
          <p>
            When Oasis grades an entry at time T, nothing with a timestamp after T reaches the
            agents.
          </p>
          <ul>
            <li>
              Candles are hourly, requested with <code>before_timestamp</code> set to the entry.
              CoinGecko returns the candle that contains that timestamp, which can include trades
              after it, so Oasis keeps only candles whose whole hour ended at or before the entry.
            </li>
            <li>
              A holder point is used only once its period has ended: daily points from the 30-day
              chart, weekly points from the full chart for older entries.
            </li>
            <li>
              Every candle and holder point passes a guard that throws if it is later than the
              entry. A test plants a future candle and checks that grading never reads it.
            </li>
            <li>
              Post-entry prices are used only to score the outcome, never as evidence for the
              agents.
            </li>
          </ul>

          <h3>Current-only data</h3>
          <p>
            Liquidity, GT Score, top 10 holder share and mint and freeze authority are only
            available as current values. Oasis uses them in <code>check_trade</code> and for entries
            under 6 hours old. For older entries they are stored as missing (null) and shown as
            missing.
          </p>
        </Section>

        <Section id="agents" title="Agents and grounding">
          <p>
            Three agents run in order. The Bull argues for the entry, the Bear argues against it,
            and the Judge reads both and decides. They receive only a feature table, an evidence
            list with ids, the band definitions and up to five similar past positions of the same
            wallet. They never receive raw API responses or anything after the entry time.
          </p>
          <p>Every agent returns JSON, validated with zod:</p>
          <Code>{`{
  "stance": "...",
  "claims": [{ "text": "...", "evidence_ids": ["e12", "e15"] }],
  "invalidation": "...",
  "confidence": 0.0
}`}</Code>
          <p>
            The Judge adds <code>verdict</code>, <code>deciding_evidence_ids</code> and{' '}
            <code>reason</code>. In an autopsy the verdict is GOOD_ENTRY, BAD_ENTRY or UNCLEAR; in{' '}
            <code>check_trade</code> it is PROCEED, CAUTION or BLOCK.
          </p>

          <h3>Grounding validator</h3>
          <p>
            Code checks every number an agent writes against the evidence that claim cites. A number
            passes when it is within 1% of a cited value or equal to it at two significant figures.
            Formats like <code>$1.2k</code>, <code>12%</code> and <code>1,234</code> are read as
            numbers. Dates must appear in the cited evidence. If anything fails, the agent gets one
            retry with the errors listed. After that, failing claims are dropped and the output is
            marked <code>partially_grounded: true</code>.
          </p>

          <h3>Models and prompts</h3>
          <p>
            The agents run on Groq through one provider interface, at temperature 0.2. Model names
            come from environment variables, not code. Prompts live in versioned files (bull v1,
            bear v1, judge v1), and the prompt version is stored with every grade and verdict.
          </p>
        </Section>

        <Section id="rules" title="Rules">
          <p>A rule is a small JSON object:</p>
          <Code>{`{
  "id": "pool_age_hours_lt_6",
  "feature": "pool_age_hours",
  "op": "<",
  "value": 6,
  "action": "BLOCK",
  "reason": "Pool age at entry is under 6 h"
}`}</Code>
          <ul>
            <li>
              <code>feature</code>: one of the five features above.
            </li>
            <li>
              <code>op</code>: <code>&lt;</code>, <code>&lt;=</code>, <code>&gt;</code>,{' '}
              <code>&gt;=</code> or <code>between</code> (with <code>[lo, hi)</code>, half-open like
              the bands).
            </li>
            <li>
              <code>action</code>: BLOCK or CAUTION.
            </li>
            <li>A rule on a missing feature does not fire, and the output says so.</li>
            <li>
              If any BLOCK rule fires the decision is BLOCK; else if any CAUTION rule fires it is
              CAUTION.
            </li>
          </ul>

          <h3>Proposed rules</h3>
          <p>
            A band becomes a proposed rule when it has at least 5 positions, a win rate of 30% or
            less, and lost money in total. A band with a low win rate but a positive total (a few
            big winners) is not proposed, since its own backtest would show it costing money.
            Proposed rules are BLOCK rules and their reason states the record, for example “you won
            2 of 10, 20%”. The minimum of 5 positions cannot be configured lower.
          </p>

          <h3>Starter rules</h3>
          <p>
            Three standard rules any trader can adopt before their own history proposes any. They
            use the same bands and are labelled as not mined from the trader’s trades.
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Rule id</th>
                  <th>Fires when</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>pool_age_hours_lt_6</code>
                  </td>
                  <td>Pool is under 6 hours old</td>
                  <td>BLOCK</td>
                </tr>
                <tr>
                  <td>
                    <code>ret_1h_prior_gte_50</code>
                  </td>
                  <td>Price rose 50% or more in the hour before</td>
                  <td>BLOCK</td>
                </tr>
                <tr>
                  <td>
                    <code>holder_count_lt_500</code>
                  </td>
                  <td>Fewer than 500 holders</td>
                  <td>CAUTION</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>Backtests</h3>
          <p>
            A backtest replays rules over the wallet’s closed positions. A position is skipped if
            any rule fires on its entry features; BLOCK and CAUTION both count as skipped. The
            backtest reports n, positions with missing data, skipped wins and losses, losses
            avoided, gains missed, and the net effect (losses avoided minus gains missed). It
            describes the past only.
          </p>

          <h3>Rulebook hash</h3>
          <p>
            The value stored on-chain is the SHA-256 of canonical JSON (sorted keys, no whitespace)
            of the accepted rules, sorted by id, each as <code>{'{ id, definition }'}</code>.{' '}
            <code>check_trade</code> applies the stored rules only when they hash to the on-chain
            value. If they don’t match, or no rulebook is signed, no rules are applied and the
            output says why.
          </p>
        </Section>

        <Section id="signing" title="Signing a rulebook">
          <ol className="dc-steps">
            <li>
              <code>propose_rule_change</code> (or <code>get_rulebook</code>) returns a link to{' '}
              <code>/sign?wallet=…&amp;add=…</code> on this site.
            </li>
            <li>
              The page shows the rules being added or removed with their backtests and sample sizes,
              and the new rule set’s hash.
            </li>
            <li>
              The trader connects their own wallet and signs <code>upsert_rulebook</code> on devnet.
              The page refuses a wallet other than the one in the link.
            </li>
            <li>
              After the transaction confirms, the server reads the rulebook account and marks the
              rules accepted only if the on-chain hash matches.
            </li>
          </ol>
          <p>
            Only the trader can write their rulebook: the program checks that the signer is the
            rulebook’s authority.
          </p>
        </Section>

        <Section id="check-trade" title="check_trade">
          <ol className="dc-steps">
            <li>Read the trader’s signed rulebook and verify its hash.</li>
            <li>
              Build live features for the token’s top pool from CoinGecko: pool age, hourly candles,
              holders, token info (GT Score, mint and freeze authority, holder distribution) and the
              live price. Each value is stored as evidence with an id.
            </li>
            <li>
              Evaluate the signed rules in code. If a BLOCK rule fires, the decision is BLOCK and no
              model is called.
            </li>
            <li>
              Otherwise run Bull, Bear and Judge on the features, evidence and up to five similar
              past positions (closed positions of the same wallet that share at least 3 of the 5
              bands). The Judge can raise a CAUTION from a rule to BLOCK but never lower it.
            </li>
            <li>
              If the agents cannot run (for example the free model quota is used up), the decision
              is CAUTION with confidence 0, labelled as a fallback. Without agents there is no basis
              for PROCEED.
            </li>
            <li>
              Hash the verdict record with its evidence and commit it on devnet with the next
              sequence number, before the outcome is known.
            </li>
          </ol>
          <p>
            Real example: the first verdict for the devnet wallet with a signed rule was a $50 buy
            in a pool 0.045 hours old. The signed rule <code>pool_age_hours_lt_6</code> fired, the
            decision was BLOCK with no model call, and it was{' '}
            <a href={explorerTx(BLOCK_TX)} {...ext}>
              committed as verdict #0
            </a>
            .
          </p>
          <p>
            If the server has no agent key configured, the verdict is still returned with{' '}
            <code>committed: false</code>.
          </p>
        </Section>

        <Section id="program" title="On-chain program">
          <p>
            An Anchor 1.2.1 program on Solana devnet:{' '}
            <a href={explorerAddr(PROGRAM_ID)} {...ext}>
              <code>{PROGRAM_ID}</code>
            </a>
            .
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>PDA seeds</th>
                  <th>Holds</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>AgentConfig</code>
                  </td>
                  <td>
                    <code>[&quot;config&quot;]</code>
                  </td>
                  <td>The admin and the one agent key allowed to commit and settle verdicts</td>
                </tr>
                <tr>
                  <td>
                    <code>Rulebook</code>
                  </td>
                  <td>
                    <code>[&quot;rulebook&quot;, trader]</code>
                  </td>
                  <td>Authority, rules hash (32 bytes), rule count, version, last update time</td>
                </tr>
                <tr>
                  <td>
                    <code>Counter</code>
                  </td>
                  <td>
                    <code>[&quot;counter&quot;, trader]</code>
                  </td>
                  <td>The trader’s next verdict sequence number</td>
                </tr>
                <tr>
                  <td>
                    <code>Verdict</code>
                  </td>
                  <td>
                    <code>[&quot;verdict&quot;, trader, seq]</code>
                  </td>
                  <td>
                    Token, side, decision, confidence (basis points), rulebook version, evidence
                    hash, entry price, horizon, commit time, and after settlement the outcome price
                    and result
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>Instructions</h3>
          <ul>
            <li>
              <code>init_config(agent)</code>: run once by the admin to set the agent key.
            </li>
            <li>
              <code>upsert_rulebook(rules_hash, rule_count)</code>: signed by the trader. Creates or
              updates their rulebook and bumps its version. Only the rulebook’s authority can update
              it.
            </li>
            <li>
              <code>commit_verdict(seq, …)</code>: signed by the agent key. <code>seq</code> must
              equal the trader’s next sequence number, so a skipped or hidden verdict fails on-chain
              and a missing number shows as a gap.
            </li>
            <li>
              <code>settle_verdict(seq, outcome_price, result)</code>: signed by the agent key.
              Fails before the verdict’s horizon has passed and fails if it is already settled.
            </li>
          </ul>
          <p>
            Each instruction emits an event (<code>ConfigInitialized</code>,{' '}
            <code>RulebookUpserted</code>, <code>VerdictCommitted</code>,{' '}
            <code>VerdictSettled</code>). Errors: <code>Unauthorized</code>, <code>WrongSeq</code>,{' '}
            <code>TooEarly</code>, <code>AlreadySettled</code>, <code>BadEnum</code>,{' '}
            <code>Overflow</code>.
          </p>
        </Section>

        <Section id="settlement" title="Settlement">
          <p>
            A settler job runs every 15 minutes. It finds committed verdicts whose horizon has
            passed, reads the token’s current price from CoinGecko and settles each one on-chain.
          </p>
          <ul>
            <li>Return = settlement price over the entry price recorded at commit, minus 1.</li>
            <li>
              Net = the return for a BUY (or the return avoided for a SELL) minus a 1% cost
              assumption.
            </li>
            <li>
              PROCEED is RIGHT when net is above 0. CAUTION and BLOCK are RIGHT when net is 0 or
              below. Otherwise WRONG.
            </li>
            <li>
              NEUTRAL when no entry price was known at commit, or when no price is available 24
              hours after the horizon.
            </li>
          </ul>
          <p>
            Settlement prices are app-attested CoinGecko reads, not an oracle. The agent key writes
            them, and anyone can compare them with CoinGecko’s price history.
          </p>
        </Section>

        <Section id="track-record" title="Track record">
          <p>
            <code>get_track_record</code> and the record page show every committed verdict, wrong
            calls included:
          </p>
          <ul>
            <li>Hit rate with n (right over right plus wrong; NEUTRAL is not counted).</li>
            <li>Hit rate by decider: a signed rule, the Judge, or the fallback.</li>
            <li>
              Following the verdicts (a PROCEED takes the trade’s net return, anything else counts
              as 0) against holding SOL over the same windows.
            </li>
            <li>Gaps in the sequence numbers, if any.</li>
          </ul>
          <p>
            Live pages:{' '}
            <Link href={`/record/${RECORD_WALLET}`}>devnet wallet with a signed rule</Link> and{' '}
            <Link href={`/record/${DEMO_WALLET}`}>public demo wallet</Link>.
          </p>
        </Section>

        <Section id="coingecko" title="CoinGecko API">
          <p>
            All CoinGecko calls go from the server to the Pro REST API. The key is sent in a header
            and never reaches the browser. The client limits itself to 400 calls per minute, retries
            408, 429 and 5xx with backoff, validates every response with zod, and caches on disk in
            development.
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Endpoint</th>
                  <th>Used for</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>/onchain/networks/solana/wallets/{'{address}'}/trades</code>
                  </td>
                  <td>The wallet’s swaps</td>
                </tr>
                <tr>
                  <td>
                    <code>/onchain/networks/solana/pools/{'{pool}'}/ohlcv/hour</code>
                  </td>
                  <td>Price moves and volume before entry; outcome prices after it</td>
                </tr>
                <tr>
                  <td>
                    <code>/onchain/networks/solana/pools/{'{pool}'}</code>
                  </td>
                  <td>Pool age</td>
                </tr>
                <tr>
                  <td>
                    <code>/onchain/networks/solana/tokens/{'{address}'}/holders_chart</code>
                  </td>
                  <td>Holder count at entry</td>
                </tr>
                <tr>
                  <td>
                    <code>/onchain/networks/solana/tokens/{'{address}'}/info</code>
                  </td>
                  <td>GT Score, mint and freeze authority, holder distribution (current only)</td>
                </tr>
                <tr>
                  <td>
                    <code>/onchain/networks/solana/tokens/{'{address}'}/pools</code>
                  </td>
                  <td>The token’s top pool for a live check</td>
                </tr>
                <tr>
                  <td>
                    <code>/onchain/simple/networks/solana/token_price/{'{addresses}'}</code>
                  </td>
                  <td>Live price for check_trade and settlement</td>
                </tr>
                <tr>
                  <td>
                    <code>/coins/solana/market_chart/range</code>
                  </td>
                  <td>SOL price history for Hold SOL</td>
                </tr>
                <tr>
                  <td>
                    <code>/onchain/wallets/{'{address}'}/pnl</code>
                  </td>
                  <td>Cross-check of Oasis’s own PnL during sync</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="limits" title="Limits">
          <ul>
            <li>
              <strong>Small samples.</strong> Every pattern, rule, backtest and score shows its n. A
              pattern from 5 positions is a hint, not proof, and backtests describe the past only.
            </li>
            <li>
              <strong>Current-only data.</strong> Liquidity, GT Score, holder distribution and mint
              and freeze authority cannot be rebuilt for a past moment, so they are missing for
              entries older than 6 hours.
            </li>
            <li>
              <strong>App-attested settlement.</strong> Settlement prices are CoinGecko reads
              written by the agent key, not an oracle.
            </li>
            <li>
              <strong>Devnet only.</strong> Rulebooks and verdicts live on Solana devnet.
            </li>
            <li>
              <strong>Free model tier.</strong> The hosted server uses Groq’s free tier, so grading
              stops at the daily token limit and resumes on the next call. Meanwhile{' '}
              <code>check_trade</code> gives a labelled CAUTION fallback unless a signed BLOCK rule
              fires.
            </li>
            <li>
              <strong>Wallet size.</strong> At most 6,000 swaps per analysis; for very active
              wallets the output states the span actually covered.
            </li>
          </ul>
        </Section>

        <Section id="self-host" title="Run it yourself">
          <p>
            Needs Node 22.12 or newer and pnpm. The full guide, including building and deploying
            your own program, is in the{' '}
            <a href={REPO} {...ext}>
              README
            </a>
            .
          </p>
          <Code>{`git clone ${REPO}.git oasis && cd oasis
pnpm install
cp .env.example .env
pnpm build
pnpm --filter @oasis/server mcp:http`}</Code>
          <ul>
            <li>
              <code>COINGECKO_API_KEY</code>: required. Analyst plan or higher for the wallet
              endpoints.
            </li>
            <li>
              <code>GROQ_API_KEY</code>, <code>LLM_MODEL_DEBATE</code>, <code>LLM_MODEL_JUDGE</code>
              : for the agents. Without them grading is skipped and <code>check_trade</code> falls
              back to CAUTION.
            </li>
            <li>
              <code>OASIS_PROGRAM_ID</code> and <code>AGENT_KEYPAIR_PATH</code>: to read rulebooks
              and commit verdicts. Without an agent key, verdicts are not committed.
            </li>
            <li>
              <code>DATABASE_URL</code>: optional Postgres. Empty uses an embedded database.
            </li>
          </ul>
          <p>
            Locally, <code>pnpm --filter @oasis/server mcp</code> runs the MCP server over stdio.
          </p>
        </Section>

        <Section id="attribution" title="Attribution">
          <p>
            Market and on-chain data by{' '}
            <a href="https://www.coingecko.com" {...ext}>
              CoinGecko
            </a>
            . Scores, labels, rules and verdicts are Oasis’s own analysis, not CoinGecko fields, and
            nothing here is financial advice, a prediction or a proven edge.
          </p>
          <p>
            Built from 1 Dec 2026 for the Long Tail hackathon by CoinGecko and Superteam. Source on{' '}
            <a href={REPO} {...ext}>
              GitHub
            </a>
            .
          </p>
        </Section>
      </article>
    </div>
  );
}
