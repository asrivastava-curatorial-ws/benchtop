//! Feeds the Benchtop server makes: it fetches RSS, Atom and JSON feeds, and web pages that have
//! no feed (by CSS selectors), keeps or drops items by rules, joins them, and writes the result
//! as RSS 2.0, Atom and JSON Feed. The RSS Studio window writes the recipes; the server runs them
//! on its own, so the feeds stay fresh for any reader while Benchtop is closed.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use lol_html::{element, end_tag, text, HtmlRewriter, Settings};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const MAX_BYTES: usize = 16 << 20;
pub const AGENT: &str = concat!(
    "Benchtop/",
    env!("CARGO_PKG_VERSION"),
    " (feed reader; +https://github.com/asrivastava-curatorial-ws/benchtop)"
);

/* ------------------------------------------------------------------ recipes -- */

/// A feed the server makes.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Recipe {
    /// Its name in addresses: /feeds/<slug>.xml
    pub slug: String,
    pub title: String,
    pub description: String,
    /// The web page the feed stands for (its <link>).
    pub home: String,
    /// mix (sources joined and filtered) or written (files the window wrote).
    pub kind: String,
    pub sources: Vec<Source>,
    pub rules: Vec<Rule>,
    /// Items kept, newest first (older ones that the sources drop stay until this many).
    pub limit: u32,
    /// Minutes between updates.
    pub every: u32,
    /// Leave out items with the same address or title as one already there.
    pub dedupe: bool,
    /// Put the source's name before each title.
    pub label: bool,
    /// Leave out items older than this many days (0: keep all).
    pub days: u32,
    /// Shown on the server's front page and in its OPML list.
    pub listed: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Source {
    pub url: String,
    pub name: String,
    /// Set for a web page without a feed.
    pub page: Option<PageRules>,
}

/// CSS selectors that find the items on a page; all but `item` are looked for inside an item.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PageRules {
    pub item: String,
    pub title: String,
    pub link: String,
    pub date: String,
    pub summary: String,
    pub image: String,
    /// Instead of items: a new item whenever the words of `item` (or of the whole page) change.
    pub watch: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Rule {
    /// keep, drop or replace.
    pub action: String,
    /// any, title, text, author, category, link or source.
    pub field: String,
    /// contains, word, is, starts or regex.
    pub how: String,
    pub value: String,
    /// What replace puts in place ($1 for groups with regex).
    pub with: String,
    pub case: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Enclosure {
    pub url: String,
    pub kind: String,
    pub length: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub link: String,
    /// Milliseconds since 1970.
    pub date: Option<i64>,
    pub author: String,
    pub summary: String,
    pub content: String,
    pub categories: Vec<String>,
    pub enclosures: Vec<Enclosure>,
    pub image: String,
    /// The source it came from.
    pub source: String,
    pub source_url: String,
    /// For a watched page: all its words then, to compare the next time.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub words: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Feed {
    pub title: String,
    pub link: String,
    pub description: String,
    pub image: String,
    pub items: Vec<Item>,
}

/// A recipe's latest result, kept on disk so a restart or an unreachable source loses nothing.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Built {
    pub feed: Feed,
    /// Milliseconds since 1970.
    pub at: u64,
    /// Sources that could not be read this time.
    pub problems: Vec<String>,
}

/* --------------------------------------------------------------------- XML -- */

#[derive(Debug, Default, Clone)]
pub struct Node {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Child>,
}

#[derive(Debug, Clone)]
pub enum Child {
    Node(Node),
    Text(String),
}

const SPACES: &[(&str, &str)] = &[
    ("http://www.w3.org/2005/Atom", "atom"),
    ("http://purl.org/atom/ns#", "atom"),
    ("http://purl.org/rss/1.0/modules/content/", "content"),
    ("http://purl.org/dc/elements/1.1/", "dc"),
    ("http://search.yahoo.com/mrss/", "media"),
    ("http://search.yahoo.com/mrss", "media"),
    ("http://www.itunes.com/dtds/podcast-1.0.dtd", "itunes"),
    ("https://podcastindex.org/namespace/1.0", "podcast"),
    ("http://www.w3.org/1999/02/22-rdf-syntax-ns#", "rdf"),
];

impl Node {
    pub fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter_map(move |c| match c {
            Child::Node(n) if n.name == name => Some(n),
            _ => None,
        })
    }
    pub fn first<'a>(&'a self, name: &'a str) -> Option<&'a Node> {
        self.all(name).next()
    }
    pub fn attr(&self, name: &str) -> &str {
        self.attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
            .unwrap_or_default()
    }
    pub fn text(&self) -> String {
        let mut out = String::new();
        self.collect(&mut out);
        out
    }
    fn collect(&self, out: &mut String) {
        for child in &self.children {
            match child {
                Child::Text(t) => out.push_str(t),
                Child::Node(n) => n.collect(out),
            }
        }
    }
    /// The trimmed text of the first child with this name.
    fn say(&self, name: &str) -> String {
        self.first(name)
            .map(|n| n.text().trim().to_string())
            .unwrap_or_default()
    }
    /// The first child of these names that says something.
    fn any(&self, names: &[&str]) -> String {
        names
            .iter()
            .map(|n| self.say(n))
            .find(|t| !t.is_empty())
            .unwrap_or_default()
    }
    /// The markup inside, for Atom's xhtml content.
    fn inner(&self, out: &mut String) {
        for child in &self.children {
            match child {
                Child::Text(t) => out.push_str(&escape(t)),
                Child::Node(n) => {
                    let name = n.name.rsplit(':').next().unwrap_or(&n.name);
                    out.push('<');
                    out.push_str(name);
                    for (k, v) in &n.attrs {
                        if !k.starts_with("xmlns") {
                            out.push_str(&format!(" {k}=\"{}\"", escape(v)));
                        }
                    }
                    if n.children.is_empty()
                        && matches!(name, "br" | "img" | "hr" | "input" | "wbr")
                    {
                        out.push('>');
                    } else {
                        out.push('>');
                        n.inner(out);
                        out.push_str(&format!("</{name}>"));
                    }
                }
            }
        }
    }
}

pub fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 8);
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // Characters XML 1.0 has no way to write.
            '\u{0}'..='\u{8}'
            | '\u{b}'
            | '\u{c}'
            | '\u{e}'..='\u{1f}'
            | '\u{fffe}'
            | '\u{ffff}' => {}
            _ => out.push(c),
        }
    }
    out
}

fn canonical(uri: &str) -> Option<&'static str> {
    SPACES
        .iter()
        .find(|(u, _)| u.eq_ignore_ascii_case(uri.trim()))
        .map(|(_, p)| *p)
}

fn open_node(start: &BytesStart<'_>, spaces: &mut Vec<(String, String)>) -> (Node, String) {
    let raw = String::from_utf8_lossy(start.name().as_ref().as_ref()).into_owned();
    let mut attrs = Vec::new();
    for attr in start.attributes().with_checks(false).flatten() {
        let key = String::from_utf8_lossy(attr.key.as_ref().as_ref()).into_owned();
        let value = unescape_html(&String::from_utf8_lossy(attr.value.as_ref().as_ref()));
        if let Some(prefix) = key.strip_prefix("xmlns:") {
            spaces.push((prefix.to_string(), value.clone()));
        } else if key == "xmlns" {
            spaces.push((String::new(), value.clone()));
        }
        attrs.push((key, value));
    }
    let (prefix, local) = raw.split_once(':').unwrap_or(("", &raw));
    let uri = spaces
        .iter()
        .rev()
        .find(|(p, _)| p == prefix)
        .map(|(_, u)| u.as_str());
    let name = match uri.and_then(canonical) {
        Some(space) => format!("{space}:{local}"),
        None if prefix.is_empty() => local.to_string(),
        None => raw.clone(),
    };
    (
        Node {
            name,
            attrs,
            children: Vec::new(),
        },
        raw,
    )
}

