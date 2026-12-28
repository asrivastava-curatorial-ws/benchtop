use super::*;
use std::io::Write;
use std::net::TcpListener;

const CAPABILITIES: &str = r#"<?xml version="1.0"?>
<scan:ScannerCapabilities xmlns:pwg="p" xmlns:scan="s"><pwg:Version>2.63</pwg:Version><pwg:MakeAndModel>Test 100</pwg:MakeAndModel>
<scan:Platen><scan:PlatenInputCaps><scan:MinWidth>16</scan:MinWidth><scan:MaxWidth>2550</scan:MaxWidth><scan:MaxHeight>3508</scan:MaxHeight>
<scan:SettingProfiles><scan:SettingProfile><scan:ColorModes><scan:ColorMode>BlackAndWhite1</scan:ColorMode><scan:ColorMode>Grayscale8</scan:ColorMode><scan:ColorMode>RGB24</scan:ColorMode></scan:ColorModes>
<scan:SupportedResolutions><scan:DiscreteResolutions><scan:DiscreteResolution><scan:XResolution>300</scan:XResolution><scan:YResolution>300</scan:YResolution></scan:DiscreteResolution>
<scan:DiscreteResolution><scan:XResolution>75</scan:XResolution><scan:YResolution>75</scan:YResolution></scan:DiscreteResolution></scan:DiscreteResolutions></scan:SupportedResolutions>
</scan:SettingProfile></scan:SettingProfiles></scan:PlatenInputCaps></scan:Platen>
<scan:Adf><scan:AdfSimplexInputCaps><scan:MaxWidth>2550</scan:MaxWidth><scan:MaxHeight>4200</scan:MaxHeight></scan:AdfSimplexInputCaps>
<scan:AdfDuplexInputCaps><scan:MaxWidth>2550</scan:MaxWidth></scan:AdfDuplexInputCaps></scan:Adf></scan:ScannerCapabilities>"#;

fn wish(source: &str, dpi: u32) -> Wish {
    Wish {
        source: source.into(),
        mode: "colour".into(),
        dpi,
        width: 210.0,
        height: 297.0,
    }
}

#[test]
fn reads_what_scanimage_offers() {
    let text = "All options specific to device `x':\n  Scan mode:\n    --mode Lineart|Gray|Color|True Gray [Color]\n    --resolution 75|150|300|600dpi [75]\n    --source Flatbed|ADF|ADF Duplex [Flatbed]\n    --depth 8 [inactive]\n  Geometry:\n    -l 0..215.9mm [0]\n    -x 0..215.9mm [215.9]\n    -y 0..355.6mm (in steps of 0.1) [297]\n";
    let o = sane_offer(text);
    assert_eq!(
        o.modes,
        [("colour", "Color"), ("grey", "Gray"), ("ink", "Lineart")]
            .map(|(a, b)| (a.to_string(), b.to_string()))
    );
    assert_eq!(o.dpis, [75, 150, 300, 600]);
    let kinds: Vec<_> = o.sources.iter().map(|s| (s.feeder, s.duplex)).collect();
    assert_eq!(kinds, [(false, false), (true, false), (true, true)]);
    assert_eq!((o.sources[0].width, o.sources[0].height), (215.9, 355.6));
    // A range, and a switch for the second side.
    let o = sane_offer("    --resolution 50..1200dpi (in steps of 1) [50]\n    --source Flatbed|Automatic Document Feeder [Flatbed]\n    --adf-mode Simplex|Duplex [Simplex]\n");
    assert_eq!(o.dpis, [75, 100, 150, 200, 300, 400, 600, 1200]);
    assert_eq!(o.sources.len(), 3);
    assert!(o.sources[2].duplex);
    let c = sane_command(
        Path::new("scanimage"),
        "a b;c",
        &o,
        &wish(&o.sources[2].id, 300),
    )
    .unwrap();
    let args: Vec<_> = c
        .get_args()
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    assert_eq!(args[..2], ["-d", "a b;c"]);
    assert!(args.contains(&"--source=Automatic Document Feeder".to_string()));
    assert!(args.contains(&"--adf-mode=Duplex".to_string()));
    assert!(sane_command(Path::new("x"), "a", &o, &wish("--help", 300)).is_err());
    assert_eq!(
        sane_names("v4l:/dev/video0\tNoname webcam\nescl:http://1.2.3.4\tCanon  TS5300\n"),
        [Scanner {
            id: "escl:http://1.2.3.4".into(),
            name: "Canon TS5300".into(),
            kind: Kind::Sane
        }]
    );
}

/// SANE has a make-believe scanner of its own, with ten pages in its feeder.
#[test]
fn scans_with_sane() {
    let Some(program) = scanimage() else {
        eprintln!("skipped: SANE is not installed");
        return;
    };
    let Ok(text) = told(
        Command::new(&program).args(["-d", "test", "-A"]),
        Duration::from_secs(20),
    ) else {
        eprintln!("skipped: SANE has no test device here");
        return;
    };
    let offer = sane_offer(&text);
    let feeder = offer.sources.iter().find(|s| s.feeder).unwrap().id.clone();
    let scan = |source: &str| {
        let (give, pages) = sync_channel(64);
        let stop = AtomicBool::new(false);
        let w = Wish {
            width: 30.0,
            height: 40.0,
            ..wish(source, 75)
        };
        sane_scan(program.clone(), "test", &offer, &w, &stop, &give).unwrap();
        drop(give);
        pages.iter().map(Result::unwrap).collect::<Vec<_>>()
    };
    let one = scan("Flatbed");
    assert_eq!(one.len(), 1);
    let size = image::load_from_memory(&one[0]).unwrap();
    assert!((image::GenericImageView::width(&size) as i64 - 89).abs() <= 2);
    assert_eq!(scan(&feeder).len(), 10);
}

