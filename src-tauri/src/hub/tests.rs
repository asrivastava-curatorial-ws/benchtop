use super::feeds::*;
use super::*;
#[cfg(not(unix))]
use std::sync::atomic::{AtomicBool, Ordering};

fn temp_paths(name: &str) -> Paths {
    let base = std::env::temp_dir().join(format!("benchtop-hub-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).unwrap();
    Paths::new(base)
}

const RSS: &str = r#"<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:x="http://purl.org/dc/elements/1.1/"
 xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:media="http://search.yahoo.com/mrss/">
<channel><title>Museum &amp; News</title><link>https://m.example/</link><description>What&nbsp;is on</description>
<item><title><![CDATA[Tesla coil <b>show</b>]]></title><link>/shows/tesla?utm_source=rss</link>
  <guid isPermaLink="false">a1</guid><pubDate>Fri, 25 Dec 2026 10:30:00 +0530</pubDate><x:creator>Asha</x:creator>
  <category>Shows</category><description>Short</description><content:encoded><![CDATA[<p>Long &amp; full</p>]]></content:encoded>
  <enclosure url="https://m.example/a.mp3" length="1200" type="audio/mpeg"/><itunes:image href="/a.jpg"/></item>
<item><title>R & D open day</title><guid>https://m.example/open</guid><description>Come & see &hellip;</description></item>
</channel></rss>"#;

const ATOM: &str = r#"<?xml version="1.0"?>
<a:feed xmlns:a="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><a:title type="html">Videos &amp;amp; more</a:title>
<a:link rel="self" href="https://v.example/feed"/><a:link href="https://v.example/"/>
<a:entry><a:id>yt:1</a:id><a:title>Pendulum</a:title><a:link rel="alternate" href="https://v.example/1"/>
<a:author><a:name>Ravi</a:name></a:author><a:published>2026-12-24T08:00:00+00:00</a:published>
<a:content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Swings<br/>back</p></div></a:content>
<media:group><media:thumbnail url="https://v.example/1.jpg"/><media:content url="https://v.example/1.mp4" type="video/mp4"/></media:group></a:entry>
</a:feed>"#;

#[test]
fn rss_is_read_with_its_extensions_and_mistakes() {
    let feed = parse_feed(RSS, "https://m.example/feed.xml").unwrap();
    assert_eq!(feed.title, "Museum & News");
    assert_eq!(feed.description, "What is on");
    assert_eq!(feed.items.len(), 2);
    let a = &feed.items[0];
    assert_eq!(a.title, "Tesla coil show");
    assert_eq!(a.link, "https://m.example/shows/tesla?utm_source=rss");
    assert_eq!((a.id.as_str(), a.author.as_str()), ("a1", "Asha"));
    assert_eq!(a.date.map(iso).as_deref(), Some("2026-12-25T05:00:00Z"));
    assert_eq!(
        (a.summary.as_str(), a.content.as_str()),
        ("Short", "<p>Long &amp; full</p>")
    );
    assert_eq!(
        a.enclosures,
        [Enclosure {
            url: "https://m.example/a.mp3".into(),
            kind: "audio/mpeg".into(),
            length: 1200
        }]
    );
    assert_eq!(a.image, "https://m.example/a.jpg");
    let b = &feed.items[1];
    assert_eq!(b.title, "R & D open day");
    assert_eq!(b.link, "https://m.example/open");
    assert_eq!(b.content, "Come & see …");
}

#[test]
fn atom_rdf_and_json_feeds_are_read() {
    let feed = parse_feed(ATOM, "https://v.example/feed").unwrap();
    assert_eq!(feed.title, "Videos & more");
    assert_eq!(feed.link, "https://v.example/");
    let e = &feed.items[0];
    assert_eq!(
        (e.id.as_str(), e.link.as_str(), e.author.as_str()),
        ("yt:1", "https://v.example/1", "Ravi")
    );
    assert_eq!(e.content, "<p>Swings<br>back</p>");
    assert_eq!(e.image, "https://v.example/1.jpg");
    assert_eq!(e.enclosures[0].kind, "video/mp4");

    let rdf = r##"<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <channel rdf:about="x"><title>Old</title><link>https://o.example/</link></channel>
      <item rdf:about="1"><title>One</title><link>https://o.example/1</link><dc:date>2005-02-03</dc:date></item></rdf:RDF>"##;
    let feed = parse_feed(rdf, "https://o.example/rss").unwrap();
    assert_eq!(feed.items[0].title, "One");
    assert_eq!(
        feed.items[0].date.map(iso).as_deref(),
        Some("2005-02-03T00:00:00Z")
    );

    let json = r#"{"version":"https://jsonfeed.org/version/1.1","title":"J","items":[{"id":7,"content_text":"a < b","url":"/7","tags":["t"],
      "attachments":[{"url":"/7.mp3","mime_type":"audio/mpeg","size_in_bytes":9}]}]}"#;
    let feed = parse_feed(json, "https://j.example/feed.json").unwrap();
    let i = &feed.items[0];
    assert_eq!(
        (
            i.id.as_str(),
            i.link.as_str(),
            i.content.as_str(),
            i.title.as_str()
        ),
        ("7", "https://j.example/7", "a &lt; b", "a < b")
    );
    assert_eq!(i.enclosures[0].url, "https://j.example/7.mp3");

    assert!(
        parse_feed("<!doctype html><html><body>hi</body></html>", "https://x")
            .unwrap_err()
            .contains("web page")
    );
    assert!(parse_feed("{\"a\":1}", "https://x").is_err());
    assert!(parse_feed("", "https://x").is_err());
}