/// Reads XML as feeds in the wild have it: unknown entities, bare ampersands and tags closed in
/// the wrong order do not stop it.
pub fn parse_xml(source: &str) -> Result<Node, String> {
    let source = source.trim_start_matches('\u{feff}').trim_start();
    let mut reader = Reader::from_str(source);
    let config = reader.config_mut();
    config.check_end_names = false;
    config.allow_unmatched_ends = true;
    config.allow_dangling_amp = true;
    let mut spaces: Vec<(String, String)> = Vec::new();
    // Each open element with its name as written and the namespaces known before it.
    let mut stack: Vec<(Node, String, usize)> = vec![(Node::default(), String::new(), 0)];
    let mut problem = None;
    let push_text = |stack: &mut Vec<(Node, String, usize)>, text: &str| {
        let node = &mut stack.last_mut().expect("root").0;
        if let Some(Child::Text(last)) = node.children.last_mut() {
            last.push_str(text);
        } else {
            node.children.push(Child::Text(text.to_string()));
        }
    };
    loop {
        match reader.read_event() {
            Ok(Event::Start(start)) => {
                let known = spaces.len();
                let (node, raw) = open_node(&start, &mut spaces);
                if stack.len() > 200 {
                    return Err("The document is nested too deeply.".into());
                }
                stack.push((node, raw, known));
            }
            Ok(Event::Empty(start)) => {
                let known = spaces.len();
                let (node, _) = open_node(&start, &mut spaces);
                spaces.truncate(known);
                stack
                    .last_mut()
                    .expect("root")
                    .0
                    .children
                    .push(Child::Node(node));
            }
            Ok(Event::End(end)) => {
                let raw = String::from_utf8_lossy(end.name().as_ref().as_ref()).into_owned();
                if let Some(at) = stack
                    .iter()
                    .rposition(|(_, r, _)| *r == raw)
                    .filter(|at| *at > 0)
                {
                    while stack.len() > at {
                        let (node, _, known) = stack.pop().expect("open");
                        spaces.truncate(known);
                        stack
                            .last_mut()
                            .expect("root")
                            .0
                            .children
                            .push(Child::Node(node));
                    }
                }
            }
            Ok(Event::Text(t)) => {
                push_text(&mut stack, &String::from_utf8_lossy(t.as_ref().as_ref()))
            }
            Ok(Event::CData(t)) => {
                push_text(&mut stack, &String::from_utf8_lossy(t.as_ref().as_ref()))
            }
            Ok(Event::GeneralRef(r)) => {
                let name = String::from_utf8_lossy(r.as_ref().as_ref()).into_owned();
                push_text(&mut stack, &unescape_html(&format!("&{name};")));
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(error) => {
                problem = Some(error.to_string());
                break;
            }
        }
    }
    while stack.len() > 1 {
        let (node, _, _) = stack.pop().expect("open");
        stack
            .last_mut()
            .expect("root")
            .0
            .children
            .push(Child::Node(node));
    }
    let root = stack.pop().expect("root").0;
    root.children
        .into_iter()
        .find_map(|c| match c {
            Child::Node(n) => Some(n),
            Child::Text(_) => None,
        })
        .ok_or_else(|| problem.unwrap_or_else(|| "There is no XML in it.".into()))
}

/// Replaces HTML's named and numbered character references.
pub fn unescape_html(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest
            .char_indices()
            .skip(1)
            .take(32)
            .find(|(_, c)| !c.is_ascii_alphanumeric() && *c != '#')
            .filter(|(_, c)| *c == ';')
            .map(|(i, _)| i);
        let found = end.and_then(|end| {
            let name = &rest[1..end];
            if let Some(number) = name.strip_prefix('#') {
                let code = match number.strip_prefix(['x', 'X']) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => number.parse().ok(),
                }?;
                // Windows-1252 numbers written as if they were Unicode, as browsers read them.
                let code = match code {
                    0x91 | 0x92 => 0x2018 + (code - 0x91),
                    0x93 | 0x94 => 0x201c + (code - 0x93),
                    0x96 | 0x97 => 0x2013 + (code - 0x96),
                    0x85 => 0x2026,
                    0x80 => 0x20ac,
                    other => other,
                };
                char::from_u32(code).map(|c| (c.to_string(), end + 1))
            } else {
                quick_xml::escape::resolve_html5_entity(name).map(|t| (t.to_string(), end + 1))
            }
        });
        match found {
            Some((text, used)) => {
                out.push_str(&text);
                rest = &rest[used..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// The words of a piece of HTML.
pub fn plain(html: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    let mut rest = html.chars().peekable();
    while let Some(c) = rest.next() {
        match c {
            // "Mix <1>" and "a < b" are words, not tags.
            '<' if !tag
                && !rest
                    .peek()
                    .is_some_and(|n| n.is_ascii_alphabetic() || matches!(n, '/' | '!' | '?')) =>
            {
                out.push(c)
            }
            '<' => {
                tag = true;
                if !out.ends_with(' ') {
                    out.push(' ');
                }
            }
            '>' if tag => tag = false,
            _ if tag => {}
            _ => out.push(c),
        }
    }
    squash(&unescape_html(&out))
}

fn squash(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/* -------------------------------------------------------------------- dates -- */

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

const MONTHS: [&str; 12] = [
    "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
];

fn month(word: &str) -> Option<i64> {
    let word = word.to_lowercase();
    if word.len() < 3 {
        return None;
    }
    MONTHS
        .iter()
        .position(|m| word.starts_with(m))
        .map(|i| i as i64 + 1)
}

fn zone(word: &str) -> Option<i64> {
    let upper = word.to_uppercase();
    let minutes = match upper.as_str() {
        "Z" | "UT" | "UTC" | "GMT" => 0,
        "IST" => 330,
        "EST" => -300,
        "EDT" => -240,
        "CST" => -360,
        "CDT" => -300,
        "MST" => -420,
        "MDT" => -360,
        "PST" => -480,
        "PDT" => -420,
        "CET" => 60,
        "CEST" | "EET" => 120,
        "BST" => 60,
        "JST" => 540,
        _ => {
            let sign = match upper.chars().next()? {
                '+' => 1,
                '-' => -1,
                _ => return None,
            };
            let digits: String = upper.chars().filter(char::is_ascii_digit).collect();
            let (h, m) = match digits.len() {
                4 => (
                    digits[..2].parse::<i64>().ok()?,
                    digits[2..].parse::<i64>().ok()?,
                ),
                1 | 2 => (digits.parse::<i64>().ok()?, 0),
                _ => return None,
            };
            sign * (h * 60 + m)
        }
    };
    Some(minutes)
}

fn stamp(y: i64, m: i64, d: i64, time: (i64, i64, i64), minutes: i64) -> Option<i64> {
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || !(1900..=9999).contains(&y) {
        return None;
    }
    let (h, min, s) = time;
    if h > 24 || min > 59 || s > 60 {
        return None;
    }
    Some((days_from_civil(y, m, d) * 86_400 + h * 3600 + min * 60 + s - minutes * 60) * 1000)
}

fn clock(word: &str) -> Option<(i64, i64, i64)> {
    let mut parts = word.split(':');
    let h = parts.next()?.parse().ok()?;
    let m = parts.next()?.parse().ok()?;
    let s = parts
        .next()
        .map(|s| {
            s.split(['.', ','])
                .next()
                .unwrap_or("0")
                .parse()
                .unwrap_or(0)
        })
        .unwrap_or(0);
    Some((h, m, s))
}

/// Dates as feeds and pages write them: RFC 822, ISO 8601, "12 March 2026", "March 12, 2026",
/// 12/03/2026 (day first). Without a time zone, UTC.
pub fn parse_date(text: &str) -> Option<i64> {
    let text = squash(text);
    let bytes = text.as_bytes();
    if bytes.len() >= 8
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && matches!(bytes[4], b'-' | b'/' | b'.')
    {
        let mut date = text[..].split(['T', ' ', 't']);
        let day = date.next()?;
        let mut parts = day.split(['-', '/', '.']);
        let (y, m) = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
        let d = parts.next().unwrap_or("1").parse().ok()?;
        let rest = text[day.len()..].trim_start_matches(['T', 't', ' ']);
        if rest.is_empty() {
            return stamp(y, m, d, (0, 0, 0), 0);
        }
        let split = rest
            .char_indices()
            .find(|(_, c)| matches!(c, 'Z' | 'z' | '+' | '-' | ' '))
            .map_or(rest.len(), |(i, _)| i);
        let time = clock(&rest[..split])?;
        let minutes = zone(rest[split..].trim()).unwrap_or(0);
        return stamp(y, m, d, time, minutes);
    }
    let words: Vec<&str> = text.split([' ', ',']).filter(|w| !w.is_empty()).collect();
    let at = words
        .iter()
        .position(|w| month(w).is_some() && w.chars().all(|c| c.is_alphabetic() || c == '.'));
    if let Some(at) = at {
        let m = month(words[at])?;
        let number = |i: usize| -> Option<i64> {
            words.get(i).and_then(|w| {
                w.trim_end_matches(|c: char| c.is_alphabetic() || c == '.')
                    .parse()
                    .ok()
            })
        };
        // "12 March 2026" or "March 12, 2026".
        let (d, y, after) = match at.checked_sub(1).and_then(number) {
            Some(d) if d <= 31 => (d, number(at + 1)?, at + 2),
            _ => (number(at + 1)?, number(at + 2)?, at + 3),
        };
        let y = if y < 50 {
            y + 2000
        } else if y < 100 {
            y + 1900
        } else {
            y
        };
        let time = words.get(after).and_then(|w| clock(w)).unwrap_or((0, 0, 0));
        let minutes = words.get(after + 1).and_then(|w| zone(w)).unwrap_or(0);
        return stamp(y, m, d, time, minutes);
    }
    let first = words.first()?;
    let parts: Vec<i64> = first
        .split(['/', '-', '.'])
        .map(|p| p.parse::<i64>())
        .collect::<Result<_, _>>()
        .ok()?;
    if let [d, m, y] = parts[..] {
        return stamp(if y < 100 { y + 2000 } else { y }, m, d, (0, 0, 0), 0);
    }
    None
}

fn parts_of(ms: i64) -> (i64, i64, i64, i64, i64, i64, usize) {
    let seconds = ms.div_euclid(1000);
    let days = seconds.div_euclid(86_400);
    let rest = seconds.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    (
        y,
        m,
        d,
        rest / 3600,
        rest % 3600 / 60,
        rest % 60,
        (days + 4).rem_euclid(7) as usize,
    )
}

pub fn rfc822(ms: i64) -> String {
    let (y, m, d, h, min, s, week) = parts_of(ms);
    let name = |t: &str| {
        let mut c = t.chars();
        c.next()
            .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
            .unwrap_or_default()
    };
    format!(
        "{}, {d:02} {} {y} {h:02}:{min:02}:{s:02} GMT",
        ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][week],
        name(MONTHS[(m - 1) as usize])
    )
}

pub fn iso(ms: i64) -> String {
    let (y, m, d, h, min, s, _) = parts_of(ms);
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{min:02}:{s:02}Z")
}

/* --------------------------------------------------------------- reading feeds -- */

fn absolute(base: &str, link: &str) -> String {
    let link = link.trim();
    if link.is_empty() {
        return String::new();
    }
    url::Url::parse(link)
        .or_else(|_| url::Url::parse(base).and_then(|b| b.join(link)))
        .map(String::from)
        .unwrap_or_else(|_| link.to_string())
}

fn media_of(node: &Node, item: &mut Item, base: &str) {
    for media in node.all("media:content") {
        let link = absolute(base, media.attr("url"));
        if link.is_empty() {
            continue;
        }
        let kind = media.attr("type").to_string();
        if kind.starts_with("image") || media.attr("medium") == "image" {
            if item.image.is_empty() {
                item.image = link;
            }
        } else if !item.enclosures.iter().any(|e| e.url == link) {
            item.enclosures.push(Enclosure {
                url: link,
                kind,
                length: media.attr("fileSize").parse().unwrap_or(0),
            });
        }
        media_thumbnail(media, item, base);
    }
    media_thumbnail(node, item, base);
    if item.summary.is_empty() && item.content.is_empty() {
        item.summary = node.any(&["media:description"]);
    }
    for group in node.all("media:group") {
        media_of(group, item, base);
    }
}

fn media_thumbnail(node: &Node, item: &mut Item, base: &str) {
    if item.image.is_empty() {
        if let Some(thumb) = node.first("media:thumbnail") {
            item.image = absolute(base, thumb.attr("url"));
        }
    }
}

fn rss_item(node: &Node, base: &str) -> Item {
    let guid = node.first("guid");
    let id = guid
        .map(|g| g.text().trim().to_string())
        .unwrap_or_default();
    let mut link = node.say("link");
    if link.is_empty() {
        link = node
            .all("atom:link")
            .find(|l| matches!(l.attr("rel"), "" | "alternate"))
            .map(|l| l.attr("href").to_string())
            .unwrap_or_default();
    }
    if link.is_empty()
        && id.starts_with("http")
        && guid.is_some_and(|g| g.attr("isPermaLink") != "false")
    {
        link = id.clone();
    }
    let encoded = node.say("content:encoded");
    let description = node.any(&["description", "itunes:summary", "atom:summary"]);
    let mut item = Item {
        title: plain(&node.any(&["title", "media:title", "itunes:title", "dc:title"])),
        link: absolute(base, &link),
        date: parse_date(&node.any(&[
            "pubDate",
            "dc:date",
            "atom:published",
            "atom:updated",
            "date",
        ])),
        author: plain(&node.any(&["dc:creator", "author", "itunes:author"])),
        categories: node
            .all("category")
            .chain(node.all("dc:subject"))
            .map(|c| squash(&c.text()))
            .filter(|c| !c.is_empty())
            .collect(),
        ..Item::default()
    };
    if encoded.is_empty() {
        item.content = description;
    } else {
        item.content = encoded;
        item.summary = description;
    }
    for e in node.all("enclosure") {
        let link = absolute(base, e.attr("url"));
        if link.is_empty() {
            continue;
        }
        if e.attr("type").starts_with("image") && item.image.is_empty() {
            item.image = link.clone();
        }
        item.enclosures.push(Enclosure {
            url: link,
            kind: e.attr("type").to_string(),
            length: e.attr("length").trim().parse().unwrap_or(0),
        });
    }
    if let Some(image) = node.first("itunes:image") {
        item.image = absolute(base, image.attr("href"));
    }
    media_of(node, &mut item, base);
    item.id = id;
    item
}

fn atom_text(node: Option<&Node>) -> String {
    let Some(node) = node else {
        return String::new();
    };
    if node.attr("type") == "xhtml" {
        let mut out = String::new();
        let inner = node
            .children
            .iter()
            .find_map(|c| match c {
                Child::Node(n) if n.name.ends_with("div") => Some(n),
                _ => None,
            })
            .unwrap_or(node);
        inner.inner(&mut out);
        return out.trim().to_string();
    }
    let text = node.text().trim().to_string();
    if matches!(node.attr("type"), "html" | "text/html") {
        text
    } else {
        escape(&text)
    }
}

fn atom_item(node: &Node, base: &str) -> Item {
    let link = |rel: &str| {
        node.all("atom:link")
            .find(|l| l.attr("rel") == rel || (rel == "alternate" && l.attr("rel").is_empty()))
            .map(|l| absolute(base, l.attr("href")))
            .unwrap_or_default()
    };
    let mut item = Item {
        id: node.say("atom:id"),
        title: plain(&atom_text(node.first("atom:title"))),
        link: link("alternate"),
        date: parse_date(&node.any(&[
            "atom:published",
            "atom:issued",
            "atom:updated",
            "atom:modified",
        ])),
        author: node
            .all("atom:author")
            .map(|a| a.say("atom:name"))
            .filter(|n| !n.is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        summary: atom_text(node.first("atom:summary")),
        content: atom_text(node.first("atom:content")),
        categories: node
            .all("atom:category")
            .map(|c| {
                let label = c.attr("label");
                if label.is_empty() {
                    c.attr("term")
                } else {
                    label
                }
                .to_string()
            })
            .filter(|c| !c.is_empty())
            .collect(),
        ..Item::default()
    };
    for l in node
        .all("atom:link")
        .filter(|l| l.attr("rel") == "enclosure")
    {
        item.enclosures.push(Enclosure {
            url: absolute(base, l.attr("href")),
            kind: l.attr("type").to_string(),
            length: l.attr("length").parse().unwrap_or(0),
        });
    }
    media_of(node, &mut item, base);
    if item.link.is_empty() && item.id.starts_with("http") {
        item.link = item.id.clone();
    }
    item
}

fn json_text(value: &Value, key: &str) -> String {
    match &value[key] {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

fn json_feed(value: &Value, base: &str) -> Feed {
    let author = |v: &Value| {
        let list = v["authors"]
            .as_array()
            .cloned()
            .unwrap_or_else(|| v.get("author").cloned().into_iter().collect());
        list.iter()
            .map(|a| json_text(a, "name"))
            .filter(|n| !n.is_empty())
            .collect::<Vec<_>>()
            .join(", ")
    };
    let items = value["items"]
        .as_array()
        .map(|list| {
            list.iter()
                .map(|v| Item {
                    id: json_text(v, "id"),
                    title: json_text(v, "title"),
                    link: absolute(
                        base,
                        &Some(json_text(v, "url"))
                            .filter(|u| !u.is_empty())
                            .unwrap_or_else(|| json_text(v, "external_url")),
                    ),
                    date: parse_date(&json_text(v, "date_published"))
                        .or_else(|| parse_date(&json_text(v, "date_modified"))),
                    author: author(v),
                    summary: escape(&json_text(v, "summary")),
                    content: Some(json_text(v, "content_html"))
                        .filter(|c| !c.is_empty())
                        .unwrap_or_else(|| escape(&json_text(v, "content_text"))),
                    categories: v["tags"]
                        .as_array()
                        .map(|t| {
                            t.iter()
                                .filter_map(|t| t.as_str().map(str::to_owned))
                                .collect()
                        })
                        .unwrap_or_default(),
                    enclosures: v["attachments"]
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .map(|a| Enclosure {
                                    url: absolute(base, &json_text(a, "url")),
                                    kind: json_text(a, "mime_type"),
                                    length: a["size_in_bytes"].as_u64().unwrap_or(0),
                                })
                                .filter(|e| !e.url.is_empty())
                                .collect()
                        })
                        .unwrap_or_default(),
                    image: absolute(base, &json_text(v, "image")),
                    ..Item::default()
                })
                .collect()
        })
        .unwrap_or_default();
    Feed {
        title: json_text(value, "title"),
        link: absolute(base, &json_text(value, "home_page_url")),
        description: json_text(value, "description"),
        image: absolute(base, &json_text(value, "icon")),
        items,
    }
}

/// Reads RSS 0.9x, 1.0 and 2.0, Atom 0.3 and 1.0 and JSON Feed.
pub fn parse_feed(source: &str, base: &str) -> Result<Feed, String> {
    let trimmed = source.trim_start_matches('\u{feff}').trim_start();
    let mut feed = if trimmed.starts_with('{') {
        let value: Value =
            serde_json::from_str(trimmed).map_err(|e| format!("not valid JSON ({e})"))?;
        if !value["items"].is_array() {
            return Err("not a JSON Feed (it has no items)".into());
        }
        json_feed(&value, base)
    } else {
        let root = parse_xml(trimmed)?;
        match root.name.as_str() {
            "rss" | "rdf:RDF" | "channel" => {
                let channel = if root.name == "channel" {
                    &root
                } else {
                    root.first("channel").ok_or("the feed has no channel")?
                };
                let image = channel
                    .first("itunes:image")
                    .map(|i| i.attr("href").to_string())
                    .filter(|i| !i.is_empty())
                    .or_else(|| {
                        channel
                            .first("image")
                            .or_else(|| root.first("image"))
                            .map(|i| i.say("url"))
                    })
                    .unwrap_or_default();
                Feed {
                    title: plain(&channel.say("title")),
                    link: absolute(base, &channel.say("link")),
                    description: plain(&channel.any(&["description", "itunes:summary"])),
                    image: absolute(base, &image),
                    items: channel
                        .all("item")
                        .chain(root.all("item"))
                        .map(|n| rss_item(n, base))
                        .collect(),
                }
            }
            "atom:feed" | "feed" => Feed {
                title: plain(&atom_text(root.first("atom:title"))),
                link: root
                    .all("atom:link")
                    .find(|l| matches!(l.attr("rel"), "" | "alternate"))
                    .map(|l| absolute(base, l.attr("href")))
                    .unwrap_or_default(),
                description: plain(&atom_text(root.first("atom:subtitle"))),
                image: absolute(base, &root.any(&["atom:logo", "atom:icon"])),
                items: root.all("atom:entry").map(|n| atom_item(n, base)).collect(),
            },
            "html" | "HTML" => return Err("a web page, not a feed".into()),
            other => return Err(format!("not a feed (its root element is <{other}>)")),
        }
    };
    for item in &mut feed.items {
        if item.id.is_empty() {
            item.id = if item.link.is_empty() {
                format!("{}|{}", item.title, item.date.unwrap_or_default())
            } else {
                item.link.clone()
            };
        }
        if item.title.is_empty() {
            let words = plain(if item.summary.is_empty() {
                &item.content
            } else {
                &item.summary
            });
            item.title = words.chars().take(90).collect();
        }
    }
    Ok(feed)
}

/* ---------------------------------------------------------------- web pages -- */

/// Splits a selector list at its commas, outside brackets and quotes.
pub fn selector_list(list: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let (mut depth, mut quote) = (0i32, None::<char>);
    for c in list.chars() {
        match (quote, c) {
            (Some(q), _) => {
                if c == q {
                    quote = None;
                }
            }
            (None, '"' | '\'') => quote = Some(c),
            (None, '(' | '[') => depth += 1,
            (None, ')' | ']') => depth -= 1,
            (None, ',') if depth <= 0 => {
                out.push(String::new());
                continue;
            }
            _ => {}
        }
        if let Some(last) = out.last_mut() {
            last.push(c);
        }
    }
    out.into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn inside(items: &[String], part: &str) -> String {
    let parts = selector_list(part);
    items
        .iter()
        .flat_map(|item| parts.iter().map(move |p| format!("{item} {p}")))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Text gathered from the first element that matches.
#[derive(Default, Clone)]
struct Part {
    /// 0 not met yet, 1 inside it, 2 finished.
    state: u8,
    depth: u32,
    text: String,
}

#[derive(Default, Clone)]
struct Found {
    title: Part,
    date: Part,
    summary: Part,
    stamp: String,
    link: String,
    image: String,
    own: String,
}

#[derive(Default)]
struct PageState {
    found: Vec<Found>,
    open: u32,
    page_title: Part,
}

type Shared = Rc<RefCell<PageState>>;

/// The items of a web page, by the selectors of `rules`.
pub fn parse_page(html: &str, base: &str, rules: &PageRules) -> Result<Feed, String> {
    let items = selector_list(&rules.item);
    if items.is_empty() {
        return Err("Say which part of the page is an item (its CSS selector).".into());
    }
    let or = |value: &str, usual: &str| {
        if value.trim().is_empty() {
            usual.to_string()
        } else {
            value.to_string()
        }
    };
    let title = inside(&items, &or(&rules.title, "h1, h2, h3, h4, h5, a"));
    let link = inside(&items, &or(&rules.link, "a[href]"));
    let date = inside(&items, &or(&rules.date, "time"));
    let summary = inside(&items, &or(&rules.summary, "p"));
    let image = inside(&items, &or(&rules.image, "img"));
    for selector in [
        items.join(", "),
        title.clone(),
        link.clone(),
        date.clone(),
        summary.clone(),
        image.clone(),
    ] {
        selector
            .parse::<lol_html::Selector>()
            .map_err(|e| format!("The selector \"{selector}\" cannot be used here: {e}"))?;
    }
    let state: Shared = Rc::default();
    let whole = items.join(", ");

    fn part(found: &mut Found, which: u8) -> &mut Part {
        match which {
            0 => &mut found.title,
            1 => &mut found.date,
            _ => &mut found.summary,
        }
    }
    let start = |state: &Shared, which: u8| {
        let state = state.clone();
        move |el: &mut lol_html::html_content::Element<'_, '_>| {
            let mut s = state.borrow_mut();
            if s.open == 0 {
                return Ok(());
            }
            let stamp = el.get_attribute("datetime").unwrap_or_default();
            if let Some(found) = s.found.last_mut() {
                if which == 1 && found.stamp.is_empty() {
                    found.stamp = stamp;
                }
                let p = part(found, which);
                if p.state == 0 {
                    p.state = 1;
                }
                if p.state == 1 {
                    p.depth += 1;
                    drop(s);
                    let state = state.clone();
                    let ended = el.on_end_tag(end_tag!(move |_| {
                        let mut s = state.borrow_mut();
                        if let Some(found) = s.found.last_mut() {
                            let p = part(found, which);
                            p.depth = p.depth.saturating_sub(1);
                            if p.depth == 0 && p.state == 1 && !p.text.trim().is_empty() {
                                p.state = 2;
                            } else if p.depth == 0 && p.state == 1 {
                                // An empty match (an icon link, say): keep looking.
                                p.state = 0;
                            }
                        }
                        Ok(())
                    }));
                    if ended.is_err() {
                        return Ok(());
                    }
                }
            }
            Ok(())
        }
    };
    let say = |state: &Shared, which: u8| {
        let state = state.clone();
        move |chunk: &mut lol_html::html_content::TextChunk<'_>| {
            let mut s = state.borrow_mut();
            if s.open > 0 {
                if let Some(found) = s.found.last_mut() {
                    let p = part(found, which);
                    if p.state == 1 && p.text.len() < 20_000 {
                        p.text.push_str(chunk.as_str());
                    }
                }
            }
            Ok(())
        }
    };
    let (on_item, on_link, on_image, on_title) =
        (state.clone(), state.clone(), state.clone(), state.clone());
    let mut rewriter = HtmlRewriter::new(
        Settings {
            element_content_handlers: vec![
                element!(whole, move |el| {
                    let own = el.get_attribute("href").unwrap_or_default();
                    let mut s = on_item.borrow_mut();
                    if s.open == 0 && s.found.len() < 1000 {
                        s.found.push(Found {
                            own,
                            ..Found::default()
                        });
                    }
                    s.open += 1;
                    drop(s);
                    let state = on_item.clone();
                    let _ = el.on_end_tag(end_tag!(move |_| {
                        let mut s = state.borrow_mut();
                        s.open = s.open.saturating_sub(1);
                        Ok(())
                    }));
                    Ok(())
                }),
                element!(title, start(&state, 0)),
                text!(title, say(&state, 0)),
                element!(date, start(&state, 1)),
                text!(date, say(&state, 1)),
                element!(summary, start(&state, 2)),
                text!(summary, say(&state, 2)),
                element!(link, move |el| {
                    let mut s = on_link.borrow_mut();
                    if s.open > 0 {
                        let href = el.get_attribute("href").unwrap_or_default();
                        if let Some(found) = s.found.last_mut().filter(|f| f.link.is_empty()) {
                            if !href.trim().is_empty()
                                && !href.starts_with('#')
                                && !href.starts_with("javascript:")
                            {
                                found.link = href;
                            }
                        }
                    }
                    Ok(())
                }),
                element!(image, move |el| {
                    let mut s = on_image.borrow_mut();
                    if s.open > 0 {
                        let source = ["data-src", "src"]
                            .iter()
                            .filter_map(|a| el.get_attribute(a))
                            .find(|v| !v.trim().is_empty() && !v.starts_with("data:"))
                            .or_else(|| {
                                el.get_attribute("srcset").and_then(|s| {
                                    s.split([' ', ','])
                                        .find(|p| !p.is_empty())
                                        .map(str::to_owned)
                                })
                            });
                        if let (Some(found), Some(source)) =
                            (s.found.last_mut().filter(|f| f.image.is_empty()), source)
                        {
                            found.image = source;
                        }
                    }
                    Ok(())
                }),
                text!("head title", move |chunk| {
                    on_title
                        .borrow_mut()
                        .page_title
                        .text
                        .push_str(chunk.as_str());
                    Ok(())
                }),
            ],
            ..Settings::new()
        },
        |_: &[u8]| {},
    );
    rewriter
        .write(html.as_bytes())
        .map_err(|e| format!("The page could not be read: {e}"))?;
    rewriter
        .end()
        .map_err(|e| format!("The page could not be read: {e}"))?;
    let state = state.borrow();
    let items: Vec<Item> = state
        .found
        .iter()
        .map(|f| {
            let link = absolute(
                base,
                &unescape_html(if f.link.is_empty() { &f.own } else { &f.link }),
            );
            let title = squash(&unescape_html(&f.title.text));
            let summary = squash(&unescape_html(&f.summary.text));
            Item {
                id: if link.is_empty() {
                    title.clone()
                } else {
                    link.clone()
                },
                title: if title.is_empty() {
                    summary.chars().take(90).collect()
                } else {
                    title
                },
                link,
                date: parse_date(&f.stamp).or_else(|| parse_date(&unescape_html(&f.date.text))),
                content: escape(&summary),
                image: absolute(base, &unescape_html(&f.image)),
                ..Item::default()
            }
        })
        .filter(|i| !i.title.is_empty())
        .collect();
    Ok(Feed {
        title: squash(&unescape_html(&state.page_title.text)),
        link: base.to_string(),
        items,
        ..Feed::default()
    })
}

/// The words of a page, or of the parts a selector finds, a line for each block; and its title.
pub fn page_text(html: &str, selector: &str) -> Result<(String, String), String> {
    #[derive(Default)]
    struct Reading {
        inside: u32,
        skip: u32,
        text: String,
        title: String,
    }
    let parts = selector_list(selector);
    let whole = if parts.is_empty() {
        "body".to_string()
    } else {
        parts.join(", ")
    };
    whole
        .parse::<lol_html::Selector>()
        .map_err(|e| format!("The selector \"{whole}\" cannot be used here: {e}"))?;
    let state: Rc<RefCell<Reading>> = Rc::default();
    let (on_part, on_skip, on_block, on_text, on_title) = (
        state.clone(),
        state.clone(),
        state.clone(),
        state.clone(),
        state.clone(),
    );
    let mut rewriter = HtmlRewriter::new(
        Settings {
            element_content_handlers: vec![
                element!(whole, move |el| {
                    let mut s = on_part.borrow_mut();
                    s.inside += 1;
                    s.text.push('\n');
                    drop(s);
                    let state = on_part.clone();
                    let _ = el.on_end_tag(end_tag!(move |_| {
                        let mut s = state.borrow_mut();
                        s.inside = s.inside.saturating_sub(1);
                        Ok(())
                    }));
                    Ok(())
                }),
                element!("script, style, noscript, template, svg", move |el| {
                    on_skip.borrow_mut().skip += 1;
                    let state = on_skip.clone();
                    if el
                        .on_end_tag(end_tag!(move |_| {
                            let mut s = state.borrow_mut();
                            s.skip = s.skip.saturating_sub(1);
                            Ok(())
                        }))
                        .is_err()
                    {
                        let mut s = on_skip.borrow_mut();
                        s.skip = s.skip.saturating_sub(1);
                    }
                    Ok(())
                }),
                element!(
                    "address, article, aside, blockquote, br, dd, div, dl, dt, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul",
                    move |el| {
                        let mut s = on_block.borrow_mut();
                        if s.inside > 0 {
                            s.text.push('\n');
                        }
                        drop(s);
                        let state = on_block.clone();
                        let _ = el.on_end_tag(end_tag!(move |_| {
                            state.borrow_mut().text.push('\n');
                            Ok(())
                        }));
                        Ok(())
                    }
                ),
                text!("*", move |chunk| {
                    let mut s = on_text.borrow_mut();
                    if s.inside > 0 && s.skip == 0 && s.text.len() < 1 << 20 {
                        s.text.push_str(chunk.as_str());
                    }
                    Ok(())
                }),
                text!("head title", move |chunk| {
                    on_title.borrow_mut().title.push_str(chunk.as_str());
                    Ok(())
                }),
            ],
            ..Settings::new()
        },
        |_: &[u8]| {},
    );
    rewriter
        .write(html.as_bytes())
        .map_err(|e| format!("The page could not be read: {e}"))?;
    rewriter
        .end()
        .map_err(|e| format!("The page could not be read: {e}"))?;
    let state = state.borrow();
    let text = unescape_html(&state.text)
        .lines()
        .map(squash)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Ok((squash(&unescape_html(&state.title)), text))
}

/// Lines of `new` that `old` has not, and the other way round, in their order.
fn changed_lines<'a>(old: &'a str, new: &'a str) -> (Vec<&'a str>, Vec<&'a str>) {
    let only = |a: &'a str, b: &'a str| {
        let mut have: HashMap<&str, usize> = HashMap::new();
        for line in b.lines() {
            *have.entry(line).or_default() += 1;
        }
        a.lines()
            .filter(|line| match have.get_mut(line) {
                Some(n) if *n > 0 => {
                    *n -= 1;
                    false
                }
                _ => true,
            })
            .collect::<Vec<_>>()
    };
    (only(new, old), only(old, new))
}

/// The item for a watched page: nothing when its words are the same as the last time.
pub fn page_change(title: &str, url: &str, text: &str, before: Option<&Item>) -> Option<Item> {
    if text.is_empty() || before.is_some_and(|b| b.words == text) {
        return None;
    }
    let list = |lines: &[&str]| {
        let shown: String = lines
            .iter()
            .take(60)
            .map(|l| {
                format!(
                    "<li>{}</li>",
                    escape(&l.chars().take(400).collect::<String>())
                )
            })
            .collect();
        let more = lines.len().saturating_sub(60);
        let more = if more > 0 {
            format!("<li>… and {more} more</li>")
        } else {
            String::new()
        };
        format!("<ul>{shown}{more}</ul>")
    };
    let content = match before {
        None => format!(
            "<p>Watching begins. This is what is there now:</p>{}",
            list(&text.lines().collect::<Vec<_>>())
        ),
        Some(b) => {
            let (new, gone) = changed_lines(&b.words, text);
            let mut out = String::new();
            if !new.is_empty() {
                out.push_str(&format!("<p>New:</p>{}", list(&new)));
            }
            if !gone.is_empty() {
                out.push_str(&format!("<p>Gone:</p>{}", list(&gone)));
            }
            if out.is_empty() {
                out.push_str("<p>The order has changed.</p>");
            }
            out
        }
    };
    let name = if title.is_empty() { url } else { title };
    Some(Item {
        id: format!(
            "watch-{}",
            &blake3::hash(format!("{url}\n{text}").as_bytes()).to_hex()[..20]
        ),
        title: if before.is_some() {
            format!("Changed: {name}")
        } else {
            format!("Watching: {name}")
        },
        link: url.to_string(),
        content,
        words: text.to_string(),
        ..Item::default()
    })
}

/* ----------------------------------------------------------------- fetching -- */

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Fetched {
    /// Where the redirects led.
    pub url: String,
    pub status: u16,
    pub kind: String,
    pub text: String,
    pub etag: String,
    pub modified: String,
}

pub fn client() -> Result<reqwest::Client, String> {
    crate::net::ensure_crypto_provider();
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(40))
        .user_agent(AGENT)
        .build()
        .map_err(|e| e.to_string())
}

pub fn web_address(url: &str) -> Result<reqwest::Url, String> {
    let url =
        reqwest::Url::parse(url.trim()).map_err(|_| format!("\"{url}\" is not a web address."))?;
    if matches!(url.scheme(), "http" | "https") && url.host_str().is_some() {
        Ok(url)
    } else {
        Err("Only http:// and https:// addresses can be fetched.".into())
    }
}

/// The document's text: its byte-order mark, the server's charset, the XML declaration or the
/// page's meta tag says how it is encoded.
pub fn decode(bytes: &[u8], content_type: &str) -> String {
    use encoding_rs::{Encoding, UTF_8, WINDOWS_1252};
    if let Some((encoding, skip)) = Encoding::for_bom(bytes) {
        return encoding
            .decode_without_bom_handling(&bytes[skip..])
            .0
            .into_owned();
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).to_lowercase();
    let after = |text: &str, key: &str| -> Option<String> {
        let at = text.find(key)? + key.len();
        let name: String = text[at..]
            .trim_start_matches(['=', ' ', '"', '\''])
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
            .collect();
        (!name.is_empty()).then_some(name)
    };
    let label = after(&content_type.to_lowercase(), "charset")
        .or_else(|| {
            head.starts_with("<?xml")
                .then(|| after(&head, "encoding"))
                .flatten()
        })
        .or_else(|| after(&head, "charset"));
    let encoding = label.and_then(|l| Encoding::for_label(l.as_bytes()));
    match encoding {
        Some(encoding) if encoding != UTF_8 => {
            encoding.decode_without_bom_handling(bytes).0.into_owned()
        }
        _ => match std::str::from_utf8(bytes) {
            Ok(text) => text.to_owned(),
            Err(_) if encoding == Some(UTF_8) => String::from_utf8_lossy(bytes).into_owned(),
            Err(_) => WINDOWS_1252
                .decode_without_bom_handling(bytes)
                .0
                .into_owned(),
        },
    }
}

pub async fn fetch(
    client: &reqwest::Client,
    url: &str,
    etag: &str,
    modified: &str,
) -> Result<Fetched, String> {
    let url = web_address(url)?;
    let host = url.host_str().unwrap_or("the site").to_string();
    let mut request = client.get(url).header(
        "Accept",
        "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/html;q=0.8, */*;q=0.5",
    );
    if !etag.is_empty() {
        request = request.header("If-None-Match", etag);
    }
    if !modified.is_empty() {
        request = request.header("If-Modified-Since", modified);
    }
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            format!("{host} did not answer in time")
        } else if e.is_redirect() {
            format!("{host} redirects in a circle")
        } else {
            format!("{host} could not be reached")
        }
    })?;
    let header = |name: &str| {
        response
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_string()
    };
    let mut out = Fetched {
        url: response.url().to_string(),
        status: response.status().as_u16(),
        kind: header("content-type"),
        etag: header("etag"),
        modified: header("last-modified"),
        text: String::new(),
    };
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| format!("the connection to {host} broke off"))?
    {
        if body.len() + chunk.len() > MAX_BYTES {
            return Err(format!("{host} sent more than {} MB", MAX_BYTES >> 20));
        }
        body.extend_from_slice(&chunk);
    }
    out.text = decode(&body, &out.kind);
    Ok(out)
}

