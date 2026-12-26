//! `qs-verify`: the second program that has to read a request before an account
//! with a verifier does anything dangerous.
//!
//! It takes the raw request and nothing else from the app. What it shows, it
//! has decoded itself, twice, and looked up on chain itself, with two operators.

use qs_verify::{
    chain::{base64, unbase64, Chain, Rpc, Source},
    decode,
    meaning::{addresses, explain, flag, Facts, Report, FLAGS},
    sign::{co_sign, envelope, owner_signed, Key},
    text::{hex, sha256, unhex, unstrkey},
    value::{Address, Entry},
};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, IsTerminal, Read, Write},
    process::ExitCode,
    time::{SystemTime, UNIX_EPOCH},
};

const HELP: &str = "\
qs-verify: reads what an account is asked to do, by itself, and co-signs it

  qs-verify keygen [--key FILE]     make the verifier's key, print what to register
  qs-verify inspect [FILE|-]        show what a request does
  qs-verify sign [FILE|-]           show it, ask, and print the co-signed request

A request is a signed authorization entry as base64, in FILE or on stdin.

  --key FILE         the verifier's key           (default: ~/.qs-verify.key)
  --rpc URL          an operator; at least two    (default: three for testnet)
  --one-operator     accept a single operator, and believe whatever it says
  --network TEXT     network passphrase           (default: testnet's)
  --book FILE        addresses you know: one per line, address and name

Without a person, on a machine of its own:

  --unattended       sign without asking, if everything found is allowed below
  --allow LIST       new-payee,large,approve,calls,settings,code
  --payee ADDRESS    the only new destination that is allowed (repeat for more)
";

const TESTNET: &str = "Test SDF Network ; September 2015";
const OPERATORS: [&str; 3] = [
    "https://soroban-testnet.stellar.org",
    "https://soroban-rpc.testnet.stellar.gateway.fm",
    "https://rpc.ankr.com/stellar_testnet_soroban",
];

type R<T> = Result<T, String>;

#[derive(Default)]
struct Options {
    command: String,
    input: Option<String>,
    key: Option<String>,
    rpc: Vec<String>,
    alone: bool,
    network: Option<String>,
    book: Option<String>,
    unattended: bool,
    allow: u32,
    payees: Vec<String>,
}

fn options() -> R<Options> {
    let mut o = Options::default();
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut value = || args.next().ok_or(format!("{a} needs a value"));
        match a.as_str() {
            "--key" => o.key = Some(value()?),
            "--rpc" => o.rpc.push(value()?),
            "--one-operator" => o.alone = true,
            "--network" => o.network = Some(value()?),
            "--book" => o.book = Some(value()?),
            "--unattended" => o.unattended = true,
            "--allow" => {
                for name in value()?.split(',') {
                    o.allow |= match name {
                        "new-payee" => flag::NEW_PAYEE,
                        "large" => flag::LARGE,
                        "approve" => flag::APPROVE,
                        "calls" => flag::CALLS,
                        "settings" => flag::SETTINGS,
                        "code" => flag::CODE,
                        n => return Err(format!("unknown danger {n}")),
                    }
                }
            }
            "--payee" => o.payees.push(value()?),
            "-h" | "--help" => o.command = "help".into(),
            f if f.starts_with("--") => return Err(format!("unknown option {f}")),
            _ if o.command.is_empty() => o.command = a,
            _ if o.input.is_none() => o.input = Some(a),
            _ => return Err(format!("what is {a}?")),
        }
    }
    Ok(o)
}

fn key_path(o: &Options) -> R<String> {
    if let Some(k) = &o.key {
        return Ok(k.clone());
    }
    let home = std::env::var("HOME").map_err(|_| "no home folder. Use --key")?;
    Ok(format!("{home}/.qs-verify.key"))
}

fn load_key(o: &Options) -> R<Key> {
    let path = key_path(o)?;
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("{path}: {e}. Make a key with `qs-verify keygen`"))?;
    let seed = unhex(&text).and_then(|b| b.try_into().ok());
    Ok(Key::from_seed(seed.ok_or(format!("{path} holds no key"))?))
}

