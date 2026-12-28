//! Scanners for the Scan Studio: those SANE knows (Linux, and macOS with Homebrew), those Windows
//! knows (WIA), and scanners on the network that speak eSCL (AirPrint scanning), on every system.
//!
//! The page names a scanner that was found, or the address of one on the network, and chooses from
//! what the scanner itself offers; it never gives words to a program.

use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use hickory_proto::op::{Message, Query};
use hickory_proto::rr::{Name, RData, RecordType};
use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri::State;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Sane,
    Wia,
    Escl,
}
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Scanner {
    /// The name SANE or Windows gives it, or its address.
    pub id: String,
    pub name: String,
    pub kind: Kind,
}
/// One place a page can come from: the glass, or the feeder.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub name: String,
    pub feeder: bool,
    pub duplex: bool,
    /// The largest page, in millimetres.
    pub width: f64,
    pub height: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Offer {
    pub sources: Vec<Source>,
    /// colour, grey, ink: what the scanner calls them.
    pub modes: Vec<(String, String)>,
    pub dpis: Vec<u32>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Wish {
    pub source: String,
    pub mode: String,
    pub dpi: u32,
    /// Millimetres.
    pub width: f64,
    pub height: f64,
}

type Pages = Receiver<Result<Vec<u8>, String>>;
#[derive(Clone)]
struct Job {
    pages: Arc<Mutex<Pages>>,
    stop: Arc<AtomicBool>,
}
#[derive(Default)]
pub struct ScannerState {
    found: Mutex<Vec<Scanner>>,
    offers: Mutex<HashMap<String, Offer>>,
    jobs: Mutex<HashMap<String, Job>>,
}
fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn number() -> String {
    static COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    format!("scan-{}", COUNT.fetch_add(1, Ordering::Relaxed))
}
/// Resolutions people use, out of a range.
fn usual(low: u32, high: u32) -> Vec<u32> {
    [75, 100, 150, 200, 300, 400, 600, 1200, 2400, 4800]
        .into_iter()
        .filter(|d| (low..=high).contains(d))
        .collect()
}

/// A folder for the pages of one scan, gone when the scan is over.
struct Folder(PathBuf);
impl Folder {
    fn new() -> Result<Self, String> {
        let path =
            std::env::temp_dir().join(format!("benchtop-{}-{}", number(), std::process::id()));
        crate::files::create_private_dir(&path)
            .map_err(|e| format!("Cannot make {}: {e}", path.display()))?;
        Ok(Self(path))
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/* -------------------------------------------------------------------- SANE -- */

fn scanimage() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("BENCHTOP_SCANIMAGE").map(PathBuf::from) {
        return path.is_file().then_some(path);
    }
    which::which("scanimage").ok().or_else(|| {
        ["/opt/homebrew/bin/scanimage", "/usr/local/bin/scanimage"]
            .iter()
            .map(PathBuf::from)
            .find(|p| p.is_file())
    })
}
/// Runs a program and gives what it writes, for at most so long.
fn told(command: &mut Command, limit: Duration) -> Result<String, String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut out = child.stdout.take().ok_or("no output")?;
    let mut err = child.stderr.take().ok_or("no output")?;
    let reader = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = out.read_to_end(&mut text);
        text
    });
    let complaints = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = err.read_to_end(&mut text);
        text
    });
    let begun = Instant::now();
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if begun.elapsed() > limit => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The scanner did not answer in time.".into());
            }
            None => std::thread::sleep(Duration::from_millis(40)),
        }
    };
    let text = String::from_utf8_lossy(&reader.join().unwrap_or_default()).into_owned();
    if status.success() {
        return Ok(text);
    }
    let why = String::from_utf8_lossy(&complaints.join().unwrap_or_default()).into_owned();
    Err(plainly(&why))
}
/// What SANE says, in words that help.
fn plainly(why: &str) -> String {
    let known = [
        ("no document", "There is no paper in the feeder."),
        ("feeder out of documents", "There is no paper in the feeder."),
        ("jam", "The paper is jammed in the feeder."),
        ("cover", "The lid of the scanner is open."),
        ("busy", "Another program is using the scanner."),
        (
            "access to resource has been denied",
            "This user may not use the scanner. On Linux, being in the group “scanner” (or “lp”) helps.",
        ),
    ];
    let low = why.to_lowercase();
    if let Some((_, text)) = known.iter().find(|(k, _)| low.contains(k)) {
        return (*text).into();
    }
    let line = why
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("The scanner gave no page.");
    line.trim_start_matches("scanimage: ").trim().to_string()
}
fn sane_list(program: &Path) -> Vec<Scanner> {
    let text = told(
        Command::new(program).args(["-f", "%d%t%v %m%n"]),
        Duration::from_secs(25),
    )
    .unwrap_or_default();
    sane_names(&text)
}
fn sane_names(text: &str) -> Vec<Scanner> {
    text.lines()
        .filter_map(|l| {
            let (id, name) = l.split_once('\t')?;
            let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
            // A webcam is no scanner, though SANE lists it.
            (!id.starts_with("v4l:")).then(|| Scanner {
                id: id.trim().into(),
                name: if name.is_empty() { id.into() } else { name },
                kind: Kind::Sane,
            })
        })
        .collect()
}
/// The choices of one of scanimage's options, as `scanimage -A` prints them.
fn choices(text: &str, option: &str) -> Vec<String> {
    let start = format!("{option} ");
    text.lines()
        .map(str::trim)
        .find_map(|l| l.strip_prefix(&start))
        .filter(|rest| !rest.contains("[inactive]"))
        .map(|rest| {
            // The value that is set now stands in brackets at the end.
            let rest = rest.rfind(" [").map_or(rest, |i| &rest[..i]);
            rest.split('|').map(|s| s.trim().to_string()).collect()
        })
        .unwrap_or_default()
}
fn range(values: &[String]) -> Option<(f64, f64)> {
    let one = values.first().filter(|_| values.len() == 1)?;
    let (low, high) = one.split_once("..")?;
    let digits = |s: &str| {
        s.trim()
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect::<String>()
            .parse::<f64>()
            .ok()
    };
    Some((digits(low)?, digits(high)?))
}
fn mode_of(name: &str) -> &'static str {
    let low = name.to_lowercase();
    if low.contains("lineart") || low.contains("binary") || low.contains("black") || low == "bw" {
        "ink"
    } else if low.contains("gr") && !low.contains("colo") {
        "grey"
    } else {
        "colour"
    }
}
fn sane_offer(text: &str) -> Offer {
    let mut modes: Vec<(String, String)> = Vec::new();
    for id in ["colour", "grey", "ink"] {
        let all = choices(text, "--mode");
        // Plain names first: “Color” before “True Gray” or “Halftone”.
        if let Some(name) = all
            .iter()
            .filter(|m| mode_of(m) == id)
            .min_by_key(|m| (m.to_lowercase().contains("halftone"), m.len()))
        {
            modes.push((id.into(), name.clone()));
        }
    }
    let resolution = choices(text, "--resolution");
    let dpis = match range(&resolution) {
        Some((low, high)) => usual(low as u32, high as u32),
        None => resolution
            .iter()
            .filter_map(|v| v.trim_end_matches("dpi").trim().parse().ok())
            .collect(),
    };
    let width = range(&choices(text, "-x")).map_or(210.0, |r| r.1);
    let height = range(&choices(text, "-y")).map_or(297.0, |r| r.1);
    let mut sources: Vec<Source> = choices(text, "--source")
        .into_iter()
        .map(|name| {
            let low = name.to_lowercase();
            let duplex = low.contains("duplex") || low.contains("both");
            Source {
                feeder: duplex || low.contains("adf") || low.contains("feed"),
                duplex,
                width,
                height,
                id: name.clone(),
                name,
            }
        })
        .collect();
    if sources.is_empty() {
        sources.push(Source {
            id: String::new(),
            name: "Flatbed".into(),
            feeder: false,
            duplex: false,
            width,
            height,
        });
    }
    // Some feeders have a switch of their own for the second side.
    let side = choices(text, "--adf-mode")
        .into_iter()
        .find(|v| v.eq_ignore_ascii_case("duplex"));
    if let (Some(_), Some(f)) = (
        side,
        sources.iter().find(|s| s.feeder && !s.duplex).cloned(),
    ) {
        sources.push(Source {
            id: format!("{}\u{1f}duplex", f.id),
            name: format!("{}, both sides", f.name),
            duplex: true,
            ..f
        });
    }
    Offer {
        sources,
        modes,
        dpis,
    }
}
fn sane_command(program: &Path, id: &str, offer: &Offer, w: &Wish) -> Result<Command, String> {
    let source = offer
        .sources
        .iter()
        .find(|s| s.id == w.source)
        .ok_or("The scanner has no such source.")?;
    let mut c = Command::new(program);
    c.arg("-d").arg(id).arg("--format=png");
    let (name, both) = match source.id.split_once('\u{1f}') {
        Some((name, _)) => (name, true),
        None => (source.id.as_str(), false),
    };
    if !name.is_empty() {
        c.arg(format!("--source={name}"));
    }
    if both {
        c.arg("--adf-mode=Duplex");
    }
    if let Some((_, mode)) = offer.modes.iter().find(|(id, _)| *id == w.mode) {
        c.arg(format!("--mode={mode}"));
    }
    if offer.dpis.contains(&w.dpi) {
        c.arg(format!("--resolution={}", w.dpi));
    }
    let (width, height) = (
        w.width.clamp(10.0, source.width.max(10.0)),
        w.height.clamp(10.0, source.height.max(10.0)),
    );
    c.arg("-x").arg(format!("{width:.1}"));
    c.arg("-y").arg(format!("{height:.1}"));
    Ok(c)
}
/// One page from the glass comes over the pipe; a feeder writes page after page into a folder.
fn sane_scan(
    program: PathBuf,
    id: &str,
    offer: &Offer,
    w: &Wish,
    stop: &AtomicBool,
    give: &SyncSender<Result<Vec<u8>, String>>,
) -> Result<(), String> {
    let feeder = offer.sources.iter().any(|s| s.id == w.source && s.feeder);
    let folder = Folder::new()?;
    let mut c = sane_command(&program, id, offer, w)?;
    c.current_dir(&folder.0);
    // Every page is named when it is whole.
    c.arg("--batch=page-%d.png").arg("--batch-print");
    if !feeder {
        c.arg("--batch-count=1");
    }
    pages_from_folder(&mut c, &folder.0, stop, give)
}
/// Runs a program that prints the name of every finished page, and hands the pages on.
fn pages_from_folder(
    c: &mut Command,
    folder: &Path,
    stop: &AtomicBool,
    give: &SyncSender<Result<Vec<u8>, String>>,
) -> Result<(), String> {
    use std::io::BufRead;
    let mut child = c
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let out = child.stdout.take().ok_or("no output")?;
    let mut err = child.stderr.take().ok_or("no output")?;
    let complaints = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = err.read_to_end(&mut text);
        String::from_utf8_lossy(&text).into_owned()
    });
    let (say, hear) = sync_channel::<String>(64);
    std::thread::spawn(move || {
        for line in std::io::BufReader::new(out).lines().map_while(Result::ok) {
            if say.send(line).is_err() {
                return;
            }
        }
    });
    let mut count = 0;
    loop {
        if stop.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Stopped.".into());
        }
        match hear.recv_timeout(Duration::from_millis(150)) {
            Ok(line) => {
                let Some(name) = Path::new(line.trim()).file_name() else {
                    continue;
                };
                let path = folder.join(name);
                if let Ok(bytes) = std::fs::read(&path) {
                    let _ = std::fs::remove_file(&path);
                    if bytes.is_empty() {
                        continue;
                    }
                    count += 1;
                    if give.send(Ok(bytes)).is_err() {
                        let _ = child.kill();
                    }
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let why = complaints.join().unwrap_or_default();
    // An empty feeder ends a stack of pages; it is only trouble when nothing came at all.
    if count == 0 {
        return Err(if status.success() && why.trim().is_empty() {
            "The scanner gave no page.".into()
        } else {
            plainly(&why)
        });
    }
    Ok(())
}

/* --------------------------------------------------------------------- WIA -- */

/// Names and numbers reach the script as environment variables, never as part of it.
const WIA_LIST: &str = r"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$m = New-Object -ComObject WIA.DeviceManager
foreach ($i in $m.DeviceInfos) { if ($i.Type -eq 1) { [Console]::WriteLine($i.DeviceID + [char]9 + $i.Properties('Name').Value) } }
";
const WIA_LOOK: &str = r"
$ErrorActionPreference = 'Stop'
$m = New-Object -ComObject WIA.DeviceManager
foreach ($i in $m.DeviceInfos) { if ($i.DeviceID -eq $env:BENCHTOP_WIA) {
  $d = $i.Connect()
  $c = 0
  foreach ($p in $d.Properties) { if ($p.PropertyID -eq 3086) { $c = $p.Value } }
  [Console]::WriteLine('can ' + $c)
  foreach ($p in $d.Items(1).Properties) { if ($p.PropertyID -eq 6147) {
    if ($p.SubType -eq 1) { [Console]::WriteLine('range ' + $p.SubTypeMin + ' ' + $p.SubTypeMax) }
    elseif ($p.SubType -eq 2) { foreach ($v in $p.SubTypeValues) { [Console]::WriteLine('dpi ' + $v) } }
  } }
} }
";
const WIA_SCAN: &str = r"
$ErrorActionPreference = 'Stop'
function Put($list, $id, $value) { foreach ($p in $list) { if ($p.PropertyID -eq $id) { try { $p.Value = [int]$value } catch { } } } }
$m = New-Object -ComObject WIA.DeviceManager
foreach ($i in $m.DeviceInfos) { if ($i.DeviceID -eq $env:BENCHTOP_WIA) {
  $d = $i.Connect()
  Put $d.Properties 3088 $env:BENCHTOP_FEED
  Put $d.Properties 3096 1
  $item = $d.Items(1)
  Put $item.Properties 6146 $env:BENCHTOP_MODE
  Put $item.Properties 6147 $env:BENCHTOP_DPI
  Put $item.Properties 6148 $env:BENCHTOP_DPI
  Put $item.Properties 6149 0
  Put $item.Properties 6150 0
  Put $item.Properties 6151 $env:BENCHTOP_W
  Put $item.Properties 6152 $env:BENCHTOP_H
  $n = 0
  while ($true) {
    try { $img = $item.Transfer('{B96B3CAB-0728-11D3-9D7B-0000F81EF32E}') }
    catch { if ($n -eq 0) { throw } else { break } }
    $n++
    $img.SaveFile((Join-Path $env:BENCHTOP_OUT ('page-' + $n + '.bmp')))
    [Console]::WriteLine('page-' + $n + '.bmp')
    if ($env:BENCHTOP_FEED -eq '2') { break }
  }
} }
";
fn powershell(script: &str) -> Command {
    let mut c = crate::convert::quiet_command(Path::new("powershell.exe"));
    c.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        script,
    ]);
    c
}
fn wia_list() -> Vec<Scanner> {
    if !cfg!(target_os = "windows") {
        return Vec::new();
    }
    told(&mut powershell(WIA_LIST), Duration::from_secs(20))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let (id, name) = l.split_once('\t')?;
            Some(Scanner {
                id: id.into(),
                name: name.trim().into(),
                kind: Kind::Wia,
            })
        })
        .collect()
}
fn wia_offer(text: &str) -> Offer {
    let mut can = 0u32;
    let mut dpis = Vec::new();
    for l in text.lines() {
        let mut w = l.split_whitespace();
        match (w.next(), w.next(), w.next()) {
            (Some("can"), Some(v), _) => can = v.parse().unwrap_or(0),
            (Some("dpi"), Some(v), _) => dpis.extend(v.parse::<u32>()),
            (Some("range"), Some(a), Some(b)) => {
                dpis = usual(a.parse().unwrap_or(75), b.parse().unwrap_or(600));
            }
            _ => {}
        }
    }
    if dpis.is_empty() {
        dpis = usual(100, 600);
    }
    let place = |id: &str, name: &str, feeder: bool, duplex: bool| Source {
        id: id.into(),
        name: name.into(),
        feeder,
        duplex,
        width: 215.9,
        height: if feeder { 355.6 } else { 297.0 },
    };
    // 1 feeder, 2 glass, 4 both sides.
    let mut sources = Vec::new();
    if can & 2 != 0 || can & 1 == 0 {
        sources.push(place("2", "Flatbed", false, false));
    }
    if can & 1 != 0 {
        sources.push(place("1", "Feeder", true, false));
    }
    if can & 4 != 0 {
        sources.push(place("5", "Feeder, both sides", true, true));
    }
    Offer {
        sources,
        modes: [("colour", "1"), ("grey", "2"), ("ink", "4")]
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .into(),
        dpis,
    }
}
fn wia_scan(
    id: &str,
    offer: &Offer,
    w: &Wish,
    stop: &AtomicBool,
    give: &SyncSender<Result<Vec<u8>, String>>,
) -> Result<(), String> {
    let source = offer
        .sources
        .iter()
        .find(|s| s.id == w.source)
        .ok_or("The scanner has no such source.")?;
    let mode = offer
        .modes
        .iter()
        .find(|(m, _)| *m == w.mode)
        .map_or("1", |(_, v)| v);
    let folder = Folder::new()?;
    let dots = |mm: f64, most: f64| (mm.clamp(10.0, most) / 25.4 * f64::from(w.dpi)).round() as u64;
    let mut c = powershell(WIA_SCAN);
    c.env("BENCHTOP_WIA", id)
        .env("BENCHTOP_FEED", &source.id)
        .env("BENCHTOP_MODE", mode)
        .env("BENCHTOP_DPI", w.dpi.to_string())
        .env("BENCHTOP_W", dots(w.width, source.width).to_string())
        .env("BENCHTOP_H", dots(w.height, source.height).to_string())
        .env("BENCHTOP_OUT", &folder.0);
    pages_from_folder(&mut c, &folder.0, stop, give)
}