#[test]
fn dates_are_read_in_many_forms() {
    for (text, want) in [
        ("Fri, 25 Dec 2026 10:30:00 IST", "2026-12-25T05:00:00Z"),
        ("25 Dec 26 23:59 EST", "2026-12-26T04:59:00Z"),
        ("2026-12-25T10:30:00.123+05:30", "2026-12-25T05:00:00Z"),
        ("2026-12-25 10:30", "2026-12-25T10:30:00Z"),
        ("2024-02-29", "2024-02-29T00:00:00Z"),
        ("March 5, 2026", "2026-03-05T00:00:00Z"),
        ("5th March 2026", "2026-03-05T00:00:00Z"),
        ("05/03/2026", "2026-03-05T00:00:00Z"),
        (
            "Thursday, 1 January 1970 00:00:01 GMT",
            "1970-01-01T00:00:01Z",
        ),
    ] {
        assert_eq!(parse_date(text).map(iso).as_deref(), Some(want), "{text}");
    }
    for text in ["", "yesterday", "32 March 2026", "2026-13-01", "soon 2026"] {
        assert_eq!(parse_date(text), None, "{text}");
    }
    assert_eq!(rfc822(1_798_174_800_000), "Fri, 25 Dec 2026 05:00:00 GMT");
}

const PAGE: &str = r#"<!doctype html><html><head><title>Events &ndash; VITM</title></head><body>
<nav><a href="/x">Menu</a><h3>Not an item</h3></nav>
<div class="card"><img data-src="/i/1.jpg" src="data:image/gif;base64,AA"><h3><a href="/e/1">Science &amp; <b>magic</b></a></h3>
  <span class="when">24 December 2026</span><p>Every day</p><p>Second</p></div>
<div class="card"><h3></h3><h3><a href="e/2">Taramandal</a></h3><time datetime="2026-12-26T18:00+05:30">Tomorrow</time><p>Dome</p></div>
<ul><li><a class="only" href="/only">Just a link</a></li></ul></body></html>"#;

#[test]
fn a_page_without_a_feed_becomes_one() {
    let rules = PageRules {
        item: "div.card".into(),
        date: ".when, time".into(),
        ..PageRules::default()
    };
    let feed = parse_page(PAGE, "https://v.example/events/", &rules).unwrap();
    assert_eq!(feed.title, "Events – VITM");
    assert_eq!(feed.items.len(), 2);
    let a = &feed.items[0];
    assert_eq!(
        (a.title.as_str(), a.link.as_str()),
        ("Science & magic", "https://v.example/e/1")
    );
    assert_eq!(a.date.map(iso).as_deref(), Some("2026-12-24T00:00:00Z"));
    assert_eq!(
        (a.content.as_str(), a.image.as_str()),
        ("Every day", "https://v.example/i/1.jpg")
    );
    let b = &feed.items[1];
    assert_eq!(
        (b.title.as_str(), b.link.as_str()),
        ("Taramandal", "https://v.example/events/e/2")
    );
    assert_eq!(b.date.map(iso).as_deref(), Some("2026-12-26T12:30:00Z"));
    // An item that is itself the link, titled by its own words.
    let rules = PageRules {
        item: "li".into(),
        title: "a.only".into(),
        ..PageRules::default()
    };
    assert_eq!(
        parse_page(PAGE, "https://v.example/", &rules)
            .unwrap()
            .items[0]
            .link,
        "https://v.example/only"
    );
    assert!(parse_page(
        PAGE,
        "https://v.example/",
        &PageRules {
            item: "div:hover(".into(),
            ..PageRules::default()
        }
    )
    .is_err());
    assert_eq!(
        selector_list("a[title=\"x, y\"], b:not(.c, .d) , e"),
        ["a[title=\"x, y\"]", "b:not(.c, .d)", "e"]
    );
}

