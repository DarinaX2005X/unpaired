//! `taz verify-public`: a read-only check of transactions that are already public.
//!
//! This path is separate from the sender and receiver commands. `main` dispatches
//! here before any profile handling, and nothing in this module reads or writes a
//! file, opens a wallet or profile directory, holds a key, signs or broadcasts.
//! It reads one JSON request on standard input and prints one JSON report.
//!
//! `--offline` decodes transaction bytes supplied in the request and checks them
//! against the recorded IDs and heights without any network access.
//! `--online` asks the hard-coded public lightwalletd service for the network
//! info, the compact block at each recorded height and, unless `fetchRaw` is
//! false, the raw transaction. The service is trusted for chain data: this is a
//! consistency check against one server, not consensus or proof-of-work validation.
use serde_json::{Map, Value, json};
use std::{future::Future, io::Read, time::Duration};
use tonic::transport::{Channel, ClientTlsConfig, Endpoint};
use zcash_client_backend::proto::{
    compact_formats::CompactBlock,
    service::{
        BlockId, BlockRange, Empty, LightdInfo, PoolType, RawTransaction, TxFilter,
        compact_tx_streamer_client::CompactTxStreamerClient,
    },
};
use zcash_primitives::transaction::Transaction;
use zcash_protocol::{
    consensus::BranchId,
    value::{BalanceError, Zatoshis},
};

/// The same public service the wallet commands use.
pub const ENDPOINT: &str = "https://testnet.fastz.cash:443";
const CHAIN: &str = "test";
const BRANCH: &str = "42e13092";
const CONNECT: Duration = Duration::from_secs(10);
const REQUEST: Duration = Duration::from_secs(20);
const MAX_RECORDS: usize = 8;
const MAX_INPUT: u64 = 1 << 20;

pub const EXIT_VERIFIED: i32 = 0;
pub const EXIT_MISMATCH: i32 = 1;
pub const EXIT_UNAVAILABLE: i32 = 2;
pub const EXIT_INVALID: i32 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Status {
    Pass,
    Fail,
    Unavailable,
    Info,
}

#[derive(Debug)]
struct Check {
    id: &'static str,
    status: Status,
    detail: String,
}

fn check(id: &'static str, status: Status, detail: impl Into<String>) -> Check {
    Check {
        id,
        status,
        detail: detail.into(),
    }
}

fn verdict(ok: bool, id: &'static str, pass: impl Into<String>, fail: impl Into<String>) -> Check {
    if ok {
        check(id, Status::Pass, pass)
    } else {
        check(id, Status::Fail, fail)
    }
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Outcome {
    Verified,
    Decoded,
    Mismatch,
    Unavailable,
}

impl Outcome {
    fn name(self) -> &'static str {
        match self {
            Outcome::Verified => "verified",
            Outcome::Decoded => "decoded",
            Outcome::Mismatch => "mismatch",
            Outcome::Unavailable => "unavailable",
        }
    }
    pub fn exit_code(self) -> i32 {
        match self {
            Outcome::Verified | Outcome::Decoded => EXIT_VERIFIED,
            Outcome::Mismatch => EXIT_MISMATCH,
            Outcome::Unavailable => EXIT_UNAVAILABLE,
        }
    }
}

/// Any failed check is a mismatch; otherwise any missing answer leaves the result unavailable.
fn outcome(checks: &[Check], success: Outcome) -> Outcome {
    if checks.iter().any(|c| c.status == Status::Fail) {
        Outcome::Mismatch
    } else if checks.iter().any(|c| c.status == Status::Unavailable) {
        Outcome::Unavailable
    } else {
        success
    }
}

fn worst(outcomes: impl IntoIterator<Item = Outcome>, success: Outcome) -> Outcome {
    let all: Vec<_> = outcomes.into_iter().collect();
    if all.contains(&Outcome::Mismatch) {
        Outcome::Mismatch
    } else if all.contains(&Outcome::Unavailable) {
        Outcome::Unavailable
    } else {
        success
    }
}

#[derive(Debug, Clone)]
struct Record {
    label: String,
    txid: String,
    /// The transaction ID in protocol byte order, as lightwalletd expects it.
    id: [u8; 32],
    height: u64,
    raw: Option<Vec<u8>>,
}