/* -------------------------------------------------------------------- eSCL -- */

/// Asks the network for scanners that speak eSCL (DNS service discovery over multicast).
async fn escl_list(wait: Duration) -> Vec<Scanner> {
    let mut query = Message::query();
    for service in ["_uscan._tcp.local.", "_uscans._tcp.local."] {
        if let Ok(name) = Name::from_ascii(service) {
            query.add_query(Query::query(name, RecordType::PTR));
        }
    }
    let Ok(bytes) = query.to_vec() else {
        return Vec::new();
    };
    let own = match crate::serve::lan_address() {
        Some(IpAddr::V4(ip)) => ip,
        _ => Ipv4Addr::UNSPECIFIED,
    };
    let Ok(socket) = tokio::net::UdpSocket::bind(SocketAddr::from((own, 0))).await else {
        return Vec::new();
    };
    let everyone = SocketAddr::from((Ipv4Addr::new(224, 0, 0, 251), 5353));
    let mut all: Vec<Message> = Vec::new();
    let end = tokio::time::Instant::now() + wait;
    let mut again = tokio::time::interval(Duration::from_millis(900));
    let mut buffer = vec![0u8; 9000];
    loop {
        tokio::select! {
            () = tokio::time::sleep_until(end) => break,
            _ = again.tick() => { let _ = socket.send_to(&bytes, everyone).await; }
            got = socket.recv_from(&mut buffer) => {
                if let Ok((n, _)) = got {
                    if let Ok(m) = Message::from_vec(&buffer[..n]) { all.push(m); }
                }
            }
        }
    }
    services(&all)
}
/// Addresses of the scanners out of what was answered.
fn services(all: &[Message]) -> Vec<Scanner> {
    let mut hosts: HashMap<String, Ipv4Addr> = HashMap::new();
    let mut places: HashMap<String, (String, u16)> = HashMap::new();
    let mut words: HashMap<String, HashMap<String, String>> = HashMap::new();
    let mut names: Vec<(String, bool)> = Vec::new();
    for record in all
        .iter()
        .flat_map(|m| m.answers.iter().chain(&m.additionals))
    {
        let name = record.name.to_utf8().to_lowercase();
        match &record.data {
            RData::A(ip) => {
                hosts.insert(name, ip.0);
            }
            RData::SRV(s) => {
                places.insert(name, (s.target.to_utf8().to_lowercase(), s.port));
            }
            RData::TXT(t) => {
                let entry = words.entry(name).or_default();
                for part in &t.txt_data {
                    let part = String::from_utf8_lossy(part);
                    if let Some((k, v)) = part.split_once('=') {
                        entry.insert(k.to_lowercase(), v.to_string());
                    }
                }
            }
            RData::PTR(p) => {
                let full = p.to_utf8();
                let safe = name.starts_with("_uscans.");
                if (safe || name.starts_with("_uscan."))
                    && !names.iter().any(|(n, _)| n.eq_ignore_ascii_case(&full))
                {
                    names.push((full, safe));
                }
            }
            _ => {}
        }
    }
    let mut out: Vec<Scanner> = Vec::new();
    for (full, safe) in names {
        let key = full.to_lowercase();
        let Some((target, port)) = places.get(&key) else {
            continue;
        };
        let place = hosts.get(target).map_or_else(
            || target.trim_end_matches('.').to_string(),
            |ip| ip.to_string(),
        );
        let empty = HashMap::new();
        let more = words.get(&key).unwrap_or(&empty);
        let root = more.get("rs").map_or("eSCL", String::as_str);
        let id = format!(
            "{}://{place}:{port}/{}",
            if safe { "https" } else { "http" },
            root.trim_matches('/')
        );
        let name = more
            .get("ty")
            .cloned()
            .or_else(|| full.split("._uscan").next().map(|n| n.replace('\\', "")))
            .unwrap_or_else(|| place.clone());
        // The same scanner answers for both kinds: the plain one is kept, its certificate is home-made anyway.
        if let Some(same) = out
            .iter_mut()
            .find(|s| s.name == name && s.id.contains(&place))
        {
            if !safe {
                same.id = id;
            }
            continue;
        }
        out.push(Scanner {
            id,
            name,
            kind: Kind::Escl,
        });
    }
    out
}
/// The address of a scanner as people type it, made whole.  Only addresses on the local network.
fn escl_address(text: &str) -> Result<String, String> {
    let text = text.trim().trim_end_matches('/');
    let whole = if text.contains("://") {
        text.to_string()
    } else {
        format!("http://{text}")
    };
    let mut url = crate::hub::feeds::web_address(&whole)?;
    let host = url.host_str().unwrap_or_default().to_string();
    let near = match host.trim_matches(['[', ']']).parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => ip.is_private() || ip.is_link_local() || ip.is_loopback(),
        Ok(IpAddr::V6(ip)) => {
            ip.is_loopback()
                || (ip.segments()[0] & 0xfe00) == 0xfc00
                || (ip.segments()[0] & 0xffc0) == 0xfe80
        }
        Err(_) => host.ends_with(".local") || !host.contains('.'),
    };
    if !near {
        return Err("A scanner has an address on your own network, such as 192.168.1.40.".into());
    }
    if url.path().trim_matches('/').is_empty() {
        url.set_path("/eSCL");
    }
    url.set_query(None);
    Ok(url.to_string().trim_end_matches('/').to_string())
}
fn escl_client() -> Result<reqwest::Client, String> {
    crate::net::ensure_crypto_provider();
    reqwest::Client::builder()
        .no_proxy()
        // Printers make their own certificates, which nobody can check; the address is on this network.
        .tls_danger_accept_invalid_certs(true)
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())
}
fn trouble(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "The scanner did not answer in time.".into()
    } else if e.is_connect() {
        "The scanner could not be reached.".into()
    } else {
        "The connection to the scanner broke off.".into()
    }
}
/// The text of the first element of this name, whatever its prefix.
fn element<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    elements(xml, name).into_iter().next()
}
fn elements<'a>(xml: &'a str, name: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(i) = xml[at..].find('<') {
        let begin = at + i;
        let Some(close) = xml[begin..].find('>') else {
            break;
        };
        let tag = &xml[begin + 1..begin + close];
        at = begin + close + 1;
        if tag.starts_with(['/', '?', '!']) || tag.ends_with('/') {
            continue;
        }
        let full = tag.split_whitespace().next().unwrap_or_default();
        if full.rsplit(':').next() != Some(name) {
            continue;
        }
        if let Some(end) = xml[at..].find(&format!("</{full}>")) {
            out.push(xml[at..at + end].trim());
            at += end;
        }
    }
    out
}
fn escl_offer(xml: &str) -> Offer {
    let mm = |v: Option<&str>, other: f64| {
        v.and_then(|t| t.parse::<f64>().ok())
            .map_or(other, |n| (n / 300.0 * 25.4 * 10.0).round() / 10.0)
    };
    let mut sources = Vec::new();
    if let Some(p) = element(xml, "Platen") {
        sources.push(Source {
            id: "Platen".into(),
            name: "Flatbed".into(),
            feeder: false,
            duplex: false,
            width: mm(element(p, "MaxWidth"), 215.9),
            height: mm(element(p, "MaxHeight"), 297.0),
        });
    }
    if let Some(a) = element(xml, "Adf") {
        let one = element(a, "AdfSimplexInputCaps").unwrap_or(a);
        let feeder = Source {
            id: "Feeder".into(),
            name: "Feeder".into(),
            feeder: true,
            duplex: false,
            width: mm(element(one, "MaxWidth"), 215.9),
            height: mm(element(one, "MaxHeight"), 355.6),
        };
        let both = element(a, "AdfDuplexInputCaps").is_some()
            || elements(a, "AdfOption").contains(&"Duplex");
        sources.push(feeder.clone());
        if both {
            sources.push(Source {
                id: "Duplex".into(),
                name: "Feeder, both sides".into(),
                duplex: true,
                ..feeder
            });
        }
    }
    let have = elements(xml, "ColorMode");
    let modes = [
        ("colour", "RGB24"),
        ("grey", "Grayscale8"),
        ("ink", "BlackAndWhite1"),
    ]
    .iter()
    .filter(|(_, m)| have.contains(m))
    .map(|(a, b)| ((*a).to_string(), (*b).to_string()))
    .collect();
    let mut dpis: Vec<u32> = elements(xml, "DiscreteResolution")
        .iter()
        .filter_map(|r| element(r, "XResolution")?.parse().ok())
        .collect();
    if dpis.is_empty() {
        let r = element(xml, "XResolutionRange").unwrap_or_default();
        let read = |name: &str, other: u32| {
            element(r, name)
                .and_then(|t| t.parse().ok())
                .unwrap_or(other)
        };
        dpis = usual(read("Min", 100), read("Max", 600));
    }
    dpis.sort_unstable();
    dpis.dedup();
    Offer {
        sources,
        modes,
        dpis,
    }
}
fn escl_wish(offer: &Offer, w: &Wish) -> Result<String, String> {
    let source = offer
        .sources
        .iter()
        .find(|s| s.id == w.source)
        .ok_or("The scanner has no such source.")?;
    let mode = offer
        .modes
        .iter()
        .find(|(m, _)| *m == w.mode)
        .or(offer.modes.first())
        .map_or("RGB24", |(_, v)| v);
    let dots = |mm: f64, most: f64| (mm.clamp(10.0, most.max(10.0)) / 25.4 * 300.0).round() as u64;
    let duplex = if source.feeder {
        format!("  <scan:Duplex>{}</scan:Duplex>\n", source.duplex)
    } else {
        String::new()
    };
    Ok(format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm" xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03">
  <pwg:Version>2.0</pwg:Version>
  <scan:Intent>Document</scan:Intent>
  <pwg:ScanRegions>
    <pwg:ScanRegion>
      <pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
      <pwg:XOffset>0</pwg:XOffset>
      <pwg:YOffset>0</pwg:YOffset>
      <pwg:Width>{}</pwg:Width>
      <pwg:Height>{}</pwg:Height>
    </pwg:ScanRegion>
  </pwg:ScanRegions>
  <pwg:InputSource>{}</pwg:InputSource>
{duplex}  <scan:ColorMode>{mode}</scan:ColorMode>
  <scan:XResolution>{dpi}</scan:XResolution>
  <scan:YResolution>{dpi}</scan:YResolution>
  <pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
  <scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt>
</scan:ScanSettings>
"#,
        dots(w.width, source.width),
        dots(w.height, source.height),
        if source.feeder { "Feeder" } else { "Platen" },
        dpi = w.dpi,
    ))
}
async fn escl_scan(
    root: &str,
    offer: &Offer,
    w: &Wish,
    stop: &AtomicBool,
    give: &SyncSender<Result<Vec<u8>, String>>,
) -> Result<(), String> {
    let client = escl_client()?;
    let feeder = offer.sources.iter().any(|s| s.id == w.source && s.feeder);
    let answer = client
        .post(format!("{root}/ScanJobs"))
        .header("Content-Type", "text/xml")
        .body(escl_wish(offer, w)?)
        .send()
        .await
        .map_err(|e| trouble(&e))?;
    let status = answer.status().as_u16();
    if status != 201 {
        return Err(match status {
            409 => "The scanner cannot do this with these settings, or there is no paper in the feeder.".into(),
            503 => "The scanner is busy.".into(),
            n => format!("The scanner refused (HTTP {n})."),
        });
    }
    let place = answer
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .ok_or("The scanner began no job.")?
        .to_string();
    // The place is told in full, or as a path; the host stays the one that was asked.
    let base = reqwest::Url::parse(root).map_err(|e| e.to_string())?;
    let mut job = base.join(&place).map_err(|e| e.to_string())?;
    let _ = job.set_host(base.host_str());
    let _ = job.set_port(base.port());
    let job = job.to_string().trim_end_matches('/').to_string();
    let mut count = 0;
    let begun = Instant::now();
    loop {
        if stop.load(Ordering::Relaxed) {
            let _ = client.delete(&job).send().await;
            return Err("Stopped.".into());
        }
        let got = client
            .get(format!("{job}/NextDocument"))
            .send()
            .await
            .map_err(|e| trouble(&e))?;
        match got.status().as_u16() {
            200 => {
                let bytes = got.bytes().await.map_err(|e| trouble(&e))?.to_vec();
                count += 1;
                if give.send(Ok(bytes)).is_err() {
                    let _ = client.delete(&job).send().await;
                    return Ok(());
                }
                if !feeder {
                    return Ok(());
                }
            }
            // It is still warming up, or pulling in the next page.
            503 if begun.elapsed() < Duration::from_secs(600) => {
                tokio::time::sleep(Duration::from_millis(900)).await;
            }
            // No more pages.
            404 | 410 if count > 0 => return Ok(()),
            404 | 410 => {
                return Err("The scanner gave no page. Is there paper in the feeder?".into())
            }
            n => return Err(format!("The scanner stopped (HTTP {n}).")),
        }
    }
}