fn item(title: &str, day: i64) -> Item {
    Item {
        id: format!("https://n.example/{title}"),
        link: format!("https://n.example/{title}"),
        title: title.to_string(),
        date: Some(day * 86_400_000),
        ..Item::default()
    }
}

#[test]
fn rules_keep_drop_and_replace() {
    let rule = |action: &str, field: &str, how: &str, value: &str| Rule {
        action: action.into(),
        field: field.into(),
        how: how.into(),
        value: value.into(),
        ..Rule::default()
    };
    let titles = |recipe: &Recipe| -> Vec<String> {
        let mut items = vec![
            item("Tesla coils", 3),
            item("Telescope night", 5),
            item("Advert: sale", 4),
            item("Coilgun", 1),
        ];
        items[1].categories = vec!["Astronomy".into()];
        items.push(Item {
            link: "https://n.example/Tesla coils?utm_medium=x#top".into(),
            id: "copy".into(),
            title: "TESLA COILS AGAIN".into(),
            ..item("x", 2)
        });
        mix(recipe, items, 6 * 86_400_000)
            .unwrap()
            .into_iter()
            .map(|i| i.title)
            .collect()
    };
    let mut recipe = Recipe::default();
    assert_eq!(titles(&recipe)[0], "Telescope night", "newest first");
    assert_eq!(titles(&recipe).len(), 5);
    recipe.dedupe = true;
    assert_eq!(
        titles(&recipe).len(),
        4,
        "the same address counts once, whatever tracks it"
    );
    recipe.rules = vec![rule("drop", "title", "starts", "advert")];
    assert!(!titles(&recipe).iter().any(|t| t.starts_with("Advert")));
    recipe.rules.push(rule("keep", "title", "word", "coils"));
    recipe
        .rules
        .push(rule("keep", "category", "is", "astronomy"));
    assert_eq!(titles(&recipe), ["Telescope night", "Tesla coils"]);
    recipe.rules.push(Rule {
        with: "$1 scope".into(),
        ..rule("replace", "title", "regex", "(Tele)scope")
    });
    assert_eq!(titles(&recipe)[0], "Tele scope night");
    recipe.rules.clear();
    recipe.days = 3;
    assert_eq!(
        titles(&recipe),
        ["Telescope night", "Advert: sale", "Tesla coils"]
    );
    recipe.limit = 1;
    assert_eq!(titles(&recipe).len(), 1);
    recipe.rules = vec![rule("drop", "title", "regex", "(")];
    assert!(mix(&recipe, vec![], 0).is_err());
}

#[test]
fn what_is_written_can_be_read_back() {
    let recipe = Recipe {
        slug: "mix".into(),
        title: "Mix <1>".into(),
        label: true,
        every: 30,
        listed: true,
        home: "https://h.example/".into(),
        ..Recipe::default()
    };
    let mut items = parse_feed(RSS, "https://m.example/").unwrap().items;
    items[0].content.push_str("<!-- ]]> -->\u{1}");
    for i in &mut items {
        i.source = "Museum".into();
        i.source_url = "https://m.example/feed".into();
    }
    let built = Built {
        feed: Feed {
            title: recipe.title.clone(),
            link: "https://h.example/".into(),
            items,
            ..Feed::default()
        },
        at: 1_798_174_800_000,
        problems: vec![],
    };
    let own = "http://localhost:8090/feeds/mix.xml";
    for text in [
        to_rss(&recipe, &built, own),
        to_atom(&recipe, &built, own),
        to_json(&recipe, &built, own),
    ] {
        let back = parse_feed(&text, own).unwrap();
        assert_eq!(back.title, "Mix <1>", "{text}");
        assert_eq!(back.items.len(), 2);
        let a = &back.items[0];
        assert_eq!(a.title, "Museum: Tesla coil show");
        assert_eq!(a.date, built.feed.items[0].date);
        assert_eq!(a.author, "Asha");
        assert_eq!(a.enclosures.len(), 1);
        assert_eq!(a.image, "https://m.example/a.jpg");
        assert!(
            a.content.contains("<p>Long &amp; full</p><!-- ]]> -->"),
            "{}",
            a.content
        );
    }
    let opml = to_opml("My server", "http://pc:8090", &[recipe]);
    assert!(
        opml.contains("xmlUrl=\"http://pc:8090/feeds/mix.xml\"") && opml.contains("Mix &lt;1&gt;"),
        "{opml}"
    );
}