#[derive(Debug)]
struct Request {
    records: Vec<Record>,
    fetch_raw: bool,
    include_raw: bool,
}

fn parse(bytes: &[u8], online: bool) -> Result<Request, String> {
    let v: Value = serde_json::from_slice(bytes).map_err(|_| "request is not valid JSON")?;
    let obj = v.as_object().ok_or("request must be a JSON object")?;
    let known = ["network", "consensusBranchId", "records", "fetchRaw", "includeRaw"];
    if let Some(k) = obj.keys().find(|k| !known.contains(&k.as_str())) {
        return Err(format!("unknown request field {k}"));
    }
    if v["network"] != CHAIN {
        return Err("network must be \"test\" (Zcash public testnet)".into());
    }
    if v["consensusBranchId"] != BRANCH {
        return Err(format!("consensusBranchId must be \"{BRANCH}\" (NU8)"));
    }
    let flag = |name: &str, default: bool| match &v[name] {
        Value::Null => Ok(default),
        Value::Bool(b) => Ok(*b),
        _ => Err(format!("{name} must be a boolean")),
    };
    let fetch_raw = flag("fetchRaw", true)?;
    let include_raw = flag("includeRaw", false)?;
    if include_raw && !(online && fetch_raw) {
        return Err("includeRaw needs --online with fetchRaw".into());
    }
    let list = v["records"].as_array().ok_or("records must be an array")?;
    if list.is_empty() || list.len() > MAX_RECORDS {
        return Err(format!("records must hold 1 to {MAX_RECORDS} entries"));
    }
    let mut records: Vec<Record> = vec![];
    for (i, r) in list.iter().enumerate() {
        let n = i + 1;
        let label = r["label"].as_str().unwrap_or_default();
        if label.is_empty() || label.chars().count() > 80 || label.chars().any(char::is_control) {
            return Err(format!("record {n}: label must be 1 to 80 printable characters"));
        }
        let txid = r["txid"].as_str().unwrap_or_default();
        if txid.len() != 64
            || !txid
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(format!("record {n}: txid must be 64 lowercase hex characters"));
        }
        let mut id: [u8; 32] = hex::decode(txid)
            .map_err(|_| "txid")?
            .try_into()
            .map_err(|_| "txid")?;
        id.reverse();
        let height = r["height"]
            .as_u64()
            .filter(|h| (1..=u64::from(u32::MAX)).contains(h))
            .ok_or_else(|| format!("record {n}: height must be a positive block height"))?;
        let raw = match (&r["rawHex"], online) {
            (Value::Null, false) => {
                return Err(format!("record {n}: --offline needs rawHex transaction bytes"));
            }
            (Value::Null, true) => None,
            (Value::String(s), false) => Some(
                hex::decode(s).map_err(|_| format!("record {n}: rawHex is not hex"))?,
            ),
            _ => return Err(format!("record {n}: rawHex is only accepted with --offline")),
        };
        if records.iter().any(|o| o.txid == txid) {
            return Err(format!("record {n}: duplicate txid"));
        }
        records.push(Record {
            label: label.to_string(),
            txid: txid.to_string(),
            id,
            height,
            raw,
        });
    }
    Ok(Request {
        records,
        fetch_raw,
        include_raw,
    })
}

#[derive(Debug, Default)]
struct Shape {
    ironwood_actions: Option<usize>,
    fee: Option<u64>,
}