/* ---------------------------------------------------------------- commands -- */

/// Looks for scanners: on this computer, and for a few seconds on the network.
#[tauri::command]
pub async fn scanner_find(state: State<'_, ScannerState>) -> Result<Vec<Scanner>, String> {
    let local = tauri::async_runtime::spawn_blocking(|| {
        let mut list = scanimage().map(|p| sane_list(&p)).unwrap_or_default();
        list.extend(wia_list());
        list
    });
    let (near, local) = tokio::join!(escl_list(Duration::from_millis(3200)), local);
    let mut list = local.map_err(|e| e.to_string())?;
    list.extend(near);
    held(&state.found).clone_from(&list);
    Ok(list)
}

/// What a scanner can do.  For one on the network its address is enough.
#[tauri::command]
pub async fn scanner_look(
    state: State<'_, ScannerState>,
    id: String,
    kind: Kind,
) -> Result<(String, Offer), String> {
    let (id, offer) = match kind {
        Kind::Escl => {
            let root = escl_address(&id)?;
            let answer = escl_client()?
                .get(format!("{root}/ScannerCapabilities"))
                .send()
                .await
                .map_err(|e| trouble(&e))?;
            if !answer.status().is_success() {
                return Err(format!(
                    "No scanner answers there (HTTP {}).",
                    answer.status().as_u16()
                ));
            }
            let text = answer.text().await.map_err(|e| trouble(&e))?;
            if element(&text, "ScannerCapabilities").is_none() {
                return Err("What answers there is no eSCL scanner.".into());
            }
            (root, escl_offer(&text))
        }
        _ => {
            if !held(&state.found)
                .iter()
                .any(|s| s.id == id && s.kind == kind)
            {
                return Err("Look for scanners again.".into());
            }
            let own = id.clone();
            let offer = tauri::async_runtime::spawn_blocking(move || {
                if kind == Kind::Wia {
                    let mut c = powershell(WIA_LOOK);
                    c.env("BENCHTOP_WIA", &own);
                    return told(&mut c, Duration::from_secs(30)).map(|t| wia_offer(&t));
                }
                let program = scanimage().ok_or("SANE is not installed.")?;
                told(
                    Command::new(program).arg("-d").arg(&own).arg("-A"),
                    Duration::from_secs(30),
                )
                .map(|t| sane_offer(&t))
            })
            .await
            .map_err(|e| e.to_string())??;
            (id, offer)
        }
    };
    held(&state.offers).insert(id.clone(), offer.clone());
    Ok((id, offer))
}

