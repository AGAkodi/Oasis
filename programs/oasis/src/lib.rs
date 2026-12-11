//! Oasis on-chain record (devnet).
//!
//! - A trader signs their own rulebook: only the hash of their accepted rules and a version.
//! - The Oasis agent commits every `check_trade` verdict before its outcome is known, in strict
//!   per-user sequence, and settles it only after the verdict's horizon has passed, exactly once.
//!
//! The program holds no funds and moves no user tokens.
use anchor_lang::prelude::*;

declare_id!("57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi");

pub const SIDE_BUY: u8 = 0;
pub const SIDE_SELL: u8 = 1;
pub const DECISION_PROCEED: u8 = 0;
pub const DECISION_CAUTION: u8 = 1;
pub const DECISION_BLOCK: u8 = 2;
/// Settlement result, Oasis's own label: was the verdict right?
pub const RESULT_RIGHT: u8 = 1;
pub const RESULT_WRONG: u8 = 2;
pub const RESULT_NEUTRAL: u8 = 3;

#[program]
pub mod oasis {
    use super::*;

    /// Set the agent key allowed to commit and settle verdicts. Once.
    pub fn init_config(ctx: Context<InitConfig>, agent: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.agent = agent;
        c.bump = ctx.bumps.config;
        emit!(ConfigInitialized { admin: c.admin, agent });
        Ok(())
    }

    /// Create or update the signer's own rulebook. Bumps the version.
    pub fn upsert_rulebook(
        ctx: Context<UpsertRulebook>,
        rules_hash: [u8; 32],
        rule_count: u16,
    ) -> Result<()> {
        let user = ctx.accounts.user.key();
        let rb = &mut ctx.accounts.rulebook;
        if rb.version == 0 {
            rb.authority = user;
            rb.bump = ctx.bumps.rulebook;
        }
        require_keys_eq!(rb.authority, user, OasisError::Unauthorized);
        rb.version = rb.version.checked_add(1).ok_or(OasisError::Overflow)?;
        rb.rules_hash = rules_hash;
        rb.rule_count = rule_count;
        rb.updated_at = Clock::get()?.unix_timestamp;
        emit!(RulebookUpserted {
            user,
            version: rb.version,
            rules_hash,
            rule_count,
            updated_at: rb.updated_at,
        });
        Ok(())
    }

    /// Commit a verdict before its outcome is known. `seq` must equal the user's next sequence.
    #[allow(clippy::too_many_arguments)]
    pub fn commit_verdict(
        ctx: Context<CommitVerdict>,
        seq: u64,
        token_mint: Pubkey,
        side: u8,
        decision: u8,
        confidence_bps: u16,
        rulebook_version: u32,
        evidence_hash: [u8; 32],
        entry_price_e9: u64,
        horizon_secs: u32,
    ) -> Result<()> {
        require!(side <= SIDE_SELL, OasisError::BadEnum);
        require!(decision <= DECISION_BLOCK, OasisError::BadEnum);
        require!(confidence_bps <= 10_000, OasisError::BadEnum);

        let counter = &mut ctx.accounts.counter;
        counter.bump = ctx.bumps.counter;
        require!(seq == counter.next_seq, OasisError::WrongSeq);
        counter.next_seq = counter.next_seq.checked_add(1).ok_or(OasisError::Overflow)?;

        let now = Clock::get()?.unix_timestamp;
        let user = ctx.accounts.user.key();
        let v = &mut ctx.accounts.verdict;
        v.user = user;
        v.seq = seq;
        v.token_mint = token_mint;
        v.side = side;
        v.decision = decision;
        v.confidence_bps = confidence_bps;
        v.rulebook_version = rulebook_version;
        v.evidence_hash = evidence_hash;
        v.entry_price_e9 = entry_price_e9;
        v.horizon_secs = horizon_secs;
        v.committed_at = now;
        v.settled = false;
        v.outcome_price_e9 = 0;
        v.result = 0;
        v.bump = ctx.bumps.verdict;
        emit!(VerdictCommitted {
            user,
            seq,
            token_mint,
            side,
            decision,
            confidence_bps,
            rulebook_version,
            evidence_hash,
            entry_price_e9,
            horizon_secs,
            committed_at: now,
        });
        Ok(())
    }