/// Decode transaction bytes and check what the public bytes can show.
fn inspect(raw: &[u8], rec: &Record, checks: &mut Vec<Check>, facts: &mut Map<String, Value>) -> Shape {
    let tx = match Transaction::read(raw, BranchId::Nu8) {
        Ok(tx) => tx,
        Err(_) => {
            checks.push(check(
                "decode",
                Status::Fail,
                format!("The {} bytes do not decode as a Zcash transaction.", raw.len()),
            ));
            return Shape::default();
        }
    };
    let version = format!("{:?}", tx.version());
    checks.push(check(
        "decode",
        Status::Pass,
        format!("{} bytes decode as a {version} transaction.", raw.len()),
    ));
    let recomputed = tx.txid().to_string();
    checks.push(verdict(
        recomputed == rec.txid,
        "txid",
        "The transaction ID recomputed from the bytes equals the recorded ID.",
        format!("The bytes hash to {recomputed}, not to the recorded ID."),
    ));
    let branch = format!("{:08x}", u32::from(tx.consensus_branch_id()));
    checks.push(verdict(
        branch == BRANCH,
        "branch",
        format!("The transaction commits to consensus branch {branch} (NU8)."),
        format!("The transaction commits to consensus branch {branch}, not {BRANCH}."),
    ));

    let (t_in, t_out) = tx
        .transparent_bundle()
        .map_or((0, 0), |b| (b.input_count(), b.output_count()));
    let sprout = tx.sprout_bundle().is_some();
    let sapling = tx
        .sapling_bundle()
        .map_or(0, |b| b.shielded_spends().len() + b.shielded_outputs().len());
    let orchard = tx.orchard_bundle().map(|b| b.actions().len());
    let ironwood = tx.ironwood_bundle().map(|b| b.actions().len());
    let other: Vec<String> = tx
        .uninterpreted_bundles()
        .keys()
        .map(|k| k.to_string())
        .collect();
    // Without transparent inputs the fee is public: the sum of the shielded value balances
    // (or the explicit fee entry in a v7 transaction). No previous outputs are looked up.
    let fee = tx
        .fee_paid(|_| Ok::<Option<Zatoshis>, BalanceError>(None))
        .ok()
        .flatten()
        .map(u64::from);
    let expiry = u32::from(tx.expiry_height());
    facts.insert("version".into(), json!(version));
    facts.insert("consensusBranchId".into(), json!(branch));
    facts.insert("transparentInputs".into(), json!(t_in));
    facts.insert("transparentOutputs".into(), json!(t_out));
    facts.insert("saplingSpendsAndOutputs".into(), json!(sapling));
    facts.insert("orchardActions".into(), json!(orchard.unwrap_or(0)));
    facts.insert("ironwoodActions".into(), json!(ironwood.unwrap_or(0)));
    facts.insert("expiryHeight".into(), json!(expiry));
    facts.insert("feeZats".into(), json!(fee));
    if !other.is_empty() {
        facts.insert("uninterpretedBundleTypes".into(), json!(other));
    }
    let shielded = orchard.is_some() || ironwood.is_some();
    checks.push(verdict(
        t_in == 0 && t_out == 0 && !sprout && sapling == 0 && shielded,
        "shape",
        format!(
            "Fully shielded: {} Ironwood and {} Orchard actions, no transparent inputs or outputs, no Sapling or Sprout parts.",
            ironwood.unwrap_or(0),
            orchard.unwrap_or(0)
        ),
        format!(
            "Not the expected fully shielded shape: {t_in} transparent inputs, {t_out} transparent outputs, {sapling} Sapling parts, Sprout {sprout}, Orchard or Ironwood bundle present {shielded}."
        ),
    ));
    checks.push(verdict(
        expiry == 0 || u64::from(expiry) >= rec.height,
        "expiry",
        format!("Expiry height {expiry} is not before the recorded height {}.", rec.height),
        format!("Expiry height {expiry} is before the recorded height {}, so it could not be mined there.", rec.height),
    ));
    if let Some(f) = fee {
        checks.push(check(
            "fee",
            Status::Info,
            format!("The transaction states a public fee of {f} zats."),
        ));
    }
    Shape {
        ironwood_actions: ironwood,
        fee,
    }
}

fn record_json(rec: &Record, checks: Vec<Check>, facts: Map<String, Value>, out: Outcome, raw: Option<&[u8]>) -> Value {
    let mut v = json!({
        "label": rec.label,
        "txid": rec.txid,
        "height": rec.height,
        "outcome": out.name(),
        "checks": checks_json(&checks),
        "facts": facts,
    });
    if let Some(raw) = raw {
        v["rawHex"] = json!(hex::encode(raw));
    }
    v
}

fn checks_json(checks: &[Check]) -> Value {
    Value::Array(
        checks
            .iter()
            .map(|c| {
                let status = match c.status {
                    Status::Pass => "pass",
                    Status::Fail => "fail",
                    Status::Unavailable => "unavailable",
                    Status::Info => "info",
                };
                json!({"id": c.id, "status": status, "detail": c.detail})
            })
            .collect(),
    )
}

fn host() -> &'static str {
    ENDPOINT.trim_start_matches("https://")
}

