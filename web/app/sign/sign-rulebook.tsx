'use client';

import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import { PublicKey, Transaction } from '@solana/web3.js';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PROGRAM_ID, SERVER_URL, explorerAddr, explorerTx, short, usd } from '@/lib/env';
import { upsertRulebookIx } from '@/lib/rulebook';
import type { Backtest, RuleView, RulesResponse } from '@/lib/types';

type Step =
  | { kind: 'idle' }
  | { kind: 'signing' }
  | { kind: 'confirming'; sig: string }
  | { kind: 'recording'; sig: string }
  | { kind: 'done'; sig: string; version: number }
  | { kind: 'error'; message: string; sig?: string };

function ruleText(r: RuleView['rule']) {
  const v = Array.isArray(r.value) ? `${r.value[0]} to ${r.value[1]}` : String(r.value);
  return `${r.feature} ${r.op} ${v}`;
}

function BacktestCells({ b }: { b: Backtest | null }) {
  if (!b) return <td colSpan={4}>no backtest</td>;
  return (
    <>
      <td>{b.n}</td>
      <td className="pos">{usd(b.losses_avoided_usd)}</td>
      <td className="neg">{usd(b.gains_missed_usd)}</td>
      <td className={b.net_effect_usd >= 0 ? 'pos' : 'neg'}>{usd(b.net_effect_usd)}</td>
    </>
  );
}

/** No change in the link: list the rules this wallet can add, each as a one-rule signing link. */
function ChooseRules({ data, wallet }: { data: RulesResponse; wallet: string }) {
  const link = (id: string) => `/sign?wallet=${wallet}&add=${encodeURIComponent(id)}`;
  const options = [
    ...data.proposed.map((r) => ({ ...r, starter: false })),
    ...data.starters.map((r) => ({ ...r, starter: true })),
  ];
  return (
    <>
      <h1>Choose a rule to sign</h1>
      <p className="sub">
        Wallet <code>{wallet}</code>. {data.accepted.length} rule
        {data.accepted.length === 1 ? '' : 's'} signed so far.
      </p>
      <div className="card scroll">
        <table>
          <thead>
            <tr>
              <th>Rule</th>
              <th>n</th>
              <th>Losses avoided</th>
              <th>Gains missed</th>
              <th>Net effect</th>
            </tr>
          </thead>
          <tbody>
            {options.map((o) => (
              <tr key={o.rule.id}>
                <td>
                  <Link href={link(o.rule.id)}>
                    <strong>
                      {o.rule.action} {ruleText(o.rule)}
                    </strong>
                  </Link>
                  <div className="n">
                    {o.starter ? '' : 'Proposed from your trades. '}
                    {o.rule.reason}
                  </div>
                </td>
                <BacktestCells b={o.backtest ?? null} />
              </tr>
            ))}
          </tbody>
        </table>
        <p className="n">
          Proposed rules come from this wallet’s own losing patterns. Starter rules are standard
          bands anyone can adopt; their backtest on this wallet is often n = 0. Past results, not a
          prediction.
        </p>
      </div>
    </>
  );
}