#[test]
fn text_is_decoded_as_it_says() {
    assert_eq!(decode("नमस्ते".as_bytes(), "text/xml"), "नमस्ते");
    assert_eq!(decode(b"caf\xe9", "text/xml; charset=ISO-8859-1"), "café");
    assert_eq!(
        decode(
            b"<?xml version=\"1.0\" encoding=\"windows-1252\"?><a>\x93x\x94</a>",
            ""
        ),
        "<?xml version=\"1.0\" encoding=\"windows-1252\"?><a>“x”</a>"
    );
    assert_eq!(
        decode(b"caf\xe9 without a label", ""),
        "café without a label"
    );
    assert_eq!(decode(&[0xff, 0xfe, b'h', 0, b'i', 0], ""), "hi");
    assert_eq!(
        unescape_html("a &amp; b &#8217; &#x2014; &#146; &nope; &"),
        "a & b ’ — ’ &nope; &"
    );
    assert_eq!(plain("<p>One</p><p>two&nbsp;&lt;3</p>"), "One two <3");
}

#[test]
fn recipes_are_checked_before_they_are_saved() {
    let good = Recipe {
        slug: "a-1".into(),
        sources: vec![Source {
            url: "https://a.example/".into(),
            ..Source::default()
        }],
        ..Recipe::default()
    };
    assert!(check(std::slice::from_ref(&good)).is_ok());
    assert!(check(&[good.clone(), good.clone()]).is_err());
    for slug in ["", "A", "../x", "-a", "a b"] {
        assert!(
            check(&[Recipe {
                slug: slug.into(),
                ..good.clone()
            }])
            .is_err(),
            "{slug}"
        );
    }
    let bad = Recipe {
        sources: vec![Source {
            url: "file:///etc/passwd".into(),
            ..Source::default()
        }],
        ..good
    };
    assert!(check(&[bad]).is_err());
}

fn site(slug: &str) -> Site {
    Site {
        slug: slug.into(),
        kind: "form".into(),
        title: "Visitor <form>".into(),
        listed: true,
        inbox: true,
        open: true,
        max_mb: 5,
        ..Site::default()
    }
}

#[test]
fn an_inbox_keeps_answers_once_and_only_while_open() {
    let paths = temp_paths("inbox");
    let mut s = site("visit");
    let answer = json!({"token": "t1", "data": {"name": "Asha"}, "files": [{"field": "photo", "name": "me.png", "type": "image/png", "data": "data:image/png;base64,aGk="}]});
    let first = keep_entry(&paths, &s, answer.clone(), 100).unwrap();
    assert_eq!(first.files[0].size, 2);
    assert_eq!(
        fs::read(paths.inbox("visit").join("files").join(&first.id).join("0")).unwrap(),
        b"hi"
    );
    assert_eq!(
        keep_entry(&paths, &s, answer, 200).unwrap().id,
        first.id,
        "sent again: kept once"
    );
    keep_entry(&paths, &s, json!({"data": {"name": "Ravi"}}), 300).unwrap();
    assert_eq!(read_entries(&paths, "visit").len(), 2);
    let status =
        |s: &Site, body: Value, now: u64| keep_entry(&paths, s, body, now).unwrap_err().0.as_u16();
    s.limit = 2;
    assert_eq!(status(&s, json!({"data": {}}), 400), 410);
    s.limit = 0;
    s.closes = 350;
    assert_eq!(status(&s, json!({"data": {}}), 400), 410);
    s.closes = 0;
    s.opens = 500;
    assert_eq!(status(&s, json!({"data": {}}), 400), 403);
    s.opens = 0;
    s.code = "1234".into();
    assert_eq!(status(&s, json!({"data": {}, "code": "12"}), 400), 401);
    assert!(keep_entry(&paths, &s, json!({"data": {}, "code": "1234 "}), 400).is_ok());
    s.open = false;
    assert_eq!(status(&s, json!({"data": {}, "code": "1234"}), 400), 410);
    assert_eq!(
        remove_entries(&paths, "visit", std::slice::from_ref(&first.id)).unwrap(),
        1
    );
    assert_eq!(read_entries(&paths, "visit").len(), 2);
    assert!(!paths.inbox("visit").join("files").join(&first.id).exists());
    let _ = fs::remove_dir_all(&paths.base);
}

