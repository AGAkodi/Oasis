//! Program tests (TODO phase 7) on LiteSVM, against the built `target/deploy/oasis.so`.
//! Run with `anchor test` (or `anchor build && cargo test -p oasis --test program`).
use anchor_lang::{
    prelude::{AccountMeta, Clock, Pubkey},
    solana_program::instruction::Instruction,
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use litesvm::LiteSVM;
use oasis::{accounts as acc, instruction as ix, Rulebook, Verdict};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

const SO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/oasis.so");
const SYSTEM: Pubkey = Pubkey::new_from_array([0; 32]);

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &oasis::ID).0
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    agent: Keypair,
    user: Keypair,
}

impl Env {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program_from_file(oasis::ID, SO).expect("build the program first: anchor build");
        let (admin, agent, user) = (Keypair::new(), Keypair::new(), Keypair::new());
        for k in [&admin, &agent, &user] {
            svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        }
        let mut env = Env { svm, admin, agent, user };
        let agent_key = env.agent.pubkey();
        env.send(
            &[&env.admin.insecure_clone()],
            acc::InitConfig {
                admin: env.admin.pubkey(),
                config: pda(&[b"config"]),
                system_program: SYSTEM,
            }
            .to_account_metas(None),
            ix::InitConfig { agent: agent_key }.data(),
        )
        .unwrap();
        env
    }

    fn send(&mut self, signers: &[&Keypair], accounts: Vec<AccountMeta>, data: Vec<u8>) -> Result<(), String> {
        let instruction = Instruction { program_id: oasis::ID, accounts, data };
        let payer = signers[0].pubkey();
        let msg = Message::new(&[instruction], Some(&payer));
        let tx = Transaction::new(signers, msg, self.svm.latest_blockhash());
        let res = self.svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{:?}", e.meta.logs));
        self.svm.expire_blockhash();
        res
    }

    fn upsert(&mut self, signer: &Keypair, owner: Pubkey, count: u16) -> Result<(), String> {
        self.send(
            &[signer],
            acc::UpsertRulebook {
                user: signer.pubkey(),
                rulebook: pda(&[b"rulebook", owner.as_ref()]),
                system_program: SYSTEM,
            }
            .to_account_metas(None),
            ix::UpsertRulebook { rules_hash: [count as u8; 32], rule_count: count }.data(),
        )
    }

    fn commit(&mut self, signer: &Keypair, seq: u64, horizon_secs: u32) -> Result<(), String> {
        let user = self.user.pubkey();
        self.send(
            &[signer],
            acc::CommitVerdict {
                agent: signer.pubkey(),
                config: pda(&[b"config"]),
                user,
                counter: pda(&[b"counter", user.as_ref()]),
                verdict: pda(&[b"verdict", user.as_ref(), &seq.to_le_bytes()]),
                system_program: SYSTEM,
            }
            .to_account_metas(None),
            ix::CommitVerdict {
                seq,
                token_mint: Pubkey::new_unique(),
                side: 0,
                decision: 2,
                confidence_bps: 7_500,
                rulebook_version: 1,
                evidence_hash: [9; 32],
                entry_price_e9: 1_000_000,
                horizon_secs,
            }
            .data(),
        )
    }

    fn settle(&mut self, signer: &Keypair, seq: u64) -> Result<(), String> {
        let user = self.user.pubkey();
        self.send(
            &[signer],
            acc::SettleVerdict {
                agent: signer.pubkey(),
                config: pda(&[b"config"]),
                user,
                verdict: pda(&[b"verdict", user.as_ref(), &seq.to_le_bytes()]),
            }
            .to_account_metas(None),
            ix::SettleVerdict { seq, outcome_price_e9: 900_000, result: 1 }.data(),
        )
    }

    fn read<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        let a = self.svm.get_account(key).expect("account exists");
        T::try_deserialize(&mut a.data.as_slice()).unwrap()
    }

    fn advance(&mut self, secs: i64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp += secs;
        self.svm.set_sysvar(&c);
    }
}

#[test]
fn rulebook_create_and_update_by_owner() {
    let mut e = Env::new();
    let user = e.user.insecure_clone();
    e.upsert(&user, user.pubkey(), 2).unwrap();
    let rb: Rulebook = e.read(&pda(&[b"rulebook", user.pubkey().as_ref()]));
    assert_eq!((rb.version, rb.rule_count, rb.authority), (1, 2, user.pubkey()));
    e.upsert(&user, user.pubkey(), 3).unwrap();
    let rb: Rulebook = e.read(&pda(&[b"rulebook", user.pubkey().as_ref()]));
    assert_eq!((rb.version, rb.rule_count, rb.rules_hash), (2, 3, [3; 32]));
}

#[test]
fn rulebook_update_by_someone_else_fails() {
    let mut e = Env::new();
    let user = e.user.insecure_clone();
    e.upsert(&user, user.pubkey(), 2).unwrap();
    let other = Keypair::new();
    e.svm.airdrop(&other.pubkey(), 1_000_000_000).unwrap();
    // Someone else passes the user's rulebook: the PDA seeds are tied to the signer.
    assert!(e.upsert(&other, user.pubkey(), 9).is_err());
    let rb: Rulebook = e.read(&pda(&[b"rulebook", user.pubkey().as_ref()]));
    assert_eq!((rb.version, rb.rule_count), (1, 2));
}

#[test]
fn commit_in_order_works() {
    let mut e = Env::new();
    let agent = e.agent.insecure_clone();
    e.commit(&agent, 0, 60).unwrap();
    e.commit(&agent, 1, 60).unwrap();
    let v: Verdict = e.read(&pda(&[b"verdict", e.user.pubkey().as_ref(), &1u64.to_le_bytes()]));
    assert_eq!((v.seq, v.decision, v.confidence_bps, v.settled), (1, 2, 7_500, false));
}

#[test]
fn skipped_seq_fails() {
    let mut e = Env::new();
    let agent = e.agent.insecure_clone();
    e.commit(&agent, 0, 60).unwrap();
    let err = e.commit(&agent, 2, 60).unwrap_err();
    assert!(err.contains("WrongSeq"), "{err}");
}

#[test]
fn non_agent_commit_fails() {
    let mut e = Env::new();
    let user = e.user.insecure_clone();
    let err = e.commit(&user, 0, 60).unwrap_err();
    assert!(err.contains("Unauthorized"), "{err}");
}

#[test]
fn early_settle_fails() {
    let mut e = Env::new();
    let agent = e.agent.insecure_clone();
    e.commit(&agent, 0, 3_600).unwrap();
    e.advance(3_599);
    let err = e.settle(&agent, 0).unwrap_err();
    assert!(err.contains("TooEarly"), "{err}");
    e.advance(1);
    e.settle(&agent, 0).unwrap();
    let v: Verdict = e.read(&pda(&[b"verdict", e.user.pubkey().as_ref(), &0u64.to_le_bytes()]));
    assert_eq!((v.settled, v.outcome_price_e9, v.result), (true, 900_000, 1));
}

#[test]
fn double_settle_fails() {
    let mut e = Env::new();
    let agent = e.agent.insecure_clone();
    e.commit(&agent, 0, 60).unwrap();
    e.advance(60);
    e.settle(&agent, 0).unwrap();
    let err = e.settle(&agent, 0).unwrap_err();
    assert!(err.contains("AlreadySettled"), "{err}");
}