async fn read_source(
    client: &reqwest::Client,
    source: &Source,
    before: Option<&Built>,
) -> Result<Feed, String> {
    let got = fetch(client, &source.url, "", "").await?;
    if !(200..300).contains(&got.status) {
        return Err(format!("the site answered HTTP {}", got.status));
    }
    match &source.page {
        Some(rules) if rules.watch => {
            let (title, text) = page_text(&got.text, &rules.item)?;
            if text.is_empty() {
                return Err("the watched part is not on the page".into());
            }
            let last = before.and_then(|b| {
                b.feed
                    .items
                    .iter()
                    .filter(|i| i.source_url == source.url && !i.words.is_empty())
                    .max_by_key(|i| i.date)
            });
            Ok(Feed {
                items: page_change(&title, &got.url, &text, last)
                    .into_iter()
                    .collect(),
                title,
                link: got.url,
                ..Feed::default()
            })
        }
        Some(rules) => parse_page(&got.text, &got.url, rules),
        None => parse_feed(&got.text, &got.url),
    }
}

/* ------------------------------------------------------------------ mixing -- */

enum Test {
    Text(String, String, bool),
    Regex(regex::Regex),
}

impl Test {
    fn new(rule: &Rule) -> Result<Test, String> {
        let pattern = match rule.how.as_str() {
            "regex" => rule.value.clone(),
            "word" => format!(r"\b{}\b", regex::escape(&rule.value)),
            _ => {
                let value = if rule.case {
                    rule.value.clone()
                } else {
                    rule.value.to_lowercase()
                };
                return Ok(Test::Text(rule.how.clone(), value, rule.case));
            }
        };
        regex::RegexBuilder::new(&pattern)
            .case_insensitive(!rule.case)
            .size_limit(1 << 20)
            .build()
            .map(Test::Regex)
            .map_err(|e| format!("The pattern \"{}\" is not valid: {e}", rule.value))
    }
    fn hits(&self, text: &str) -> bool {
        match self {
            Test::Regex(regex) => regex.is_match(text),
            Test::Text(how, value, case) => {
                let text = if *case {
                    text.trim().to_string()
                } else {
                    text.trim().to_lowercase()
                };
                match how.as_str() {
                    "is" => text == *value,
                    "starts" => text.starts_with(value.as_str()),
                    _ => text.contains(value.as_str()),
                }
            }
        }
    }
}