fn offline(req: &Request) -> (Outcome, Value) {
    let mut records = vec![];
    let mut outcomes = vec![];
    for rec in &req.records {
        let mut checks = vec![];
        let mut facts = Map::new();
        inspect(rec.raw.as_deref().unwrap_or_default(), rec, &mut checks, &mut facts);
        checks.push(check(
            "inclusion",
            Status::Info,
            "Offline mode: the mined height and the block were not checked.",
        ));
        let out = outcome(&checks, Outcome::Decoded);
        outcomes.push(out);
        records.push(record_json(rec, checks, facts, out, None));
    }
    let out = worst(outcomes, Outcome::Decoded);
    (
        out,
        json!({"mode": "offline", "outcome": out.name(), "records": records}),
    )
}

/// Everything the online check asks of the chain service. Errors carry a short public reason.
trait Source {
    async fn info(&mut self) -> Result<LightdInfo, String>;
    async fn block(&mut self, height: u64) -> Result<Option<CompactBlock>, String>;
    async fn raw(&mut self, id: &[u8; 32]) -> Result<RawTransaction, String>;
}

async fn bounded<T>(limit: Duration, f: impl Future<Output = Result<T, tonic::Status>>) -> Result<T, String> {
    match tokio::time::timeout(limit, f).await {
        Err(_) => Err(format!("no reply within {} seconds", limit.as_secs())),
        Ok(Err(status)) => Err(format!("server error {:?}", status.code())),
        Ok(Ok(v)) => Ok(v),
    }
}

struct Live(CompactTxStreamerClient<Channel>);

impl Source for Live {
    async fn info(&mut self) -> Result<LightdInfo, String> {
        Ok(bounded(REQUEST, self.0.get_lightd_info(Empty {})).await?.into_inner())
    }
    async fn block(&mut self, height: u64) -> Result<Option<CompactBlock>, String> {
        let at = || BlockId {
            height,
            ..Default::default()
        };
        let mut stream = bounded(
            REQUEST,
            self.0.get_block_range(BlockRange {
                start: Some(at()),
                end: Some(at()),
                pool_types: vec![PoolType::Orchard as i32, PoolType::Ironwood as i32],
            }),
        )
        .await?
        .into_inner();
        bounded(REQUEST, stream.message()).await
    }
    async fn raw(&mut self, id: &[u8; 32]) -> Result<RawTransaction, String> {
        Ok(bounded(
            REQUEST,
            self.0.get_transaction(TxFilter {
                hash: id.to_vec(),
                ..Default::default()
            }),
        )
        .await?
        .into_inner())
    }
}

async fn connect() -> Result<Live, String> {
    let endpoint = Endpoint::from_static(ENDPOINT)
        .tls_config(ClientTlsConfig::new().with_webpki_roots())
        .map_err(|_| "TLS setup failed")?
        .connect_timeout(CONNECT)
        .timeout(REQUEST);
    match tokio::time::timeout(CONNECT + Duration::from_secs(5), endpoint.connect()).await {
        Err(_) => Err(format!("no connection within {} seconds", CONNECT.as_secs())),
        Ok(Err(_)) => Err("could not connect".into()),
        Ok(Ok(channel)) => Ok(Live(CompactTxStreamerClient::new(channel))),
    }
}

fn unavailable_report(reason: &str, req: &Request) -> (Outcome, Value) {
    let checks = [check("server", Status::Unavailable, format!("{}: {reason}.", host()))];
    let records: Vec<_> = req
        .records
        .iter()
        .map(|r| {
            json!({"label": r.label, "txid": r.txid, "height": r.height,
                   "outcome": "unavailable", "checks": [], "facts": {}})
        })
        .collect();
    (
        Outcome::Unavailable,
        json!({"mode": "online", "outcome": "unavailable", "endpoint": host(),
               "server": Value::Null, "checks": checks_json(&checks), "records": records}),
    )
}

