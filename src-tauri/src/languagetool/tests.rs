use super::*;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
#[cfg(unix)]
use std::process::Command;
use std::sync::atomic::AtomicUsize;

fn temp_paths(name: &str) -> Paths {
    let base = std::env::temp_dir().join(format!("benchtop-lt-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).unwrap();
    Paths::new(base)
}

#[test]
fn the_manifest_lists_every_file_once_with_a_checksum() {
    let m = manifest();
    assert!(!m.core.is_empty());
    assert!(m.languages.len() >= 30, "{} languages", m.languages.len());
    let mut names = BTreeSet::new();
    for (file, (size, sha256)) in &m.files {
        assert!(*size > 0, "{file}");
        assert_eq!(sha256.len(), 64, "{file}");
        assert!(
            names.insert(local_name(file)),
            "two files would share the name {}",
            local_name(file)
        );
    }
    for file in m
        .core
        .iter()
        .chain(m.languages.iter().flat_map(|l| l.files.iter()))
    {
        assert!(m.files.contains_key(file), "{file} has no size or checksum");
    }
    let english = m.language("en").expect("English");
    assert!(
        english.variants.contains(&"en-GB".to_string())
            && english.variants.contains(&"en-US".to_string())
    );
    assert!(m.language("de").is_some() && m.language("ta").is_some());
    for platform in [
        "linux-x86_64",
        "windows-x86_64",
        "macos-aarch64",
        "macos-x86_64",
        "linux-aarch64",
    ] {
        let java = &m.java.downloads[platform];
        assert_eq!(java.sha256.len(), 64);
        assert!(
            java.url.starts_with("https://github.com/adoptium/"),
            "{}",
            java.url
        );
    }
    assert!(platform().is_none() || m.java.downloads.contains_key(platform().unwrap()));
}

#[test]
fn local_names_keep_the_group() {
    assert_eq!(
        local_name("org/languagetool/languagetool-core/6.8/languagetool-core-6.8.jar"),
        "org.languagetool_languagetool-core-6.8.jar"
    );
    assert_eq!(
        local_name("junit/junit/4.13/junit-4.13.jar"),
        "junit_junit-4.13.jar"
    );
}

#[test]
fn a_language_needs_the_core_and_its_own_files() {
    let m = manifest();
    let en = m.needed(&["en".to_string()]);
    let both = m.needed(&["en".to_string(), "de".to_string()]);
    assert_eq!(
        en.len(),
        m.core.len() + m.language("en").unwrap().files.len()
    );
    assert!(both.len() > en.len());
    assert!(m.core.iter().all(|f| en.contains(f.as_str())));
    assert!(m.size(&m.core) > 10_000_000);
}

#[test]
fn java_versions_are_read_from_java_version_output() {
    assert_eq!(
        parse_java_version("openjdk version \"21.0.13\" 2025-10-21\nOpenJDK Runtime"),
        Some(21)
    );
    assert_eq!(
        parse_java_version("java version \"1.8.0_402\"\nJava(TM) SE"),
        Some(8)
    );
    assert_eq!(
        parse_java_version("Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version \"17\" 2021-09-14"),
        Some(17)
    );
    assert_eq!(
        parse_java_version("openjdk version \"25-ea\" 2025-09-16"),
        Some(25)
    );
    assert_eq!(parse_java_version("Unable to locate a Java Runtime."), None);
}

#[test]
fn settings_are_checked() {
    let good = Config::default();
    assert_eq!(good.port, 8081);
    assert!(good.check().is_ok());
    assert!(Config {
        port: 80,
        ..good.clone()
    }
    .check()
    .is_err());
    assert!(Config {
        memory_mb: 64,
        ..good.clone()
    }
    .check()
    .is_err());
    assert!(Config {
        origins: "https://a.org https://b.org".into(),
        ..good.clone()
    }
    .check()
    .is_err());
    assert!(Config {
        folder: "/nowhere/languagetool".into(),
        ..good.clone()
    }
    .check()
    .is_err());
    assert!(Config {
        mirror: "ftp://mirror".into(),
        ..good.clone()
    }
    .check()
    .is_err());
    let paths = temp_paths("config");
    write_config(
        &paths,
        &Config {
            port: 8090,
            lan: true,
            ..good.clone()
        },
    )
    .unwrap();
    assert_eq!(
        read_config(&paths),
        Config {
            port: 8090,
            lan: true,
            ..good
        }
    );
    let _ = fs::remove_dir_all(&paths.base);
}

#[test]
fn server_settings_become_languagetool_arguments() {
    let paths = Paths::new(PathBuf::from("/data/lt"));
    let config = Config {
        port: 9000,
        lan: true,
        origins: "*".into(),
        memory_mb: 2048,
        ..Config::default()
    };
    let args = java_args(
        &paths,
        &config,
        Some(Path::new("/data/lt/server.properties")),
    );
    let cp = Path::new("/data/lt/lib").join("*").display().to_string();
    assert_eq!(
        args,
        [
            "-Xmx2048m",
            "-Dfile.encoding=UTF-8",
            "-cp",
            &cp,
            "org.languagetool.server.HTTPServer",
            "--port",
            "9000",
            "--public",
            "--allow-origin",
            "*",
            "--config",
            "/data/lt/server.properties",
        ]
    );
    let own = Config {
        folder: "/opt/LanguageTool-6.8".into(),
        lan: false,
        origins: String::new(),
        ..Config::default()
    };
    let args = java_args(&paths, &own, None);
    assert!(args.contains(
        &Path::new("/opt/LanguageTool-6.8")
            .join("languagetool-server.jar")
            .display()
            .to_string()
    ));
    assert!(
        !args.contains(&"--public".to_string()) && !args.contains(&"--allow-origin".to_string())
    );
}

#[test]
fn the_settings_file_is_written_only_when_needed() {
    assert_eq!(properties(&Config::default()), None);
    let text = properties(&Config {
        ngrams: r"C:\Data\ngrams-अ".into(),
        max_text_length: 20000,
        ..Config::default()
    })
    .unwrap();
    assert!(text.contains("maxTextLength=20000"));
    assert!(
        text.contains(r"languageModel=C:\\Data\\ngrams-\u0905"),
        "{text}"
    );
}

#[test]
fn login_entries_quote_the_program() {
    let entry = DAEMON.desktop_entry(Path::new("/home/me/My Apps/Benchtop$1 100%.AppImage"));
    assert!(entry.contains("Exec=\"/home/me/My Apps/Benchtop\\\\$1 100%%.AppImage\" languagetool serve --by login --log"), "{entry}");
    assert!(entry.starts_with("[Desktop Entry]\nType=Application\n"));
    let plist = DAEMON.launch_agent(
        Path::new("/Applications/Benchtop & Co.app/Contents/MacOS/benchtop"),
        Path::new("/tmp/server.log"),
    );
    assert!(plist
        .contains("<string>/Applications/Benchtop &amp; Co.app/Contents/MacOS/benchtop</string>"));
    assert!(plist.contains("<key>RunAtLoad</key><true/>"));
    assert_eq!(
        DAEMON.run_value(Path::new(r"C:\Program Files\Benchtop\benchtop.exe")),
        r#""C:\Program Files\Benchtop\benchtop.exe" languagetool serve --by login --log"#
    );
}

#[test]
fn server_addresses_are_tidied() {
    assert_eq!(
        server_base("localhost:8081").unwrap(),
        "http://localhost:8081"
    );
    assert_eq!(
        server_base(" http://192.168.1.20:8081/v2/ ").unwrap(),
        "http://192.168.1.20:8081"
    );
    assert_eq!(
        server_base("https://lt.example.org/api/v2").unwrap(),
        "https://lt.example.org/api"
    );
    assert!(server_base("ftp://lt.example.org").is_err());
    assert!(server_base("").is_err());
}

#[test]
fn offsets_become_lines_and_columns() {
    let text = "First line.\nSecond 😀 line has a eror.";
    let offset = text.encode_utf16().count() - "eror.".encode_utf16().count();
    assert_eq!(
        line_column(text, offset),
        (2, 21),
        "columns count characters, not UTF-16 units"
    );
    assert_eq!(line_column(text, 0), (1, 1));
}

/// A one-thread HTTP server answering each request with the next of `replies`.
fn fake_server(replies: Vec<(u16, String)>) -> (u16, Arc<Mutex<Vec<String>>>, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let count = Arc::new(AtomicUsize::new(0));
    let (seen2, count2) = (seen.clone(), count.clone());
    std::thread::spawn(move || {
        for (status, body) in replies {
            let Ok((stream, _)) = listener.accept() else {
                return;
            };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut request = String::new();
            let mut length = 0usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = v.trim().parse().unwrap_or(0);
                }
                request.push_str(&line);
            }
            let mut body_in = vec![0u8; length];
            let _ = reader.read_exact(&mut body_in);
            request.push_str(&String::from_utf8_lossy(&body_in));
            seen2.lock().unwrap().push(request);
            count2.fetch_add(1, Ordering::SeqCst);
            let mut stream = stream;
            let _ = write!(
                stream,
                "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    (port, seen, count)
}

#[test]
fn health_checks_ask_for_the_language_list() {
    let (port, seen, _) = fake_server(vec![(200, "[]".into()), (404, "no".into())]);
    assert!(healthy(port));
    assert!(seen.lock().unwrap()[0].starts_with("GET /v2/languages HTTP/1.1"));
    assert!(!healthy(port));
    let closed = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    assert!(!healthy(closed));
}

#[test]
fn text_is_checked_through_the_server() {
    let reply = r#"{"language":{"name":"English (US)"},"matches":[{"message":"Possible typo","offset":8,"length":4}]}"#;
    let (port, seen, _) = fake_server(vec![
        (200, reply.into()),
        (400, "Error: Missing 'language' parameter".into()),
    ]);
    let rt = runtime().unwrap();
    let params = BTreeMap::from([
        ("text".to_string(), "This is eror & more".to_string()),
        ("language".to_string(), "en-US".to_string()),
    ]);
    let answer = rt
        .block_on(check_text(&format!("localhost:{port}/v2"), &params))
        .unwrap();
    assert_eq!(answer["matches"][0]["offset"], 8);
    let request = seen.lock().unwrap()[0].clone();
    assert!(request.starts_with("POST /v2/check HTTP/1.1"), "{request}");
    assert!(
        request.contains("language=en-US&text=This+is+eror+%26+more"),
        "{request}"
    );
    let error = rt
        .block_on(check_text(&format!("http://127.0.0.1:{port}"), &params))
        .unwrap_err();
    assert!(
        error.contains("HTTP 400") && error.contains("Missing 'language'"),
        "{error}"
    );
}

#[test]
fn downloads_wait_out_busy_servers_and_check_the_file() {
    let body = "LanguageTool".to_string();
    let digest = hex(&Sha256::digest(body.as_bytes()));
    let (port, _, count) = fake_server(vec![
        (429, "slow down".into()),
        (200, body.clone()),
        (200, "Tampered!!!!".into()),
    ]);
    let paths = temp_paths("fetch");
    let rt = runtime().unwrap();
    let client = crate::ai::download_client().unwrap();
    let cancel = AtomicBool::new(false);
    let dest = paths.base.join("file.jar");
    let url = vec![format!("http://127.0.0.1:{port}/file.jar")];
    rt.block_on(fetch_verified(
        &client,
        &url,
        &dest,
        body.len() as u64,
        &digest,
        &cancel,
        &|_| {},
    ))
    .unwrap();
    assert_eq!(fs::read_to_string(&dest).unwrap(), body);
    assert_eq!(
        count.load(Ordering::SeqCst),
        2,
        "asked again after the busy answer"
    );
    // The same size with other bytes is refused; the next attempt finds no server.
    let error = rt
        .block_on(fetch_verified(
            &client,
            &url,
            &paths.base.join("bad.jar"),
            body.len() as u64,
            &digest,
            &AtomicBool::new(false),
            &|_| {},
        ))
        .unwrap_err();
    assert!(error.contains("bad.jar could not be downloaded"), "{error}");
    assert!(!paths.base.join("bad.jar").exists() && !paths.base.join("bad.partial").exists());
    let _ = fs::remove_dir_all(&paths.base);
}

#[test]
fn removing_a_language_keeps_what_the_others_need() {
    let m = manifest();
    let paths = temp_paths("prune");
    fs::create_dir_all(paths.lib()).unwrap();
    let languages = vec!["de".to_string(), "en".to_string()];
    for file in m.needed(&m.effective(&languages)) {
        fs::write(paths.lib().join(local_name(file)), b"x").unwrap();
    }
    fs::write(
        paths
            .lib()
            .join("org.languagetool_languagetool-core-6.6.jar"),
        b"old",
    )
    .unwrap();
    write_json(
        &paths.installed(),
        &Installed {
            version: m.version.clone(),
            languages: languages.clone(),
        },
    )
    .unwrap();
    remove(&paths, &["de".to_string()]).unwrap();
    assert_eq!(read_installed(&paths).languages, vec!["en".to_string()]);
    let left: BTreeSet<String> = fs::read_dir(paths.lib())
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    let want: BTreeSet<String> = m
        .needed(&m.effective(&["en".to_string()]))
        .into_iter()
        .map(local_name)
        .collect();
    assert_eq!(left, want);
    assert!(m.effective(&["en".to_string()]).contains(&"es".to_string()));
    remove(&paths, &["en".to_string()]).unwrap();
    assert_eq!(
        fs::read_dir(paths.lib()).unwrap().count(),
        0,
        "the core goes with the last language"
    );
    let _ = fs::remove_dir_all(&paths.base);
}

#[test]
fn java_runtimes_unpack_and_are_found() {
    let paths = temp_paths("java");
    // A tar.gz as Temurin ships for Linux and macOS.
    let archive = paths.base.join("jre.tar.gz");
    {
        let file = fs::File::create(&archive).unwrap();
        let mut tar = tar::Builder::new(flate2::write::GzEncoder::new(
            file,
            flate2::Compression::fast(),
        ));
        let mut header = tar::Header::new_gnu();
        header.set_size(4);
        header.set_mode(0o755);
        header.set_cksum();
        tar.append_data(
            &mut header,
            format!("jdk-21-jre/Contents/Home/bin/{JAVA_EXE}"),
            &b"java"[..],
        )
        .unwrap();
        tar.into_inner().unwrap().finish().unwrap();
    }
    unpack_java(&archive, "tar.gz", &paths.java().join("21")).unwrap();
    let found = java_in(&paths.java()).unwrap();
    assert!(found.ends_with(Path::new("jdk-21-jre/Contents/Home/bin").join(JAVA_EXE)));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&found).unwrap().permissions().mode() & 0o111,
            0o111
        );
    }
    // A zip as Temurin ships for Windows, with an entry that tries to leave the folder.
    let zipped = paths.base.join("jre.zip");
    {
        let mut zip = zip::ZipWriter::new(fs::File::create(&zipped).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("jdk-21-jre/bin/java.exe", options).unwrap();
        zip.write_all(b"java").unwrap();
        zip.start_file("../escape.txt", options).unwrap();
        zip.write_all(b"no").unwrap();
        zip.finish().unwrap();
    }
    unpack_java(&zipped, "zip", &paths.base.join("win")).unwrap();
    assert!(paths.base.join("win/jdk-21-jre/bin/java.exe").is_file());
    assert!(!paths.base.join("escape.txt").exists());
    let _ = fs::remove_dir_all(&paths.base);
}

#[test]
fn status_reports_a_fresh_folder() {
    let paths = temp_paths("status");
    let s = status(&paths, Err("No Java 17 or later was found.".into()));
    assert!(s.installed.is_empty() && s.server.is_none() && s.missing == 0);
    assert_eq!(s.languages.len(), manifest().languages.len());
    let en = s.languages.iter().find(|l| l.code == "en").unwrap();
    assert!(en
        .variants
        .iter()
        .any(|(code, name)| code == "en-GB" && name.contains("English")));
    assert!(en.required && !en.installed && !en.chosen);
    assert!(s.core_size > manifest().size(&manifest().core));
    assert_eq!(
        s.java_problem.as_deref(),
        Some("No Java 17 or later was found.")
    );
    assert!(serve(&paths, &Config::default(), "command", false)
        .unwrap_err()
        .contains("No language is installed"));
    let _ = fs::remove_dir_all(&paths.base);
}

/// Downloads English from Maven Central, runs the real LanguageTool with this computer's Java
/// and checks a sentence. Run with: cargo test --release -- --ignored languagetool_for_real
#[test]
#[ignore]
#[cfg(unix)]
fn languagetool_for_real() {
    // Real waits: Maven Central answers busy callers with HTTP 429.
    SECOND_MS.store(1000, Ordering::SeqCst);
    let paths = temp_paths("real");
    // BENCHTOP_LT_MIRROR: a Maven repository to download from first (a mirror on the network).
    if let Some(mirror) = std::env::var_os("BENCHTOP_LT_MIRROR") {
        let mirror = mirror.to_string_lossy().into_owned();
        write_config(
            &paths,
            &Config {
                mirror,
                ..Config::default()
            },
        )
        .unwrap();
    }
    let client = crate::ai::download_client().unwrap();
    let cancel = AtomicBool::new(false);
    let rt = runtime().unwrap();
    rt.block_on(install(
        &paths,
        &["de".to_string()],
        false,
        &client,
        &cancel,
        &|p| {
            if p.stage != "downloading" {
                eprintln!("{} {}", p.stage, p.file);
            }
        },
    ))
    .unwrap();
    assert_eq!(read_installed(&paths).languages, vec!["de".to_string()]);
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let config = Config {
        port,
        ..Config::default()
    };
    let (p2, c2) = (paths.clone(), config.clone());
    let server = std::thread::spawn(move || serve(&p2, &c2, "command", true));
    wait_until_ready(&paths, port, None).unwrap();
    assert!(running(&paths).is_some_and(|s| s.ready && s.state.port == port));
    let params = BTreeMap::from([
        (
            "text".to_string(),
            "This are a sentence with a eror.".to_string(),
        ),
        ("language".to_string(), "en-US".to_string()),
    ]);
    let answer = rt
        .block_on(check_text(&format!("localhost:{port}"), &params))
        .unwrap();
    let rules: Vec<&str> = answer["matches"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|m| m["rule"]["id"].as_str())
        .collect();
    eprintln!("rules: {rules:?}");
    assert!(rules.len() >= 2, "{answer}");
    let german = BTreeMap::from([
        (
            "text".to_string(),
            "Das sind ein Test mit einem Fehlr.".to_string(),
        ),
        ("language".to_string(), "auto".to_string()),
        ("motherTongue".to_string(), "en".to_string()),
    ]);
    let answer = rt
        .block_on(check_text(&format!("localhost:{port}"), &german))
        .unwrap();
    eprintln!("German: {answer}");
    assert!(answer["language"]["code"]
        .as_str()
        .unwrap_or("")
        .starts_with("de"));
    assert!(!answer["matches"].as_array().unwrap().is_empty());
    STOP.store(true, Ordering::SeqCst);
    assert!(server.join().unwrap().is_ok());
    STOP.store(false, Ordering::SeqCst);
    assert!(!healthy(port) && read_state(&paths).is_none());
    let _ = fs::remove_dir_all(&paths.base);
}

/// A process that looks like `benchtop languagetool serve` to ps.
#[cfg(unix)]
fn pretend_server(name: &str) -> Child {
    Command::new("bash")
        .args(["-c", &format!("exec -a '{name}' sleep 60")])
        .spawn()
        .unwrap()
}

#[cfg(unix)]
fn record(paths: &Paths, pid: u32, port: u16) {
    write_json(
        &paths.state(),
        &ServerState {
            pid,
            java_pid: pid,
            port,
            lan: false,
            started: now_ms(),
            by: "window".into(),
            version: "6.8".into(),
        },
    )
    .unwrap();
}

#[cfg(unix)]
#[test]
fn stopping_ends_our_server_and_leaves_other_processes_alone() {
    let paths = temp_paths("stop");
    let closed = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut ours = pretend_server("benchtop languagetool serve --by window --log");
    std::thread::sleep(Duration::from_millis(200));
    record(&paths, ours.id(), closed);
    let found = running(&paths).expect("a starting server");
    assert!(!found.ready);
    assert!(stop(&paths).unwrap());
    assert!(ours.wait().unwrap().code().is_none(), "ended by a signal");
    assert!(read_state(&paths).is_none());
    // A record whose process number now belongs to something else is dropped, not obeyed.
    let mut other = pretend_server("some other program");
    std::thread::sleep(Duration::from_millis(200));
    record(&paths, other.id(), closed);
    assert!(running(&paths).is_none());
    assert!(read_state(&paths).is_none());
    record(&paths, other.id(), closed);
    assert!(!stop(&paths).unwrap());
    assert!(matches!(other.try_wait(), Ok(None)), "left running");
    let _ = other.kill();
    let _ = other.wait();
    let _ = fs::remove_dir_all(&paths.base);
}