fn fields(item: &Item, field: &str) -> Vec<String> {
    let text = || plain(&format!("{} {}", item.summary, item.content));
    match field {
        "title" => vec![item.title.clone()],
        "text" => vec![text()],
        "author" => vec![item.author.clone()],
        "category" => item.categories.clone(),
        "link" => vec![item.link.clone()],
        "source" => vec![item.source.clone(), item.source_url.clone()],
        _ => {
            let mut all = vec![item.title.clone(), text(), item.author.clone()];
            all.extend(item.categories.iter().cloned());
            all
        }
    }
}

fn replace(rule: &Rule, test: &Test, text: &str) -> String {
    match test {
        Test::Regex(regex) => regex.replace_all(text, rule.with.as_str()).into_owned(),
        Test::Text(..) => regex::RegexBuilder::new(&regex::escape(&rule.value))
            .case_insensitive(!rule.case)
            .build()
            .map(|r| {
                r.replace_all(text, regex::NoExpand(&rule.with))
                    .into_owned()
            })
            .unwrap_or_else(|_| text.to_string()),
    }
}

/// An address without the parts that only track where a reader came from.
pub fn clean_link(link: &str) -> String {
    let Ok(mut url) = url::Url::parse(link) else {
        return link.trim().to_string();
    };
    url.set_fragment(None);
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| {
            !(k.starts_with("utm_")
                || matches!(
                    k.as_ref(),
                    "fbclid" | "gclid" | "mc_cid" | "mc_eid" | "ref" | "ref_src"
                ))
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if kept.is_empty() {
        url.set_query(None);
    } else {
        url.query_pairs_mut().clear().extend_pairs(kept);
    }
    url.to_string().trim_end_matches('/').to_string()
}

/// Applies a recipe's rules to the items its sources gave (newest first).
pub fn mix(recipe: &Recipe, items: Vec<Item>, now: i64) -> Result<Vec<Item>, String> {
    let tests: Vec<(&Rule, Test)> = recipe
        .rules
        .iter()
        .filter(|r| !r.value.is_empty())
        .map(|r| Test::new(r).map(|t| (r, t)))
        .collect::<Result<_, _>>()?;
    let keeps = tests.iter().any(|(r, _)| r.action == "keep");
    let mut out: Vec<Item> = Vec::new();
    for mut item in items {
        let hit =
            |(rule, test): &(&Rule, Test)| fields(&item, &rule.field).iter().any(|t| test.hits(t));
        if tests.iter().any(|t| t.0.action == "drop" && hit(t)) {
            continue;
        }
        if keeps && !tests.iter().any(|t| t.0.action == "keep" && hit(t)) {
            continue;
        }
        if recipe.days > 0
            && item
                .date
                .is_some_and(|d| d < now - i64::from(recipe.days) * 86_400_000)
        {
            continue;
        }
        for (rule, test) in tests.iter().filter(|(r, _)| r.action == "replace") {
            match rule.field.as_str() {
                "text" => {
                    item.content = replace(rule, test, &item.content);
                    item.summary = replace(rule, test, &item.summary);
                }
                "author" => item.author = replace(rule, test, &item.author),
                "link" => item.link = replace(rule, test, &item.link),
                "category" => {
                    item.categories = item
                        .categories
                        .iter()
                        .map(|c| replace(rule, test, c))
                        .filter(|c| !c.is_empty())
                        .collect();
                }
                _ => item.title = replace(rule, test, &item.title),
            }
        }
        out.push(item);
    }
    out.sort_by_key(|item| std::cmp::Reverse(item.date.unwrap_or(0)));
    let mut seen = HashSet::new();
    out.retain(|item| {
        let mut keys = vec![format!("id {} {}", item.source_url, item.id)];
        if recipe.dedupe {
            if !item.link.is_empty() {
                keys.push(format!("link {}", clean_link(&item.link)));
            }
            if item.title.chars().count() > 12 {
                keys.push(format!("title {}", item.title.to_lowercase()));
            }
        }
        let new = !keys.iter().any(|k| seen.contains(k));
        seen.extend(keys);
        new
    });
    out.truncate(if recipe.limit == 0 {
        100
    } else {
        recipe.limit.min(2000)
    } as usize);
    Ok(out)
}

/// Fetches a recipe's sources and makes its feed. Items of `before` (the last result) stay: a
/// source that cannot be read now, or that has dropped old items, loses nothing.
pub async fn build(
    client: &reqwest::Client,
    recipe: &Recipe,
    before: Option<&Built>,
    now: u64,
) -> Result<Built, String> {
    let read = futures_util::future::join_all(
        recipe
            .sources
            .iter()
            .map(|s| read_source(client, s, before)),
    )
    .await;
    let mut problems = Vec::new();
    let mut items: Vec<Item> = Vec::new();
    let mut home = String::new();
    for (source, result) in recipe.sources.iter().zip(read) {
        match result {
            Ok(feed) => {
                let name = if source.name.is_empty() {
                    feed.title.clone()
                } else {
                    source.name.clone()
                };
                if home.is_empty() {
                    home = feed.link.clone();
                }
                items.extend(feed.items.into_iter().map(|mut item| {
                    item.source = name.clone();
                    item.source_url = source.url.clone();
                    // Pages without dates: the time an item was first seen puts new ones on top.
                    if item.date.is_none() {
                        item.date = before
                            .and_then(|b| {
                                b.feed
                                    .items
                                    .iter()
                                    .find(|i| i.id == item.id && i.source_url == source.url)
                            })
                            .and_then(|i| i.date)
                            .or(Some(now as i64));
                    }
                    item
                }));
            }
            Err(error) => problems.push(format!(
                "{}: {error}",
                if source.name.is_empty() {
                    &source.url
                } else {
                    &source.name
                }
            )),
        }
    }
    if let Some(before) = before {
        let have: HashSet<(String, String)> = items
            .iter()
            .map(|i| (i.source_url.clone(), i.id.clone()))
            .collect();
        items.extend(
            before
                .feed
                .items
                .iter()
                .filter(|i| recipe.sources.iter().any(|s| s.url == i.source_url))
                .filter(|i| !have.contains(&(i.source_url.clone(), i.id.clone())))
                .cloned(),
        );
    }
    if items.is_empty() && !problems.is_empty() {
        return Err(problems.join("; "));
    }
    let items = mix(recipe, items, now as i64)?;
    Ok(Built {
        feed: Feed {
            title: recipe.title.clone(),
            link: if recipe.home.is_empty() {
                home
            } else {
                recipe.home.clone()
            },
            description: recipe.description.clone(),
            image: String::new(),
            items,
        },
        at: now,
        problems,
    })
}

/* ------------------------------------------------------------------ writing -- */

fn shown_title(recipe: &Recipe, item: &Item) -> String {
    if recipe.label && !item.source.is_empty() {
        format!("{}: {}", item.source, item.title)
    } else {
        item.title.clone()
    }
}

/// CDATA cannot hold "]]>", so it is split there.
fn cdata(text: &str) -> String {
    let clean: String = text
        .chars()
        .filter(|c| !matches!(c, '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}'))
        .collect();
    format!("<![CDATA[{}]]>", clean.replace("]]>", "]]]]><![CDATA[>"))
}

pub fn to_rss(recipe: &Recipe, built: &Built, own: &str) -> String {
    let f = &built.feed;
    let mut out = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\" xmlns:content=\"http://purl.org/rss/1.0/modules/content/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:media=\"http://search.yahoo.com/mrss/\">\n<channel>\n");
    out.push_str(&format!(
        "  <title>{}</title>\n  <link>{}</link>\n  <description>{}</description>\n  <atom:link href=\"{}\" rel=\"self\" type=\"application/rss+xml\"/>\n  <lastBuildDate>{}</lastBuildDate>\n  <generator>Benchtop</generator>\n  <ttl>{}</ttl>\n",
        escape(&f.title),
        escape(if f.link.is_empty() { own } else { &f.link }),
        escape(if f.description.is_empty() { &f.title } else { &f.description }),
        escape(own),
        rfc822(built.at as i64),
        recipe.every.max(5)
    ));
    for item in &f.items {
        out.push_str("  <item>\n");
        out.push_str(&format!(
            "    <title>{}</title>\n",
            escape(&shown_title(recipe, item))
        ));
        if !item.link.is_empty() {
            out.push_str(&format!("    <link>{}</link>\n", escape(&item.link)));
        }
        let permalink = item.id == item.link && !item.link.is_empty();
        out.push_str(&format!(
            "    <guid isPermaLink=\"{permalink}\">{}</guid>\n",
            escape(&item.id)
        ));
        if let Some(date) = item.date {
            out.push_str(&format!("    <pubDate>{}</pubDate>\n", rfc822(date)));
        }
        if !item.author.is_empty() {
            out.push_str(&format!(
                "    <dc:creator>{}</dc:creator>\n",
                escape(&item.author)
            ));
        }
        for c in &item.categories {
            out.push_str(&format!("    <category>{}</category>\n", escape(c)));
        }
        if !item.source_url.is_empty() {
            out.push_str(&format!(
                "    <source url=\"{}\">{}</source>\n",
                escape(&item.source_url),
                escape(&item.source)
            ));
        }
        let short = if item.summary.is_empty() {
            &item.content
        } else {
            &item.summary
        };
        if !short.is_empty() {
            out.push_str(&format!(
                "    <description>{}</description>\n",
                cdata(short)
            ));
        }
        if !item.summary.is_empty() && !item.content.is_empty() {
            out.push_str(&format!(
                "    <content:encoded>{}</content:encoded>\n",
                cdata(&item.content)
            ));
        }
        // RSS 2.0 takes one enclosure; the others follow as Media RSS.
        for (n, e) in item.enclosures.iter().enumerate() {
            let kind = if e.kind.is_empty() {
                "application/octet-stream"
            } else {
                &e.kind
            };
            if n == 0 {
                out.push_str(&format!(
                    "    <enclosure url=\"{}\" length=\"{}\" type=\"{}\"/>\n",
                    escape(&e.url),
                    e.length,
                    escape(kind)
                ));
            } else {
                out.push_str(&format!(
                    "    <media:content url=\"{}\" type=\"{}\"/>\n",
                    escape(&e.url),
                    escape(kind)
                ));
            }
        }
        if !item.image.is_empty() {
            out.push_str(&format!(
                "    <media:thumbnail url=\"{}\"/>\n",
                escape(&item.image)
            ));
        }
        out.push_str("  </item>\n");
    }
    out.push_str("</channel>\n</rss>\n");
    out
}