async fn online<S: Source>(src: &mut S, req: &Request) -> (Outcome, Value) {
    let info = match src.info().await {
        Ok(info) => info,
        Err(reason) => return unavailable_report(&reason, req),
    };
    let tip = info.block_height;
    let branch = info.consensus_branch_id.to_lowercase();
    let mut server = vec![verdict(
        info.chain_name == CHAIN,
        "network",
        "The server reports the Zcash test network.",
        format!("The server reports network \"{}\", not \"{CHAIN}\".", info.chain_name),
    )];
    server.push(if branch == BRANCH {
        check(
            "server-branch",
            Status::Pass,
            format!("The server's current consensus branch is {branch} (NU8)."),
        )
    } else {
        check(
            "server-branch",
            Status::Info,
            format!("The server's current consensus branch is {branch}; the records were made under {BRANCH}. Each transaction's own branch is checked below."),
        )
    });
    let server_json = json!({"chain": info.chain_name, "consensusBranchId": branch,
        "tip": tip, "version": info.version, "vendor": info.vendor});
    let wrong_network = info.chain_name != CHAIN;
    let mut records = vec![];
    let mut outcomes = vec![outcome(&server, Outcome::Verified)];
    for rec in &req.records {
        let mut checks = vec![];
        let mut facts = Map::new();
        let mut kept = None;
        if wrong_network {
            checks.push(check("network", Status::Fail, "Not checked on the wrong network."));
        } else if tip < rec.height {
            checks.push(check(
                "tip",
                Status::Unavailable,
                format!("The server's tip {tip} is below the recorded height {}.", rec.height),
            ));
        } else {
            facts.insert("confirmations".into(), json!(tip - rec.height + 1));
            let listed = block_checks(src, rec, &mut checks, &mut facts).await;
            if req.fetch_raw {
                kept = raw_checks(src, rec, listed, &mut checks, &mut facts).await;
            } else {
                checks.push(check(
                    "raw",
                    Status::Info,
                    "Raw transaction not requested (--blocks-only), so the ID was not recomputed from bytes.",
                ));
            }
        }
        let out = outcome(&checks, Outcome::Verified);
        outcomes.push(out);
        let raw = if req.include_raw { kept.as_deref() } else { None };
        records.push(record_json(rec, checks, facts, out, raw));
    }
    let out = worst(outcomes, Outcome::Verified);
    (
        out,
        json!({"mode": "online", "outcome": out.name(), "endpoint": host(),
               "server": server_json, "checks": checks_json(&server), "records": records}),
    )
}

/// What the compact block at the recorded height says about the transaction.
struct Listed {
    ironwood_actions: usize,
    fee: u32,
}

async fn block_checks<S: Source>(src: &mut S, rec: &Record, checks: &mut Vec<Check>, facts: &mut Map<String, Value>) -> Option<Listed> {
    let block = match src.block(rec.height).await {
        Err(reason) => {
            checks.push(check("block", Status::Unavailable, format!("Block {}: {reason}.", rec.height)));
            return None;
        }
        Ok(None) => {
            checks.push(check(
                "block",
                Status::Unavailable,
                format!("The server returned no block at height {}.", rec.height),
            ));
            return None;
        }
        Ok(Some(b)) => b,
    };
    if block.height != rec.height {
        checks.push(check(
            "block",
            Status::Fail,
            format!("Asked for block {} but received block {}.", rec.height, block.height),
        ));
        return None;
    }
    let mut hash = block.hash.clone();
    hash.reverse();
    facts.insert("blockHash".into(), json!(hex::encode(&hash)));
    facts.insert("blockTime".into(), json!(block.time));
    match block.vtx.iter().find(|t| t.txid.as_slice() == rec.id.as_slice()) {
        Some(t) => {
            checks.push(check(
                "block",
                Status::Pass,
                format!("Block {} lists this transaction ID.", rec.height),
            ));
            Some(Listed {
                ironwood_actions: t.ironwood_actions.len(),
                fee: t.fee,
            })
        }
        None => {
            checks.push(check(
                "block",
                Status::Fail,
                format!("Block {} does not list this transaction ID.", rec.height),
            ));
            None
        }
    }
}

