/** Shapes returned by the Oasis server API (server/src/api/web.ts). */
export interface Rule {
  id: string;
  feature: string;
  op: string;
  value: number | [number, number];
  action: 'BLOCK' | 'CAUTION';
  reason: string;
}

export interface Backtest {
  n: number;
  no_data: number;
  skipped: number;
  skipped_losses: number;
  skipped_wins: number;
  losses_avoided_usd: number;
  gains_missed_usd: number;
  net_effect_usd: number;
}

export interface RuleView {
  rule: Rule;
  status: 'PROPOSED' | 'ACCEPTED' | 'REMOVED';
  backtest: Backtest | null;
  onchain_version: number | null;
}

export interface OnchainRulebook {
  pda: string;
  authority: string;
  version: number;
  rules_hash: string;
  rule_count: number;
  updated_at: number;
}

export interface RulesResponse {
  wallet: string;
  program_id: string;
  rulebook_pda: string;
  accepted: RuleView[];
  proposed: RuleView[];
  /** Standard-band rules the wallet can adopt without its own history. */
  starters: { rule: Rule; backtest: Backtest }[];
  rules_hash: string;
  onchain: OnchainRulebook | null;
  hash_match: boolean | null;
  review: { rule_id: string; n: number; net_effect_usd: number; flag_for_removal: boolean }[];
  change: {
    add: string[];
    remove: string[];
    problems: string[];
    rules: Rule[];
    rule_count: number;
    rules_hash: string;
  } | null;
}

export interface Hit {
  n: number;
  right: number;
  wrong: number;
  neutral: number;
  hit_rate: number | null;
}

export interface VerdictView {
  seq: number;
  token: string;
  side: string;
  size_usd: number;
  decision: string;
  decided_by: string;
  horizon_hours: number;
  return_pct: number | null;
  result: string | null;
  committed_url: string | null;
  settled_url: string | null;
}

export interface RecordResponse {
  wallet: string;
  positions: number;
  scoreboard: {
    actual: { n: number; pnl_usd: number };
    follow_the_judge: { n: number; pnl_usd: number; graded: number; ungraded: number };
    hold_sol: { n: number; pnl_usd: number; missing: number };
  };
  top_patterns: {
    feature: string;
    band: string;
    n: number;
    wins: number;
    losses: number;
    win_rate: number | null;
    total_pnl_usd: number | null;
    trades: {
      token: string;
      entry_ts: number;
      realized_pnl_usd: number | null;
      verdict: string | null;
    }[];
  }[];
  rules: {
    accepted: { rule: Rule; onchain_version: number | null }[];
    rulebook_pda: string;
    rulebook_url: string;
    onchain: OnchainRulebook | null;
  };
  track_record: {
    committed: number;
    settled: number;
    open: number;
    hit_rate: Hit;
    by_decider: Record<string, Hit>;
    vs_hold_sol: { n: number; follow_verdicts_usd: number; hold_sol_usd: number };
    verdicts: VerdictView[];
    seq_gaps: Record<string, number[]>;
  };
}