    /// Settle a verdict once its horizon has passed. Only once.
    pub fn settle_verdict(
        ctx: Context<SettleVerdict>,
        seq: u64,
        outcome_price_e9: u64,
        result: u8,
    ) -> Result<()> {
        require!(
            (RESULT_RIGHT..=RESULT_NEUTRAL).contains(&result),
            OasisError::BadEnum
        );
        let v = &mut ctx.accounts.verdict;
        require!(!v.settled, OasisError::AlreadySettled);
        let now = Clock::get()?.unix_timestamp;
        let due = v
            .committed_at
            .checked_add(i64::from(v.horizon_secs))
            .ok_or(OasisError::Overflow)?;
        require!(now >= due, OasisError::TooEarly);
        v.settled = true;
        v.outcome_price_e9 = outcome_price_e9;
        v.result = result;
        emit!(VerdictSettled {
            user: v.user,
            seq,
            outcome_price_e9,
            result,
            settled_at: now,
        });
        Ok(())
    }
}

// ---------------------------------------------------------------- accounts

#[account]
#[derive(InitSpace)]
pub struct AgentConfig {
    pub admin: Pubkey,
    pub agent: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Rulebook {
    pub authority: Pubkey,
    pub version: u32,
    pub rules_hash: [u8; 32],
    pub rule_count: u16,
    pub updated_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Counter {
    pub next_seq: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Verdict {
    pub user: Pubkey,
    pub seq: u64,
    pub token_mint: Pubkey,
    pub side: u8,
    pub decision: u8,
    pub confidence_bps: u16,
    pub rulebook_version: u32,
    pub evidence_hash: [u8; 32],
    pub entry_price_e9: u64,
    pub horizon_secs: u32,
    pub committed_at: i64,
    pub settled: bool,
    pub outcome_price_e9: u64,
    pub result: u8,
    pub bump: u8,
}

// ---------------------------------------------------------------- contexts

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + AgentConfig::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, AgentConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpsertRulebook<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Rulebook::INIT_SPACE,
        seeds = [b"rulebook", user.key().as_ref()],
        bump
    )]
    pub rulebook: Account<'info, Rulebook>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(seq: u64)]
pub struct CommitVerdict<'info> {
    #[account(mut, address = config.agent @ OasisError::Unauthorized)]
    pub agent: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, AgentConfig>,
    /// CHECK: the trader the verdict is for. Only its key is used, as a PDA seed.
    pub user: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = agent,
        space = 8 + Counter::INIT_SPACE,
        seeds = [b"counter", user.key().as_ref()],
        bump
    )]
    pub counter: Account<'info, Counter>,
    #[account(
        init,
        payer = agent,
        space = 8 + Verdict::INIT_SPACE,
        seeds = [b"verdict", user.key().as_ref(), &seq.to_le_bytes()],
        bump
    )]
    pub verdict: Account<'info, Verdict>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(seq: u64)]
pub struct SettleVerdict<'info> {
    #[account(address = config.agent @ OasisError::Unauthorized)]
    pub agent: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, AgentConfig>,
    /// CHECK: the trader the verdict is for. Only its key is used, as a PDA seed.
    pub user: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"verdict", user.key().as_ref(), &seq.to_le_bytes()],
        bump = verdict.bump
    )]
    pub verdict: Account<'info, Verdict>,
}

// ---------------------------------------------------------------- events, errors

#[event]
pub struct ConfigInitialized {
    pub admin: Pubkey,
    pub agent: Pubkey,
}

#[event]
pub struct RulebookUpserted {
    pub user: Pubkey,
    pub version: u32,
    pub rules_hash: [u8; 32],
    pub rule_count: u16,
    pub updated_at: i64,
}

#[event]
pub struct VerdictCommitted {
    pub user: Pubkey,
    pub seq: u64,
    pub token_mint: Pubkey,
    pub side: u8,
    pub decision: u8,
    pub confidence_bps: u16,
    pub rulebook_version: u32,
    pub evidence_hash: [u8; 32],
    pub entry_price_e9: u64,
    pub horizon_secs: u32,
    pub committed_at: i64,
}

#[event]
pub struct VerdictSettled {
    pub user: Pubkey,
    pub seq: u64,
    pub outcome_price_e9: u64,
    pub result: u8,
    pub settled_at: i64,
}

#[error_code]
pub enum OasisError {
    #[msg("Signer is not allowed to do this")]
    Unauthorized,
    #[msg("seq must equal the user's next sequence number")]
    WrongSeq,
    #[msg("The verdict's horizon has not passed yet")]
    TooEarly,
    #[msg("The verdict is already settled")]
    AlreadySettled,
    #[msg("A field is outside its allowed values")]
    BadEnum,
    #[msg("Arithmetic overflow")]
    Overflow,
}