export function SignRulebook() {
  const params = useSearchParams();
  const wallet = params.get('wallet') ?? '';
  const add = params.get('add') ?? '';
  const remove = params.get('remove') ?? '';
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const [data, setData] = useState<RulesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'idle' });

  useEffect(() => {
    const q = new URLSearchParams({ wallet });
    if (add) q.set('add', add);
    if (remove) q.set('remove', remove);
    fetch(`${SERVER_URL}/api/rules?${q}`)
      .then(async (r) => {
        const body = (await r.json()) as RulesResponse & { error?: string };
        if (!r.ok) throw new Error(body.error ?? `Server error ${r.status}`);
        setData(body);
      })
      .catch((e: Error) => setLoadError(e.message));
  }, [wallet, add, remove]);

  if (!wallet) return <p className="error">This link has no wallet. Open it from Oasis.</p>;
  if (loadError) return <p className="error">Could not load the rules: {loadError}</p>;
  if (!data) return <p>Loading rules…</p>;
  const change = data.change;
  if (!change) return <ChooseRules data={data} wallet={wallet} />;

  const starterIds = new Set(data.starters.map((s) => s.rule.id));
  const all: Pick<RuleView, 'rule' | 'backtest'>[] = [
    ...data.accepted,
    ...data.proposed,
    ...data.starters,
  ];
  const byId = new Map(all.map((r) => [r.rule.id, r]));
  const rows = [
    ...change.add.map((id) => ({ id, kind: 'add' as const, view: byId.get(id) })),
    ...change.remove.map((id) => ({ id, kind: 'remove' as const, view: byId.get(id) })),
  ];
  const connected = publicKey?.toBase58() ?? null;
  const mismatch = connected !== null && connected !== wallet;
  // Starter rules belong to no wallet's history, so any wallet can sign them for itself.
  const onlyStarters =
    change.remove.length === 0 &&
    change.add.length > 0 &&
    change.add.every((id) => starterIds.has(id));
  const busy = step.kind === 'signing' || step.kind === 'confirming' || step.kind === 'recording';

  async function sign() {
    if (!publicKey || !change) return;
    setStep({ kind: 'signing' });
    let sig: string | undefined;
    try {
      const ix = upsertRulebookIx(
        publicKey,
        new PublicKey(PROGRAM_ID),
        change.rules_hash,
        change.rule_count,
      );
      const latest = await connection.getLatestBlockhash('confirmed');
      const tx = new Transaction({ feePayer: publicKey, ...latest }).add(ix);
      sig = await sendTransaction(tx, connection);
      setStep({ kind: 'confirming', sig });
      const conf = await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
      if (conf.value.err) throw new Error(`Transaction failed: ${JSON.stringify(conf.value.err)}`);
      setStep({ kind: 'recording', sig });
      const res = await fetch(`${SERVER_URL}/api/rules/accepted`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wallet, add: change.add, remove: change.remove }),
      });
      const body = (await res.json()) as { onchain_version?: number; error?: string };
      if (!res.ok) throw new Error(body.error ?? `Server error ${res.status}`);
      setStep({ kind: 'done', sig, version: body.onchain_version ?? 0 });
    } catch (e) {
      setStep({ kind: 'error', message: (e as Error).message, ...(sig ? { sig } : {}) });
    }
  }

  return (
    <>
      <h1>Sign your rulebook change</h1>
      <p className="sub">
        Wallet <code>{wallet}</code>
      </p>

      <div className="card scroll">
        <table>
          <thead>
            <tr>
              <th>Change</th>
              <th>Rule</th>
              <th>n</th>
              <th>Losses avoided</th>
              <th>Gains missed</th>
              <th>Net effect</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, kind, view }) => (
              <tr key={`${kind}:${id}`}>
                <td>
                  <span className={`tag ${kind}`}>{kind === 'add' ? 'ADD' : 'REMOVE'}</span>
                  {starterIds.has(id) && <div className="n">starter</div>}
                </td>
                <td>
                  <strong>{view ? `${view.rule.action} ${ruleText(view.rule)}` : id}</strong>
                  {view && <div className="n">{view.rule.reason}</div>}
                </td>
                <BacktestCells b={view?.backtest ?? null} />
              </tr>
            ))}
          </tbody>
        </table>
        <p className="n">
          Backtests replay this wallet’s past closed positions: a rule would have skipped the trades
          it fires on. n is the number of positions with a known result. Past results, not a
          prediction.
        </p>
      </div>

      {change.problems.length > 0 ? (
        <p className="error">This change cannot be signed: {change.problems.join('; ')}.</p>
      ) : (
        <div className="card">
          <p>
            After signing, your rulebook will hold <strong>{change.rule_count}</strong> rule
            {change.rule_count === 1 ? '' : 's'} with hash <code>{change.rules_hash}</code>
            {data.onchain ? ` (now version ${data.onchain.version}).` : ' (first version).'}
          </p>
          <div className="row">
            <WalletMultiButton />
            <button
              className="primary"
              disabled={!connected || mismatch || busy || step.kind === 'done'}
              onClick={() => void sign()}
            >
              {step.kind === 'signing'
                ? 'Approve in your wallet…'
                : step.kind === 'confirming'
                  ? 'Confirming…'
                  : step.kind === 'recording'
                    ? 'Recording…'
                    : 'Sign on devnet'}
            </button>
          </div>
          {mismatch && (
            <p className="error">
              The connected wallet {short(connected)} is not {short(wallet)}. Connect the wallet
              this rulebook belongs to.
              {onlyStarters && connected && (
                <>
                  {' '}
                  Or{' '}
                  <Link
                    href={`/sign?wallet=${connected}&add=${encodeURIComponent(change.add.join(','))}`}
                  >
                    sign these starter rules for {short(connected)} instead
                  </Link>
                  .
                </>
              )}
            </p>
          )}
          <p className="n">
            You sign in your own wallet. The transaction only stores your rules hash in your
            rulebook account{' '}
            <a href={explorerAddr(data.rulebook_pda)}>{short(data.rulebook_pda)}</a>. It moves no
            funds apart from the devnet fee and, the first time, the account’s rent.
          </p>
        </div>
      )}

      {step.kind === 'done' && (
        <div className="ok">
          Signed. Rulebook version {step.version} is on-chain:{' '}
          <a href={explorerTx(step.sig)}>{short(step.sig)}</a>.{' '}
          <Link href={`/record/${wallet}`}>See your record</Link>.
        </div>
      )}
      {step.kind === 'error' && (
        <div className="error">
          {step.message}
          {step.sig && (
            <>
              {' '}
              Transaction: <a href={explorerTx(step.sig)}>{short(step.sig)}</a>.
            </>
          )}
        </div>
      )}
    </>
  );
}