pub fn to_atom(recipe: &Recipe, built: &Built, own: &str) -> String {
    let f = &built.feed;
    let mut out = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<feed xmlns=\"http://www.w3.org/2005/Atom\" xmlns:media=\"http://search.yahoo.com/mrss/\">\n  <title>{}</title>\n  <subtitle>{}</subtitle>\n  <id>{}</id>\n  <link rel=\"self\" type=\"application/atom+xml\" href=\"{}\"/>\n  <updated>{}</updated>\n  <generator>Benchtop</generator>\n",
        escape(&f.title),
        escape(&f.description),
        escape(own),
        escape(own),
        iso(built.at as i64)
    );
    if !f.link.is_empty() {
        out.push_str(&format!(
            "  <link rel=\"alternate\" type=\"text/html\" href=\"{}\"/>\n",
            escape(&f.link)
        ));
    }
    for item in &f.items {
        let date = iso(item.date.unwrap_or(built.at as i64));
        // An Atom id must be an address of some kind.
        let id = if url::Url::parse(&item.id).is_ok() {
            item.id.clone()
        } else {
            let hash =
                blake3::hash(format!("{}\n{}", item.source_url, item.id).as_bytes()).to_hex();
            format!("urn:benchtop:{}", &hash[..32])
        };
        out.push_str(&format!(
            "  <entry>\n    <title>{}</title>\n    <id>{}</id>\n    <published>{date}</published>\n    <updated>{date}</updated>\n    <author><name>{}</name></author>\n",
            escape(&shown_title(recipe, item)),
            escape(&id),
            escape(if !item.author.is_empty() { &item.author } else if !item.source.is_empty() { &item.source } else { &f.title })
        ));
        if !item.link.is_empty() {
            out.push_str(&format!(
                "    <link rel=\"alternate\" href=\"{}\"/>\n",
                escape(&item.link)
            ));
        }
        for c in &item.categories {
            out.push_str(&format!("    <category term=\"{}\"/>\n", escape(c)));
        }
        for e in &item.enclosures {
            out.push_str(&format!(
                "    <link rel=\"enclosure\" href=\"{}\" type=\"{}\" length=\"{}\"/>\n",
                escape(&e.url),
                escape(&e.kind),
                e.length
            ));
        }
        if !item.image.is_empty() {
            out.push_str(&format!(
                "    <media:thumbnail url=\"{}\"/>\n",
                escape(&item.image)
            ));
        }
        if !item.summary.is_empty() {
            out.push_str(&format!(
                "    <summary type=\"html\">{}</summary>\n",
                escape(&item.summary)
            ));
        }
        if !item.content.is_empty() {
            out.push_str(&format!(
                "    <content type=\"html\">{}</content>\n",
                escape(&item.content)
            ));
        }
        out.push_str("  </entry>\n");
    }
    out.push_str("</feed>\n");
    out
}

