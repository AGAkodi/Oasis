import { PROGRAM_ID, SERVER_URL, explorerAddr, pct, short, usd } from '@/lib/env';
import type { RecordResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

const day = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);

async function load(wallet: string): Promise<RecordResponse | { error: string }> {
  try {
    const r = await fetch(`${SERVER_URL}/api/record?wallet=${encodeURIComponent(wallet)}`, {
      cache: 'no-store',
    });
    const body = (await r.json()) as RecordResponse & { error?: string };
    return r.ok ? body : { error: body.error ?? `Server error ${r.status}` };
  } catch (e) {
    return { error: `Could not reach the Oasis server (${(e as Error).message}).` };
  }
}

export default async function RecordPage({ params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  const data = await load(decodeURIComponent(wallet));
  if ('error' in data) {
    return (
      <>
        <h1>Track record</h1>
        <p className="error">{data.error}</p>
      </>
    );
  }
  const s = data.scoreboard;
  const t = data.track_record;
  const gaps = Object.values(t.seq_gaps).flat();

  return (
    <>
      <h1>Track record</h1>
      <p className="sub">
        Wallet <code>{data.wallet}</code>
      </p>

      <h2>Scoreboard</h2>
      <p className="n">Realized PnL on the wallet’s closed positions, n = {data.positions}.</p>
      <div className="grid">
        <div className="card stat">
          <div className="label">Actual</div>
          <div className="value">{usd(s.actual.pnl_usd)}</div>
          <div className="n">n = {s.actual.n}</div>
        </div>
        <div className="card stat">
          <div className="label">Follow the Judge</div>
          <div className="value">{usd(s.follow_the_judge.pnl_usd)}</div>
          <div className="n">
            n = {s.follow_the_judge.n} taken, {s.follow_the_judge.graded} graded,{' '}
            {s.follow_the_judge.ungraded} not graded yet
          </div>
        </div>
        <div className="card stat">
          <div className="label">Hold SOL instead</div>
          <div className="value">{usd(s.hold_sol.pnl_usd)}</div>
          <div className="n">
            n = {s.hold_sol.n}
            {s.hold_sol.missing ? `, ${s.hold_sol.missing} missing` : ''}
          </div>
        </div>
      </div>

      <h2>Weakest patterns</h2>
      {data.top_patterns.length === 0 ? (
        <p className="n">No pattern with at least 3 positions yet.</p>
      ) : (
        data.top_patterns.map((p) => (
          <details className="card" key={`${p.feature}:${p.band}`}>
            <summary>
              <strong>
                {p.feature} {p.band}
              </strong>
              : won {p.wins} of {p.n} ({pct(p.win_rate)}), total {usd(p.total_pnl_usd)}
            </summary>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Entry</th>
                    <th>Token</th>
                    <th>PnL</th>
                    <th>Judge</th>
                  </tr>
                </thead>
                <tbody>
                  {p.trades.map((tr, i) => (
                    <tr key={`${i}:${tr.token}`}>
                      <td>{day(tr.entry_ts)}</td>
                      <td>
                        <code>{short(tr.token)}</code>
                      </td>
                      <td className={(tr.realized_pnl_usd ?? 0) > 0 ? 'pos' : 'neg'}>
                        {usd(tr.realized_pnl_usd)}
                      </td>
                      <td>{tr.verdict ?? 'not graded'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))
      )}

      <h2>Signed rules</h2>
      <div className="card">
        {data.rules.onchain ? (
          <p>
            On-chain rulebook version {data.rules.onchain.version} with{' '}
            {data.rules.onchain.rule_count} rule{data.rules.onchain.rule_count === 1 ? '' : 's'}:{' '}
            <a href={data.rules.rulebook_url}>{short(data.rules.rulebook_pda)}</a>
          </p>
        ) : (
          <p>No rulebook signed on-chain yet.</p>
        )}
        <p className="n">
          <a href={`/sign?wallet=${data.wallet}`}>Choose a rule to sign</a> (proposed or starter
          rules).
        </p>
        {data.rules.accepted.length > 0 && (
          <ul>
            {data.rules.accepted.map((r) => (
              <li key={r.rule.id}>
                <strong>
                  {r.rule.action} {r.rule.id}
                </strong>{' '}
                (signed in version {r.onchain_version ?? '?'}): {r.rule.reason}
              </li>
            ))}
          </ul>
        )}
      </div>

      <h2>Pre-trade verdicts</h2>
      <p className="n">
        {t.committed} committed, {t.settled} settled, {t.open} open. Hit rate{' '}
        {pct(t.hit_rate.hit_rate)} (n = {t.hit_rate.n}; neutral results not counted). Following the
        verdicts {usd(t.vs_hold_sol.follow_verdicts_usd)} vs holding SOL{' '}
        {usd(t.vs_hold_sol.hold_sol_usd)} over the same windows (n = {t.vs_hold_sol.n}). RIGHT and
        WRONG are Oasis’s own labels after a 1% cost assumption; settlement prices are CoinGecko
        reads, not an oracle.
      </p>
      {t.verdicts.length === 0 ? (
        <p className="n">No checks yet.</p>
      ) : (
        <div className="card scroll">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Trade</th>
                <th>Verdict</th>
                <th>Return</th>
                <th>Result</th>
                <th>Proof</th>
              </tr>
            </thead>
            <tbody>
              {t.verdicts.map((v) => (
                <tr key={v.seq}>
                  <td>{v.seq}</td>
                  <td>
                    {v.side} ${v.size_usd} <code>{short(v.token)}</code>
                    <div className="n">{v.horizon_hours} h</div>
                  </td>
                  <td>
                    {v.decision}
                    <div className="n">
                      by {v.decided_by === 'default' ? 'fallback' : v.decided_by}
                    </div>
                  </td>
                  <td>{v.return_pct === null ? 'n/a' : `${v.return_pct.toFixed(2)}%`}</td>
                  <td>{v.result ?? 'open'}</td>
                  <td>
                    {v.committed_url && <a href={v.committed_url}>commit</a>}
                    {v.settled_url && (
                      <>
                        {' · '}
                        <a href={v.settled_url}>settle</a>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {gaps.length > 0 && (
        <p className="error">
          Sequence gaps: verdicts {gaps.join(', ')} exist on-chain but have no stored record.
        </p>
      )}
      <p className="n">
        Program <a href={explorerAddr(PROGRAM_ID)}>Oasis</a> on Solana devnet.
      </p>
    </>
  );
}