fn keygen(o: &Options) -> R<()> {
    let path = key_path(o)?;
    let mut seed = [0; 32];
    getrandom::fill(&mut seed).map_err(|e| e.to_string())?;
    let mut f = fs::OpenOptions::new();
    f.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut f, 0o600);
    let mut f = f.open(&path).map_err(|e| format!("{path}: {e}"))?;
    f.write_all(hex(&seed).as_bytes())
        .map_err(|e| e.to_string())?;
    eprintln!("The key is in {path}. Keep it off the computer that runs the app.");
    eprintln!("Register this in the account as its verifier (ML-DSA-65, hash of the public key):");
    println!("{}", hex(&Key::from_seed(seed).hash()));
    Ok(())
}

fn book(o: &Options) -> R<Vec<(Address, String)>> {
    let Some(path) = &o.book else {
        return Ok(vec![]);
    };
    let text = fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| {
            let (a, name) = l.split_once(char::is_whitespace).unwrap_or((l, ""));
            let bad = || format!("{path}: {a} is no address");
            let address = match unstrkey(a).ok_or_else(bad)? {
                (48, k) => Address::Account(k),
                (16, k) => Address::Contract(k),
                _ => return Err(bad()),
            };
            Ok((address, name.trim().to_string()))
        })
        .collect()
}

struct Read1 {
    raw: Vec<u8>,
    entry: Entry,
    report: Report,
    wants: Option<(Vec<u8>, u32)>,
    signed_by: &'static str,
}

fn read(o: &Options) -> R<Read1> {
    let mut text = String::new();
    match o.input.as_deref() {
        None | Some("-") => {
            let typed = std::io::stdin().is_terminal();
            if typed {
                eprintln!("Paste the request, then press Enter and Ctrl+D.");
            }
            std::io::stdin()
                .read_to_string(&mut text)
                .map_err(|e| e.to_string())?;
            // A terminal keeps 4095 characters of a line and drops the rest.
            if typed && text.lines().any(|l| l.len() >= 4095) {
                return Err("the terminal has cut the line short. Save the request in a file and give its name".into());
            }
        }
        Some(p) => text = fs::read_to_string(p).map_err(|e| format!("{p}: {e}"))?,
    }
    let raw = unbase64(&text)?;
    let passphrase = o.network.as_deref().unwrap_or(TESTNET);
    let entry = decode(&raw, &sha256(&[passphrase.as_bytes()]))?;
    let mut rpc = o.rpc.clone();
    if rpc.is_empty() {
        if passphrase != TESTNET {
            return Err("name two operators of this network with --rpc".into());
        }
        // Two that answer are enough, so one may be down.
        rpc = OPERATORS.map(String::from).to_vec();
    }
    let chain = connect(&rpc, o.alone, o.rpc.is_empty())?;
    let account = chain.account(&entry.account)?;
    let signed_by = owner_signed(&envelope(&entry)?, &account)?;
    let all = addresses(&entry);
    let paid = chain.paid(&entry.account, &all)?;
    let paid: Vec<&Address> = all.iter().zip(paid).filter(|p| p.1).map(|p| p.0).collect();
    let mut tokens = BTreeMap::new();
    let waiting = account
        .queue
        .iter()
        .filter_map(|i| i.get("token")?.address());
    for a in all.iter().chain(waiting) {
        if let Some(t) = chain.token(a)? {
            tokens.insert(a.clone(), t);
        }
    }
    let facts = Facts {
        account: &account,
        paid: &|a| paid.contains(&a),
        tokens: &tokens,
        book: &book(o)?,
    };
    let report = explain(&entry, &facts);
    Ok(Read1 {
        raw,
        report,
        wants: account.witness.clone(),
        signed_by,
        entry,
    })
}

fn connect(rpc: &[String], alone: bool, spare: bool) -> R<Chain> {
    let mut sources: Vec<Box<dyn Source>> = vec![];
    for url in rpc {
        let s = Rpc::new(url);
        if spare && s.latest().is_err() {
            eprintln!("({url} doesn't answer)");
            continue;
        }
        sources.push(Box::new(s));
        if spare && sources.len() == 2 {
            break;
        }
    }
    Chain::new(sources, alone)
}