pub fn to_json(recipe: &Recipe, built: &Built, own: &str) -> String {
    let f = &built.feed;
    let items: Vec<Value> = f
        .items
        .iter()
        .map(|item| {
            let mut v = json!({
                "id": item.id,
                "title": shown_title(recipe, item),
                "content_html": if item.content.is_empty() { &item.summary } else { &item.content },
            });
            let mut put = |key: &str, value: Value| v[key] = value;
            if !item.link.is_empty() {
                put("url", json!(item.link));
            }
            if !item.summary.is_empty() {
                put("summary", json!(plain(&item.summary)));
            }
            if let Some(date) = item.date {
                put("date_published", json!(iso(date)));
            }
            if !item.author.is_empty() {
                put("authors", json!([{"name": item.author}]));
            }
            if !item.categories.is_empty() {
                put("tags", json!(item.categories));
            }
            if !item.image.is_empty() {
                put("image", json!(item.image));
            }
            if !item.enclosures.is_empty() {
                put(
                    "attachments",
                    item.enclosures
                        .iter()
                        .map(|e| {
                            let mut a = json!({"url": e.url, "mime_type": if e.kind.is_empty() { "application/octet-stream" } else { &e.kind }});
                            if e.length > 0 {
                                a["size_in_bytes"] = json!(e.length);
                            }
                            a
                        })
                        .collect(),
                );
            }
            v
        })
        .collect();
    let mut feed = json!({
        "version": "https://jsonfeed.org/version/1.1",
        "title": f.title,
        "feed_url": own,
        "items": items,
    });
    if !f.link.is_empty() {
        feed["home_page_url"] = json!(f.link);
    }
    if !f.description.is_empty() {
        feed["description"] = json!(f.description);
    }
    serde_json::to_string_pretty(&feed).unwrap_or_default()
}