fn ask(port: u16, request: &str) -> String {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream.write_all(request.as_bytes()).unwrap();
    let mut out = Vec::new();
    stream.read_to_end(&mut out).unwrap();
    String::from_utf8_lossy(&out).into_owned()
}

fn get(port: u16, path: &str, host: &str) -> String {
    ask(
        port,
        &format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"),
    )
}

fn post(port: u16, path: &str, body: &str, origin: &str) -> String {
    ask(
        port,
        &format!(
            "POST {path} HTTP/1.1\r\nHost: localhost:{port}\r\nOrigin: {origin}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        ),
    )
}

/// A site on the internet: a feed that can be switched off, and a page.
fn fake_site(down: Arc<AtomicBool>) -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut head = [0u8; 4096];
            let n = stream.read(&mut head).unwrap_or(0);
            let path = String::from_utf8_lossy(&head[..n])
                .split(' ')
                .nth(1)
                .unwrap_or("/")
                .to_string();
            let (status, body) = if down.load(Ordering::SeqCst) {
                (500, "down")
            } else if path == "/feed.xml" {
                (200, RSS)
            } else {
                (200, PAGE)
            };
            let _ = write!(stream, "HTTP/1.1 {status} X\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        }
    });
    port
}

#[test]
fn the_server_shows_feeds_and_sites_and_takes_answers() {
    let paths = temp_paths("serve");
    let down = Arc::new(AtomicBool::new(false));
    let web = fake_site(down.clone());
    let recipe = Recipe {
        slug: "all".into(),
        title: "All news".into(),
        kind: "mix".into(),
        listed: true,
        every: 60,
        sources: vec![
            Source {
                url: format!("http://127.0.0.1:{web}/feed.xml"),
                name: "Museum".into(),
                page: None,
            },
            Source {
                url: format!("http://127.0.0.1:{web}/events"),
                name: "Events".into(),
                page: Some(PageRules {
                    item: "div.card".into(),
                    date: ".when, time".into(),
                    ..PageRules::default()
                }),
            },
        ],
        ..Recipe::default()
    };
    let written = Recipe {
        slug: "own".into(),
        title: "Podcast".into(),
        kind: "written".into(),
        listed: true,
        ..Recipe::default()
    };
    write_json(&paths.recipes(), &vec![recipe.clone(), written]).unwrap();
    write_whole(
        &paths.written("own", "xml"),
        b"<rss><channel><title>P</title><link>{{base}}/x</link></channel></rss>",
    )
    .unwrap();
    let s = site("visit");
    write_json(&paths.site("visit").join("site.json"), &s).unwrap();
    write_whole(
        &paths.site("visit").join("public/index.html"),
        b"<h1>Hello</h1>",
    )
    .unwrap();
    write_whole(
        &paths.site("visit").join("public/a.svg"),
        b"<svg xmlns='http://www.w3.org/2000/svg'><script>x</script></svg>",
    )
    .unwrap();

    let stopped = Arc::new(AtomicBool::new(false));
    let (tx, rx) = std::sync::mpsc::channel();
    let (p2, s2) = (paths.clone(), stopped.clone());
    let thread = std::thread::spawn(move || {
        runtime().unwrap().block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            tx.send(listener.local_addr().unwrap().port()).unwrap();
            let hub = Arc::new(Hub {
                paths: p2,
                config: Config::default(),
                client: feeds::client().unwrap(),
                built: Mutex::default(),
                busy: Mutex::default(),
                failed: Mutex::default(),
                inbox: Mutex::default(),
                posts: Mutex::default(),
                log: None,
            });
            run(hub, listener, || s2.load(Ordering::SeqCst)).await;
        });
    });
    let port = rx.recv().unwrap();
    assert!(healthy(port));
    let front = get(port, "/", "localhost");
    assert!(
        front.contains("Visitor &lt;form&gt;")
            && front.contains("/feeds/all.atom")
            && front.contains("/s/visit/"),
        "{front}"
    );
    let rss = get(port, "/feeds/all.xml", &format!("mypc:{port}"));
    assert!(
        rss.starts_with("HTTP/1.1 200")
            && rss.contains("application/rss+xml")
            && rss.contains(&format!("http://mypc:{port}/feeds/all.xml")),
        "{rss}"
    );
    let feed = parse_feed(rss.split_once("\r\n\r\n").unwrap().1, "http://x/").unwrap();
    assert_eq!(feed.items.len(), 4, "two from the feed, two from the page");
    assert!(get(port, "/feeds/all.json", "localhost").contains("jsonfeed.org"));
    let etag = rss
        .lines()
        .find_map(|l| l.strip_prefix("etag: "))
        .unwrap()
        .trim()
        .to_string();
    let again = ask(port, &format!("GET /feeds/all.xml HTTP/1.1\r\nHost: mypc:{port}\r\nIf-None-Match: {etag}\r\nConnection: close\r\n\r\n"));
    assert!(again.starts_with("HTTP/1.1 304"), "{again}");
    assert!(get(port, "/feeds/own.xml", "192.168.1.20:8090")
        .contains("<link>http://192.168.1.20:8090/x</link>"));
    assert!(get(port, "/feeds.opml", "localhost").contains("/feeds/own.xml"));
    assert!(get(port, "/feeds/none.xml", "localhost").starts_with("HTTP/1.1 404"));
    // A name on the internet pointed at this computer is refused.
    assert!(get(port, "/", "evil.example.com").starts_with("HTTP/1.1 421"));

    assert!(get(port, "/s/visit", "localhost").contains("location: /s/visit/"));
    let page = get(port, "/s/visit/", "localhost");
    assert!(
        page.contains("<h1>Hello</h1>") && page.contains("connect-src 'self'"),
        "{page}"
    );
    assert!(
        get(port, "/s/visit/a.svg", "localhost").contains("sandbox"),
        "a picture opened by itself runs nothing"
    );
    assert!(get(port, "/s/visit/../site.json", "localhost").starts_with("HTTP/1.1 404"));
    assert!(get(port, "/s/visit/%2e%2e/site.json", "localhost").starts_with("HTTP/1.1 404"));
    let own = format!("http://localhost:{port}");
    let sent = post(port, "/s/visit/send", r#"{"data":{"a":1}}"#, &own);
    assert!(sent.contains("\"ok\":true"), "{sent}");
    assert!(post(
        port,
        "/s/visit/send",
        r#"{"data":{"a":1}}"#,
        "https://evil.example"
    )
    .starts_with("HTTP/1.1 403"));
    assert_eq!(read_entries(&paths, "visit").len(), 1);

    // A source that goes down leaves its items in place.
    down.store(true, Ordering::SeqCst);
    let before: Built = read_json(&paths.built("all")).unwrap();
    let after = runtime()
        .unwrap()
        .block_on(feeds::build(
            &feeds::client().unwrap(),
            &recipe,
            Some(&before),
            now_ms(),
        ))
        .unwrap();
    assert_eq!(after.feed.items.len(), 4);
    assert_eq!(after.problems.len(), 2);
    stopped.store(true, Ordering::SeqCst);
    thread.join().unwrap();
    let _ = fs::remove_dir_all(&paths.base);
}

