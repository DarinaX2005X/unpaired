//! Supervised, disposable NU8 testnet wallet for a single chain of Ironwood notes.
use anyhow::{Context, Result, bail, ensure};
use orchard::{
    Note,
    keys::{FullViewingKey, Scope, SpendAuthorizingKey, SpendingKey},
    tree::MerkleHashOrchard,
};
use serde_json::json;
use std::{
    fs,
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::Path,
    time::Duration,
};
use tonic::transport::{Channel, ClientTlsConfig, Endpoint};
use zcash_address::unified::{Address, Container, Encoding, Receiver, Revision, Uitem};
use zcash_client_backend::proto::service::{
    compact_tx_streamer_client::CompactTxStreamerClient, *,
};
use zcash_primitives::transaction::{
    Transaction,
    builder::{BuildConfig, Builder, BundlePadding},
    fees::zip317,
};
use zcash_protocol::{
    consensus::{BranchId, NetworkType, TEST_NETWORK},
    memo::MemoBytes,
    value::Zatoshis,
};
mod public;
type Rpc = CompactTxStreamerClient<Channel>;
fn create(path: &str, bytes: &[u8]) -> Result<()> {
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::File::open(".")?.sync_all()?;
    Ok(())
}
fn ua(fvk: &FullViewingKey) -> Result<String> {
    Ok(Address::try_from_items(
        Revision::R0,
        vec![Uitem::Data(Receiver::Orchard(
            fvk.address_at(0u32, Scope::External).to_raw_address_bytes(),
        ))],
    )?
    .encode(&NetworkType::Test))
}
fn destination(s: &str) -> Result<orchard::Address> {
    ensure!(s.starts_with("utest1") && s.len() <= 2048);
    let (net, rev, a) = Address::decode(s)?;
    ensure!(
        net == NetworkType::Test && rev == Revision::R0,
        "expected R0 testnet address"
    );
    ensure!(a.encode(&net) == s);
    // ZIP 316 preference order. Never fall back to a transparent receiver,
    // and never silently discard unknown metadata or receiver types.
    ensure!(a.metadata_items().is_empty());
    let items = a.items();
    let b = match items.as_slice() {
        [Receiver::Orchard(b)] => b,
        [Receiver::Orchard(b), Receiver::Sapling(s)] => {
            ensure!(sapling_crypto::PaymentAddress::from_bytes(s).is_some());
            b
        }
        _ => bail!("expected Orchard with optional Sapling"),
    };
    Option::from(orchard::Address::from_raw_address_bytes(b)).context("bad receiver")
}
async fn connect() -> Result<(Rpc, u64)> {
    let endpoint = Endpoint::from_static("https://testnet.fastz.cash:443")
        .tls_config(ClientTlsConfig::new().with_webpki_roots())?
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(45));
    let mut c = Rpc::new(endpoint.connect().await?);
    let info = c.get_lightd_info(Empty {}).await?.into_inner();

    ensure!(
        info.chain_name == "test"
            && info.consensus_branch_id.to_lowercase() == "42e13092"
            && info.block_height >= 4726000,
        "unexpected chain"
    );
    let block = c.get_block(bid(info.block_height)).await?.into_inner();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_secs();
    ensure!(
        block.height == info.block_height && now.abs_diff(u64::from(block.time)) <= 21600,
        "stale tip"
    );
    Ok((c, info.block_height))
}
fn bid(height: u64) -> BlockId {
    BlockId {
        height,
        ..Default::default()
    }
}
async fn lookup(c: &mut Rpc, id: &str) -> Result<(Transaction, u64)> {
    let mut hash = hex::decode(id)?;
    ensure!(hash.len() == 32);
    hash.reverse();
    let raw = c
        .get_transaction(TxFilter {
            hash,
            ..Default::default()
        })
        .await?
        .into_inner();
    let tx = Transaction::read(&raw.data[..], BranchId::Nu8)?;
    ensure!(tx.txid().to_string() == id, "txid mismatch");
    Ok((tx, raw.height))
}
struct Found {
    iron: bool,
    index: usize,
    note: Note,
    memo: [u8; 512],
}
fn decode(tx: &Transaction, fvk: &FullViewingKey) -> Vec<Found> {
    let mut v = vec![];
    for (iron, b) in [(false, tx.orchard_bundle()), (true, tx.ironwood_bundle())] {
        if let Some(b) = b {
            for (index, _, note, _, memo) in b.decrypt_outputs_with_keys(&[
                fvk.to_ivk(Scope::External),
                fvk.to_ivk(Scope::Internal),
            ]) {
                if note.value().inner() > 0 {
                    v.push(Found {
                        iron,
                        index,
                        note,
                        memo,
                    })
                }
            }
        }
    }
    v
}
#[tokio::main]
async fn main() {
    // The read-only public check is a separate path: it is dispatched before any
    // profile, wallet file or signing code and never returns into `run`.
    if std::env::args().nth(1).as_deref() == Some("verify-public") {
        std::process::exit(public::main().await)
    }
    // Keep RPC diagnostics, wallet data and raw request bodies out of logs.
    if run().await.is_err() {
        println!("{}", json!({"error":"operation failed"}));
        std::process::exit(1)
    }
}
async fn run() -> Result<()> {
    ensure!(
        !std::env::current_dir()?
            .ancestors()
            .any(|dir| dir.join(".git").is_file() || dir.join(".git/HEAD").is_file()),
        "use separate wallet directory"
    );

    let args: Vec<_> = std::env::args().collect();
    ensure!(args.len() == 3);
    let profile = args[1].as_str();
    ensure!(matches!(profile, "sender" | "receiver"));
    let cmd = args[2].as_str();
    ensure!(matches!(
        cmd,
        "init" | "address" | "validate" | "reconcile" | "balance" | "lookup" | "send" | "tip"
    ));
    ensure!(cmd != "send" || profile == "sender");
    if cmd == "init" {
        fs::DirBuilder::new().mode(0o700).create(profile)?
    }
    ensure!(fs::symlink_metadata(profile)?.file_type().is_dir());
    std::env::set_current_dir(profile)?;
    if cmd == "init" {
        let sk = loop {
            if let Some(k) = Option::<SpendingKey>::from(SpendingKey::from_bytes(rand::random())) {
                break k;
            }
        };
        create("private.bin", sk.to_bytes())?;
        create("address.txt", ua(&FullViewingKey::from(&sk))?.as_bytes())?;
    }
    let sk = Option::<SpendingKey>::from(SpendingKey::from_bytes(
        fs::read("private.bin")?
            .try_into()
            .ok()
            .context("wallet length")?,
    ))
    .context("wallet decode")?;
    let fvk = FullViewingKey::from(&sk);
    let address = ua(&fvk)?;
    ensure!(
        address == fs::read_to_string("address.txt")?
            && destination(&address)? == fvk.address_at(0u32, Scope::External)
    );
    let input: serde_json::Value = if matches!(cmd, "tip" | "init" | "address") {
        json!({})
    } else {
        {
            let mut bytes = vec![];
            std::io::stdin().take(8193).read_to_end(&mut bytes)?;
            ensure!(bytes.len() <= 8192);
            serde_json::from_slice(&bytes)?
        }
    };
    if cmd == "address" || cmd == "init" {
        println!("{}", json!({"address":address}));
        return Ok(());
    }
    if cmd == "validate" {
        ensure!(profile == "sender");
        println!(
            "{}",
            json!({"valid":input["address"].as_str().is_some_and(|s|checked(s,&fvk).is_ok())})
        );
        return Ok(());
    }
    if cmd == "reconcile" {
        println!("{}", reconcile(txid(&input)?, &fvk, &input)?);
        return Ok(());
    }
    let (mut c, tip) = connect().await?;
    if cmd == "tip" {
        println!("{}", json!({"tip":tip}));
        return Ok(());
    }
    let id = txid(&input)?;
    let (tx, h) = lookup(&mut c, id).await?;
    let notes = decode(&tx, &fvk);
    ensure!(h > 0 && h <= tip, "transaction pending");
    if cmd == "lookup" {
        let mut stream = c
            .get_block_range(BlockRange {
                start: Some(bid(h)),
                end: Some(bid(h)),
                pool_types: vec![PoolType::Orchard as i32, PoolType::Ironwood as i32],
            })
            .await?
            .into_inner();
        let block = stream.message().await?.context("block")?;
        ensure!(
            block.height == h
                && block
                    .vtx
                    .iter()
                    .any(|t| t.txid.len() == 32 && t.txid().to_string() == id)
        );
        let v: Vec<_> = notes
            .iter()
            .map(|n| {
                let memo = if n.memo[0] < 0xf5 {
                    std::str::from_utf8(&n.memo)
                        .ok()
                        .map(|s| s.trim_end_matches('\0'))
                } else {
                    None
                };
                let pool = if n.iron { "Ironwood" } else { "Orchard" };
                json!({"pool":pool,"zats":n.note.value().inner(),"memo":memo})
            })
            .collect();
        println!(
            "{}",
            json!({"height":h,"txid":id,"confirmations":tip-h+1,"notes":v})
        );
        return Ok(());
    }
    ensure!(notes.len() == 1, "expected one spendable note");
    let n = &notes[0];
    let p = path(&mut c, id, h, tip, n, &fvk).await?;
    if cmd == "balance" {
        println!(
            "{}",
            json!({"txid":id,"zats":if p.is_some(){n.note.value().inner()}else{0},"spent":p.is_none(),"confirmations":tip-h+1,"tip":tip})
        );
        return Ok(());
    }
    ensure!(cmd == "send");
    ensure!(
        reconcile(id, &fvk, &input)?["status"] == "absent",
        "already reserved"
    );
    let dest = checked(input["address"].as_str().context("address")?, &fvk)?;
    let zats = input["zats"].as_u64().context("zats")?;
    let memo = input["memo"].as_str().context("memo")?;
    let tx = payment(&sk, n.note, p.context("spent")?, tip, dest, zats, memo)?;
    let mut raw = vec![];
    tx.write(&mut raw)?;
    // Only the process that exclusively creates and syncs this record may broadcast.
    create(&format!("spend-{id}.bin"), &raw)?;
    ensure!(reconcile(id, &fvk, &input)?["matches"] == true);
    let response = c
        .send_transaction(RawTransaction {
            data: raw,
            height: 0,
        })
        .await;
    if let Ok(reply) = response {
        let r = reply.into_inner();
        if r.error_code == 0 {
            create(&format!("ok-{id}"), b"")?
        }
    }
    println!("{}", reconcile(id, &fvk, &input)?);
    Ok(())
}
// Reconstruct one witness from the frontier before the funding block. Trust the
// configured service for consensus, but check continuity and both computed roots.
async fn path(
    c: &mut Rpc,
    id: &str,
    h: u64,
    tip: u64,
    n: &Found,
    fvk: &FullViewingKey,
) -> Result<Option<orchard::tree::MerklePath>> {
    use incrementalmerkletree::witness::IncrementalWitness;
    ensure!(n.iron, "only Ironwood inputs");
    ensure!(tip - h < 10000, "input too old for this demo");
    let state = c.get_tree_state(bid(h - 1)).await?.into_inner();
    ensure!(state.height == h - 1);
    let mut tree = state.ironwood_tree()?;
    let mut witness: Option<IncrementalWitness<MerkleHashOrchard, 32>> = None;
    let nullifier = n.note.nullifier(fvk);
    let mut blocks = c
        .get_block_range(BlockRange {
            start: Some(bid(h)),
            end: Some(bid(tip)),
            pool_types: vec![PoolType::Ironwood as i32],
        })
        .await?
        .into_inner();
    let mut next = h;
    let mut prev = hex::decode(&state.hash)?;
    prev.reverse();
    while let Some(b) = blocks.message().await? {
        ensure!(b.height == next && b.prev_hash == prev, "block gap");
        next += 1;
        prev = b.hash;
        for t in b.vtx {
            ensure!(t.txid.len() == 32);
            for (i, a) in t.ironwood_actions.iter().enumerate() {
                if a.nf().map_err(|_| anyhow::anyhow!("nullifier"))? == nullifier {
                    return Ok(None);
                }
                let cmx = a.cmx().map_err(|_| anyhow::anyhow!("bad commitment"))?;
                let leaf = MerkleHashOrchard::from_cmx(&cmx);
                tree.append(leaf).ok().context("tree full")?;
                if let Some(w) = witness.as_mut() {
                    w.append(leaf).ok().context("witness full")?
                }
                if b.height == h && t.txid().to_string() == id && i == n.index {
                    ensure!(
                        cmx == orchard::note::ExtractedNoteCommitment::from(n.note.commitment())
                    );
                    witness = IncrementalWitness::from_tree(tree.clone());
                }
            }
        }
    }
    ensure!(next == tip + 1);
    let end = c.get_tree_state(bid(tip)).await?.into_inner();
    let mut hash = hex::decode(end.hash.clone())?;
    hash.reverse();
    let root = end.ironwood_tree()?.root();
    let w = witness.context("missing note")?;
    ensure!(
        end.height == tip && hash == prev && w.root() == root && tree.root() == root,
        "chain changed"
    );
    Ok(Some(w.path().context("no witness")?.into()))
}
fn encoded_memo(text: &str) -> Result<MemoBytes> {
    Ok(if text.is_empty() {
        MemoBytes::empty()
    } else {
        MemoBytes::from_bytes(text.as_bytes())?
    })
}
fn valid_memo(memo: &str) -> bool {
    memo.len() <= 512 && !memo.ends_with('\0')
}
fn payment(
    sk: &SpendingKey,
    note: Note,
    path: orchard::tree::MerklePath,
    tip: u64,
    dest: orchard::Address,
    zats: u64,
    memo: &str,
) -> Result<Transaction> {
    use transparent::builder::{NoPqKeys, TransparentSigningSet};
    let fvk = FullViewingKey::from(sk);
    let target = u32::try_from(tip + 1)?.into();
    let anchor = path.root(note.commitment().into());
    let mut b = Builder::new(
        TEST_NETWORK,
        target,
        BuildConfig::Standard {
            orchard_anchor: None,
            sapling_anchor: None,
            ironwood_anchor: Some(anchor),
            orchard_padding: BundlePadding::DEFAULT,
            ironwood_padding: BundlePadding::DEFAULT,
        },
    );
    let fee = u64::from(zip317::minimum_fee(&TEST_NETWORK, target));
    ensure!(fee == 2000);
    ensure!(
        (1..=100_000_000).contains(&zats) && note.value().inner() > zats + fee,
        "amount"
    );
    ensure!(valid_memo(memo), "memo");
    let change = note.value().inner() - zats - fee;
    b.add_ironwood_spend::<zip317::FeeError>(fvk.clone(), note, path)?;
    b.add_ironwood_output::<zip317::FeeError>(
        Some(fvk.to_ovk(Scope::External)),
        dest,
        Zatoshis::from_u64(zats)?,
        encoded_memo(memo)?,
    )?;
    b.add_ironwood_output::<zip317::FeeError>(
        Some(fvk.to_ovk(Scope::Internal)),
        fvk.address_at(0u32, Scope::Internal),
        Zatoshis::from_u64(change)?,
        MemoBytes::empty(),
    )?;
    let prover = zcash_proofs::prover::LocalTxProver::bundled();
    let result = b.build(
        &TransparentSigningSet::new(),
        &NoPqKeys,
        &[],
        &[SpendAuthorizingKey::from(sk)],
        rand::rng(),
        &prover,
        &prover,
        &zip317::FeeRule::standard(),
    )?;
    let tx = result.transaction();
    ensure!(
        tx.consensus_branch_id() == BranchId::Nu8
            && tx.ironwood_bundle().is_some()
            && tx.transparent_bundle().is_none()
    );
    Ok(tx.clone())
}
fn checked(s: &str, sender: &FullViewingKey) -> Result<orchard::Address> {
    let dest = destination(s)?;
    // A self-payment would create two locally spendable notes, breaking the single-input model.
    ensure!(sender.scope_for_address(&dest).is_none());
    ensure!(
        fs::symlink_metadata("../allow-testnet-receivers").is_ok_and(|m| m.file_type().is_file())
            || (fs::symlink_metadata("../receiver/address.txt")?
                .file_type()
                .is_file()
                && s == fs::read_to_string("../receiver/address.txt")?)
    );
    Ok(dest)
}
fn txid(input: &serde_json::Value) -> Result<&str> {
    let id = input["txid"].as_str().context("txid")?;
    ensure!(
        id.len() == 64
            && id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    );
    Ok(id)
}
fn reconcile(
    id: &str,
    fvk: &FullViewingKey,
    input: &serde_json::Value,
) -> Result<serde_json::Value> {
    let record = format!("spend-{id}.bin");
    if !Path::new(&record).try_exists()? {
        return Ok(json!({"status":"absent","txid":null,"matches":false}));
    }
    let tx = Transaction::read(&fs::read(record)?[..], BranchId::Nu8)?;
    let outputs = tx
        .ironwood_bundle()
        .context("bundle")?
        .recover_outputs_with_ovks(&[fvk.to_ovk(Scope::External)]);
    let matches = if let [(_, _, n, a, m)] = outputs.as_slice() {
        input["address"]
            .as_str()
            .and_then(|s| destination(s).ok())
            .as_ref()
            == Some(a)
            && input["zats"].as_u64() == Some(n.value().inner())
            && input["memo"].as_str().is_some_and(|text| {
                valid_memo(text) && encoded_memo(text).is_ok_and(|b| b.into_bytes() == *m)
            })
    } else {
        false
    };
    let status = if Path::new(&format!("ok-{id}")).try_exists()? {
        "submitted"
    } else {
        "unknown"
    };
    Ok(json!({"matches":matches,"status":status,"txid":tx.txid().to_string()}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn synthetic() -> FullViewingKey {
        loop {
            if let Some(k) = Option::<SpendingKey>::from(SpendingKey::from_bytes(rand::random())) {
                return FullViewingKey::from(&k);
            }
        }
    }
    #[test]
    fn reject_mainnet_transparent_and_self_destinations() {
        let key = synthetic();
        let ua = ua(&key).unwrap();
        assert_eq!(
            destination(&ua).unwrap(),
            key.address_at(0u32, Scope::External)
        );
        let (_, _, a) = Address::decode(&ua).unwrap();
        assert!(destination(&a.encode(&NetworkType::Main)).is_err());
        let mut items: Vec<_> = a.items().into_iter().map(Uitem::Data).collect();
        items.push(Uitem::Data(Receiver::P2pkh([0u8; 20])));
        let mixed = Address::try_from_items(Revision::R0, items).unwrap();
        assert!(destination(&mixed.encode(&NetworkType::Test)).is_err());
        assert!(destination("tm-invalid").is_err());
        assert!(destination(&format!("{ua}x")).is_err());
        assert!(checked(&ua, &key).is_err());
    }
    // Public interoperability vector. See README for the reproducible source.
    // Never send funds to a public fixture.
    const NOIR_UA: &str = "utest1dumh7z6x5xf4ay3wnkvc60uru4hu54y55u0t3xm78v2cqs5nk0zhsqspa4dqcpcj82hmtt049f30kx5z58yzxg3d7y3lpy69pg9vsdy7hdh2qfw8jj2u6vd46ztw7tzf88lydf8p3w7nre6zenfqeayq4e4njagajwvrmelywq76akhk";
    const NOIR_ORCHARD: &str = "utest1sncndplmjvr6mfwtlevyugt95ywzr46f8yesvyvjgzyq5zj2nel3u8whfcuccz37wz4jjkn5pgszsn74fjc9s2gkrqfjw6l6hsh42cfg";

    #[test]
    fn noir_wallet_v2_3_selects_orchard() -> Result<()> {
        let selected = destination(NOIR_UA)?;
        assert_eq!(selected, destination(NOIR_ORCHARD)?);
        let (_, _, ua) = Address::decode(NOIR_UA)?;
        assert_eq!(ua.items().len(), 2);
        assert!(destination(&ua.encode(&NetworkType::Main)).is_err());
        let mut items: Vec<_> = ua.items().into_iter().map(Uitem::Data).collect();
        items.push(Uitem::Data(Receiver::P2pkh([0; 20])));
        let mixed = Address::try_from_items(Revision::R0, items)?;
        assert!(destination(&mixed.encode(&NetworkType::Test)).is_err());
        Ok(())
    }

    fn dual(key: &FullViewingKey, sapling: [u8; 43]) -> Result<String> {
        let orchard = key.address_at(0u32, Scope::External).to_raw_address_bytes();
        Ok(Address::try_from_items(
            Revision::R0,
            vec![
                Uitem::Data(Receiver::Sapling(sapling)),
                Uitem::Data(Receiver::Orchard(orchard)),
            ],
        )?
        .encode(&NetworkType::Test))
    }

    #[test]
    fn reject_invalid_alternates_and_self_payments() -> Result<()> {
        let key = synthetic();
        let (_, _, ua) = Address::decode(NOIR_UA)?;
        let items = ua.items();
        let [_, Receiver::Sapling(other)] = items.as_slice() else {
            bail!("unexpected fixture")
        };
        let self_address = dual(&key, *other)?;
        assert_eq!(destination(&self_address)?, key.address_at(0u32, Scope::External));
        assert!(checked(&self_address, &key).is_err());
        assert!(destination(&dual(&key, [255; 43])?).is_err());
        let sapling_only = Address::try_from_items(
            Revision::R0,
            vec![Uitem::Data(Receiver::Sapling(*other))],
        )?;
        assert!(destination(&sapling_only.encode(&NetworkType::Test)).is_err());
        Ok(())
    }

    #[test]
    fn memo_limits_and_empty_marker() {
        assert!(valid_memo(&"🪴".repeat(128)));
        assert!(!valid_memo(&format!("{}a", "🪴".repeat(128))));
        assert!(!valid_memo("test\0"));
        assert_eq!(encoded_memo("").unwrap().into_bytes()[0], 0xf6);
    }
    #[test]
    fn txid_cannot_escape_profile() {
        for invalid in ["../", &"A".repeat(64), &"0".repeat(63), &"/".repeat(64)] {
            assert!(txid(&json!({"txid":invalid})).is_err());
        }
        assert!(txid(&json!({"txid":"ab".repeat(32)})).is_ok());
    }
    #[test]
    fn json_input_cannot_carry_non_utf8_memo() {
        // A lone surrogate never decodes, so the adapter must reject it before reserving a note.
        assert!(serde_json::from_str::<serde_json::Value>(r#"{"memo":"\ud800"}"#).is_err());
        let memo = "a\0b";
        assert!(valid_memo(memo));
        let bytes = encoded_memo(memo).unwrap().into_bytes();
        assert_eq!(&bytes[..3], memo.as_bytes());
        assert!(bytes[3..].iter().all(|b| *b == 0));
        assert!(encoded_memo(&"x".repeat(513)).is_err());
    }
    // No network, persisted keys or broadcast. A single synthetic leaf forms the entire tree.
    fn funded(value: u64) -> (SpendingKey, Note, orchard::tree::MerklePath) {
        use incrementalmerkletree::{frontier::CommitmentTree, witness::IncrementalWitness};
        use orchard::{
            note::{NoteVersion, RandomSeed, Rho},
            value::NoteValue,
        };
        let sk = loop {
            if let Some(k) = Option::<SpendingKey>::from(SpendingKey::from_bytes(rand::random())) {
                break k;
            }
        };
        let from = FullViewingKey::from(&sk);
        let rho = Rho::from_bytes(&[0; 32]).unwrap();
        let note = Note::from_parts(
            from.address_at(0u32, Scope::External),
            NoteValue::from_raw(value),
            rho,
            RandomSeed::from_bytes(rand::random(), &rho).unwrap(),
            NoteVersion::V3,
        )
        .unwrap();
        let mut tree = CommitmentTree::<MerkleHashOrchard, 32>::empty();
        tree.append(MerkleHashOrchard::from_cmx(&note.commitment().into()))
            .unwrap();
        let path = IncrementalWitness::from_tree(tree).unwrap().path().unwrap();
        (sk, note, path.into())
    }
    #[test]
    fn payment_refuses_bad_amounts_and_memos_before_signing() {
        let (sk, note, path) = funded(200_000_000);
        let to = synthetic().address_at(0u32, Scope::External);
        let pay =
            |zats: u64, memo: &str| payment(&sk, note, path.clone(), 4_756_490, to, zats, memo);
        for zats in [0, 100_000_001, u64::MAX] {
            assert!(pay(zats, "").is_err());
        }
        // The fee is 2,000 zats and the change must stay positive.
        let (small_sk, small, small_path) = funded(12_000);
        assert!(payment(&small_sk, small, small_path, 4_756_490, to, 10_000, "").is_err());
        for memo in ["x\0".to_string(), "x".repeat(513), format!("{}a", "🪴".repeat(128))] {
            assert!(pay(10_000, &memo).is_err());
        }
    }
    #[test]
    fn offline_ironwood_payment_round_trip() -> Result<()> {
        let (sk, note, path) = funded(12_500_000);
        let from = FullViewingKey::from(&sk);
        let to = synthetic();
        let other = sapling_crypto::zip32::ExtendedSpendingKey::master(&[17; 32])
            .context("invalid test key")?.default_address().1.to_bytes();
        let target = destination(&dual(&to, other)?)?;
        let tx = payment(
            &sk,
            note,
            path,
            4_756_490,
            target,
            1_000_000,
            "test memo",
        )?;
        let mut raw = vec![];
        tx.write(&mut raw)?;
        let read = Transaction::read(&raw[..], BranchId::Nu8)?;
        assert_eq!(read.txid(), tx.txid());
        let received = decode(&read, &to);
        assert_eq!(received.len(), 1);
        assert!(received[0].iron);
        assert_eq!(received[0].note.value().inner(), 1_000_000);
        assert_eq!(received[0].memo, encoded_memo("test memo")?.into_bytes());
        let change = decode(&read, &from);
        assert_eq!(change.len(), 1);
        assert_eq!(change[0].note.value().inner(), 11_498_000);
        assert!(decode(&read, &synthetic()).is_empty());
        Ok(())
    }
}