/// The list of feeds a reader can import.
pub fn to_opml(title: &str, base: &str, recipes: &[Recipe]) -> String {
    let mut out = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<opml version=\"2.0\">\n  <head><title>{}</title></head>\n  <body>\n",
        escape(title)
    );
    for r in recipes.iter().filter(|r| r.listed) {
        out.push_str(&format!(
            "    <outline type=\"rss\" text=\"{0}\" title=\"{0}\" xmlUrl=\"{1}/feeds/{2}.xml\" htmlUrl=\"{3}\"/>\n",
            escape(&r.title),
            escape(base),
            escape(&r.slug),
            escape(&r.home)
        ));
    }
    out.push_str("  </body>\n</opml>\n");
    out
}

/// Recipes as the window saves them: checked, with a usable name each.
pub fn check(recipes: &[Recipe]) -> Result<(), String> {
    let mut names: HashMap<&str, &str> = HashMap::new();
    for r in recipes {
        if !crate::hub::good_slug(&r.slug) {
            return Err(format!(
                "\"{}\" cannot be used in an address: use small letters, digits and hyphens.",
                r.slug
            ));
        }
        if let Some(other) = names.insert(&r.slug, &r.title) {
            return Err(format!(
                "\"{}\" and \"{other}\" have the same address name ({}).",
                r.title, r.slug
            ));
        }
        if r.sources.len() > 200 {
            return Err(format!("\"{}\" has more than 200 sources.", r.title));
        }
        for s in &r.sources {
            web_address(&s.url)?;
        }
        for rule in &r.rules {
            if !rule.value.is_empty() {
                Test::new(rule)?;
            }
        }
    }
    Ok(())
}