/// Begins to scan; the pages are fetched one after the other.
#[tauri::command]
pub fn scanner_start(
    state: State<'_, ScannerState>,
    id: String,
    kind: Kind,
    wish: Wish,
) -> Result<String, String> {
    let offer = held(&state.offers)
        .get(&id)
        .cloned()
        .ok_or("Look at the scanner first.")?;
    let (give, pages) = sync_channel(2);
    let stop = Arc::new(AtomicBool::new(false));
    let job = number();
    held(&state.jobs).insert(
        job.clone(),
        Job {
            pages: Arc::new(Mutex::new(pages)),
            stop: stop.clone(),
        },
    );
    std::thread::spawn(move || {
        let done = match kind {
            Kind::Sane => scanimage()
                .ok_or_else(|| "SANE is not installed.".to_string())
                .and_then(|p| sane_scan(p, &id, &offer, &wish, &stop, &give)),
            Kind::Wia => wia_scan(&id, &offer, &wish, &stop, &give),
            Kind::Escl => {
                tauri::async_runtime::block_on(escl_scan(&id, &offer, &wish, &stop, &give))
            }
        };
        if let Err(why) = done {
            let _ = give.send(Err(why));
        }
    });
    Ok(job)
}

/// The next page as a picture file, or nothing when the last one has come.
#[tauri::command]
pub async fn scanner_next(state: State<'_, ScannerState>, job: String) -> Result<Response, String> {
    let held_job = held(&state.jobs)
        .get(&job)
        .cloned()
        .ok_or("This scan is over.")?;
    let got = tauri::async_runtime::spawn_blocking(move || held(&held_job.pages).recv())
        .await
        .map_err(|e| e.to_string())?;
    match got {
        Ok(Ok(bytes)) => Ok(Response::new(bytes)),
        Ok(Err(why)) => {
            held(&state.jobs).remove(&job);
            Err(why)
        }
        Err(_) => {
            held(&state.jobs).remove(&job);
            Ok(Response::new(Vec::new()))
        }
    }
}
#[tauri::command]
pub fn scanner_stop(state: State<'_, ScannerState>, job: String) {
    if let Some(j) = held(&state.jobs).get(&job) {
        j.stop.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
#[path = "scanner_tests.rs"]
mod tests;