async fn raw_checks<S: Source>(
    src: &mut S,
    rec: &Record,
    listed: Option<Listed>,
    checks: &mut Vec<Check>,
    facts: &mut Map<String, Value>,
) -> Option<Vec<u8>> {
    let raw = match src.raw(&rec.id).await {
        Ok(raw) => raw,
        Err(reason) => {
            checks.push(check("raw", Status::Unavailable, format!("Raw transaction: {reason}.")));
            return None;
        }
    };
    checks.push(match raw.height {
        h if h == rec.height => check(
            "height",
            Status::Pass,
            format!("The server reports the transaction mined at height {h}."),
        ),
        0 => check("height", Status::Fail, "The server reports the transaction as not mined."),
        u64::MAX => check(
            "height",
            Status::Fail,
            "The server reports the transaction mined only on a fork, not the main chain.",
        ),
        h => check(
            "height",
            Status::Fail,
            format!("The server reports height {h}, not the recorded {}.", rec.height),
        ),
    });
    if raw.data.is_empty() {
        checks.push(check("raw", Status::Unavailable, "The server returned no transaction bytes."));
        return None;
    }
    let shape = inspect(&raw.data, rec, checks, facts);
    if let (Some(listed), Some(actions)) = (&listed, shape.ironwood_actions) {
        checks.push(verdict(
            listed.ironwood_actions == actions,
            "compact-actions",
            "The compact block shows the same number of Ironwood actions as the raw bytes.",
            format!(
                "The compact block shows {} Ironwood actions, the raw bytes {actions}.",
                listed.ironwood_actions
            ),
        ));
    }
    if let (Some(listed), Some(fee)) = (&listed, shape.fee) {
        if listed.fee != 0 {
            checks.push(verdict(
                u64::from(listed.fee) == fee,
                "compact-fee",
                "The compact block reports the same fee as the raw bytes.",
                format!("The compact block reports fee {}, the raw bytes {fee}.", listed.fee),
            ));
        }
    }
    Some(raw.data)
}

fn invalid(reason: &str) -> i32 {
    println!("{}", json!({"outcome": "invalid", "error": reason}));
    EXIT_INVALID
}

/// Entry point for `taz verify-public --online|--offline`. Returns the process exit code.
pub async fn main() -> i32 {
    let args: Vec<String> = std::env::args().skip(2).collect();
    let networked = match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["--online"] => true,
        ["--offline"] => false,
        _ => return invalid("usage: taz verify-public --online|--offline < request.json"),
    };
    let mut bytes = vec![];
    if std::io::stdin()
        .take(MAX_INPUT + 1)
        .read_to_end(&mut bytes)
        .is_err()
        || bytes.len() as u64 > MAX_INPUT
    {
        return invalid("request could not be read or exceeds 1 MiB");
    }
    let req = match parse(&bytes, networked) {
        Ok(req) => req,
        Err(reason) => return invalid(&reason),
    };
    let (out, report) = if networked {
        match connect().await {
            Ok(mut live) => online(&mut live, &req).await,
            Err(reason) => unavailable_report(&reason, &req),
        }
    } else {
        offline(&req)
    };
    println!("{report}");
    out.exit_code()
}

#[cfg(test)]
mod tests {
    use super::*;
    use zcash_client_backend::proto::compact_formats::{CompactOrchardAction, CompactTx};

    /// Real public bytes of the two recorded testnet transactions, captured with `includeRaw`.
    const FIXTURE: &str = include_str!("../fixtures/public-transactions.json");

    fn fixture() -> Vec<(Record, Vec<u8>)> {
        let v: Value = serde_json::from_str(FIXTURE).unwrap();
        v["records"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| {
                let req = json!({"network": "test", "consensusBranchId": BRANCH,
                    "records": [{"label": r["label"], "txid": r["txid"], "height": r["height"]}]});
                let rec = parse(req.to_string().as_bytes(), true).unwrap().records.remove(0);
                (rec, hex::decode(r["rawHex"].as_str().unwrap()).unwrap())
            })
            .collect()
    }

    fn request(records: &[(Record, Vec<u8>)]) -> Request {
        Request {
            records: records.iter().map(|(r, _)| r.clone()).collect(),
            fetch_raw: true,
            include_raw: false,
        }
    }

    /// An honest server built from the fixture, which tests then make dishonest or broken.
    struct Fake {
        chain: &'static str,
        tip: u64,
        txs: Vec<(Record, Vec<u8>)>,
        /// (height, protocol-order ID) of every listed transaction.
        listed: Vec<(u64, [u8; 32])>,
        mined: Option<u64>,
        no_block: bool,
        stall: bool,
    }

    impl Fake {
        fn honest(txs: Vec<(Record, Vec<u8>)>) -> Self {
            Fake {
                chain: "test",
                tip: 4_757_000,
                listed: txs.iter().map(|(r, _)| (r.height, r.id)).collect(),
                txs,
                mined: None,
                no_block: false,
                stall: false,
            }
        }
    }