#[test]
fn a_watched_page_gives_an_item_when_its_words_change() {
    let page = |hours: &str| {
        format!("<html><head><title>Visit us</title><style>p{{color:red}}</style></head><body><nav>Menu</nav><main><h1>Hours</h1><p>{hours}</p><script>var a = 1;</script><ul><li>Lift &amp; ramp<li>Café</ul></main></body></html>")
    };
    let (title, text) = page_text(&page("Open 10 to 6"), "main").unwrap();
    assert_eq!(title, "Visit us");
    assert_eq!(text, "Hours\nOpen 10 to 6\nLift & ramp\nCafé");
    let url = "https://m.example/visit";
    let mut first = page_change(&title, url, &text, None).unwrap();
    first.date = Some(1);
    assert_eq!(first.title, "Watching: Visit us");
    assert!(page_change(&title, url, &text, Some(&first)).is_none());
    let (_, later) = page_text(&page("Open 10 to 5"), "main").unwrap();
    let change = page_change(&title, url, &later, Some(&first)).unwrap();
    assert_eq!(change.title, "Changed: Visit us");
    assert!(change
        .content
        .contains("<p>New:</p><ul><li>Open 10 to 5</li></ul>"));
    assert!(change
        .content
        .contains("<p>Gone:</p><ul><li>Open 10 to 6</li></ul>"));
    assert_ne!(change.id, first.id);
    // The whole page when nothing is chosen, and a plain answer to a selector that cannot be read.
    assert!(page_text(&page("x"), "")
        .unwrap()
        .1
        .starts_with("Menu\nHours"));
    assert!(page_text(&page("x"), "main >").is_err());
}