fn report(r: &Read1) -> R<String> {
    use std::fmt::Write;
    let e = envelope(&r.entry)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let mut t = format!(
        "\n  Account   {}\n  Signed by {}\n",
        r.entry.account, r.signed_by
    );
    t += &match e.expires_at.checked_sub(now) {
        Some(s) => format!("  Valid     for {} min {} s more\n\n", s / 60, s % 60),
        None => "  Valid     no longer: it has expired\n\n".into(),
    };
    for l in &r.report.lines {
        let _ = writeln!(t, "  {l}");
    }
    t += "\n";
    for (_, name, why) in FLAGS.iter().filter(|f| r.report.flags & f.0 != 0) {
        let _ = writeln!(t, "  [{name}]  {why}");
    }
    for w in &r.report.warnings {
        let _ = writeln!(t, "  !! {w}");
    }
    Ok(t)
}

/// Reading an address to its end is the only way to know it, so the end is
/// what has to be typed.
fn ask(r: &Report) -> R<()> {
    let tty = fs::File::open("/dev/tty").map_err(|_| "nobody is here to ask")?;
    let mut lines = std::io::BufReader::new(tty).lines();
    let mut line = |q: &str| -> R<String> {
        eprint!("{q}");
        let l = lines.next().ok_or("nobody answered")?;
        l.map_err(|e| e.to_string())
    };
    for (what, whole) in &r.check {
        let end: String = whole
            .chars()
            .skip(whole.chars().count().saturating_sub(4))
            .collect();
        let start: String = whole.chars().take(6).collect();
        let q = format!(
            "  Compare {what} with what you wanted, from another source.\n  \
             It begins with {start}. Type its last {} characters: ",
            end.chars().count()
        );
        if !line(&q)?.trim().eq_ignore_ascii_case(&end) {
            return Err("that is another address. Nothing was signed".into());
        }
    }
    match line("  Is this what you want to happen? Type yes: ")?.trim() {
        "yes" => Ok(()),
        _ => Err("nothing was signed".into()),
    }
}

fn allowed(o: &Options, r: &Report) -> R<()> {
    let more = r.flags & !o.allow;
    if more != 0 {
        let names: Vec<&str> = FLAGS
            .iter()
            .filter(|f| more & f.0 != 0)
            .map(|f| f.1)
            .collect();
        return Err(format!("not allowed here: {}", names.join(", ")));
    }
    if let Some(w) = r.warnings.first() {
        return Err(format!("there is a warning, and nobody to read it: {w}"));
    }
    let strange = |c: &&(String, String)| !o.payees.is_empty() && !o.payees.contains(&c.1);
    if let Some((what, x)) = r.check.iter().find(strange) {
        return Err(format!("{x} ({what}) is not on the list"));
    }
    Ok(())
}

fn run() -> R<()> {
    let o = options()?;
    match o.command.as_str() {
        "keygen" => keygen(&o),
        "inspect" => {
            println!("{}", report(&read(&o)?)?);
            Ok(())
        }
        "sign" => {
            let key = load_key(&o)?;
            let r = read(&o)?;
            if !o.unattended {
                // Only the co-signed request goes to stdout, so it can be kept in a file.
                if !std::io::stderr().is_terminal() {
                    return Err("run it in a terminal, or with --unattended".into());
                }
                eprintln!("{}", report(&r)?);
            }
            match &r.wants {
                None => return Err("this account has no verifier".into()),
                Some((hash, _)) if *hash != key.hash() => {
                    return Err("this account trusts another verifier's key".into())
                }
                Some(_) => {}
            }
            if o.unattended {
                allowed(&o, &r.report)?;
            } else {
                ask(&r.report)?;
            }
            let out = co_sign(&r.raw, &envelope(&r.entry)?, &key, r.report.flags)?;
            println!("{}", base64(&out));
            Ok(())
        }
        _ => {
            print!("{HELP}");
            Ok(())
        }
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("\n  STOP. {e}.\n");
            ExitCode::FAILURE
        }
    }
}