    impl Source for Fake {
        async fn info(&mut self) -> Result<LightdInfo, String> {
            Ok(LightdInfo {
                chain_name: self.chain.into(),
                consensus_branch_id: BRANCH.into(),
                block_height: self.tip,
                ..Default::default()
            })
        }
        async fn block(&mut self, height: u64) -> Result<Option<CompactBlock>, String> {
            if self.no_block {
                return Ok(None);
            }
            let vtx = self
                .listed
                .iter()
                .filter(|(h, _)| *h == height)
                .map(|(_, id)| {
                    let actions = self
                        .txs
                        .iter()
                        .find(|(r, _)| r.id == *id)
                        .map(|(_, raw)| {
                            Transaction::read(&raw[..], BranchId::Nu8)
                                .unwrap()
                                .ironwood_bundle()
                                .map_or(0, |b| b.actions().len())
                        })
                        .unwrap_or(2);
                    CompactTx {
                        txid: id.to_vec(),
                        ironwood_actions: vec![CompactOrchardAction::default(); actions],
                        ..Default::default()
                    }
                })
                .collect();
            Ok(Some(CompactBlock {
                height,
                hash: vec![7; 32],
                vtx,
                ..Default::default()
            }))
        }
        async fn raw(&mut self, id: &[u8; 32]) -> Result<RawTransaction, String> {
            if self.stall {
                return bounded(Duration::from_millis(50), std::future::pending::<Result<RawTransaction, tonic::Status>>()).await;
            }
            // A dishonest server may answer any ID with the bytes it likes; serve the first.
            let (rec, data) = self.txs.iter().find(|(r, _)| r.id == *id).unwrap_or(&self.txs[0]);
            Ok(RawTransaction {
                data: data.clone(),
                height: self.mined.unwrap_or(rec.height),
            })
        }
    }