#[test]
fn finds_scanners_in_what_the_network_answers() {
    use hickory_proto::rr::rdata::{A, PTR, SRV, TXT};
    use hickory_proto::rr::Record;
    let name = |s: &str| Name::from_utf8(s).unwrap();
    // Names of services may have spaces, which host names may not.
    let service = |kind: &str| {
        Name::from_labels([
            "Office Scanner".as_bytes(),
            kind.as_bytes(),
            b"_tcp",
            b"local",
        ])
        .unwrap()
    };
    let mut m = Message::query();
    m.add_answer(Record::from_rdata(
        name("_uscan._tcp.local."),
        10,
        RData::PTR(PTR(service("_uscan"))),
    ));
    m.add_answer(Record::from_rdata(
        name("_uscans._tcp.local."),
        10,
        RData::PTR(PTR(service("_uscans"))),
    ));
    m.add_additional(Record::from_rdata(
        service("_uscan"),
        10,
        RData::SRV(SRV::new(0, 0, 8080, name("printer.local."))),
    ));
    m.add_additional(Record::from_rdata(
        service("_uscans"),
        10,
        RData::SRV(SRV::new(0, 0, 443, name("printer.local."))),
    ));
    for kind in ["_uscan", "_uscans"] {
        m.add_additional(Record::from_rdata(
            service(kind),
            10,
            RData::TXT(TXT::new(vec!["rs=eSCL".into(), "ty=HP Test 9".into()])),
        ));
    }
    m.add_additional(Record::from_rdata(
        name("printer.local."),
        10,
        RData::A(A(Ipv4Addr::new(192, 168, 1, 9))),
    ));
    let bytes = m.to_vec().unwrap();
    let list = services(&[Message::from_vec(&bytes).unwrap()]);
    assert_eq!(
        list,
        [Scanner {
            id: "http://192.168.1.9:8080/eSCL".into(),
            name: "HP Test 9".into(),
            kind: Kind::Escl
        }]
    );
}

#[test]
fn takes_only_addresses_nearby() {
    assert_eq!(
        escl_address("192.168.1.40").unwrap(),
        "http://192.168.1.40/eSCL"
    );
    assert_eq!(
        escl_address("https://printer.local:443/eSCL/").unwrap(),
        "https://printer.local/eSCL"
    );
    assert!(escl_address("http://example.org/eSCL").is_err());
    assert!(escl_address("8.8.8.8").is_err());
}

/// A scanner made of a few lines: it is busy once, then gives two pages.
#[test]
fn scans_over_the_network() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let asked = Arc::new(Mutex::new(Vec::<String>::new()));
    let seen = asked.clone();
    std::thread::spawn(move || {
        let mut next = 0;
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut all = Vec::new();
            let mut buffer = [0u8; 4096];
            // Head, then as much as it says.
            let text = loop {
                let n = stream.read(&mut buffer).unwrap();
                all.extend_from_slice(&buffer[..n]);
                let text = String::from_utf8_lossy(&all).into_owned();
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let long = head
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length: ")
                                .and_then(|v| v.parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if body.len() >= long {
                        break text;
                    }
                }
                if n == 0 {
                    break text;
                }
            };
            let first = text.lines().next().unwrap_or_default().to_string();
            let (status, more, body): (&str, String, Vec<u8>) =
                if first.contains("ScannerCapabilities") {
                    ("200 OK", String::new(), CAPABILITIES.into())
                } else if first.starts_with("POST") {
                    // Some scanners tell a place with another name for themselves.
                    (
                        "201 Created",
                        "Location: http://10.9.8.7/eSCL/ScanJobs/77\r\n".into(),
                        Vec::new(),
                    )
                } else {
                    next += 1;
                    match next {
                        1 => ("503 Service Unavailable", String::new(), Vec::new()),
                        2 | 3 => (
                            "200 OK",
                            "Content-Type: image/jpeg\r\n".into(),
                            format!("page {}", next - 1).into(),
                        ),
                        _ => ("404 Not Found", String::new(), Vec::new()),
                    }
                };
            seen.lock().unwrap().push(text);
            let head = format!(
                "HTTP/1.1 {status}\r\n{more}Content-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(&body).unwrap();
        }
    });
    let root = format!("http://127.0.0.1:{port}/eSCL");
    let offer = escl_offer(CAPABILITIES);
    assert_eq!(offer.dpis, [75, 300]);
    assert_eq!(offer.modes.len(), 3);
    assert_eq!(offer.sources.len(), 3);
    assert_eq!(
        (offer.sources[0].width, offer.sources[0].height),
        (215.9, 297.0)
    );
    let (give, pages) = sync_channel(8);
    let stop = AtomicBool::new(false);
    tokio::runtime::Runtime::new()
        .unwrap()
        .block_on(escl_scan(&root, &offer, &wish("Duplex", 300), &stop, &give))
        .unwrap();
    drop(give);
    let got: Vec<_> = pages
        .iter()
        .map(|p| String::from_utf8(p.unwrap()).unwrap())
        .collect();
    assert_eq!(got, ["page 1", "page 2"]);
    let asked = asked.lock().unwrap();
    assert!(asked[0].contains("<pwg:InputSource>Feeder</pwg:InputSource>"));
    assert!(asked[0].contains("<scan:Duplex>true</scan:Duplex>"));
    assert!(asked[0].contains("<pwg:Width>2480</pwg:Width>"));
    assert!(asked[1].starts_with("GET /eSCL/ScanJobs/77/NextDocument"));
}