    fn statuses(report: &Value, id: &str) -> Vec<String> {
        report["records"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|r| r["checks"].as_array().unwrap().clone())
            .filter(|c| c["id"] == id)
            .map(|c| c["status"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn real_public_bytes_recompute_their_ids() {
        let txs = fixture();
        assert_eq!(txs.len(), 2);
        for (rec, raw) in &txs {
            let mut checks = vec![];
            let mut facts = Map::new();
            let shape = inspect(raw, rec, &mut checks, &mut facts);
            assert!(checks.iter().all(|c| c.status != Status::Fail), "{checks:?}");
            assert_eq!(facts["consensusBranchId"], BRANCH);
            assert_eq!(facts["transparentOutputs"], 0);
            assert_eq!(facts["feeZats"], 2000);
            assert!(shape.ironwood_actions.unwrap() >= 2);
        }
        // One changed byte of the effecting data (here the expiry height, bytes 16 to 19
        // of the v6 header) changes the recomputed ID.
        let (rec, raw) = &txs[0];
        let mut bad = raw.clone();
        bad[16] ^= 1;
        let mut checks = vec![];
        inspect(&bad, rec, &mut checks, &mut Map::new());
        assert_eq!(outcome(&checks, Outcome::Decoded), Outcome::Mismatch);
    }

    #[test]
    fn request_rejects_wrong_network_and_missing_data() {
        let ok = json!({"network": "test", "consensusBranchId": BRANCH,
            "records": [{"label": "a", "txid": "ab".repeat(32), "height": 5}]});
        assert!(parse(ok.to_string().as_bytes(), true).is_ok());
        assert!(parse(ok.to_string().as_bytes(), false).is_err(), "offline needs bytes");
        let mutate = |f: &dyn Fn(&mut Value)| {
            let mut v = ok.clone();
            f(&mut v);
            parse(v.to_string().as_bytes(), true).is_err()
        };
        assert!(mutate(&|v| v["network"] = json!("main")));
        assert!(mutate(&|v| v["consensusBranchId"] = json!("c8e71055")));
        assert!(mutate(&|v| v["records"][0]["height"] = Value::Null));
        assert!(mutate(&|v| v["records"][0]["height"] = json!(0)));
        assert!(mutate(&|v| v["records"][0]["txid"] = json!("AB".repeat(32))));
        assert!(mutate(&|v| v["records"][0]["txid"] = json!("ab".repeat(31))));
        assert!(mutate(&|v| v["records"][0]["label"] = json!("")));
        assert!(mutate(&|v| v["records"] = json!([])));
        assert!(mutate(&|v| v["wallet"] = json!("x")));
        assert!(mutate(&|v| v["records"][0]["rawHex"] = json!("00")));
        assert!(mutate(&|v| {
            let first = v["records"][0].clone();
            v["records"].as_array_mut().unwrap().push(first)
        }));
    }

    #[tokio::test]
    async fn honest_server_verifies_both_records() {
        let txs = fixture();
        let (out, report) = online(&mut Fake::honest(txs.clone()), &request(&txs)).await;
        assert_eq!(out, Outcome::Verified, "{report:#}");
        for id in ["block", "height", "txid", "branch", "shape", "expiry", "compact-actions"] {
            assert_eq!(statuses(&report, id), ["pass", "pass"], "{id}");
        }
        let (out, report) = offline(&Request {
            records: txs.iter().map(|(r, raw)| Record { raw: Some(raw.clone()), ..r.clone() }).collect(),
            fetch_raw: false,
            include_raw: false,
        });
        assert_eq!(out, Outcome::Decoded, "{report:#}");
    }

    #[tokio::test]
    async fn changed_txid_is_a_mismatch() {
        let txs = fixture();
        let mut req = request(&txs);
        req.records[0].txid = "11".repeat(32);
        req.records[0].id = [0x11; 32];
        let (out, report) = online(&mut Fake::honest(txs), &req).await;
        assert_eq!(out, Outcome::Mismatch);
        assert_eq!(report["records"][0]["outcome"], "mismatch");
        assert_eq!(report["records"][1]["outcome"], "verified");
        assert_eq!(statuses(&report, "block")[0], "fail");
        assert_eq!(statuses(&report, "txid")[0], "fail");
    }

    #[tokio::test]
    async fn changed_height_is_a_mismatch() {
        let txs = fixture();
        let mut req = request(&txs);
        req.records[1].height += 1;
        let (out, report) = online(&mut Fake::honest(txs.clone()), &req).await;
        assert_eq!(out, Outcome::Mismatch);
        assert_eq!(report["records"][1]["outcome"], "mismatch");
        // A server that moved the transaction to another block or a fork is caught too.
        let mut moved = Fake::honest(txs.clone());
        moved.mined = Some(u64::MAX);
        let (out, _) = online(&mut moved, &request(&txs)).await;
        assert_eq!(out, Outcome::Mismatch);
        let mut reorg = Fake::honest(txs.clone());
        reorg.listed.clear();
        let (out, report) = online(&mut reorg, &request(&txs)).await;
        assert_eq!(out, Outcome::Mismatch);
        assert_eq!(statuses(&report, "block"), ["fail", "fail"]);
    }

    #[tokio::test]
    async fn wrong_network_is_a_mismatch() {
        let txs = fixture();
        let mut fake = Fake::honest(txs.clone());
        fake.chain = "main";
        let (out, report) = online(&mut fake, &request(&txs)).await;
        assert_eq!(out, Outcome::Mismatch);
        assert_eq!(report["checks"][0]["status"], "fail");
        assert!(statuses(&report, "block").is_empty(), "nothing is queried on the wrong network");
    }

    #[tokio::test]
    async fn missing_data_and_timeouts_are_unavailable() {
        let txs = fixture();
        let mut behind = Fake::honest(txs.clone());
        behind.tip = 4_756_000;
        assert_eq!(online(&mut behind, &request(&txs)).await.0, Outcome::Unavailable);
        let mut empty = Fake::honest(txs.clone());
        empty.no_block = true;
        assert_eq!(online(&mut empty, &request(&txs)).await.0, Outcome::Unavailable);
        let mut stalled = Fake::honest(txs.clone());
        stalled.stall = true;
        let (out, report) = online(&mut stalled, &request(&txs)).await;
        assert_eq!(out, Outcome::Unavailable);
        assert_eq!(statuses(&report, "raw"), ["unavailable", "unavailable"]);
        let (out, report) = unavailable_report("no connection within 10 seconds", &request(&txs));
        assert_eq!(out.exit_code(), EXIT_UNAVAILABLE);
        assert_eq!(report["records"][0]["outcome"], "unavailable");
    }
}
