# Tools

<!-- Generated from src/tools/registry.ts by tests/unit/docs.test.ts. Do not edit by hand. -->

Benchtop has 648 tools. All of them work without a network connection except the 13 in Online checks, the API Client, Asset Finder, Web Page to PDF and Clock Check, which contact only the hosts you enter or the libraries you search, when you ask, and only in the desktop app; PDF Toolbox’s timestamp likewise sends a fingerprint of the PDF (never the file) to the timestamp server you choose. Trip Planner and Map Maker work offline; their place search and street maps ask OpenStreetMap only when you use them, and OpenWeb Directory downloads its starter collection from GitHub only when you ask. LAN Chat talks only to other Benchtop users on your local network. Video Dubbing and Text Translator translate through the translation server address you give them, usually one on this computer. The AI tools download their models and voices once, when you first choose one (or import them from a folder), and then work offline too.

## Format and minify

| Tool | What it does | Replaces |
| --- | --- | --- |
| JSON Formatter | Pretty-print, minify, sort and validate JSON without losing number precision. | JSON Formatter |
| HTML Formatter | Indent HTML or minify it while leaving scripts, styles and &lt;pre&gt; intact. | HTML Formatter |
| CSS Formatter | Format CSS, SCSS and Less, or minify CSS. | CSS Beautifier, CSS minify and beautify |
| JavaScript Formatter | Format JavaScript, JSX and TypeScript with Prettier. | JavaScript Formatter |
| JavaScript Minifier | Shrink JavaScript with Terser and compare sizes. | Minify JS, JavaScript encode and decode |
| XML Formatter | Format, minify and check XML, keeping comments and CDATA. | XML Formatter |
| SVG Minifier | Optimise SVG files with SVGO. | SVG Minifier |
| SQL Formatter | Format SQL for PostgreSQL, MySQL, SQLite, SQL Server, Oracle, BigQuery and nine more dialects, or minify it. |  |
| GraphQL Formatter | Format GraphQL queries, mutations and schemas with Prettier, or minify them. |  |
| YAML Formatter | Re-indent YAML, sort keys, choose quoting and list style, and catch syntax errors with their line. | YAML prettify |
| Syntax Highlighter | Turn code into coloured HTML with inline styles for blogs, slides and emails; 16 languages. | Syntax highlighter |

## Convert

| Tool | What it does | Replaces |
| --- | --- | --- |
| CSV to JSON | Turn CSV or TSV into JSON, handling quotes and multi-line cells. | CSV to JSON Converter |
| JSON to CSV | Flatten JSON into a CSV table. | JSON to CSV Converter |
| JSON to TypeScript | Infer TypeScript interfaces from a JSON sample. | JSON to TypeScript Converter |
| YAML ↔ JSON | Convert YAML to JSON and JSON to YAML. | YAML to JSON Converter |
| Markdown to HTML | Render Markdown to HTML with a live preview. | Markdown to HTML Converter |
| HTML to Markdown | Convert HTML to Markdown, including tables and strikethrough. | HTML to Markdown Converter |
| cURL to Code | Convert a curl command into JavaScript fetch(), Python requests, PHP, Go, Java, C#, Rust or PowerShell code. | cURL to Fetch Converter, cURL to Code Converter |
| SVG to React | Turn SVG markup into a React component (JSX or TSX). | SVG to React Component Converter |
| HTML to JSX | Turn HTML into JSX for React or Preact: class and for renamed, inline styles as objects, SVG attributes in camelCase, void tags closed, comments wrapped, form fields given default values, optionally as a component. | HTML to JSX, transform.tools HTML to JSX |
| CSS to Tailwind | Translate CSS rules into Tailwind v4 utility classes. | CSS to Tailwind Converter |
| Number to Words | Spell out numbers, ordinals and money, in international or Indian numbering. | Number to Words Converter |
| Unix Timestamp | Convert epoch timestamps to dates in any time zone, and back. | Unix Timestamp Converter |
| Number Base Converter | Convert numbers between binary, octal, decimal, hex and any base up to 36. | Base Converter, Hex to Decimal Converter |
| Binary Calculator | Arithmetic and bitwise operations on binary, decimal or hex numbers. | Binary Calculator |
| PX ↔ REM | Convert between pixels and rem, with a reference table. | PX to REM Converter |
| TOML ↔ JSON | Convert TOML (Cargo.toml, pyproject.toml) to JSON and back, keeping dates and big integers. |  |
| INI ↔ JSON | Convert INI and .cfg files to JSON and back, with sections and optional typed values. |  |
| .env ↔ JSON | Convert dotenv files to JSON and back, handling quotes, escapes, export and multi-line values. |  |
| Markdown Table | Turn CSV, TSV or cells pasted from a spreadsheet into an aligned Markdown table. |  |
| Data Format Converter | Convert between JSON, YAML, TOML, XML, INI, .env, query strings and CSV in any direction, with format detection. | XML to JSON, JSON to XML, YAML to TOML, TOML to YAML, JSON to query string |
| Roman Numerals | Convert numbers to Roman numerals and back, with strict validation. | Roman numeral converter |
| Table Converter | Turn CSV, TSV, spreadsheet pastes, Excel files, Markdown, HTML tables, JSON or SQL INSERTs into any of those, or ASCII and LaTeX tables. | Table converter, Excel to CSV, CSV to SQL, CSV to HTML |
| Document to Text | Extract the text of PDF, Word, Excel, PowerPoint and OpenDocument files. | PDF to text, Word to text |
| JSON to Code | Generate typed classes, schemas and tables from a JSON sample: C#, Java, Go, Python dataclasses or Pydantic, Rust, Kotlin, Swift, Dart, PHP, Zod, Mongoose, GraphQL, Protocol Buffers, and MySQL, PostgreSQL or SQLite tables with the rows inserted. | JSON to C#, JSON to Java, JSON to Go, JSON to Python, JSON to Zod Schema, JSON to Mongoose, JSON to MySQL, JSON to GraphQL, JSON to Protobuf |
| XSLT Transformer | Apply an XSLT 1.0, 2.0 or 3.0 stylesheet to XML and see the result. The XML & JSON Studio has a debugger for it. | XSLT transform |
| BBCode ↔ HTML | Convert forum BBCode to HTML and back, with a preview. | BBCode to HTML, HTML to BBCode |

## Query and validate

| Tool | What it does | Replaces |
| --- | --- | --- |
| Regex Tester | Test JavaScript regular expressions with highlighted matches, capture groups and replacement preview. |  |
| JSONPath and jq | Query JSON with JSONPath expressions or real jq 1.8 filters and see the result instantly. |  |
| JSON Schema Validator | Validate JSON against a JSON Schema (drafts 4, 7, 2019-09 and 2020-12) and list every error with its location. |  |
| Data Playground (SQL) | Query CSV, JSON, Parquet, Excel, Avro, Arrow and SQLite files together with SQL (DuckDB), chart the results and export CSV, JSON or Parquet. | DuckDB shell, CSV SQL tools |
| Data Dashboards | Build dashboards from CSV, Excel, JSON, Parquet, Arrow and SQLite files, as in Power BI, with DuckDB on this computer: pages of cards, column, bar, line, area, pie, scatter and heat-map charts, histograms, tables, pivot matrices, maps, slicers and text, built from fields or SQL. Clicking a bar or slice filters the page. Saves dashboards with their data, and opens and writes DuckLocal .dash files. | Power BI Desktop (reports from files), DuckLocal, Metabase (simple dashboards), Tableau Public (simple dashboards) |
| Parquet and Avro Viewer | Open a Parquet or Avro file to see its schema, row groups, compression, metadata and rows; save the rows as CSV or JSON. | Parquet viewers, Avro viewers |
| JSON Diff | Compare two JSON documents by structure: added, removed and changed values with their paths, as a list or an RFC 6902 JSON Patch. | JSON diff checkers |
| JSON Viewer | Explore JSON as a collapsible tree and see the path of any value. | JSON viewer |
| Regex Cheat Sheet and Code | Regular expression syntax at a glance, and ready-to-use code for a pattern in JavaScript, Python, Go, Java, C#, PHP, Rust or grep. | Regex cheatsheet, Regex code generator |
| IBAN Validator | Check IBAN check digits and lengths by country, and format them for print. | IBAN validator and parser |
| Phone Number Parser | Validate and format phone numbers for any country: type, E.164, national and international forms. | Phone parser and formatter |
| XPath and CSS Selector Tester | Run XPath expressions or CSS selectors against HTML or XML and see what they match. | XPath tester, CSS selector tester |
| Card Number Validator | Check payment card numbers with the Luhn algorithm and identify the network, with gateway test numbers. | Credit card validator |
| ERD Studio | Draw tables, columns and foreign keys as an entity-relationship diagram, or read CREATE TABLE statements; check keys and types, and write PostgreSQL, MySQL or SQLite DDL, DBML, Mermaid or SVG. | Database ERD studio |
| JSON Schema Designer | Build a JSON Schema as a tree of fields with types, formats, limits and allowed values — or infer it from an example — and get the schema, a sample document and TypeScript types, and validate documents against it. | JSON Schema visual designer |
| Visual SQL Query Builder | Pick a table, joins, columns, aggregates, filters, grouping and sorting from your schema and see the SQL and its results on an in-memory SQLite copy. | Visual SQL query builder |
| JSON Graph | See a JSON or YAML document as a map of cards — objects and arrays joined by their keys — like JSON Crack: fold branches, search, pan, zoom, copy paths and save SVG. | JSON Crack |
| XML & JSON Studio | Edit, check, draw, query, transform and map XML and JSON in one project: grids, XSD and JSON Schema diagrams, an XSLT debugger, XQuery, Schematron, data maps, SOAP requests, documentation, classes in code, and files of any size. | Liquid Studio (editors, data mapper, large files), Altova XMLSpy, MapForce and SchemaAgent (basic work), oXygen XML Editor (editing, checking, XSLT debugging), SoapUI (single requests), XML Schema documentation generators (xs3p, DocFlex), xsd.exe, xjc and quicktype (classes from schemas) |

## Encode and decode

| Tool | What it does | Replaces |
| --- | --- | --- |
| Base64 | Encode and decode Base64 and Base64URL, including files and data URIs. | Base64 Decode & Encode, Base64 encode and decode |
| Base32 | Encode and decode RFC 4648 Base32. | Base 32 Decoder |
| Base58 | Encode and decode Base58 text or hex (Bitcoin, Flickr, Ripple alphabets). | Base58 Decoder / Encoder |
| Base62 | Encode and decode URL-safe Base62. | Base 62 Encoder |
| Hex ↔ Text | Turn text into hex bytes and decode hex in any common notation. | Hex Decoder |
| URL Encode | Percent-encode and decode URLs, values and form data. |  |
| HTML Entities | Escape text for HTML and decode named or numeric entities. | HTML Encoder / Decoder |
| ASCII ↔ Text | Convert text to decimal, octal, hex or binary character codes and back. | ASCII to Text Converter |
| Binary ↔ Text | Translate text to binary and back, with a per-byte breakdown. | Binary Translator |
| UTF-8 Bytes | See the UTF-8 bytes of text, or decode percent, hex or decimal bytes. | UTF-8 Decoder |
| Morse Code | Translate text to International Morse Code and back. | Morse Code Translator |
| ROT13 and Caesar | Apply ROT13, ROT5, ROT18, ROT47 or a custom Caesar shift. | ROT13 Encoder/Decoder |
| JWT Decoder | Read a JSON Web Token and check its signature: HS, RS, PS, ES and EdDSA, with a PEM key, certificate, JWK, JWK set or the issuer’s published keys. | JWT Decoder, jwt.io debugger |
| JWT Encoder | Sign JSON Web Tokens with any common algorithm (HS, RS, PS, ES, EdDSA) using your key, or generate a test key pair as PEM and JWK. | JWT Encoder, jwt.io encoder |
| Image to Base64 | Embed an image as a data URI for CSS, HTML or Markdown. | Image Base64 |
| String Escape | Escape and unescape text for JSON, JavaScript, Java, C#, C, Python, shell, PowerShell, SQL, regex and CSV. |  |
| NATO Phonetic Alphabet | Spell text as Alfa, Bravo, Charlie and read it back. | Text to NATO alphabet |
| Basic Auth Header | Make or decode an HTTP Basic Authorization header, with curl and fetch examples. | Basic auth generator |
| Gzip Compress | Compress or decompress text and files with gzip, zlib or raw deflate, as Base64, hex or a download. | Gzip compress / decompress |
| Text Encoding Converter | Repair garbled text (mojibake), read bytes in any encoding, or write text as Windows-1252, ISO-8859, KOI8 and others. | Encoding converter |

## Hash, keys and passwords

| Tool | What it does | Replaces |
| --- | --- | --- |
| Hash and HMAC | MD5, SHA-1, SHA-2, SHA-3, Keccak, BLAKE2/3, RIPEMD-160, xxHash, CRC and more for text or files, with HMAC, checksum comparison and the Subresource Integrity value for script and link tags. | SHA-1 Hash Generator, SHA-384 Hash Generator, SHA-512 Hash Generator, MD5 hash generator, Hash text, NTLM hash, BLAKE3 hash, Keccak-256, Subresource Integrity Generator |
| Hash Identifier | Guess what made a hash: MD5, SHA, NTLM and other digests by length, and bcrypt, Argon2, scrypt, crypt(3), Django, WordPress and LDAP password hashes by their prefix. | Hash Identifier, hashID |
| AES Encryption | Encrypt and decrypt with a password (AES-256-GCM, or OpenSSL-compatible CBC). | AES encryption and decryption |
| Htpasswd Generator | Create and check password entries for Apache and nginx basic auth. | Htpasswd Generator |
| Password Generator | Generate strong passwords or word passphrases from the system random source, with their entropy. |  |
| TOTP Codes (2FA) | Show and check two-factor codes for a secret, and set up authenticator apps with a QR code. |  |
| Certificate Decoder | Read X.509 certificates, signing requests and key files: names, validity, SANs, extensions and fingerprints. |  |
| SSH Key Generator | Generate Ed25519, ECDSA and RSA key pairs in OpenSSH and PEM formats, with fingerprints. |  |
| Certificate Maker | Make self-signed TLS certificates and CAs with alternative names, signing requests (CSR), and convert between PEM, DER and PFX. | online CSR and certificate generators |
| Password Strength | Estimate how long a password would survive online and offline attacks, and why (zxcvbn). | Password strength analyser |
| Password Hashing | Hash and verify passwords with Argon2id, bcrypt, scrypt or PBKDF2. | Bcrypt, Argon2 hash |
| Text Encryption (CryptoJS) | Encrypt and decrypt text with a passphrase using AES, Triple DES, Rabbit or RC4, compatible with CryptoJS and OpenSSL. | Encrypt / decrypt text |
| BIP39 Mnemonic | Generate and check BIP39 recovery phrases in ten languages, with entropy and seed. | BIP39 passphrase generator |
| PDF Signature Checker | Check the digital signatures in a PDF: unchanged since signing, signature valid, signer and certificate chain. | PDF signature checker |

## Generate

| Tool | What it does | Replaces |
| --- | --- | --- |
| UUID and ID Generator | Generate UUIDs (v1, v3, v4, v5, v6, v7), ULIDs, MongoDB ObjectIds, KSUIDs and Nano IDs in bulk, and decode the time inside them. | UUID & GUID Generator, ULID generator, MongoDB ObjectId generator, Nano ID generator |
| Random Words | Pick random words by length and case, for test data or passphrases. | Random Word Generator |
| Barcode Generator | Create Code 128, EAN, UPC, Code 39, ITF-14, QR and Data Matrix codes as SVG or PNG. | Barcode Generator |
| Cron Expression | Explain a cron expression and preview its next run times. | Cron Expression Generator |
| robots.txt Generator | Write crawler rules, including a block list for AI crawlers. | robots.txt Generator |
| llms.txt Generator | Build or validate an llms.txt file from links or a pasted sitemap. | llms.txt Generator |
| Email Link Builder | Build mailto links with subject and body, optionally hidden from scrapers. | Code for Email |
| Lorem Ipsum | Generate placeholder paragraphs, sentences or words, as plain text or HTML. |  |
| QR Code Generator | QR codes for links, Wi-Fi networks, UPI payments, contacts, email, SMS, calls and map locations, with error-correction levels. | QR code generator, WiFi QR code generator |
| Placeholder Image | SVG placeholder images of any size and colour, as a file or data URI. | SVG placeholder generator |
| Meta Tag Generator | Title, description, Open Graph and X/Twitter card tags for sharing previews. | Open graph meta generator |
| Random Generator | Secure random numbers, primes, strings, list picks and shuffles, groups, IPs, ports, dates, colours, dice and coins. | Random number generator, List randomizer, Random port generator |
| Mock Data Generator | Fictional people, addresses, companies, dates and amounts as JSON, CSV or SQL for testing. | Test data generator, Mock data generator |
| Chart Maker | Bar, line, area, pie, doughnut and scatter charts from CSV, as SVG or PNG. | Chart maker |
| Calendar Maker | Printable month or year calendars with ISO week numbers and your holidays marked, as text, HTML or an iCalendar file. | Calendar generator |
| Dummy File Generator | Make a file of any size — zeros, random bytes or repeated text — to test uploads, quotas, transfer speed and full disks. | Dummy file generator |
| Iframe Generator | Embed code for a page or video (YouTube and Vimeo links converted), responsive 16:9, sandboxed and lazy-loaded. | Iframe generator |

## Text

| Tool | What it does | Replaces |
| --- | --- | --- |
| Diff Checker | Compare two texts, JSON, XML, Word, Excel or PDF files side by side by line, word or character; jump between changes, collapse the rest and export a patch. | Diff Checker, Text Compare, JSON diff, XML diff, PDF compare, Word compare |
| Case Converter | Switch between camelCase, snake_case, kebab-case, Title Case and more. | Case Converter |
| Duplicate Line Remover | Remove repeated lines, with control over case and which copy to keep. | Duplicate Line Remover |
| Remove Line Breaks | Join lines into paragraphs or a single line. | Remove Line Breaks |
| Text Reverser | Reverse characters, word order or line order. | Text Reverser |
| Word Counter | Count words, characters, sentences and paragraphs, with reading time and the most frequent words. |  |
| Sort Lines | Sort lines alphabetically, naturally, by number or length, shuffle them and remove duplicates. |  |
| Slug Generator | Turn titles into URL slugs, with or without accents and non-Latin scripts. |  |
| Unicode Inspector | Reveal invisible, look-alike and direction-changing characters, and clean them out of text. |  |
| Pitman Shorthand | Write English in Pitman’s shorthand (New Era theory): strokes, vowel signs and positions worked out from the pronunciation, with a stroke chart. Save as SVG. |  |
| Braille Translator | English (UEB uncontracted) and Hindi or Marathi (Bharati Braille) to braille characters or Braille ASCII for embossers, with a to-scale dot drawing for signs. | Braille translators (grade 1) |
| IPA and Shavian | Write English in the International Phonetic Alphabet, in Shavian letters or in ARPAbet, from the CMU Pronouncing Dictionary. | toPhonetics, Shavian transliterators |
| List Converter | Trim, dedupe, sort, shuffle, quote, prefix and join lists, or turn them into SQL IN clauses. | List converter |
| ASCII Art Text | Big FIGlet lettering in twenty fonts, optionally wrapped as a code comment. | ASCII art text generator |
| String Obfuscator | Mask the middle of secrets, tokens or IDs so they can be shared safely. | String obfuscator |
| Numeronym Generator | Shorten words like internationalization to i18n. | Numeronym generator |
| Email Normalizer | Reduce addresses to the mailbox they deliver to: lower case, +tags and Gmail dots removed, duplicates dropped. | Email normalizer |
| Emoji Picker | Search every emoji and copy it as a character, code points, HTML entity or escape. | Emoji picker |
| Extract from Text | Pull email addresses, links, phone numbers, IPs, hashtags, dates, amounts and more out of any text. | Email extractor, URL extractor |
| Text Cleaner | Trim, collapse spaces, drop empty lines, strip HTML, straighten quotes, remove accents or emoji, number lines and filter lines. | Remove extra spaces, Strip HTML tags, Add line numbers |
| Text Repeater | Repeat text any number of times, with separators and numbering. | Text repeater |
| Fancy Text Styles | Bold, italic, script, double-struck, circled, full-width, small caps and upside-down Unicode text. | Unicode text styles |
| Clipboard History | The text you copied while Benchtop runs, newest first: search it, copy a piece again or send it to a tool. Kept in memory only, and off until you turn it on. Desktop app. | Ditto, CopyQ, Windows clipboard history |
| Kruti Dev ⇄ Unicode | Convert Hindi typed in the Kruti Dev 010 legacy font to Unicode Devanagari and back, with the ि and reph moved to their right places. | Legacy Hindi font converter |
| Spell Checker | Check English spelling offline with a Hunspell dictionary: misspelt words underlined, with suggestions, and your own words accepted. | Spell checker |
| Document Similarity | Compare two texts: word-overlap and shared-phrase scores, a plain verdict, and the sentences that match each other. | Document similarity checker |

## Web and network

| Tool | What it does | Replaces |
| --- | --- | --- |
| Email Header Analyzer | Paste message headers to see the route a message took, the delay at each hop and its SPF, DKIM and DMARC results. | Email header analyzer |
| URL Parser | Split a URL into its parts and query parameters, or build one from JSON. |  |
| Subnet Calculator | Work out IPv4 and IPv6 network ranges, masks, host counts and smaller subnets from CIDR notation. |  |
| HTTP Status Codes | Look up what every HTTP status code means and which specification defines it. |  |
| MIME Types | Find the media type for a file extension, or the extensions for a media type. |  |
| User-Agent Parser | Identify the browser, engine, operating system and device type in a User-Agent string. |  |
| Security Headers | Build a Content-Security-Policy, HSTS and other security headers for nginx, Apache, Caddy, Express or Netlify. |  |
| Web Server Config | Generate nginx, Apache or Caddy configuration for a static site, a single-page app or a reverse proxy. |  |
| WireGuard Config Generator | Make a WireGuard server and client configurations with fresh keys, preshared keys, NAT rules and QR codes for phones. | Nginx configuration designer, WireGuard config generators |
| Mock API Server and Webhook Catcher | Run a local mock API (routes with templated JSON answers, delays and status codes, or made from an OpenAPI file), or catch and inspect the webhooks a service sends. Desktop app. | json-server, Mockoon, webhook.site, RequestBin |
| WebSocket and SSE Client | Connect to WebSocket servers (ws:// and wss://, with headers and subprotocols) or server-sent event streams; send messages and watch every one that arrives. Desktop app. | Postman WebSocket, websocat, piesocket tester |
| gRPC Client | Call gRPC services from .proto files or server reflection: requests as JSON, unary and streaming calls, metadata, TLS. Desktop app. | grpcurl, BloomRPC, Postman gRPC |
| LAN Scanner | Find the devices on your network with their names, makers, open ports and a guess at what each one is; then check the ports of one, open its web page or wake it. Desktop app. | Angry IP Scanner, Advanced IP Scanner, Fing, MAC address lookup |
| Wake-on-LAN | Switch on computers over the network with a magic packet, from a saved list of names and MAC addresses. Desktop app. | WakeOnLAN apps, wakeonlan command |
| LAN Speed Test | Measure the speed and latency of Wi-Fi or cable between this computer and a phone (in its browser, from a QR code) or another computer. Nothing goes over the internet. Desktop app. | iperf3, LAN Speed Test, OpenSpeedTest |
| LAN File Sharing | Share a folder with phones and computers on the same network through their browser, with a QR code, optional uploads and a password. Desktop app. | python -m http.server, Send Anywhere (local), Snapdrop, miniserve |
| Link Unwrapper | Recover the real address behind Outlook Safe Links, Proofpoint, Google, Facebook and other redirects, and strip tracking parameters. | Outlook Safelink decoder, Redirect link decoder |
| IP Address Converter | IPv4 and IPv6 in decimal, hex, binary and mapped forms; IP ranges to CIDR blocks; random IPv6 ULA prefixes. | IPv4 address converter, IPv4 range expander, IPv6 ULA generator |
| MAC Address Lookup | Find the manufacturer of a MAC address from the bundled IEEE registry, and generate random or prefixed addresses. | MAC address lookup, MAC address generator |
| Packet Capture Inspector | Open .pcap and .pcapng files from Wireshark or tcpdump: packet list, filters, conversations, protocol hierarchy and the DNS, TLS and HTTP names seen. Nothing is captured or sent. | Network packet file inspector |
| Firewall Rule Visualiser | Read iptables-save, nftables or ufw rules into chains and a diagram, trace a test packet to the rule that decides it, and spot shadowed or risky rules. | Firewall rule visualiser |
| LAN Chat | Chat, send files, talk, video call and share your screen with other Benchtop users on the same network — found automatically or added by address. No server or account; end-to-end encrypted, with safety numbers to verify who you reached. | LANChat |
| Network Topology Editor | Place routers, switches, firewalls, Wi-Fi, servers, kiosks, cameras and controllers, link them, give them addresses, and check the plan for duplicates and devices stranded on the wrong subnet. Exports inventory CSV, Mermaid and SVG. | Network topology editor |
| IP Geolocation (offline) | Find the country, region, city and network of IP addresses using a DB-IP or MaxMind .mmdb database you import — lookups never leave this computer. | IP location |
| API Client | Build and send HTTP requests in collections and folders, as in Postman or Insomnia: environments and {{variables}}, Basic, Bearer, API key, Digest, OAuth 2.0 and AWS Signature auth, JSON, form, multipart, file and GraphQL bodies, pre-request and test scripts with the pm API, a collection runner with CSV or JSON data, history, cookies and code snippets. Imports Postman, Insomnia, OpenAPI, HAR and cURL; exports for Postman and Insomnia. Sends from the desktop app. | Postman, Insomnia, Bruno, Hoppscotch |
| RSS Studio | Read feeds in one place, with folders, search, rules, whole articles and podcasts; join and filter feeds, make them from pages that have none or by hand, watch pages for changes, check feeds for mistakes, and serve them on your network. Turns articles into e-books, PDFs, newsletters and a news wall for a screen. | Feedly and Inoreader (reading, rules), NetNewsWire, Liferea and FreshRSS (local reading), W3C Feed Validator, RSS-Bridge and PolitePol (feeds from pages), Yahoo Pipes and Feed Informer (joining and filtering), Visualping and changedetection.io (watching pages), Calibre news download (articles as an e-book) |

## Online checks

| Tool | What it does | Replaces |
| --- | --- | --- |
| Website Status | Is a site up or down? Status, redirects, response time, IP, certificate expiry, title and security headers for one or many addresses. | Website down checker, HTTP status checker, Redirect checker, HTTP headers checker |
| SSL Certificate Checker | Expiry date, trust, covered names, chain, protocol, cipher and TLS 1.2/1.3 support for any host and port, singly or in bulk. | SSL checker, SSL expiry checker, TLS checker |
| Domain WHOIS and Expiry | Registrar, registration and expiry dates, status codes, name servers and DNSSEC from RDAP or WHOIS, for one domain or a list. | WHOIS lookup, Domain expiry checker, Domain age checker, RDAP lookup, Domain availability checker |
| DNS Lookup | Query A, AAAA, MX, TXT, NS, SOA, CAA, PTR, DS, DNSKEY and more from any resolver, over UDP, TCP or HTTPS, with dig-style output. | DNS lookup, MX lookup, NS lookup, Reverse DNS, CNAME lookup, TXT lookup, DNSSEC check |
| DNS Propagation | Ask 40 public resolvers around the world for a record and see on a map which already return the new value. | DNS propagation checker |
| IP Lookup | Your public IP, or any address: reverse DNS, network owner, ASN, allocated block and abuse contact from RDAP. | What is my IP, IP WHOIS, ASN lookup, Domain to IP |
| Email DNS Check | MX, SPF with the 10-lookup limit, DMARC, DKIM keys, MTA-STS, TLS-RPT and BIMI for a domain, with plain-language findings. | SPF checker, DMARC checker, DKIM checker, MX lookup, MTA-STS checker, BIMI checker |
| Port Checker | See which TCP ports on a host accept connections from this computer, using presets or your own list and ranges. | Open port checker |
| Broken Link Checker | Fetch a page and test every link, image, script and stylesheet on it; broken and redirected ones first. | Broken link checker |
| HTTP Request | Send GET, POST, PUT or DELETE requests with headers and a body, and inspect the status, timing, headers and response. | Online REST client |
| Website Copier | Copy a website into a folder to browse offline, like HTTrack: pages, pictures, styles and scripts, with links rewritten, within the limits you set. | HTTrack, wget --mirror, SiteSucker |
| Mail, FTP & SSH Server Test | Talk to an SMTP, IMAP, POP3, FTP or SSH server: its greeting and capabilities, STARTTLS and the certificate, SSH algorithms — without logging in. | SMTP test, FTP test, SSH test, Mail server test |
| Crawler IP Verifier | Check whether an IP that claims to be Googlebot, Bingbot, Applebot and others really is, by reverse and forward DNS as the search engines document. | Crawler IP verifier |

## Device tests

| Tool | What it does | Replaces |
| --- | --- | --- |
| Keyboard Tester | Press every key and see which work, which stick, and how many can be held at once (rollover and ghosting), with each key's code. | Keyboard test |
| Mouse Tester | Check every mouse button, double-click timing, scrolling and how often the pointer reports its position. | Mouse test |
| Gamepad Tester | See every axis and button of connected game controllers live, with analogue values and a rumble test. | Gamepad test |
| Monitor Tester | Full-screen colour fields for dead and stuck pixels, gradients for banding and 1-pixel checks for sharpness, with the screen's size, scaling, gamut, HDR and measured refresh rate. | Monitor test, Screen resolution |
| Speaker Tester | Left, right and both channels, a 20 Hz–20 kHz sweep, pink noise and a polarity check for wiring. | Speaker test |
| Webcam & Microphone Tester | Preview any camera with its resolution and frame rate, save a still, and watch the microphone level — nothing recorded or sent. | Webcam test, Microphone test |
| Touch & Stylus Tester | Draw with fingers or a pen to check multi-touch, pressure, tilt and twist, and how many touches the screen takes at once. | Touch screen test |
| Storage Speed Test | Measure a drive's sequential read and write speed and random 4 KB IOPS with a temporary file. | Storage speed test |
| Clock Check | Compare this computer's clock with an internet time server (NTP) and see the offset, delay and stratum. | Clock accuracy test |
| WebRTC Leak Check | See which network addresses WebRTC offers to pages on this computer, without contacting any server. | WebRTC leak test |
| Processor & Graphics | Logical processors, memory class, graphics renderer, WebGL and WebGPU support, and a quick single- and multi-thread speed test. | CPU/GPU info |

## Open media libraries

| Tool | What it does | Replaces |
| --- | --- | --- |
| Asset Finder | Search 35 open libraries at once (Wikimedia Commons, Openverse, Internet Archive, Europeana, the Met, Smithsonian, NASA, Freesound, Gutenberg, Sketchfab, Poly Haven, FreeCAD parts, Iconify, Fontsource and more) for pictures, films, stereo 3D and 360° video, sound, books, 3D models, CAD, textures, icons and fonts. Filter by licence, see what each allows for your use and in India, and download into a library with a credit line for every asset. Each library’s connector can be edited, tested or written anew in the app. | Open Asset Finder, Openverse, Unsplash and Pexels apps, Freesound, Sketchfab downloads, Poly Haven, Iconify, Google Fonts downloads |
| Asset Credits | List everything Asset Finder saved, with each licence checked against how you will use it (free show, ticketed show, print, web) and the copyright term in India, and make credits for panels, film end credits and websites as text, Markdown, HTML or CSV. Offline. | Creative Commons attribution builders, Spreadsheets of picture credits |

## DevOps and config

| Tool | What it does | Replaces |
| --- | --- | --- |
| Chmod Calculator | Convert Unix permissions between checkboxes, octal (755) and rwx, with ready chmod commands. |  |
| Config File Generator | Ready-to-edit files filled in from your project details: GitHub Actions, GitLab CI, Jenkins, CircleCI, Azure and Bitbucket pipelines; Dockerfiles and Compose; Kubernetes, Helm and Istio; Prometheus, Grafana, Traefik, systemd and Ansible; AWS, Google Cloud and Azure; Schema.org, sitemaps, service workers and CORS; package.json, tsconfig, linters and bundlers; database connection strings. | GitHub Actions Generator, GitLab CI Pipeline Generator, Jenkins Pipeline Generator, CircleCI Config Generator, Azure Pipeline Generator, Dockerfile Generator, Kubernetes YAML generators, Helm Chart Generator, Kustomize Configuration Generator, Istio config generators, Prometheus Config Generator, Grafana Dashboard Generator, Traefik Config Generator, Ansible Playbook Generator, AWS IAM Policy Generator, S3 Bucket Policy Generator, CloudFormation Template Generator, ECS Task Definition Generator, Lambda Config Generator, Cloud Run Config Generator, Cloud Build Config Generator, Azure Bicep Generator, Terraform AWS Module Generator, Sitemap XML Generator, Hreflang Generator, Schema.org Generator, FAQ Schema Generator, Breadcrumb Schema Generator, Service Worker Generator, CORS Policy Generator, .htaccess Generator, Package.json Generator, ESLint Config Generator, Babel Config Generator, Webpack Config Generator, Vite Config Generator, Rollup Config Generator, Jest Config Generator, PostCSS Config Generator, Changelog Generator, Connection String Builder |
| docker run to Compose | Convert docker run commands into a compose.yaml file, with named volumes and networks. |  |
| Kubernetes, Compose, Terraform and Dockerfile Checker | Review Kubernetes manifests, Docker Compose files, Terraform and Dockerfiles for risky or fragile settings: root and privileged containers, unpinned images, missing limits and probes, secrets in plain text, resources open to the internet, bloated image layers. | kube-score, kube-linter, tfsec, checkov, hadolint, Dockerfile Validator |
| Log Viewer | Open log files of any size (they are read in pieces), filter lines by text or regular expression, show only errors or warnings, and expand JSON lines. | glogg / klogg, lnav, LogExpert |
| Patch Viewer | Read git diff output, .patch and .diff files and format-patch mails file by file, side by side, with the commit message and line counts. | diff2html, GitHub diff view |
| Git Workbench | Browse a repository: commits with their graph and diffs, two branches compared, and merge conflicts resolved side by side. Merges three versions of any text. | gitk, Meld, KDiff3, git mergetool, Sourcetree (browsing) |
| .gitignore Generator | Build a .gitignore from templates for languages, frameworks, editors and operating systems. |  |
| Semver Checker | Sort version numbers and test them against npm-style ranges such as ^1.2 or &gt;=2 &lt;3. |  |
| Kubernetes Topology | Draw how manifests connect: ingresses, services, workloads, config maps, secrets, volumes and autoscalers, with checks for broken selectors, missing references and risky container settings. | Kubernetes topology designer |
| Terraform Architecture | Read Terraform or OpenTofu files into a dependency drawing and creation order, check references, variables and secrets, and format the code like terraform fmt. | Terraform architecture designer |
| Container Image Inspector | Open a docker save or OCI image archive: layers and the commands that made them, largest files, space wasted by later layers, configuration and warnings. | Container image inspector |
| Linux Package Inspector | Look inside .deb, .rpm, AppImage and Flatpak files: package fields, dependencies, maintainer scripts, file lists with permissions, and sandbox permissions. | Linux package inspector |
| Release Packaging Wizard | Generate packaging files for Tauri, Electron or a plain binary: bundle settings, desktop entry, AppStream metadata, a Flatpak manifest and a GitHub Actions release workflow. | Release packaging wizard |
| CI/CD Pipeline Designer | Check GitHub Actions workflows and GitLab CI files — missing needs, cycles, unpinned actions, script injection, timeouts — see the job graph, and convert between the two. | CI/CD pipeline designer |
| Docker Compose Editor | Edit services, ports, volumes, environment, networks, health checks and dependencies as forms; get compose.yaml, a diagram, and checks for port clashes, cycles, unpinned images and secrets in the file. | Docker Compose visual editor |

## Software engineering

| Tool | What it does | Replaces |
| --- | --- | --- |
| AST Explorer | Parse JavaScript or JSON into its syntax tree: an outline with line and column of every node, or ESTree JSON. | Abstract syntax tree explorer |
| Compiler Explorer | Compile C, C++, Rust or Go with the compilers on this computer and read the assembly, filtered like Compiler Explorer, at any optimisation level. | Compiler and assembly explorer |
| Regex Debugger | Step through how a regular expression matches: every attempt and backtrack, capture groups, catastrophic-backtracking warnings and a railroad diagram. | Visual regular expression debugger |
| SQL Plan Visualiser | Explain a query against a schema in built-in SQLite, or read PostgreSQL EXPLAIN output, as a plan tree with costs, timing and index advice. | SQL execution plan visualiser |
| Database Schema Compare | Compare two SQL schemas: added, removed and changed tables, columns, indexes and views, with the ALTER script for SQLite, PostgreSQL or MySQL. | Database schema comparison |
| Migration Designer | Turn the difference between the current and desired schema into reviewed up and down migrations for Flyway, golang-migrate, Liquibase or Alembic. | Database migration designer |
| AsyncAPI Designer | Write AsyncAPI 2 or 3 documents and get checks, HTML documentation and example messages for every channel and operation. | AsyncAPI specification designer |
| Protocol Buffers Editor | Check and format .proto files, generate TypeScript types and JSON Schema, and decode or encode protobuf messages offline. | Protocol Buffers schema editor |
| Binary Format Designer | Describe a binary file format in Kaitai Struct YAML and parse files with it straight away: offsets, values, enums and a coloured byte map. | Binary format designer |
| WebAssembly Inspector | Disassemble .wasm modules to WAT with WABT, validate them, and list sections, imports, exports and memories. | WebAssembly inspector |
| WebAssembly Playground | Assemble WAT or load a .wasm file and call its functions in an isolated sandbox with no file or network access, a time limit and minimal WASI output. | WebAssembly playground |
| Code Dependency Graph | Map which files import which across a project ZIP (JS/TS, Python, Go, Rust, C/C++, Java and more): cycles, orphans, outside packages, DOT and Mermaid. | Code dependency visualiser |
| Code Complexity | Lizard-style metrics for every function: cyclomatic complexity, lines of code, tokens, parameters and nesting, with limits you set. | Code complexity analyser |
| Call Graph | Which functions call which, across files: entry points, leaves, recursion, and a drawing you can export as DOT or Mermaid. | Call graph visualiser |
| API Contract Tester | Check recorded requests and responses (HAR or JSON) against an OpenAPI document: paths, methods, parameters, statuses and body schemas, with coverage. | API contract testing (offline) |
| SBOM Generator | Build a CycloneDX or SPDX software bill of materials from lockfiles in many ecosystems, or open an existing SBOM as a table. | SBOM generator and viewer |
| Dependency Vulnerability Check | Match a lockfile against an offline OSV advisory export: affected versions, CVE aliases, severity and the version that fixes each one. | Dependency vulnerability checker |
| Licence Compatibility | Read SPDX licence expressions for each component and see which fit your product's licence, linking and distribution, with the duties each brings. | Software licence compatibility |
| systemd Timer Designer | Write OnCalendar= schedules or convert cron lines, see the next runs, and get matching .timer and .service units with install commands. | Crontab and systemd timer designer |
| Finite Automata Designer | Define a DFA or NFA (or start from a regular expression), test words step by step, convert to a DFA, minimise it, turn it back into a regular expression and draw the state diagram. | Finite automata designer |
| Grammar Playground | Write a grammar in PEG (Peggy), W3C EBNF or ANTLR 4 and parse text with it straight away: parse tree, precise syntax errors and railroad diagrams of every rule. | Parser and grammar playground |
| Git Simulator | Type git commands — commit, branch, switch, merge, rebase, cherry-pick, reset, revert, tag — in a safe sandbox and watch the commit graph change, with exercises. | Git history simulator |
| Binary Structure Visualiser | Lay a Kaitai Struct description over a file's hex: every field coloured, clickable and named, with its offset, size and value. | Binary structure visualiser |
| DOS Player (js-dos) | Runs DOS programs and games here in the window, without a network: open a .zip, a .jsdos bundle, an .exe or .com, or the image of a floppy, CD or hard disk. Every program has its place on a shelf with its own speed, screen, sound and memory, keeps what it saves, and can be taken away as a .jsdos bundle or a floppy. | js-dos (its emulators DOSBox and DOSBox-X; without the cloud), DOSBox front ends such as DOSBoxTurbo and Boxer (a shelf with settings for each program) |
| DOS Workshop | Writes DOS programs in C, Pascal, BASIC and assembler: F9 builds them on this computer and runs them beside the text. Fifteen programs to begin with, a library for screen, mouse, sound and pictures, and the result as .EXE, .COM, floppy or .jsdos. It also changes finished programs: their texts, bytes and machine code. | Turbo C, Turbo Pascal, QBasic, DEBUG.EXE, NASM, HexEd.it |
| DOSBox-X | The full DOS emulator in a window of its own, started from a list of setups: a folder as drive C, floppy, CD and hard disk images, Windows 3.1, 95 and 98, PC-98, 3dfx and rare sound cards, sharp letters for text programs. Desktop app. | DOSBox-X, D-Fend Reloaded and DBGL (setups for DOSBox) |
| Game Studio | Make 2D games with Phaser 4 or 3: write them in JavaScript or TypeScript with completion from Phaser’s own reference, draw their scenes in Phaser Editor 3, run them beside the code, and give them away as one page or for a web server. Without the network. | Phaser, Phaser Editor 2D, Phaser Sandbox, Construct and GDevelop (2D games, in code) |

## CSS generators

| Tool | What it does | Replaces |
| --- | --- | --- |
| CSS Specificity Calculator | See which selector wins: IDs, classes and types counted the way browsers do, including :is(), :not(), :has(), :where() and :nth-child(… of …). | CSS Specificity Calculator |
| SCSS and Less to CSS | Compile SCSS, indented Sass or Less to plain or minified CSS. | SCSS to CSS, LESS to CSS |
| Gradient Generator | Linear, radial and conic gradients as CSS, SVG, Canvas, SwiftUI, Android XML or PNG. | CSS Gradient Generator, CSS Gradient, Gradient Generator, Gradient Image |
| Mesh Gradient | Soft multi-point gradients as CSS, SVG or PNG. | Mesh Gradient Generator |
| Box Shadow | Layer drop shadows and copy the CSS or Tailwind class. | CSS Box Shadow Generator, Box Shadow |
| Text Shadow | Stack text shadows for glows, outlines and 3D lettering. | CSS Text Shadow Generator, Text Shadow |
| Border Radius | Round corners individually or shape organic blobs. | CSS Border Radius Generator, Border Radius |
| Border | Set border width, style and colour per side. | Border |
| Background | Compose background colour, image, repeat, position and size. | Background |
| Background Patterns | Grids, dots, stripes, checks and starfields built from CSS gradients. | Background Generator |
| Glassmorphism | Frosted-glass panels with blur, tint and border. | Glassmorphism Generator |
| Clip-Path | Draw polygon, circle, ellipse and inset clip-paths by dragging points. | CSS Clip-Path Generator |
| Flexbox | Try flex container and item settings with a live layout. | CSS Flexbox Generator, Flexbox layout Generator |
| Grid | Define tracks, gaps and named areas for CSS Grid. | CSS Grid Generator, Grid layout Generator |
| Transform | Translate, rotate, scale and skew, with the equivalent matrix(). | Matrix Transform |
| Transition | Tune transition timing and try it on hover. | Transition |
| Animation | Pick or write keyframes and set the animation timing. | Animation, CSS Animation Kit |
| Filter | Combine blur, brightness, contrast, hue and other CSS filters. | Image Filter (CSS) |
| Animation Studio (Theatre.js) | Animate shapes, text, pictures and SVG layers on a keyframe timeline with easing: motion paths, groups, clips with timelines of their own, and a soundtrack in step. Playback runs on Theatre.js. Save video (MP4, WebM, GIF), a web page that plays offline, or Theatre.js state for your own code. | Theatre.js Studio, Rive (simple scenes), After Effects (simple motion), Keyshape |
| anime.js Editor | Write anime.js code and watch the animation beside it: staggers, timelines, keyframes, springs, SVG line drawing, motion paths and split text, run in a sealed frame. Save a web page that runs on its own, or SVG and PNG when the animation draws in SVG. | anime.js documentation playground, CodePen (anime.js sketches) |
| SVG.js Editor | Write SVG.js code and watch the drawing beside it: shapes, gradients, animation and clicks, run in a sealed frame. Save SVG, PNG, or a web page that runs on its own. | SVG.js playground (JSFiddle, CodePen) |
| Cubic Bezier | Shape an easing curve and export it for CSS and animation libraries. | Cubic Bezier Generator |
| Media Query | Build @media queries and test them in a resizable frame. | CSS Media Query |
| Bootstrap Theme Builder | Edit any of Bootstrap 5.3's Sass variables with a live preview, then export Sass or compiled CSS. | Bootstrap Build (Bootstrap 5 theme editor) |
| Blob Generator | Random organic shapes as SVG, optionally animated. | Blob Generator |
| Wave Generator | Layered SVG waves for section dividers. | Wave Generator |
| Sunburst Generator | Radiating ray patterns as CSS or SVG. | Sunburst Generator |
| CSS Inliner | Move the rules in &lt;style&gt; blocks onto the elements they style, by specificity, for e-mail newsletters; media queries and :hover stay in a &lt;style&gt; block. | CSS inliner |

## Colour

| Tool | What it does | Replaces |
| --- | --- | --- |
| Colour Harmonies | Complementary, triadic, analogous, tetradic and monochrome palettes from one colour, as CSS variables. | Color scheme generator |
| Colour Converter | Convert between HEX, RGB, HSL, OKLCH and more, with gamut checks. | OKLCH Converter |
| Colour Shades | Build a perceptually even 50-950 scale from one colour. | Color Shades Generator |
| Contrast Checker | Check WCAG contrast and get the nearest passing colour. | Color Contrast Checker |
| Tailwind Colours | Browse the Tailwind v4 palette, copy any shade, or match a hex value. | Tailwind Colors |
| shadcn/ui Theme | Generate accessible light and dark theme variables from one colour. | Shadcn Theme Generator |
| Colour Blindness Simulator | See an image as people with common colour vision deficiencies do. | Color Blindness Simulator |
| Colour Names | Name any colour from the 148 CSS names and the 949 names of the xkcd colour survey, or find colours by name. | Name That Color, Color name finders |
| Palette Library | Free-to-use palettes with their sources and licences: colour-blind safe sets, ColorBrewer, viridis, editor themes and design systems; copy as CSS, Sass, JSON or GIMP. | Coolors palettes (curated), ColorBrewer |

## Images and SVG

| Tool | What it does | Replaces |
| --- | --- | --- |
| Image Converter | Convert and compress between PNG, JPEG, WebP and AVIF. | AVIF Converter, PNG to WebP Converter, Image Compress |
| Image Resize | Resize by pixels or percentage, keeping the aspect ratio if you want. | Image Resize |
| Paint | Draw and edit pictures as in the classic Windows Paint: pencil, brush, eraser, airbrush, fill, colour picker, text, lines and shapes, select, move, copy, paste and crop; resize, rotate, flip and invert; zoom with a pixel grid; save PNG, JPEG, WebP or BMP. | Microsoft Paint, JS Paint, Paintbrush |
| Image Annotator | Mark up screenshots and photos: arrows, boxes, text, numbered steps, highlights, and blur or pixelation for private details. Paste with Ctrl+V. | Snagit and Greenshot editors, online screenshot annotators |
| Image Crop | Crop freely or to a fixed aspect ratio. | Image Crop |
| Image Rotate | Rotate by any angle and flip horizontally or vertically. | Image Rotate |
| Image Filter | Adjust brightness, contrast, saturation, blur and more, or go greyscale. | Image Filter, Image Grayscale |
| Colour Replacer | Replace or swap colours in an image, with tolerance and soft edges. | Color Swapper, PNG Color Replacer |
| Image Fade | Fade an image to transparent evenly, along a line or from a point. | Image Fade Effect Generator |
| Image Colour Picker | Pick colours from an image, or from anywhere on the screen where the browser offers an eyedropper (Chrome, Edge), and extract an image’s palette. | Image Color Picker/Palette |
| Favicon and ICO | Make multi-size .ico files, PNG icons and the HTML tags for them. | Favicon Generator, PNG to ICO Converter, ICO Transparency Creator |
| Vector Editor | Draw and edit SVG: shapes and pen paths, node and handle editing, union, difference and intersection of shapes, alignment, snapping and layers; saves SVG and DXF. | Inkscape (basics), Boxy SVG, Method Draw, SVG-Edit |
| SVG to PNG | Rasterise SVG at any scale, with or without a background. | SVG to PNG Converter |
| SVG Viewer | Preview SVG safely and see its size, viewBox and tidy source. | SVG Viewer |
| SVG Background Remover | Remove the backdrop of an SVG without rasterising it. | SVG Background Remover |
| Photo Metadata (EXIF) | See the camera, date and GPS location hidden in photos, and save a copy without them. |  |
| QR Code and Barcode Reader | Read QR codes and barcodes (EAN, UPC, Code 128, Code 39, Data Matrix, PDF417, Aztec and more) from screenshots and photos, several at once, and see what Wi-Fi, contact or link details they hold. |  |
| CSS Sprite Generator | Combine icons into one sprite sheet and get the CSS class for each, at 1× or 2×. |  |
| Image Watermark | Add a text watermark in a corner, the centre or repeated across the picture, with opacity and angle. | SnapOtter Watermark |
| Meme and Caption Maker | Put top and bottom text on a picture, outlined on the picture or in caption bars. | SnapOtter Meme generator |
| Screenshot Beautifier | Set a screenshot in an app or browser window on a gradient, with rounded corners and a shadow, for slides and posts. | SnapOtter Screenshot beautifier |
| Passport and ID Photo | Crop a portrait to 35 × 45 mm, 2 × 2 in and other sizes with head guides, and make a print sheet of copies. | SnapOtter Passport photo |
| Image to SVG (Trace) | Trace logos, icons and drawings into scalable SVG shapes, with presets for logos, artwork and line art. | SnapOtter Vectorize |
| GIF Maker | Make an animated GIF from pictures, with frame timing, size, colours and back-and-forth play. | SnapOtter GIF maker |
| Duplicate Picture Finder | Find identical and look-alike pictures among hundreds of files with a perceptual hash, and save a report. | SnapOtter Duplicate finder |
| Image Stitcher | Join pictures side by side, one above another or in a grid, matched in height or width, with gaps, a border and any background. | Image combiner sites, PhotoJoiner |
| Image Splitter | Cut a picture into equal tiles: a seamless panorama carousel, a 3 × 3 profile grid or any rows and columns, saved together as a ZIP. | Pine Tools image splitter, Instagram grid makers |
| Social Media Sizer | Fit a picture to the exact size for Instagram, WhatsApp, Facebook, X, LinkedIn or YouTube, by cropping around what matters or on a blurred or coloured matte. | Social image resizers, No-crop apps |
| Perspective Fix | Straighten a page, poster, label or whiteboard photographed at an angle by dragging its four corners, with an option to brighten the paper. | Document scanner apps (manual corners) |
| Dither and Halftone | Turn photos into dithered pixel art (Floyd–Steinberg, Atkinson, Bayer) in retro palettes, or into newspaper and comic halftone dots in one ink or CMYK. | ditherit, Halftone generators |
| Paste Image | Paste a screenshot or copied picture and save it as PNG, JPEG, WebP or AVIF, or copy it as a data URL. | Paste-to-file sites |
| Image Processing Pipeline | Chain OpenCV-style operations as a node graph — greyscale, blur, thresholds, Sobel and Canny edges, morphology, blends and blob counting — with a preview at every step. | Image processing pipeline, Rete.js |
| Table from Picture | Read a photographed or scanned table with offline OCR and rebuild its rows and columns, ready to correct and save as CSV. | Tables from scans to CSV |
| Image Studio | A complete picture editor: layers, masks, adjustment and filter layers, smart layers, 28 blend modes, effects such as shadows and bevels, brushes with pen pressure, healing, cloning, push and pull, selections, pen, text and shapes. Opens and saves PSD, opens camera files, records actions and runs them on many pictures, joins photos for more light or focus, and makes GIF and PNG films. | Adobe Photoshop (layers, masks, adjustments, retouching, actions), Affinity Photo, GIMP and Krita (painting, layers), Photopea and Pixlr, Paint.NET, Darktable and Lightroom (opening camera files, light and colour) |

## Mobile app design

| Tool | What it does | Replaces |
| --- | --- | --- |
| App Icon Maker | Every launcher icon from one picture or a few letters: Android adaptive, round, themed and notification icons, iOS light, dark and tinted, KaiOS and the web, in one ZIP. | Android Asset Studio launcher icons, appicon.co, IconKitchen |
| Store Graphics Maker | Captioned screenshots and banners in the sizes the App Store, Google Play and KaiStore ask for, with an optional phone frame. | AppLaunchpad, Previewed, App Mockup |
| Material Theme Builder | Material 3 light and dark colour schemes from one colour or a picture, with contrast levels and custom colours, for Android XML, Jetpack Compose, Flutter and CSS. | Material Theme Builder |
| SVG, VectorDrawable and Compose | Turn SVG into an Android vector drawable or Jetpack Compose ImageVector code, or a vector drawable back into SVG, with gradients, groups and clip paths. | svg2vector, Android Studio Vector Asset import, SVG to Compose |
| Nine-patch Maker | Mark what stretches in a button or bubble picture and save an Android .9.png for each density, edit an existing one, or get CSS border-image settings. | draw9patch, Android Asset Studio nine-patch generator |
| Screen Size and Density | Pixel density, physical size, dp, points and CSS pixels, smallest width and Material window classes for iPhones, iPads, Pixels, KaiOS phones or any screen. | Screen size calculators, ios-resolution.com, screensiz.es |
| Android Pixel Calculator | Convert between dp, px, sp, in, mm and pt for any screen density. | Android Pixel Calculator |
| KaiOS Manifest Maker | Write manifest.webapp for KaiOS 2.5 and manifest.webmanifest for KaiOS 3, with languages and permissions, checked against the KaiStore limits. | KaiOS Manifest Convertor |
| Android Button Maker | Design a button and get the shape-drawable XML. | Android Button Maker |
| APK Permission Inspector | Decode an APK's binary AndroidManifest.xml: permissions (sensitive ones flagged), exported components, intent filters, SDK levels, signatures and risky flags. | Application permission inspector |

## Print and typography

| Tool | What it does | Replaces |
| --- | --- | --- |
| Booklet and Zine Imposer | Lay out a PDF for printing as a folded booklet (with sections and creep), an eight-page mini zine from one sheet, several pages per sheet, or repeated cards. | Booklet printing dialogs, Bookbinder, Create Booklet |
| PDF Print Preflight | Check a PDF before it goes to the press: page sizes, bleed, unembedded fonts, picture resolution, RGB and spot colours, transparency and PDF/X. | Acrobat Preflight (basic checks), online print-ready PDF checkers |
| Print Production Studio | Get a job ready for the press: see a picture as it will print with an ICC profile (soft proof), convert it to CMYK, add crop marks, bleed and registration marks to a PDF, nest pieces on sheets or a roll, and find the paper and layout that print a job for least. | Photoshop soft proofing and Convert to Profile, Acrobat Add Printer Marks, gang-run and nesting calculators, paper cutting calculators |
| Paper Sizes | A, B and C sizes, SRA press sheets, Letter and Legal, photo prints, cards, and Indian sizes such as Foolscap, Crown and Demy, in mm, inches, points or pixels, with sheet weight and copies per sheet. | papersizes.org |
| Font File Explorer | Open a TTF, OTF, WOFF or WOFF2 file to see its licence and embedding rights, metrics, variable axes, OpenType features, languages and every character, and get its @font-face rule. | Wakamai Fondue, FontDrop |
| Glyph Browser | Browse Unicode blocks, from Latin and Devanagari to Brahmi and hieroglyphs, in any font; copy characters and their HTML, CSS, JavaScript and Python codes. | Character Map, unicode-table.com |
| Type Scale | A harmonious set of font sizes from a body size and a ratio, fixed or growing with the screen (clamp), as CSS variables, Tailwind or Sass. | typescale.com, Utopia fluid type calculator |
| Large Type | Show a few words as large as the screen allows, for a Wi-Fi password, a desk sign or a message across the room; full screen in one click. | macOS Large Type, bigtext tools |

## AI image and speech

| Tool | What it does | Replaces |
| --- | --- | --- |
| Background Remover | Cut out the subject of a photo, or put it on a colour or a blurred background. AI model on this computer. | SnapOtter Background Remover |
| Image Upscaler | Enlarge pictures 2×, 3× or 4× with Real-ESRGAN, recovering detail instead of blurring. | SnapOtter Upscaler |
| Face Blur | Find faces and blur, pixelate or cover them; remove boxes or draw your own before saving. | SnapOtter Face Blur |
| Object Eraser | Paint over people, wires or text in a photo and fill the gap from the surroundings. | SnapOtter Object Eraser |
| Text Recognition (OCR) | Read English and Hindi text from pictures and scanned PDFs, and make scans searchable. Works offline, also in a browser. | SnapOtter OCR, Optical Character Recognition |
| Transcription and Subtitles | Turn speech in English, Hindi and 97 other languages into text, SRT or WebVTT subtitles with Whisper, on this computer; can translate into English. | SnapOtter Transcription, Whisper dictation |
| Text to Speech | Read text aloud with Piper voices in English, Hindi, Malayalam and Nepali, on this computer, and save it as WAV. | Piper, online text-to-speech sites |
| Text Translator | Translate typed text, OCR results, documents and subtitles offline with models on this computer, set up in a click: IndicTrans2 for English and India’s 22 scheduled languages; M2M-100, NLLB-200 or MADLAD-400 for Arabic, Chinese, Japanese, Russian and hundreds more; or any Hugging Face translation model you add. A local chat model such as Ollama works too. Lists, headings and line breaks stay in place, and subtitles keep their times. It also types Roman letters into the scripts of 35 languages, as they sound in Indian ones with the IndicXlit model, with on-screen keyboards for 40, and converts any Indian script, or names in Roman letters, into another or into IAST, ISO 15919 or ITRANS. | Google Translate, Bhashini, DeepL, Google Input Tools, Aksharamukha |
| Video Dubbing | Turn a video into another language: transcribe its speech, translate the lines with IndicTrans2 (set up on this computer in one click), another local AI server or by hand, voice them with Piper at the right times, and save subtitles, the voice-over or the video with its new soundtrack. | Media Localiser, online video translators |
| AI Models | Download, import or remove the AI engine and models the AI tools use, and see their licences and sizes. |  |
| Token Counter | Count and see the tokens of a prompt or document with OpenAI's tokenizers (o200k, cl100k, p50k, r50k), offline. | AI tokenizer |
| AI Cost & VRAM Calculator | GPU memory to run or fine-tune a model (weights, KV cache, overhead) and API cost per request, day, month and year from the prices you enter. | AI cost calculator, VRAM calculator |
| Chat Text Tools | Clean text copied out of chat apps (speaker labels, citation marks, "Copy code" lines, invisible characters) and convert conversations between plain text, OpenAI messages, JSONL, ShareGPT, ChatML and Llama 3. | Chat text cleaner, ChatML converter |
| AI Image Metadata Check | Read the metadata AI image tools leave — Stable Diffusion parameters, ComfyUI workflows, NovelAI, Midjourney, Firefly, IPTC AI flags — and whether Content Credentials (C2PA) are present. | AI image metadata checker |

## PDF

| Tool | What it does | Replaces |
| --- | --- | --- |
| Merge and Organise PDF | Merge PDFs, and reorder, rotate or delete pages by dragging page pictures. Runs in the app; nothing is uploaded. | SnapOtter PDF merge, SnapOtter PDF organise |
| PDF Reader | Read PDFs with thumbnails, contents and search; highlight, underline and strike out text; add notes, text boxes, pen strokes, shapes and arrows, and save them as real PDF annotations or flatten them. | Stirling PDF viewer and annotations, Acrobat Reader comments, Okular and Xournal++ annotation |
| PDF Compare | Compare two versions of a PDF: the words removed and added, marked on the pages and listed, and a picture of what changed on every page; save either version with the changes highlighted. | Stirling PDF compare, diff-pdf, Acrobat compare files |
| PDF Toolbox | Edit bookmarks, attached files and form fields; lay another PDF over or under the pages; place pictures and QR codes; change colours; insert or remove blank pages; put every page on one long page; change the paper size; turn sideways pages upright; remove comments, links and signatures; sanitise scripts and metadata; flatten; unlock fields; repair; see everything in a file, its JavaScript and an accessibility check; take out pictures and scanned photos; name a file from its title; and timestamp it with an RFC 3161 server. | Stirling PDF (bookmarks, attachments, overlay, colours, blank pages, sanitise, flatten, unlock forms, repair, get info, show JavaScript, extract images, single large page, page size, auto rotate, auto rename, split scanned photos, stamps, form fields, accessibility, timestamp) |
| Split PDF | Split a PDF into page ranges or single pages, keep chosen pages, or remove some. | SnapOtter PDF split |
| PDF Watermark and Page Numbers | Add a watermark, page numbers ("Page 3 of 12") or a header or footer line, with a live preview. | SnapOtter PDF watermark, SnapOtter PDF page numbers |
| PDF Properties | See page sizes, version and form fields, and edit or remove the title, author, keywords and dates. | SnapOtter PDF metadata |
| Pictures and PDF | Turn pictures into a PDF (A4, Letter or each picture’s size), or save PDF pages as PNG, JPEG or WebP. | SnapOtter Images to PDF, SnapOtter PDF to images |
| PDF Studio | Redact words, patterns and areas and check that nothing is left; correct what OCR read; make PDF/A for archives; do it for many PDFs at once. | Acrobat Pro redaction, PDF Redact Tools, OCRmyPDF, gImageReader |
| PDF Passwords and Compression | Add or remove PDF passwords (AES-256), optimise losslessly, shrink pictures, repair damaged PDFs, turn them grey with text kept as text, or take every picture out. Uses qpdf and Ghostscript. | SnapOtter PDF protect, SnapOtter PDF unlock, SnapOtter PDF compress, Stirling PDF (repair, remove images, greyscale) |
| PDF Form Filler | Fill in PDF forms, or write text, ticks and dates anywhere on scanned and printed-style forms, in English or Hindi; can lock the answers. | Adobe Fill & Sign (filling), Smallpdf and iLovePDF form filling |
| PDF Signer | Sign PDFs with a drawn, typed or scanned signature, and digitally with a .p12 or .pfx certificate (or a self-signed one made here). | Adobe Fill & Sign (signing), DocuSign-style self signing, Smallpdf eSign |
| PDF Crop | Crop the margins of PDF pages, all or some, by millimetres or by finding the white space, optionally changing the paper size too. | Smallpdf and iLovePDF crop |
| Scan Studio | Turns paper into clean documents: from a scanner, a phone, a camera or files, pages are found, straightened, flattened, cleaned and read (English and Hindi). Saves searchable PDF, PDF/A, TIFF, Word and pictures, both sides of a card on one sheet, and splits stacks at empty pages. | Adobe Scan, CamScanner and Microsoft Lens (pages from a phone or camera), NAPS2, VueScan and Simple Scan (scanning with a scanner), ScanTailor (straightening, splitting and cleaning book pages), ABBYY FineReader (searchable PDF, text to Word) |

## Documents and notes

| Tool | What it does | Replaces |
| --- | --- | --- |
| Flipbook Editor | Make page-turn flipbooks from PDFs, pictures and blank pages, with hotspots for links, pages, video, sound and notes, contents, hard covers, page turns that curl, slide, fade, turn like a cube or zoom (book-wide or page by page) and a kiosk mode; export one HTML file that works offline. | FlipHTML5, Heyzine, Issuu flipbooks, StPageFlip |
| Flipbook Reader | Read PDFs and flipbooks as books whose pages turn like paper, with contents, page pictures, search, zoom, full screen and the keyboard. | FlipHTML5 reader, Heyzine viewer |
| Sheet Music Writer | Write music in ABC notation or with a piano keyboard, see it engraved as you type, play it, transpose it, and save it as ABC, SVG, MIDI, WAV or PDF. | abcjs editor, Noteflight (basic), MuseScore (simple scores) |
| Notes | Notes with text, checklists, Markdown and maths, code, links, sketches and mind maps, databases (table, board, gallery and calendar views), spreadsheets with formulas, slide decks, audio recordings with marks, and any files: paste or drop pictures, videos, audio, PDFs and 3D models. Copies are kept in the note, so it stays whole when the originals go. Share as .bnote files. | Evernote, OneNote, Notion (pages), Google Keep, Excalidraw (sketches in notes), XMind (simple mind maps) |
| Markdown Editor | Write Markdown with a live preview, maths ($…$), tables, task lists and embedded pictures; save as a web page, PDF, Word document or EPUB e-book. | Typora, StackEdit, Dillinger, Pandoc (Markdown export) |
| Equation Editor (LaTeX) | Type LaTeX or pick symbols to build equations, chemistry included; save them as SVG or PNG, or copy MathML for Word and web pages. | CodeCogs Equation Editor, Mathcha, LaTeX to image converters |
| Slide Deck (reveal.js) | Write a presentation in Markdown, or design slides by hand (drag text, pictures and shapes into place), beside a live reveal.js preview with speaker notes, code and maths; present full screen, or save one HTML file that presents offline, a PDF or Markdown. | reveal.js, Slides.com, reveal-md, Marp, Google Slides (simple decks) |
| Live Quiz | Run a quiz or a poll with a room full of people: they join on their phones over your own Wi-Fi and answer while the big screen shows the results. Scored questions, polls, word clouds, ratings, Q&A, brainstorms, a spinner wheel, teams and a leaderboard; nothing goes through the internet. | AhaSlides, Kahoot!, Mentimeter, Slido, Quizizz (live games) |
| Resume Builder | Fill in your experience, education and skills, pick a template and save a PDF. Opens and saves Reactive Resume files, and JSON Resume too. | Reactive Resume, Canva resumes, Novorésumé, JSON Resume themes |
| Certificates, Badges and Labels | Mail merge from a spreadsheet: certificates, ID cards, name badges and address labels with photos, logos, QR codes and barcodes, saved as one print-ready PDF. | Certifier, Canva bulk create, Avery Design & Print, Word mail merge |
| Web Page to PDF | Paste web addresses and save the pages as PDFs, made by the browser installed on this computer (Chrome, Edge, Chromium or Brave). Desktop app; uses the network. | PDFCrowd, web2pdfconvert, Print Friendly & PDF |

## Study and office

| Tool | What it does | Replaces |
| --- | --- | --- |
| Notebooks | KJots-style notebooks: books inside books, Markdown pages, search across every page, and import or export KJots .book files, Markdown and HTML. Kept on this computer. | KJots-style notes |
| Kanban Board | Columns of cards with priorities, due dates, tags and work-in-progress limits; drag or use the arrow keys to move cards, and run a 25-minute focus timer that logs time on a card. | Kanban / Pomodoro |
| Thinking Tools | All 25 untools.co frameworks as worksheets: Eisenhower and impact–effort matrices, decision matrix, issue trees, Ishikawa fishbones, Minto pyramid, abstraction laddering, connection circles with loop detection, concept maps, Zwicky box, Cynefin, OODA, six hats, SBI and more — with drawings and Markdown. | untools thinking tools |
| Office Editor | Edit Word documents, Excel spreadsheets and PowerPoint presentations, and annotate PDFs, in the bundled ONLYOFFICE editors (ranuts/document): opens DOCX, DOC, ODT, RTF, TXT, XLSX, XLS, ODS, CSV, PPTX, PPT, ODP and PDF and saves to the same or another format, offline. | Microsoft Office, Google Docs, Sheets and Slides, ONLYOFFICE Docs |
| Citation Maker | Format articles, books and web pages in APA 7, MLA 9, Chicago, Harvard, IEEE or Vancouver, or export BibTeX and RIS for Zotero, Mendeley and EndNote. | Citation generator |
| Flashcards | Decks of cards studied with spaced repetition (SM-2): only what is due comes up, rated Again, Hard, Good or Easy; import and export CSV/TSV for Anki. | Flashcards |
| Touch Typing Tutor | Learn to type without looking: 25 lessons from the home row to numbers and symbols with a keyboard that shows which finger to use, practice that leans on the keys you miss, timed speed tests (on your own text too) and your speed and accuracy over time. QWERTY, Dvorak and Colemak. | TypingClub, Typing.com, keybr.com, Monkeytype, Ratatype |
| Money Tracker | What comes in and goes out, by category and month: monthly budgets with what is left, a six-month trend, search, and CSV in (bank statements with debit and credit columns too) and out. Rupees with lakh and crore grouping, or any of 16 currencies. | Money Manager apps, Wallet by BudgetBakers, Spendee |
| Bill Splitter | Share costs: groups for a trip or a flat where anyone pays, split equally, by shares, by exact amounts or by percentages, with balances and the fewest payments to settle up; or one bill item by item with tax, service charge and tip. Summaries to paste into a chat. | Splitwise, Tricount, Settle Up |
| Trip Planner | Plan a trip day by day: places on an offline map with the shortest order for each day and travel times between them, bookings with PNRs, a budget with shared expenses, packing and to-do lists; share it as a calendar, GPX, a printable page or a message. Place search and street maps from OpenStreetMap when online checks are on. | Wanderlog, TripIt, Google Trips |
| Exam & Study Planner | Enter exams with dates, difficulty and hours needed; get a day-by-day revision plan, warnings when time runs short, a weekly timetable and a calendar file. | Timetable / exam planner |
| Time Tracker | Start and stop timers per project and task, with weekly totals by project and day and CSV export. | Time tracker |
| GST Invoice | Make tax invoices with Indian GST: HSN/SAC codes, CGST + SGST or IGST worked out from the states, GSTIN check digits, amount in words, and a printable page. | Invoice with GST |
| OpenWeb Directory | A web directory of your own: import bookmarks and link collections from any browser, bookmark manager or feed reader, browse them by category and section, search, tidy and prune them, and export them for browsers, Fraidycat, feed readers, spreadsheets or Markdown. Its starter collection of about 79,500 links is a separate download. | OpenWeb Directory |
| Email Studio | Open, read and edit e-mail files: .eml, Apple Mail .emlx, Outlook .msg, .mbox mailboxes and winmail.dat. Change the people, subject, date and priority, the text (formatted, HTML or plain), the attachments and every header; see the route a message took and its SPF, DKIM and DMARC results. Saves .eml (also as a draft your mail program opens for editing), .msg, .mbox, HTML, PDF and text. | EML and MSG viewers, Outlook (opening .msg files), Mbox viewers, Winmail.dat openers, Email header analysers |
| Binder | Keep Word documents, spreadsheets, presentations, PDFs, pictures and notes together as the sections of one binder, as Microsoft Office Binder did: add, reorder, rename, hide and edit sections (in the bundled Office Editor), print the whole binder as one PDF with page numbers running through, or unbind it. Opens and saves Office Binder files (.obd, .obt) and Benchtop binders (.bbinder). | Microsoft Office Binder, Unbind (Office XP and 2003) |
| LanguageTool Server | Grammar, style and spelling checking in 31 languages with LanguageTool, as a server for this computer or your local network that LibreOffice, the LanguageTool browser extensions, editor plugins and other computers can use. Download only the languages you need; Benchtop finds or downloads Java, can start the server when you log in, and checks text itself too. Desktop app. | LanguageTool (self-hosted server), Grammarly (offline and open source, simple use) |
| Form & Survey Studio | Forms, surveys and quizzes with conditions, limits and eleven languages. People answer on your network by QR code, on a tablet without any network, or on paper sheets that are read back from photographs. Answers come as charts, tables and comparisons, and go out as Excel, CSV or a report. | Google Forms, Microsoft Forms and Typeform (building forms, sharing them by address or QR code), LimeSurvey and SurveyMonkey (conditions, languages, charts and cross tables), FormScanner and ZipGrade (bubble sheets read from scans and photographs), KoboToolbox (answers without a network, brought in later) |
| Ebook Studio | A shelf, a reader and an editor for e-books. Reads EPUB, Kindle books without copy protection, FictionBook and comics with notes, search and read-along; turns Word, OpenDocument, Markdown and web pages into books; edits pages, styles, contents and covers; finds and mends what shops would refuse; and gives books to e-readers on the network. | Calibre (a library, conversion to EPUB, a catalogue on the network), Sigil (editing EPUB: code and page view, contents, checks), Thorium Reader and Foliate (reading with notes and search), Vellum and Reedsy Studio (a manuscript into a book) |
| Collection Studio | The catalogue of a library, a museum or both. Records for books, periodicals, maps and films, and for objects, instruments, exhibits, specimens and papers; books looked up by ISBN; lists brought in from Excel, MARC, RIS and BibTeX. Lending with due days, charges, requests and reminders; places and moves, stock-taking with a scanner or the camera, condition checks; labels, cards and accession registers; and a catalogue for visitors on your network or as a web page. | Koha, Evergreen and SLiMS (cataloguing, lending, a public catalogue; for one place and one desk, without a server), CollectiveAccess, PastPerfect and Omeka (objects, places, condition, loans to other museums, a public catalogue), MarcEdit (MARC 21 files, MARCXML and lines of text read, changed and written), Libib, LibraryThing and BookBuddy (books by ISBN, lending to friends) |

## Files and folders

| Tool | What it does | Replaces |
| --- | --- | --- |
| Bulk Rename | Rename many files at once with a name pattern, numbers, dates, find and replace (regular expressions too), letter case and extensions; preview first, undo after. | Bulk Rename Utility, Advanced Renamer, PowerRename |
| Duplicate File Finder | Find files with identical contents (any type: photos, videos, documents) across folders, see the space they waste, and move extra copies to the trash. | dupeGuru, fdupes, Czkawka |
| Disk Usage | See what fills a folder or drive: a map of folder sizes to click through, the largest files and the space used by each file type. | WinDirStat, Baobab (Disk Usage Analyzer), ncdu |
| Folder Compare | Compare two folders file by file (by contents, with checksums), list what differs or is missing, and copy files across. | Meld (folders), WinMerge (folders), FreeFileSync (compare) |
| Workflow Builder | Wire tools into a graph and run many files through it: If branches, loops, split and join, previews of every step, and workflows saved to reuse or to run inside other workflows. | n8n (file workflows), Node-RED (file flows), Apple Shortcuts and Automator (text files), Batch file processing |
| Offline Search | Find words inside your files: Word, Excel and PowerPoint documents, PDFs, code, text in pictures and scans, and your notes. The index stays on this computer. | Recoll, DocFetcher, Windows Search, Spotlight, Everything |
| Projects | Keep a job together: its input files, what each tool made of them, every tool’s settings and its workflow, saved as one bundle file you can move or hand on. | Project folders, Session save and restore |
| Briefcase | Keep copies of files and folders in a briefcase folder (on a pen drive or anywhere), work on them on another computer, then update: whichever side changed since the last update is copied across, a file changed on both sides waits for you to choose, and deletions go to the trash. Split a copy from its original when it should go its own way. Works like Windows Briefcase. Desktop app. | Windows Briefcase, Offline Files (simple use), Unison and FreeFileSync two-way sync (simple use) |

## Diagrams and viewers

| Tool | What it does | Replaces |
| --- | --- | --- |
| Mermaid Diagram Editor | Write flowcharts, sequence, class, state, Gantt, ER, mind map and timeline diagrams as text and see them drawn; save SVG or PNG. | Mermaid Live Editor |
| Graphviz (DOT) Viewer | Draw Graphviz DOT graphs with the real Graphviz layout engine, live as you type; save SVG or PNG. | GraphvizOnline, Edotor |
| SQL to ER Diagram | Paste CREATE TABLE statements and get an entity-relationship diagram with keys and relationships, or the Mermaid code for it. | dbdiagram.io (from SQL), drawSQL |
| OpenAPI Viewer | Read OpenAPI 3 and Swagger 2 documents as a browsable API reference with parameters, bodies, responses and schemas; export Markdown. | Swagger Editor (viewing), Redocly preview |
| HAR Viewer | Open HTTP Archive files from browser developer tools: requests, timings waterfall, headers and bodies, with filters. | HTTP archive timeline, Google HAR Analyzer |
| Hex Viewer | Look inside any file byte by byte: offsets, hex and text, search for text or bytes, and read values as integers, floats and dates. | HexEd.it (viewing) |
| SQLite Browser | Open SQLite databases or load CSV files as tables, run any SQL, and export results as CSV or JSON. | DB Browser for SQLite (browsing), online CSV SQL tools |
| 3D Model and G-code Viewer | Turn and zoom STL, OBJ, PLY, glTF and GLB models, and preview 3D-printer and CNC G-code toolpaths coloured by height. | viewstl.com, NC Viewer |
| 3D Model Toolbox | Measure a 3D model, repair it for printing (holes, flipped faces, doubled triangles), simplify it, check it against your printer, and convert between STL, 3MF, OBJ, PLY and GLB. | MeshLab (basics), Netfabb Basic, Meshmixer (repair), online STL repair and conversion sites |
| Code Screenshot | Turn code into a clean picture with syntax colours, a window frame and a background, for slides and posts. | Carbon, ray.so |
| D3.js Editor | Write D3.js code and see the chart beside it, with your own CSV, TSV and JSON files read by d3.csv and the rest instead of the network: bar, line and donut charts, force-directed networks, trees and transitions, run in a sealed frame. Save SVG, PNG, or a web page with the data inside it. | Observable notebooks (D3 sketches), bl.ocks.org, CodePen (D3 sketches) |

## Editors and studios

| Tool | What it does | Replaces |
| --- | --- | --- |
| AudioMass Audio Editor | Cut, copy, fade, normalise, apply effects and record audio on a waveform, then export MP3, WAV or FLAC. AudioMass, bundled. | AudioMass |
| Motionity Motion Graphics | Keyframe text, shapes, pictures and video on a timeline with easing, masks and filters, and export a video or GIF. Motionity, bundled. | Motioning / Motionity |
| SVG-Edit Vector Editor | Draw and edit SVG with paths, shapes, text, layers, gradients and the source view. SVG-Edit, bundled. | SVG-Edit, Gravit Designer-style editor |
| GrapesJS Page Builder | Build web pages by dragging blocks, style them visually, and export the HTML and CSS. GrapesJS with its web page, forms and export plugins, bundled. | GrapesJS, Craft.js |
| three.js Editor | Compose 3D scenes: import glTF, OBJ, FBX and STL models, set materials, lights and cameras, add scripts, and export. The three.js editor, bundled. | Three.js Editor |
| SculptGL | Sculpt 3D meshes with brushes, multiresolution and symmetry, paint them, and export OBJ, PLY or STL. SculptGL, bundled. | SculptGL |
| Graphite Vector and Raster Editor | Vector and raster graphics with a node graph behind every layer: shapes, pen, text, gradients, boolean operations, brushes, effects and procedural designs that stay editable. Graphite, built from source for Benchtop with open-licensed icons. | Graphite editor |
| Pascal 3D Building Editor | Design buildings in 3D: walls, slabs, ceilings, roofs, stairs, doors, windows and furniture, level by level, with measurements and IFC. Pascal Editor, bundled; projects stay on this computer. | Pascal Editor |
| OpenCut Video Editor | Edit videos on a multi-track timeline: cut, split, trim and arrange clips, add text, stickers, effects and sound, change speed, and export MP4 or WebM. OpenCut Classic, bundled; projects and media stay on this computer. | OpenCut, CapCut-style editor |
| TSL Node Editor | Build three.js shading-language (TSL) materials by connecting nodes, with a live preview. Needs WebGPU for some nodes. | TSL Node Editor |
| Excalidraw | Hand-drawn style diagrams and engineering sketches with shapes, arrows, text and a library; kept between visits and exported as PNG, SVG or .excalidraw. | Excalidraw |
| Swagger Editor (OpenAPI Designer) | Write OpenAPI 2 and 3 documents with validation and a live reference view. “Try it out” is turned off, so nothing is sent. | OpenAPI specification designer |
| Adminer Database Manager | Manage MySQL, MariaDB, PostgreSQL, SQLite, SQL Server, Oracle, MongoDB and more with Adminer and its plugins, served by this computer’s PHP. Desktop app. | Adminer |
| Procedural Materials | Build tileable PBR materials from nodes — noise, cells, bricks, gradients, levels and blends — into colour, roughness, height and normal maps, with a lit preview and PNG export. | Material Maker |
| 3D Paint | A Paint 3D-style scene maker: drop in shapes and text, move, turn and stretch them with handles, paint them matte, glossy or metal, import models, and export GLB, STL, OBJ or a picture. | Paint 3D-style editor |
| Floor Planner | Draw walls on a metric grid, add doors, windows and furniture, read room areas, and look round the plan in 3D; export SVG, GLB or JSON. | OpenPlan3D |
| p5.js Playground | Creative coding with p5.js: write setup() and draw(), run it beside the code, and save the canvas as PNG. Bundled, offline. | p5.js playground |
| Paper.js Playground | Vector graphics scripting with Paper.js paths, shapes and animation; save SVG or PNG. Bundled, offline. | Paper.js |
| Blockly Playground | Programming with blocks: loops, logic, maths, text, lists, variables and functions, run straight away — for students and first-time programmers. Bundled, offline. | Blockly |
| Map Maker | Maps of real places (markers, routes and areas, saved as GeoJSON, KML, GPX, SVG or PNG); True size, where countries dragged across the map keep their real size; and fantasy and history worlds with realms, rivers, roads and labels in an old-map style. | uMap, Google My Maps, Inkarnate, Azgaar Fantasy Map Generator, The True Size Of (thetruesize.com) |
| TreeGen Studio | Procedural trees, shrubs, flowers, crops, ferns, fungi and rocks — 1,800-odd models — to shape, grow, paint and light, with scenes, forests and exports to GLB, FBX, OBJ, USDZ, engine plugins and LOD bundles. ProcThreeTree, bundled. | ProcThreeTree (TreeGen Studio), SpeedTree-style tree generators |
| Tree Generator | Grow any of 1,800-odd plants from a seed with the ThreeJSTreeGen library — at the height you want, in the wind, alone or as a grove — and save GLB or OBJ models, a picture or the recipe. The library itself is offered for your own three.js projects. | ThreeJSTreeGen |

## Files, video and audio

| Tool | What it does | Replaces |
| --- | --- | --- |
| File Converter | Convert video, audio, pictures (HEIC too), drawings, Office, Visio, Publisher and Apple iWork documents, PDFs to Word, PostScript and XPS, e-mails, Markdown, e-books and archives in batches, with the programs installed on this computer. | ConvertX, FreeConvert (documents, e-mails, PostScript, XPS, HEIC, tracing, archives) |
| Video Toolkit | Compress, trim, resize, crop, rotate, speed up, join, mute, make GIFs, save frames, add logos and subtitles. Uses FFmpeg. | SnapOtter Video tools |
| Green Screen Editor | Remove a green or blue backdrop from a picture or video and put your own picture, video or colour behind the subject: tolerance, soft edge and tint removal with a live matte. Saves PNG, and MP4 or WebM through FFmpeg. | Chroma key in OBS, Shotcut and DaVinci Resolve (simple shots), unscreen-style background replacement for studio shots |
| Audio Toolkit | Convert, trim, join, even out loudness, fade, remove silence and noise, change speed, and draw waveforms. Uses FFmpeg. | SnapOtter Audio tools |
| Ringtone Composer | Compose monophonic ringtones on a keypad like the composer of the phones of the late 1990s, or type RTTTL or composer notation; hear them as square-wave beeps, transpose them, and save WAV, MIDI or RTTTL. | Nokia Composer (phones), RTTTL editors and players |
| Archive Studio | Open ZIP and 7z (also with passwords), RAR, TAR and .tar.gz, .tar.bz2, .tar.xz, .tar.zst, .tar.lz4, ISO, CAB, cpio and .deb; add, rename, move, edit, replace and delete files and folders inside, look at them, open archives inside archives, test, extract, and save as ZIP or 7z (AES-256 passwords), TAR (plain, gzip, bzip2, xz, Zstandard, LZ4), gzip, Zstandard, LZ4, ISO, CAB or RAR (stored). | SnapOtter ZIP tools, 7-Zip (opening and making archives), WinRAR (opening RAR), PeaZip |
| CSV Merge and Split | Merge CSV files by column name, with an optional source column and duplicate removal, or split one by rows or by a column. | SnapOtter CSV tools |
| Media Info | Everything about a video or audio file: container, length, bit rates, every stream’s codec, resolution, frame rate, colour and HDR, audio channels, subtitles, chapters and tags. Uses FFprobe. | MediaInfo |
| Screen and Voice Recorder | Record the screen, a window or a browser tab with your voice, or just the microphone, and save the recording; nothing is uploaded. | Online screen recorders, Voice recorder sites |
| Subtitle Studio | Fix and convert subtitles: SRT, WebVTT, SBV and ASS; shift or re-time for another frame rate, wrap lines, end overlaps, and flag subtitles too fast to read. | Subtitle Edit (basic fixes), Online subtitle converters |
| SWF Inspector | Look inside Flash SWF files like SWFTools: header, stage, frames and every tag (swfdump), embedded pictures, sounds and data as a ZIP (swfextract), and the readable text (swfstrings). | SWFTools |
| Flash Player | Play old Flash SWF games, animations and e-learning with the bundled Ruffle emulator — offline, with networking switched off. | Ruffle Flash player |
| Globe & 360 Studio | Make pictures and videos into 360° frames for spherical displays, globes and 360° players: panels placed and repeated round the globe, world maps, fisheye lenses and cubemaps, previewed on a 3D globe or from inside. Stitch dual-fisheye 360° camera footage, and make 3D from two cameras: side by side, top and bottom, anaglyph, 3D 360° and VR180. | Science On a Sphere content preparation, 360° stitching apps, Stereo 3D video makers |
| Motion Capture | Capture a person’s movement in 3D from one to four webcams or videos, without markers or suits, as FreeMoCap does: MediaPipe finds the body in each picture; several cameras are worked out from a ChArUco board, from the person moving or from a FreeMoCap or Anipose calibration, and give real depth. Fills gaps, smooths, finds the centre of mass and exports BVH, GLB, CSV, NumPy, OpenSim TRC and JSON. | FreeMoCap, Anipose (body), Plask and Rokoko Video (markerless capture) |
| Audiobook & Podcast Studio | Record or have a computer voice read a script, edit the sound by cutting words, clean and level it, check it, and publish audiobooks (Audible, M4B, DAISY, read-along EPUB), podcasts with their feed, and audio guides. Computer voices, transcripts and M4B need the desktop app. | Audacity (recording and editing speech), Descript (editing by text), Hindenburg Narrator, Auphonic (levelling), Spotify for Creators and Buzzsprout (making the feed), Headliner (audiograms), izi.TRAVEL (audio guides, self-hosted) |
| Audio Studio | Records, edits and mixes on many tracks: cut without loss, fades, 22 effects that stay changeable, automation, buses and sends, noise removal, stretching and pitch, a spectrum view, instruments and drums with a piano roll and steps, MIDI files, and export with a loudness target. | Adobe Audition, Audacity, GarageBand (instruments, drums, mixing), Reaper and Ardour (multitrack editing, automation, buses), LMMS (piano roll, step sequencer), iZotope RX (clicks, clipping, noise, tone range) |
| Video Studio | Edits films on many tracks: trim, slip, slide and close gaps, titles, 31 transitions, keyframes, masks, green screen, colour wheels, curves and LUTs, 24 effects, follow a moving spot, steady shaky shots, captions from speech, and MP4, WebM, ProRes or GIF export with a loudness target. | Adobe Premiere Pro (multi-track editing, keyframes, captions), DaVinci Resolve (colour wheels, curves, scopes, LUTs), Final Cut Pro and iMovie, CapCut and Filmora (titles, transitions, effects, captions from speech), Kdenlive and Shotcut, After Effects (keyframes, masks, following a spot) |
| Storyboard Studio | From a script to an animatic. Writes scripts in Fountain with proper pages, draws panels with pens, tones and layers, or places figures and a camera in space; times them with camera moves, voices and music; keeps a shot list; and gives out sheets as PDF, films, slides, a web page for remarks, and time lines for other programs. | Storyboarder (drawing boards, timing them, its own files open here), Boords and StudioBinder (boards with notes, shot lists, sharing for remarks), Toon Boom Storyboard Pro (panels with layers, camera moves, animatics), Final Draft, Highland and Trelby (screenplays with pages, scenes and voices) |
| Font Studio | Draws fonts and changes those that exist. Letters with points and curves, a brush, parts and anchors; accented letters put together by themselves; spacing and distances worked out from the shapes; ligatures, alternates and other rules, for Indian scripts too; checks; and files as TTF, OTF, WOFF2, a kit for websites and UFO. Makes a font from your handwriting on a printed sheet. | FontForge (drawing letters, spacing, distances, OpenType rules, TTF, OTF, WOFF2 and UFO), BirdFont and Glyphs Mini (drawing type with parts and anchors), Calligraphr (a font from handwriting on a printed sheet), Font Squirrel Webfont Generator (web fonts by script with their style sheet) |

## Recipe (CyberChef)

| Tool | What it does | Replaces |
| --- | --- | --- |
| Recipe | Chain CyberChef’s 505 operations to decode, decrypt, decompress, hash, chart and analyse data, with Magic to work out the steps. Loads CyberChef recipes. | CyberChef |

## Math, units and time

| Tool | What it does | Replaces |
| --- | --- | --- |
| Math Evaluator | Calculate with variables, units, matrices and functions, line by line (math.js). | Math evaluator |
| Calcpad Worksheet | Write engineering calculations as plain text and read them as a typeset report: every formula with its values put in and its result, with units, input boxes, conditions, loops, solvers, plots and maps. Save the report as HTML or PDF. | Calcpad, Mathcad worksheets (basic), SMath Studio (basic) |
| Calculus Solver | Derivatives, integrals (indefinite, definite and improper), limits, Taylor series, extrema, tangent lines, differential equations and Riemann sums, each with worked steps, a graph and a check of the answer. | Symbolab calculus, Wolfram Alpha calculus (basic), Derivative calculator, Integral calculator, Limit calculator |
| Scientific Calculator | A full scientific keypad: every trigonometric function and its inverse (versine, haversine, exsecant and the rest too) in degrees, radians or gradians, all twelve hyperbolic functions, bitwise operations on 8- to 64-bit words shown in hex, octal and binary, Boolean logic, memory, powers, roots, logarithms, factorials, combinatorics and a history you can reuse; type or click. | Calculator apps, Online scientific calculators |
| Graphing Calculator | Plot up to six functions of x, pan and zoom, trace values under the pointer and see where each crosses zero; save the graph as PNG. | Desmos (basic plotting), GeoGebra graphing (basic) |
| Matrix Calculator | Define matrices and evaluate expressions: inverse, determinant, products, solving Ax = b, eigenvalues, reduced row echelon form, rank, null space and singular values. | Matrix calculators |
| Statistics | Descriptive statistics, correlation, linear regression, t-tests and one-way ANOVA on CSV columns, with p-values and charts. | Statistics calculators |
| Algebra Solver | Solve polynomial equations of any degree (complex roots included), simplify, expand, differentiate and evaluate expressions, with LaTeX. | Symbolab (basic), Mathway (basic) |
| Percentage Calculator | Percent of, percentage change, increase, decrease and GST in one place. | Percentage calculator |
| ETA Calculator | When will a job finish? Time left and finish time from progress so far. | ETA calculator |
| Benchmark Statistics | Mean, median, spread and relative speed for benchmark runs, as a Markdown table. | Benchmarking workbench, Benchmark builder |
| Stopwatch and Timer | Stopwatch with laps, countdown timer and Pomodoro cycles, with a sound when time is up. | Chronometer |
| Unit Converter | Over 1,250 units in 119 quantities, from length and pressure to viscosity, radiation dose, lab results, Indian land units, yarn counts, paper weights and gold purity. Type “5 bigha (UP) in acres” or pick units; see the value in every unit at once. | Unit converter, Temperature converter, Engineering ToolBox unit converters, convertunits.com |
| Date Calculator | Days, weeks, months and working days between dates, or a date plus or minus days, workdays, months or years. | Date calculator, Days between dates |
| Time Sheet Calculator | Total hours worked from start and end times with breaks, overtime and pay. | Time sheet calculator |
| Coordinates Converter | Convert latitude and longitude between decimal, DMS, UTM, geohash and Plus Codes, and measure distance and bearing. | Coordinates converter |
| Time Zone Planner | See one time in many places and find meeting hours that fall in everyone’s working day, with daylight saving handled. | timeanddate.com meeting planner, World Time Buddy |
| JSXGraph Playground | Interactive geometry, function plots and sliders with JSXGraph — drag points and watch constructions update; save the board as SVG. Bundled, offline. | JSXGraph |
| Dates & Times | For each date, time or year: ISO week number and day of the year, how long ago or ahead, 12-hour ⇄ 24-hour (military) time, and leap years. | Week number, Time ago calculator, Military time converter, Leap year checker |

## Science and maps

| Tool | What it does | Replaces |
| --- | --- | --- |
| Periodic Table | All 118 elements with their properties, electron shells and stable isotopes; colour the table by category, by state of matter at any temperature, or by a property such as electronegativity or density. | Ptable, RSC Periodic Table, PubChem Periodic Table |
| Molar Mass Calculator | Molar mass and percentage composition of a chemical formula, with brackets and hydrates (Ca(OH)2, K4[Fe(CN)6], CuSO4·5H2O); grams to moles. | Omni Molar Mass Calculator, WebQC molar mass |
| Chemistry Solver | Balance equations (redox in acidic or basic solution, half-reactions), stoichiometry with the limiting reagent, empirical formulas, oxidation states, pH, equilibrium ICE tables, kinetics, titration curves, galvanic cells, gas laws and solutions, each with worked steps. | WebQC equation balancer, ChemicalAid, Chemistry problem solvers (basic) |
| Kundli and Panchang | A Vedic birth chart in North or South Indian style with sidereal (Lahiri) positions, nakshatras and padas, divisional charts, Vimshottari dashas and Ashtakoota matching, and the panchang of any day and place; in English or Hindi. | Kundli software (AstroSage, Jagannatha Hora basics), Drik Panchang (daily panchang) |
| Sunrise, Sun and Moon | Sunrise, sunset, solar noon, day length, twilight, golden hour, moonrise, moon phase, equinoxes and solstices for any place and date, with sun path diagrams and a whole year as CSV. | timeanddate.com sun calculator, SunCalc, Omni Sunrise Calculator |
| Star Chart | The night sky over any place at any time: 5,000 stars, constellations, the planets, the Moon and Messier objects, with a clock to run the sky forward and a red night view. | Stellarium (basic sky view), online planispheres, Sky charts |
| Molecule Viewer | Type a SMILES string or open a PDB, XYZ, Molfile, SDF or MOL2 file to see the molecule drawn in 2D and turning in 3D, with its formula, mass and drug-likeness numbers; click atoms to measure bonds and angles. | Jmol, MolView, PubChem 3D viewer |
| Map Viewer (GeoJSON, KML, GPX) | See GeoJSON, TopoJSON, KML, KMZ, GPX, TCX and CSV point files on an offline map, with lengths, areas, track distance, climb, time and height profiles; save as GeoJSON, KML, GPX or CSV. | geojson.io, GPX viewers, KML to GPX converters, mapshaper (viewing) |
| Data Logger | Record what a sensor or instrument sends over a serial or USB port, every reading with its time; watch it live, calibrate channels, add notes, and save as CSV, SQLite or Parquet. | CoolTerm capture, PLX-DAQ, SerialPlot logging, Tera Term log |
| Fluid Flow Sandbox | Stir dye into water, draw walls and run a wind tunnel past a cylinder, plate or slit; watch wakes and vortex shedding as dye, speed or vorticity. | Fluid flow sandbox |

## Simulation labs

| Tool | What it does | Replaces |
| --- | --- | --- |
| Mechanics Lab | Animated mechanics experiments: projectiles with air drag on Earth, the Moon, Mars or Jupiter; the pendulum at any swing (exact period); a driven spring–mass–damper with its resonance curve; collisions on an air track from elastic to sticking; planetary orbits with Kepler’s equal areas; a block on a slope with friction and its forces; levers and pulleys; and adding forces nose to tail. Each with read-outs and plots. | PhET (projectile motion, pendulum lab, masses and springs, collision lab, gravity and orbits, forces and motion), mechsimulator.com (physics) |
| Waves, Heat and Fields Lab | Hear and see beats between two tones, standing waves on a string or in open and closed pipes, and the Doppler effect up to a sonic boom; watch a gas of particles push on its walls, with temperature, the speed distribution against Maxwell–Boltzmann and Boyle’s law; place charges to draw field lines and equipotentials; turn a generator with slip rings or a commutator; and float or sink blocks, or follow Bernoulli through a Venturi. | PhET (wave interference, sound waves, gas properties, charges and fields, Faraday’s law, buoyancy, fluid pressure and flow) |
| Optics Bench | Ray diagrams for converging and diverging lenses, concave and convex mirrors and a pair of lenses, with the image’s place, size and nature; refraction and reflection at a boundary with Fresnel’s equations, the critical angle and Brewster’s angle; a prism splitting white light with its least deviation; single and double slits and diffraction gratings; and polarisers following Malus’s law. | PhET (geometric optics, bending light, wave interference), Optics bench simulators |
| Geometry Lab | Drag points to explore a triangle’s centroid, circumcentre, incentre and orthocentre with Euler’s line and the nine-point circle; regular and freehand polygons with their angle sums and areas; the circle theorems; translations, rotations, reflections, enlargements and shears with their matrices; conic sections from a focus and directrix; and the unit circle with exact values of sin, cos and tan. | GeoGebra (geometry basics), PhET (trig tour) |
| Genetics Lab | Punnett squares for one, two or three genes, with incomplete dominance, codominance, ABO blood groups and X-linked inheritance, and their genotype and phenotype ratios; populations evolving by selection, mutation and genetic drift, with a Hardy–Weinberg test; DNA transcribed and translated into protein, with substitutions, insertions and deletions named as silent, missense, nonsense or frameshift; and chi-square tests of breeding results. | Punnett square calculators, PhET (natural selection, gene expression) |
| Biology Lab | Population growth (exponential, logistic and harvested, with the maximum sustainable yield); predator and prey cycles (Lotka–Volterra) with their phase loops; epidemics as SIR or SEIR models with vaccination and herd immunity; enzyme kinetics with competitive, non-competitive and uncompetitive inhibitors and Lineweaver–Burk fits to your data; a Hodgkin–Huxley neuron firing action potentials; and diffusion and osmosis across a membrane. | Ecology and epidemiology simulators, Enzyme kinetics calculators, PhET (neuron, diffusion) |
| Mechanism Simulator | Draw a planar linkage from ground pivots, pin joints, bars, cranks and sliders, or start from a classic (four-bar, slider-crank, quick return, Scotch yoke, Hoekens, Peaucellier–Lipkin, Watt, Jansen’s Strandbeest leg), and run it. Trace coupler curves; plot the position, velocity and acceleration of any joint; see the degrees of freedom, Grashof type and transmission angle of a four-bar, the stroke and quick-return time ratio, and where a linkage locks. Save designs, the motion as CSV and the drawing as SVG. | mechsim.app (linkages), mechsimulator.com (mechanisms), Linkage (David Rector) |

## Computation and quality

| Tool | What it does | Replaces |
| --- | --- | --- |
| Numerical Methods Lab | Compare methods side by side: bisection, Newton and secant root finding; trapezoid, Simpson, Gauss and Romberg integration; finite differences; interpolation; and Euler, Heun and RK4 for ODEs. | Numerical methods laboratory |
| Equation System Solver | Type equations as you would write them; linear systems get the exact solution (or the free variables, or a least-squares compromise) and nonlinear ones are solved by Newton's method from many starts. | Equation system solver |
| Optimisation Workbench | Linear and integer programmes by the simplex method and branch and bound, or nonlinear problems with constraints, written as plain maximize / subject to text, with the feasible region drawn for two unknowns. | Optimisation workbench |
| Monte Carlo Simulation | Describe uncertain inputs with distributions (normal, uniform, triangular, PERT…) and a formula; get the output distribution, percentiles, the chance of missing limits and which inputs matter most. | Monte Carlo simulation |
| Design of Experiments | Build full and fractional factorials, Plackett–Burman, Box–Behnken, central composite, Latin hypercube and Taguchi designs in real units, then estimate effects from your results. | Experimental design tool |
| Statistical Process Control | Control charts (X̄-R, X̄-S, I-MR, p, np, c, u) with Western Electric rule checks, and process capability Cp, Cpk, Pp and Ppk. | Statistical process control |
| Fault Tree Analysis | Write AND, OR and voting gates over basic events; get the exact top-event probability, minimal cut sets, single points of failure, importance measures and a drawing. | Fault tree editor |
| Weibull Analysis | Fit failure times (with suspended units) to a Weibull distribution by maximum likelihood or rank regression: shape, scale, B-lives, MTTF, reliability and a probability plot. | Weibull analysis |
| Signal Processing Workbench | Generate or paste a signal, then take its spectrum, filter it (FIR or IIR), convolve or correlate it with another, find its envelope or resample it. | Signal processing workbench |
| Heat Transfer Simulator | Layered walls (U-value and temperature profile), lumped cooling of small bodies, straight fins, and transient 2-D conduction in a plate by finite differences. | Heat transfer simulator |
| Electromagnetic Field Visualiser | Place point charges and current-carrying wires to draw field lines over the potential or field strength, with exact values at a probe point. | Electromagnetic field visualiser |
| Dimensional Analysis | Give each variable a unit or quantity to find its dimensions, the Buckingham π groups, and whether an equation is dimensionally consistent. | Dimensional analysis checker |
| Curve Fitting Workbench | Fit lines, polynomials, exponentials, power laws, logistic, Gaussian, sine and saturation curves, or your own formula, with parameter errors, R², AICc model comparison and residuals. | Curve fitting workbench |
| Measurement Uncertainty | GUM uncertainty budget for a measurement model: sensitivity coefficients, contributions, effective degrees of freedom and expanded uncertainty, checked by Monte Carlo. | Engineering uncertainty calculator |
| FMEA Worksheet | Failure mode and effects analysis: effects, causes and controls rated for severity, occurrence and detection, with RPN, priorities, before-and-after ratings, a Pareto chart and CSV. | Failure mode analysis (FMEA) |

## Electronics and circuits

| Tool | What it does | Replaces |
| --- | --- | --- |
| Circuit Simulator | Draw circuits and run them: resistors to op-amps, the 555, transformers, controlled sources, logic, sensors, displays, relays and motors, with meters and an oscilloscope; DC operating point, DC sweep, transient and AC analysis with Bode plots, parameter steps and spectra; Arduino Uno, Nano and Mega, ATtiny85, Raspberry Pi Pico and ESP32 boards run real firmware (the ESP32 in the desktop app); SPICE export. | Falstad Circuit Simulator, Logisim (basic logic), Tinkercad Circuits, Wokwi (Uno, Mega, ATtiny85, Pico and ESP32), SimulIDE, PICSimLab (ESP32), CircuitLab (DC, transient and AC analysis) |
| PLC Ladder Logic Simulator | Write ladder rungs as conditions and actions and watch them run as a ladder diagram whose wires light up: switches and push buttons for inputs, lamps for outputs, set and reset coils, on-delay, off-delay and pulse timers, counters and edge contacts, with examples (seal-in starter, interlocks, traffic lights, counting, blinker, tank filling) and structured text out. | PLC simulators (basic ladder logic), mechsimulator.com (PLC ladder) |
| Karnaugh Map Solver | Minimise a logic function of 2 to 6 variables: click the map, or type minterms with don’t cares or an expression. Gives the smallest sum of products and product of sums with the groups drawn on the map, the prime implicants, a truth table, and C or Verilog. | Karnaugh map solvers, Logic Friday (minimisation) |
| Logic Analyser | See digital signals as waveforms and read what they say: I²C, SPI and serial decoders, cursors, frequency and duty. Open VCD files, sigrok sessions and tables, or capture from a SUMP logic analyser on a serial port; a sketch makes an Arduino Uno into one. | PulseView (viewing and decoding I²C, SPI, UART), Saleae Logic (viewing exports), GTKWave (digital signals), OLS client (SUMP) |
| Instrument Panel | Build a panel of dials, bars, read-outs, lamps and trends for the values a board prints on its serial port, with buttons, switches and sliders that send it commands. Panels are saved as files; a pretend device lets you try one without a board. | Serial Studio (dashboards), Blynk-style panels over serial, LabVIEW front panels (simple cases), Processing sketches for sensor read-outs |
| Filter Designer | Design Butterworth, Chebyshev and Bessel low-pass, high-pass, band-pass and band-stop filters as op-amp stages with part values and schematics, LC ladders, or digital IIR and FIR filters with C and Python code; gain, phase and step plots. | Analog Devices Filter Wizard, TI Filter Design Tool, Okawa filter calculators, scipy.signal.butter |
| Serial Plotter | Plot the numbers an Arduino, ESP32 or other board prints on a serial port, live, in the Arduino Serial Plotter format with named values; pause, zoom the window and save as CSV. | Arduino Serial Plotter, SerialPlot, BetterSerialPlotter |
| Smith Chart | Plot a load on a Smith chart with its reflection, VSWR, return loss and mismatch loss; see it move along a line; and get every two-element L matching network with part values. | Smith V4, online Smith chart tools, L-network calculators |
| Gerber and Drill Viewer | View the Gerber (RS-274X) and Excellon drill files of a circuit board, one by one or from the ZIP sent to the board house: layers in colour, board size and drill counts. | Gerber and Excellon viewer |
| PCB Stack-up and Impedance | Plan a 2- to 8-layer board stack-up and estimate microstrip, stripline and differential impedance, the trace width for a target and the propagation delay. | PCB stack-up designer |
| Pinout Reference | Pin diagrams of common chips, transistors, regulators, modules and boards (555, op-amps, 74HC595, ATmega328P, ATtiny85, Raspberry Pi, Pico, ESP32, Arduino Uno) with pins found by name. | Electronic component pinout |
| Timing Diagram (WaveJSON) | Draw digital timing diagrams from WaveDrom’s WaveJSON: clocks, levels, buses with values, gaps and arrows between events, saved as SVG. | Digital timing diagram editor |
| Register Map Editor | Describe a peripheral’s registers and bit fields in YAML (or open a CMSIS-SVD file): bit-field diagrams, overlap checks and a C header with offsets and masks. | Register map editor |
| Interrupt Priority Visualiser | Simulate nested interrupts with Cortex-M style preemption and sub-priorities: who interrupts whom, worst waiting times and a timeline. | Interrupt priority visualiser |
| PWM Designer | Prescaler, top and compare values for a PWM frequency and duty on AVR, STM32 and other timers, resolution, dead time, RC-filter ripple and channel waveforms. | PWM signal designer |
| Power Supply Designer | First-cut buck, boost, inverting and linear regulator designs: duty cycle, inductor, capacitors, peak currents, losses and efficiency. | Power supply designer |
| Battery Pack Designer | Series-parallel layout for a pack from its cells: voltage window, capacity, energy, current limits, sag, heat, mass and BMS settings. | Battery pack designer |
| Heat Sink Calculator | Junction temperature and the heat sink a part needs: thermal resistance budget, package and mounting, and an estimate for a finned sink in still or moving air. | Heat sink calculator |
| Motor Selection | Torque, speed, reflected inertia and power for a screw, belt, rotary or conveyor load, with advice on stepper, servo, BLDC or induction motors. | Motor selection assistant |
| Stepper Motion Profile | Trapezoidal and jerk-limited S-curve moves: phase times, top speed, step rates for the microstepping and drive, plots and a CSV of the profile. | Stepper motion profile generator |
| USB Descriptor Inspector | Decode saved USB device, configuration, interface, endpoint, HID and CDC descriptors from hex, with consistency checks. | USB descriptor file inspector |
| Firmware File Inspector | Look inside Intel HEX, UF2, ELF and raw firmware: memory map, CRC-32, start address, UF2 family, ELF sections, flash and RAM use and the largest symbols; turn HEX or UF2 into .bin. | Firmware file inspector |
| Wiring Harness Designer | Describe connectors, cables and connections in WireViz-style YAML and get a wiring diagram with wire colours and a bill of materials. | Wiring harness designer |
| EEPROM Image Editor | Edit EEPROM and flash images byte by byte, sized for 24Cxx parts and AVR EEPROM: read values as integers, floats or text, fill and search, compute sums and CRCs, and save binary, Intel HEX, S-record or a C array. | EEPROM image editor |
| Breadboard Designer | Place resistors, LEDs, capacitors, transistors, pots, buttons and DIP chips on a full-size breadboard, wire them up, and see the nets — with checks for shorted rails, shorted parts, reversed parts and LEDs without a resistor. | Breadboard wiring designer |
| Datasheet Library | Keep component datasheets on this computer with part numbers, makers, categories and tags, search the text of every page, and read them here. | Datasheet library |
| Virtual Instrument Lab | Build instruments the way LabVIEW does: a front panel of knobs, sliders, switches, gauges, LEDs and charts, and a block diagram of nodes wired by data flow that runs as a timed loop. Signal generators, FFT spectrum, statistics, filters, PID, simulated tanks and rooms, serial ports (Arduino, ESP32), the microphone as a sound-card oscilloscope, CSV logging and alarms. Diagrams save as files. | LabVIEW-style virtual instruments |
| Breadboard Router | Lay out circuits on a breadboard, from above or in 3D, and watch them run: 74HC, 74LS and 4000 logic, 555s, LEDs, displays, switches and Arduino boards running real firmware. Wiring checks, jumpers cut to length and a printable build sheet. | BBRouter |

## Robotics and control

| Tool | What it does | Replaces |
| --- | --- | --- |
| Robot Arm Kinematics | Forward and inverse kinematics of serial arms from a DH table (two- and three-link, SCARA and six-axis examples): every inverse solution found, the reachable workspace and the arm drawn. | Forward and inverse kinematics |
| Robot Trajectory Planner | Smooth joint or axis trajectories through timed waypoints (quintic, cubic or straight), with speed and acceleration checks and a CSV at the controller’s rate. | Robot trajectory planner |
| PID Tuner and Simulator | Tune a PID loop on a first-order-plus-dead-time, second-order or integrating process with SIMC, IMC, Ziegler–Nichols or Cohen–Coon, and see the step response, overshoot and settling. | PID controller tuner / simulator |
| Control System Designer | Bode, Nyquist and root-locus plots of an open-loop transfer function, gain and phase margins, closed-loop poles and the step response. | Control system designer |
| State-space Model Editor | A, B, C, D matrices: eigenvalues, stability, controllability and observability, the transfer function, a step response and pole placement by state feedback. | State-space model editor |
| Petri Net Simulator | Places, tokens and transitions in plain text: fire sequences, find deadlocks and bounds by exploring every reachable marking, and see the net. | Petri net simulator |
| Conveyor Line Simulator | Simulate conveyors feeding stations with random arrivals and processing times: throughput, time through the line, busy and blocked time, refused items and queues. | Conveyor system simulator |
| Sensor Fusion Playground | Compare a complementary filter and a Kalman filter fusing an accelerometer and a gyroscope on simulated or your own data: errors, drift and the bias found. | Sensor fusion playground |
| State Machine Designer | Write states and transitions with events, guards and actions; see the diagram, simulate a sequence of events, find unreachable or stuck states, and export C/Arduino, XState or Mermaid. | State machine designer |
| Sequential Function Chart | IEC 61131-3 SFC with steps, N/S/R/P/L/D actions, parallel branches and transition conditions: simulate against timed inputs, see the chart and generate Structured Text. | Sequential function chart editor |
| Digital Twin Dashboard | Wire simulated sensors or recorded CSV data through formulas, smoothing and alarms into live gauges, trends, readouts and lamps — a node-graph dashboard for trying out monitoring designs. | Digital twin dashboard builder, React Flow |
| Servo Choreography | Keyframe several servos on one timeline with linear, smooth or stepped moves, preview the motion, and export an Arduino sketch for the Servo library or a PCA9685 board. | Servo choreography editor |
| URDF Editor | Build a robot description from links and joints with forms, check that it is a proper tree, move every joint in a 3D preview, and open or save URDF XML for ROS. | URDF editor |

## Calculator library

| Tool | What it does | Replaces |
| --- | --- | --- |
| Finance Calculators | Loan EMI, SIP, compound interest, recurring deposits, CAGR, ROI, GST, margins, break-even, inflation and more. | Omni Calculator Finance |
| Health Calculators | BMI, BMR and daily calories, body fat, ideal weight, heart-rate zones, water and protein intake. | Omni Calculator Health |
| Sports Calculators | Running pace and race prediction, one-rep max, VO₂ max, cycling, swimming, hiking and cricket run rates. | Omni Calculator Sports |
| Physics Calculators | Motion, forces, energy, momentum, pressure, Ohm’s law, projectiles, waves, gravity and heat. | Omni Calculator Physics |
| Chemistry Calculators | Molarity, dilution, gas laws, pH and buffers, yield, half-life, ppm and reaction rates. | Omni Calculator Chemistry |
| Math Calculators | Triangles, circles and solids, quadratic equations, proportions, logarithms, slopes and polygons. | Omni Calculator Math |
| Statistics Calculators | Z-scores, confidence intervals, sample size, margin of error, combinations and probabilities. | Omni Calculator Statistics |
| Construction Calculators | Concrete, bricks, tiles, paint, flooring cost, roof pitch, gravel, timber, tanks and stairs. | Omni Calculator Construction |
| Civil Engineering Calculators | IS 456 beam steel and column capacity, footing size, bearing capacity, earth pressure, Manning and Hazen–Williams flow, road curves, earthwork, concrete mixes, plaster and water demand. | Engineering calculator expansion |
| Conversion Calculators | Fuel economy, pace and speed, temperature, cups to grams, screen size and shoe sizes. | Omni Calculator Conversion |
| Everyday Life Calculators | Appliance electricity cost, trip fuel cost, unit prices, marks and CGPA, gas cylinders and battery life. | Omni Calculator Everyday Life |
| Food Calculators | Recipe scaling, calories from macros, pizza value, coffee and rice ratios, baking pans and brines. | Omni Calculator Food |
| Biology Calculators | Growth and generation time, Hardy–Weinberg, DNA concentration, Beer–Lambert, centrifuge g-force and more. | Omni Calculator Biology |
| Ecology and Weather Calculators | Car and electricity CO₂, rainwater harvesting, solar output, dew point, heat index and wind chill. | Omni Calculator Ecology and Weather |
| Electronics Calculators | Ohm’s law, voltage dividers, LED resistors, RC and LC circuits, reactance, 555 timers, op-amp gain and battery life. | Omni Calculator Electronics |
| Engineering Calculators | Stress and strain, torque and power, gears and pulleys, springs, beam formulas, hydraulic cylinders, pipe flow, thermal expansion and bolt torque. | Omni Calculator Engineering |
| Heat and Combustion Calculators | Insulated pipe heat loss and insulation thickness, pipe expansion loops, heat exchanger LMTD, combustion air, flue gas loss, fuel use, hot air balloon lift and buoyancy. | Engineering ToolBox heat loss and combustion calculators |
| Sound and Acoustics Calculators | Add decibels, sound level at a distance, sound power to pressure, reverberation time (Sabine, Eyring), wavelength, A and C weighting, noise dose and the mass law. | Engineering ToolBox acoustics calculators |
| Other Calculators | Download time, video size, print size, aspect ratio, typing and reading speed, storage and inverter backup. | Omni Calculator Other |

## Projection and AV

| Tool | What it does | Replaces |
| --- | --- | --- |
| Projector Calculator | Throw distance, image size, lens shift and mounting height, screen brightness in foot-lamberts and nits, and seating distance, with a side-view drawing. | ProjectorCentral projection calculator |
| Screen Size Calculator | Width, height and diagonal for any aspect ratio, and equivalent sizes in other shapes at the same height, width or area. | ProjectorCentral screen size calculator |
| Projector Edge Blending | Plan a grid of overlapping projectors: total resolution, canvas size, overlap in pixels, spacing, throw and brightness. |  |
| Timecode Calculator | Add and subtract SMPTE timecodes and convert between timecode, frames and real time at 23.976 to 60 fps, drop-frame included. | Timecode calculators |

## Optics, light and sound

| Tool | What it does | Replaces |
| --- | --- | --- |
| Laser Beam Propagation | Gaussian beam size along the path: Rayleigh range, divergence, beam parameter product, intensity, and the focused spot and depth of focus after a lens. | Laser beam propagation simulator |
| Lens Assembly Designer | Paraxial design of multi-element lenses from their surfaces: focal lengths, principal planes, f-number, imaging, and a ray drawing. | Lens assembly designer, Optical bench designer |
| Interferometer Simulator | Fringe patterns of Michelson, Mach–Zehnder and Fabry–Pérot interferometers, with order, fringe spacing, free spectral range and finesse. | Interferometer simulator |
| Camera Lens Calculator | Angle of view, scene size, crop factor and equivalent focal length for a sensor and lens, the focal length for a scene, and detail per pixel. | Camera lens calculator |
| Depth of Field | Near and far limits of sharp focus, hyperfocal distance and diffraction blur for a sensor, focal length, aperture and distance. | Depth-of-field visualiser |
| IES and LDT Photometric Viewer | Open IES LM-63 and EULUMDAT files: polar intensity curves, peak intensity, flux from the distribution, beam and field angles. | IES/LDT photometric viewer |
| Illumination Layout | Grid of luminaires in a room: illuminance map on the work plane, average, uniformity, spacing ratio, and the lumen method count. | Illumination layout calculator |
| LED Colour Mixing | Mix RGB, RGBW and tunable-white LED channels: resulting chromaticity, CCT and Duv on a CIE diagram, and levels for a white on the black-body line. | LED optical mixing simulator |
| Spectral Colour Analyser | From a light source’s spectrum: CIE xy and uv, correlated colour temperature, Duv, peak and dominant wavelength. | Spectral colour analyser |
| Loudspeaker Enclosure Designer | Sealed and vented boxes from a driver’s Thiele–Small parameters: volume, tuning, port length and air speed, −3 dB point and response. | Loudspeaker enclosure designer |
| Speaker Crossover Designer | Passive two-way crossovers from 1st to 4th order (Butterworth, Linkwitz–Riley): component values, L-pad and the filter responses. | Speaker crossover designer |
| Room Acoustics | Reverberation time by band (Sabine and Eyring) from the room’s surfaces, the Schroeder frequency and every room mode, with clashing axial modes flagged. | Room acoustics simulator |
| Acoustic Treatment | How much absorption a room needs for its use, the area of panels to add, and the reverberation time before and after by band. | Acoustic treatment calculator |
| Audio DSP Filter Designer | Biquad IIR (low-, high-, band-pass, notch, peaking and shelving EQ) and windowed-sinc FIR filters: coefficients, C code and the frequency response. | Audio DSP filter designer |
| Microphone Array Simulator | Polar patterns of single microphones and of line and circular delay-and-sum arrays steered to a direction, with directivity and grating-lobe warnings. | Microphone array simulator |

## Electrical and power

| Tool | What it does | Replaces |
| --- | --- | --- |
| Wire Gauge Chart | AWG, SWG and metric (IEC 60228) wire sizes side by side: diameter, area in mm² and kcmil, resistance at any temperature and mass for copper, aluminium and steel; find the closest size in each system. | Engineering ToolBox AWG and SWG tables, Wire gauge converters |
| Power Converter (kW, kVA, Amps, hp) | Convert between kW, kVA, kVAR, line current and motor horsepower for single-phase, three-phase and DC supplies. | kVA to Amps Calculator, kW to kVA Calculator, 3-Phase Power Calculator |
| Power Factor Correction | Capacitor kVAR to raise the power factor, the next standard bank size, capacitance per phase and the current and losses saved. |  |
| Cable Size and Voltage Drop | Cable size for current and voltage drop to IEC 60364 (mm²) or NEC (AWG), with temperature and grouping factors. | Cable Size Calculator |
| Circuit Breaker Size | Breaker rating and trip curve for general, continuous, motor, EV and transformer loads, checked against the cable rating. | Circuit Breaker Size Calculator |
| Transformer Size | Transformer kVA for a load, primary and secondary current, turns ratio and secondary fault level, with IEC and US standard ratings. | Transformer Size Calculator, Transformer Calculator |
| Motor Current and Torque | Full-load current, input power, torque, slip and starting current of an induction motor, with NEC table values. | Motor FLA Calculator |
| Conduit Fill | Percentage fill of a conduit and the smallest size that fits, using NEC Chapter 9 areas or any cable diameters in mm. |  |
| Earthing Conductor Size | Protective earth conductor size by the IEC 60364-5-54 adiabatic equation or table, or the NEC 250.122 grounding conductor. |  |
| Generator Sizing | Diesel generator kVA for a load list with motor starting, altitude and temperature derating, and fuel use per hour. |  |
| Load and Energy Cost | Connected load, maximum demand, load factor, monthly units, bill and CO₂ from a list of appliances. | Factory Load Calculator, Load Factor Calculator |
| RTD (Pt100) Calculator | Convert Pt100, Pt500 and Pt1000 resistance and temperature (IEC 60751), with tolerance classes and lead-wire error. |  |
| PLC Analog Scaling | Scale 4–20 mA, 0–10 V or raw counts to engineering units and back, with square-root extraction for DP flow. |  |
| Encoder Calculator | Encoder pulse frequency, resolution and counts per mm for wheels and lead screws, with x1, x2 and x4 decoding. |  |
| Ohm's Law Calculator | Enter any two of voltage, current, resistance and power to get the other two. |  |
| EV Charging Calculator | Charging time and cost for a vehicle battery, and the supply needed for a group of AC or DC chargers. |  |
| Data Centre Power | IT load, UPS modules with redundancy, cooling and facility power from rack density and PUE, with yearly energy cost. |  |
| Resistor and Capacitor Codes | Resistor colour bands both ways, SMD resistor codes (including EIA-96), capacitor markings and the nearest E-series values. | Encoder configuration calculator, Digi-Key and Mouser code calculators |
| Serial Monitor | Talk to Arduino, ESP32, GPS and other devices on a serial (COM) port as text or hex, with timestamps, DTR and RTS. | Arduino Serial Monitor, online Web Serial terminals |

## Batteries, UPS and solar

| Tool | What it does | Replaces |
| --- | --- | --- |
| UPS Sizing and Runtime | UPS kVA for a load, battery backup time for a battery bank, or the battery capacity for the backup you need. | UPS Runtime Calculator, UPS Capacity Calculator |
| Battery Calculator | Bank voltage and energy, runtime for a load (Peukert for lead-acid), and charging time for lead-acid and lithium batteries. |  |
| Solar System Sizing | Panel count, array kW, string length within the inverter voltage and battery bank for grid-tied, hybrid and off-grid systems. |  |

## Mechanical and fluids

| Tool | What it does | Replaces |
| --- | --- | --- |
| Pneumatic and Hydraulic Circuits | Build pneumatic and hydraulic circuits with ISO 1219 symbols — supplies, exhausts and tanks, 3/2, 5/2, 4/2 and 4/3 valves with push-button, lever, solenoid, pilot and roller operation, single- and double-acting cylinders, flow controls, check, shuttle and two-pressure valves, gauges — and run them: lines fill, valves switch and cylinders move. Examples include memory valves, two-hand safety and automatic reciprocation. | FluidSIM (basic circuits), mechsimulator.com (pneumatic and hydraulic circuits) |
| Cams, Geneva Drive and Gear Trains | Design a cam from a motion program (uniform velocity, simple harmonic, parabolic, cycloidal, polynomial) for a knife-edge, roller or flat-faced follower: lift, velocity, acceleration and jerk, pressure angle, undercut check, and the profile as DXF, SVG or CSV. Animate a Geneva drive with its speed and acceleration, and work out compound and planetary gear trains with a moving picture. | Cam design software (basic), mechsimulator.com (cams, Geneva, gear trains) |
| Engine and Power Cycles | Otto, Diesel, dual, Brayton (with real compressor and turbine and a regenerator), Carnot, Stirling and Rankine steam cycles: every state, the heat and work of each process, efficiency against Carnot, mean effective pressure and power, on P–v and T–s diagrams that animate. | Thermodynamic cycle simulators, mechsimulator.com (engine cycles) |
| Steam Tables | Water and steam properties from IAPWS-IF97: any state from pressure with temperature, enthalpy, entropy or dryness fraction; saturation tables; tables along one pressure. Density, enthalpy, entropy, heat capacity, speed of sound, viscosity, conductivity. | Engineering ToolBox steam tables, Spirax Sarco steam tables, Saturated steam table |
| Beam Calculator | Reactions, shear force, bending moment, deflection and bending stress for simply supported, cantilever, fixed, propped and continuous beams under point, uniform and varying loads and moments, with diagrams. | Engineering ToolBox beam calculator, SkyCiv beam calculator, ClearCalcs beam |
| Section Properties | Area, centroid, second moments, elastic and plastic moduli, radii of gyration, principal axes, torsion constant and mass per metre for I-beams, channels, angles, tees, boxes, tubes, bars and rectangles. | Engineering ToolBox area moment of inertia, Section property calculators |
| Pump Sizing | Total dynamic head, motor power, running cost and NPSH available for a water pumping system. |  |
| Pipe Flow and Pressure Drop | Velocity, Reynolds number, friction factor and pressure drop in a pipe by Darcy–Weisbach. |  |
| Valve Cv and Kv | Size a control valve: Kv and Cv from flow and pressure drop, or flow from a valve rating, for liquids and gases. |  |
| Hydraulic Cylinder | Push and pull force, speeds, oil per stroke and pump power of a hydraulic cylinder. |  |
| Bearing Life (L10) | ISO 281 basic and modified rating life of a rolling bearing from its load rating, loads and speed. |  |
| Pneumatic Cylinder | Cylinder force, the ISO 15552 bore for a load, and free-air consumption per cycle and per minute. |  |
| Air Compressor and Receiver | Compressor capacity and power for a list of air users, yearly energy cost and air receiver volume. |  |
| Compressed Air Leak Cost | Air lost through leaks of a given hole size, the compressor power wasted, and yearly cost and CO₂. |  |
| Compressed Air Pipe Size | Smallest pipe for an airflow and allowed pressure drop, with the drop and velocity in standard pipe sizes. |  |
| Dew Point Calculator | Dew point from temperature and humidity, and pressure dew point to atmospheric dew point, with ISO 8573-1 water classes. |  |
| Speeds, Feeds and Machining Time | Spindle speed, feed rate, metal removal rate, cutting power and machining time for milling, drilling and turning. |  |
| Tap Drill Size | Tap drill for metric, UNC, UNF and pipe threads, the percentage of thread, and sizes for cutting and forming taps. |  |
| Tool Life (Taylor) | Tool life against cutting speed by Taylor's equation, from one or two tests, with minimum-cost and maximum-output speeds. |  |
| Sheet Metal Bending | Bend allowance, bend deduction, K-factor, flat blank length, press-brake force and V-die width. |  |
| GD&T Feature Control Frame | Build a geometric tolerance frame (ISO 1101 / ASME Y14.5) with its symbol, zone, modifiers and datums, check it for common mistakes, read what it means, and save it as SVG. | GD&T designer |
| Tolerance Stack-up | Add up a chain of toleranced dimensions by worst case, RSS and Monte Carlo, with the share each dimension contributes, the chance of falling outside the limits and Cpk. | Tolerance stack-up analyser |
| Finger-joint Box Maker | Design a laser-cut box with finger joints (inside or outside size, material thickness, kerf, with or without a lid) and save the cutting SVG. | Parametric enclosure designer |
| Sheet Metal Flat Pattern | Unfold a bent sheet-metal profile: bend allowances and deductions from the K-factor, the flat length, bend-line positions and a drawing of the flat blank. | Sheet-metal unfolding |
| 2D Plate Stress (FEA) | A plane-stress finite element model of a plate, with an optional hole, fixed edges and loads: displacements, von Mises stress map and a beam-theory comparison. | 2D finite element analyser |
| Truss and Frame Analyser | Analyse 2D trusses and frames by the stiffness method: nodes, members, supports, point and distributed loads give reactions, member forces, moments and the deflected shape. | Truss and frame analyser |
| Panel Cut List Optimiser | Lay out parts on stock sheets for a panel saw (straight-through cuts) or a CNC router, allowing for kerf, trim and grain, with the cutting list and the waste. | Panel cut-list optimiser |
| Four-bar Linkage Synthesis | Design a four-bar linkage that generates a function y = f(x) through three Chebyshev precision points (Freudenstein’s equation), with Grashof, error and transmission-angle checks. | Four-bar linkage synthesiser |
| Kinematic Chain (DH) Designer | Describe a serial chain with Denavit-Hartenberg parameters and see every joint frame, the tool pose, manipulability and top and side views. | Kinematic chain designer |
| Spring Designer | Compression, extension and torsion springs: rate, stresses with the Wahl factor against the wire’s strength, solid length, buckling, surge frequency and a drawing. | Spring visual designer |
| ISO Fits and Tolerances | Hole and shaft limits for ISO 286 fits (H7/g6, H7/p6, …): deviations, limits of size, clearance or interference, and a zone diagram. | ISO fits and tolerances explorer |
| Bearing Selection | The dynamic and static load ratings a bearing needs for the loads, speed, life, reliability and conditions, and the life of a catalogue candidate (ISO 281). | Bearing selection assistant |
| Thread Profile Designer | Basic dimensions of ISO metric, Unified and trapezoidal threads: pitch, minor and pitch diameters, stress area, tap drill and proof load, with a profile drawing. | Thread and fastener designer |
| Rotor Balancing | Two-plane (dynamic) and single-plane balancing of rotating masses: correction masses and angles, and the unbalance force at speed. | Mechanism balancing calculator |
| Vibration Spectrum Analyser | FFT of a vibration recording: spectrum, peaks with orders of running speed, RMS, crest factor, kurtosis and the ISO 10816 zone. | Vibration spectrum analyser |
| Drawing Checker (DXF) | Check an ASCII DXF drawing for missing units, scale mismatches, undefined or empty layers, zero-length and duplicate lines, open profiles, overridden dimensions and stray text heights. | Engineering drawing checker |
| Sketch & Extrude CAD | Sketch rectangles, circles, slots and polygons, extrude them or cut them away, see the solid in 3D, and export STL for printing or an OpenSCAD script. | SketchForge 3D |
| STL Slicer | Slice an STL into layers with perimeters and line infill and write G-code for an FDM printer, with a layer preview, filament use and print time. | Kiri:Moto |
| Maker.js Playground | Script 2D drawings for laser cutters, CNC routers and plotters with Maker.js models, and save SVG or DXF in millimetres. Bundled, offline. | Maker.js |
| JSCAD Playground | Script-based parametric CAD with JSCAD: primitives, booleans, extrusions and transforms in JavaScript, a 3D preview, and STL export. Bundled, offline. | JSCAD, CascadeStudio |
| NURBS Studio | A 3D modeller in the manner of Rhino and Grasshopper: type or pick commands (Line, Curve, Loft, Sweep, Box, Trim, Split, Join, Cap, BooleanUnion, FilletEdge, SubDBox…) in four viewports with object snaps, layers and rendered display, or build the model from a graph of components with sliders and data trees, then bake it. Opens in a window of its own. Opens and saves Rhino .3dm, STEP and IGES; exports OBJ, STL, DXF and a Make2D drawing. | Rhinoceros 3D (core modelling), Grasshopper (visual programming), Plasticity and Shapr3D (basic solids) |

## HVAC and building

| Tool | What it does | Replaces |
| --- | --- | --- |
| Cooling Load (AC Tonnage) | Screening cooling load of a room from area, exposure, people, lights, equipment and outdoor air, with the AC size in tons. |  |
| Air Changes per Hour | Airflow from air changes per hour or the reverse, typical rates by space, and the time to clear airborne particles. |  |
| Duct Sizing | Round and rectangular duct sizes by friction rate or velocity, with pressure drop and standard sizes. |  |
| Fan and Pump Affinity Laws | New flow, pressure and power when speed, impeller diameter or air density changes, with energy saved by slowing down. |  |
| Chiller Capacity and Flow | Chiller tonnage from chilled-water flow and temperatures or the reverse, kW per TR, COP and condenser water flow. |  |
| Psychrometric Calculator | Moist-air properties from dry bulb and one more value: humidity, wet bulb, dew point, enthalpy, and the mix of two air streams. |  |
| Superheat, Subcooling and P–T Chart | Superheat and subcooling from gauge readings, and pressure–temperature charts for R-32, R-410A, R-22, R-290 and other refrigerants. |  |
| AC Efficiency Savings (ISEER, SEER) | Yearly energy, cost and CO₂ of two air conditioners by ISEER, SEER or EER, with the payback of the efficient one. |  |

## Reference and extras

| Tool | What it does | Replaces |
| --- | --- | --- |
| Device Information | Screen, pixel ratio, window size, languages, time zone, CPU and display preferences of this computer. | Device information |
| Keycode Info | Press a key to see its key, code, keyCode, location and modifiers, with a ready event handler. | Keycode info |
| HTML Editor (WYSIWYG) | Write formatted text and copy it as clean HTML or Markdown. | HTML WYSIWYG editor |
| Plugins | Add your own text tools as single JavaScript files (WebAssembly inside works too). They run sandboxed, without network or storage access, and can be steps in the File Pipeline. | Custom scripts |
| Code Runner | Write a program, give it input and run it, like an online compiler but offline. Python, JavaScript, TypeScript, Lua and SQL (SQLite, DuckDB) run in the app; the desktop app also runs C, C++, Java, C#, Go, Rust, Kotlin, PHP, Ruby, Bash, R, Perl, Swift and Dart with your installed compilers. | OneCompiler, Programiz online compilers, JDoodle (offline) |
| HTML Playground | Try HTML and CSS, with Bootstrap 5 available offline and a resizable preview. | Bootstrap Code Editor |
| Scratchpad | Quick notes kept on this computer: several notes, search, word count, date stamps, copy and save as Markdown. | Online notepads |
| Tailwind Cheat Sheet | Search Tailwind CSS v4 utilities by class or by CSS: layout, flex and grid, spacing, sizing, type, borders, effects, motion and variants. | Tailwind cheat sheet sites |
| Command Cheat Sheet | Equivalent terminal commands for Linux, Windows cmd and PowerShell. | Basic Commands - Ubuntu/Windows |
| Payment Fee Calculator | Work out card processing fees, or what to charge to receive a set amount. | Stripe Fee Calculator |
| CAC Calculator | Customer acquisition cost, payback period and LTV:CAC. | Customer Acquisition Cost (CAC) Calculator |

## Coverage of the original web tools

1077 web tools map onto Benchtop tools:

| Web tool | Benchtop tool |
| --- | --- |
| .htaccess Generator | Config File Generator |
| 2D finite element analyser | 2D Plate Stress (FEA) |
| 3-Phase Power Calculator | Power Converter (kW, kVA, Amps, hp) |
| 360° stitching apps | Globe & 360 Studio |
| 7-Zip (opening and making archives) | Archive Studio |
| ABBYY FineReader (searchable PDF, text to Word) | Scan Studio |
| abcjs editor | Sheet Music Writer |
| Abstract syntax tree explorer | AST Explorer |
| Acoustic treatment calculator | Acoustic Treatment |
| Acrobat Add Printer Marks | Print Production Studio |
| Acrobat compare files | PDF Compare |
| Acrobat Preflight (basic checks) | PDF Print Preflight |
| Acrobat Pro redaction | PDF Studio |
| Acrobat Reader comments | PDF Reader |
| Add line numbers | Text Cleaner |
| Adminer | Adminer Database Manager |
| Adobe Audition | Audio Studio |
| Adobe Fill & Sign (filling) | PDF Form Filler |
| Adobe Fill & Sign (signing) | PDF Signer |
| Adobe Photoshop (layers, masks, adjustments, retouching, actions) | Image Studio |
| Adobe Premiere Pro (multi-track editing, keyframes, captions) | Video Studio |
| Adobe Scan, CamScanner and Microsoft Lens (pages from a phone or camera) | Scan Studio |
| Advanced IP Scanner | LAN Scanner |
| Advanced Renamer | Bulk Rename |
| AES encryption and decryption | AES Encryption |
| Affinity Photo | Image Studio |
| After Effects (keyframes, masks, following a spot) | Video Studio |
| After Effects (simple motion) | Animation Studio (Theatre.js) |
| AhaSlides | Live Quiz |
| AI cost calculator | AI Cost & VRAM Calculator |
| AI image metadata checker | AI Image Metadata Check |
| AI tokenizer | Token Counter |
| Aksharamukha | Text Translator |
| Altova XMLSpy, MapForce and SchemaAgent (basic work) | XML & JSON Studio |
| Analog Devices Filter Wizard | Filter Designer |
| Android Asset Studio launcher icons | App Icon Maker |
| Android Asset Studio nine-patch generator | Nine-patch Maker |
| Android Button Maker | Android Button Maker |
| Android Pixel Calculator | Android Pixel Calculator |
| Android Studio Vector Asset import | SVG, VectorDrawable and Compose |
| Angry IP Scanner | LAN Scanner |
| Animation | Animation |
| anime.js documentation playground | anime.js Editor |
| Anipose (body) | Motion Capture |
| Ansible Playbook Generator | Config File Generator |
| API contract testing (offline) | API Contract Tester |
| App Mockup | Store Graphics Maker |
| appicon.co | App Icon Maker |
| AppLaunchpad | Store Graphics Maker |
| Apple Shortcuts and Automator (text files) | Workflow Builder |
| Application permission inspector | APK Permission Inspector |
| Arduino Serial Monitor | Serial Monitor |
| Arduino Serial Plotter | Serial Plotter |
| Argon2 hash | Password Hashing |
| ASCII art text generator | ASCII Art Text |
| ASCII to Text Converter | ASCII ↔ Text |
| ASN lookup | IP Lookup |
| AsyncAPI specification designer | AsyncAPI Designer |
| Audacity | Audio Studio |
| Audacity (recording and editing speech) | Audiobook & Podcast Studio |
| Audio DSP filter designer | Audio DSP Filter Designer |
| AudioMass | AudioMass Audio Editor |
| Auphonic (levelling) | Audiobook & Podcast Studio |
| Avery Design & Print | Certificates, Badges and Labels |
| AVIF Converter | Image Converter |
| Avro viewers | Parquet and Avro Viewer |
| AWS IAM Policy Generator | Config File Generator |
| Azgaar Fantasy Map Generator | Map Maker |
| Azure Bicep Generator | Config File Generator |
| Azure Pipeline Generator | Config File Generator |
| Babel Config Generator | Config File Generator |
| Background | Background |
| Background Generator | Background Patterns |
| Baobab (Disk Usage Analyzer) | Disk Usage |
| Barcode Generator | Barcode Generator |
| Base 32 Decoder | Base32 |
| Base 62 Encoder | Base62 |
| Base Converter | Number Base Converter |
| Base58 Decoder / Encoder | Base58 |
| Base64 Decode & Encode | Base64 |
| Base64 encode and decode | Base64 |
| Basic auth generator | Basic Auth Header |
| Basic Commands - Ubuntu/Windows | Command Cheat Sheet |
| Batch file processing | Workflow Builder |
| Battery pack designer | Battery Pack Designer |
| BBCode to HTML | BBCode ↔ HTML |
| BBRouter | Breadboard Router |
| Bcrypt | Password Hashing |
| Bearing selection assistant | Bearing Selection |
| Benchmark builder | Benchmark Statistics |
| Benchmarking workbench | Benchmark Statistics |
| BetterSerialPlotter | Serial Plotter |
| Bhashini | Text Translator |
| bigtext tools | Large Type |
| BIMI checker | Email DNS Check |
| Binary Calculator | Binary Calculator |
| Binary format designer | Binary Format Designer |
| Binary structure visualiser | Binary Structure Visualiser |
| Binary Translator | Binary ↔ Text |
| BIP39 passphrase generator | BIP39 Mnemonic |
| BirdFont and Glyphs Mini (drawing type with parts and anchors) | Font Studio |
| bl.ocks.org | D3.js Editor |
| BLAKE3 hash | Hash and HMAC |
| Blob Generator | Blob Generator |
| Blockly | Blockly Playground |
| BloomRPC | gRPC Client |
| Blynk-style panels over serial | Instrument Panel |
| Bookbinder | Booklet and Zine Imposer |
| Booklet printing dialogs | Booklet and Zine Imposer |
| Boords and StudioBinder (boards with notes, shot lists, sharing for remarks) | Storyboard Studio |
| Bootstrap Build (Bootstrap 5 theme editor) | Bootstrap Theme Builder |
| Bootstrap Code Editor | HTML Playground |
| Border | Border |
| Border Radius | Border Radius |
| Box Shadow | Box Shadow |
| Boxy SVG | Vector Editor |
| Braille translators (grade 1) | Braille Translator |
| Breadboard wiring designer | Breadboard Designer |
| Breadcrumb Schema Generator | Config File Generator |
| Broken link checker | Broken Link Checker |
| Bruno | API Client |
| Bulk Rename Utility | Bulk Rename |
| Cable Size Calculator | Cable Size and Voltage Drop |
| Calcpad | Calcpad Worksheet |
| Calculator apps | Scientific Calculator |
| Calendar generator | Calendar Maker |
| Calibre (a library, conversion to EPUB, a catalogue on the network) | Ebook Studio |
| Calibre news download (articles as an e-book) | RSS Studio |
| Call graph visualiser | Call Graph |
| Calligraphr (a font from handwriting on a printed sheet) | Font Studio |
| Cam design software (basic) | Cams, Geneva Drive and Gear Trains |
| Camera lens calculator | Camera Lens Calculator |
| Canva bulk create | Certificates, Badges and Labels |
| Canva resumes | Resume Builder |
| CapCut and Filmora (titles, transitions, effects, captions from speech) | Video Studio |
| CapCut-style editor | OpenCut Video Editor |
| Carbon | Code Screenshot |
| CascadeStudio | JSCAD Playground |
| Case Converter | Case Converter |
| Certifier | Certificates, Badges and Labels |
| Changelog Generator | Config File Generator |
| Character Map | Glyph Browser |
| Chart maker | Chart Maker |
| Chat text cleaner | Chat Text Tools |
| ChatML converter | Chat Text Tools |
| checkov | Kubernetes, Compose, Terraform and Dockerfile Checker |
| ChemicalAid | Chemistry Solver |
| Chemistry problem solvers (basic) | Chemistry Solver |
| Chroma key in OBS, Shotcut and DaVinci Resolve (simple shots) | Green Screen Editor |
| Chronometer | Stopwatch and Timer |
| CI/CD pipeline designer | CI/CD Pipeline Designer |
| CircleCI Config Generator | Config File Generator |
| Circuit Breaker Size Calculator | Circuit Breaker Size |
| CircuitLab (DC, transient and AC analysis) | Circuit Simulator |
| Citation generator | Citation Maker |
| ClearCalcs beam | Beam Calculator |
| Clock accuracy test | Clock Check |
| Cloud Build Config Generator | Config File Generator |
| Cloud Run Config Generator | Config File Generator |
| CloudFormation Template Generator | Config File Generator |
| CNAME lookup | DNS Lookup |
| Code complexity analyser | Code Complexity |
| Code dependency visualiser | Code Dependency Graph |
| Code for Email | Email Link Builder |
| CodeCogs Equation Editor | Equation Editor (LaTeX) |
| CodePen (anime.js sketches) | anime.js Editor |
| CodePen (D3 sketches) | D3.js Editor |
| CollectiveAccess, PastPerfect and Omeka (objects, places, condition, loans to other museums, a public catalogue) | Collection Studio |
| Color Blindness Simulator | Colour Blindness Simulator |
| Color Contrast Checker | Contrast Checker |
| Color name finders | Colour Names |
| Color scheme generator | Colour Harmonies |
| Color Shades Generator | Colour Shades |
| Color Swapper | Colour Replacer |
| ColorBrewer | Palette Library |
| Compiler and assembly explorer | Compiler Explorer |
| Connection String Builder | Config File Generator |
| Construct and GDevelop (2D games, in code) | Game Studio |
| Container image inspector | Container Image Inspector |
| Control system designer | Control System Designer |
| convertunits.com | Unit Converter |
| ConvertX | File Converter |
| Conveyor system simulator | Conveyor Line Simulator |
| Coolors palettes (curated) | Palette Library |
| CoolTerm capture | Data Logger |
| Coordinates converter | Coordinates Converter |
| CopyQ | Clipboard History |
| CORS Policy Generator | Config File Generator |
| CPU/GPU info | Processor & Graphics |
| Craft.js | GrapesJS Page Builder |
| Crawler IP verifier | Crawler IP Verifier |
| Create Booklet | Booklet and Zine Imposer |
| Creative Commons attribution builders | Asset Credits |
| Credit card validator | Card Number Validator |
| Cron Expression Generator | Cron Expression |
| Crontab and systemd timer designer | systemd Timer Designer |
| CSS Animation Kit | Animation |
| CSS Beautifier | CSS Formatter |
| CSS Border Radius Generator | Border Radius |
| CSS Box Shadow Generator | Box Shadow |
| CSS Clip-Path Generator | Clip-Path |
| CSS Flexbox Generator | Flexbox |
| CSS Gradient | Gradient Generator |
| CSS Gradient Generator | Gradient Generator |
| CSS Grid Generator | Grid |
| CSS inliner | CSS Inliner |
| CSS Media Query | Media Query |
| CSS minify and beautify | CSS Formatter |
| CSS selector tester | XPath and CSS Selector Tester |
| CSS Specificity Calculator | CSS Specificity Calculator |
| CSS Text Shadow Generator | Text Shadow |
| CSS to Tailwind Converter | CSS to Tailwind |
| CSV SQL tools | Data Playground (SQL) |
| CSV to HTML | Table Converter |
| CSV to JSON Converter | CSV to JSON |
| CSV to SQL | Table Converter |
| Cubic Bezier Generator | Cubic Bezier |
| cURL to Code Converter | cURL to Code |
| cURL to Fetch Converter | cURL to Code |
| Curve fitting workbench | Curve Fitting Workbench |
| Custom scripts | Plugins |
| Customer Acquisition Cost (CAC) Calculator | CAC Calculator |
| CyberChef | Recipe |
| Czkawka | Duplicate File Finder |
| D-Fend Reloaded and DBGL (setups for DOSBox) | DOSBox-X |
| Darktable and Lightroom (opening camera files, light and colour) | Image Studio |
| Database ERD studio | ERD Studio |
| Database migration designer | Migration Designer |
| Database schema comparison | Database Schema Compare |
| Datasheet library | Datasheet Library |
| Date calculator | Date Calculator |
| DaVinci Resolve (colour wheels, curves, scopes, LUTs) | Video Studio |
| Days between dates | Date Calculator |
| DB Browser for SQLite (browsing) | SQLite Browser |
| dbdiagram.io (from SQL) | SQL to ER Diagram |
| DEBUG.EXE | DOS Workshop |
| DeepL | Text Translator |
| Dependency vulnerability checker | Dependency Vulnerability Check |
| Depth-of-field visualiser | Depth of Field |
| Derivative calculator | Calculus Solver |
| Descript (editing by text) | Audiobook & Podcast Studio |
| Desmos (basic plotting) | Graphing Calculator |
| Device information | Device Information |
| Diff Checker | Diff Checker |
| diff-pdf | PDF Compare |
| diff2html | Patch Viewer |
| Digi-Key and Mouser code calculators | Resistor and Capacitor Codes |
| Digital timing diagram editor | Timing Diagram (WaveJSON) |
| Digital twin dashboard builder | Digital Twin Dashboard |
| Dillinger | Markdown Editor |
| Dimensional analysis checker | Dimensional Analysis |
| ditherit | Dither and Halftone |
| Ditto | Clipboard History |
| DKIM checker | Email DNS Check |
| DMARC checker | Email DNS Check |
| DNS lookup | DNS Lookup |
| DNS propagation checker | DNS Propagation |
| DNSSEC check | DNS Lookup |
| DocFetcher | Offline Search |
| Docker Compose visual editor | Docker Compose Editor |
| Dockerfile Generator | Config File Generator |
| Dockerfile Validator | Kubernetes, Compose, Terraform and Dockerfile Checker |
| Document scanner apps (manual corners) | Perspective Fix |
| Document similarity checker | Document Similarity |
| DocuSign-style self signing | PDF Signer |
| Domain age checker | Domain WHOIS and Expiry |
| Domain availability checker | Domain WHOIS and Expiry |
| Domain expiry checker | Domain WHOIS and Expiry |
| Domain to IP | IP Lookup |
| DOSBox front ends such as DOSBoxTurbo and Boxer (a shelf with settings for each program) | DOS Player (js-dos) |
| DOSBox-X | DOSBox-X |
| draw9patch | Nine-patch Maker |
| drawSQL | SQL to ER Diagram |
| Drik Panchang (daily panchang) | Kundli and Panchang |
| DuckDB shell | Data Playground (SQL) |
| DuckLocal | Data Dashboards |
| Dummy file generator | Dummy File Generator |
| dupeGuru | Duplicate File Finder |
| Duplicate Line Remover | Duplicate Line Remover |
| Ecology and epidemiology simulators | Biology Lab |
| ECS Task Definition Generator | Config File Generator |
| Edotor | Graphviz (DOT) Viewer |
| EEPROM image editor | EEPROM Image Editor |
| Electromagnetic field visualiser | Electromagnetic Field Visualiser |
| Electronic component pinout | Pinout Reference |
| Email extractor | Extract from Text |
| Email header analysers | Email Studio |
| Email header analyzer | Email Header Analyzer |
| Email normalizer | Email Normalizer |
| EML and MSG viewers | Email Studio |
| Emoji picker | Emoji Picker |
| Encoder configuration calculator | Resistor and Capacitor Codes |
| Encoding converter | Text Encoding Converter |
| Encrypt / decrypt text | Text Encryption (CryptoJS) |
| Engineering calculator expansion | Civil Engineering Calculators |
| Engineering drawing checker | Drawing Checker (DXF) |
| Engineering ToolBox acoustics calculators | Sound and Acoustics Calculators |
| Engineering ToolBox area moment of inertia | Section Properties |
| Engineering ToolBox AWG and SWG tables | Wire Gauge Chart |
| Engineering ToolBox beam calculator | Beam Calculator |
| Engineering ToolBox heat loss and combustion calculators | Heat and Combustion Calculators |
| Engineering ToolBox steam tables | Steam Tables |
| Engineering ToolBox unit converters | Unit Converter |
| Engineering uncertainty calculator | Measurement Uncertainty |
| Enzyme kinetics calculators | Biology Lab |
| Equation system solver | Equation System Solver |
| ESLint Config Generator | Config File Generator |
| ETA calculator | ETA Calculator |
| Evernote | Notes |
| Everything | Offline Search |
| Excalidraw | Excalidraw |
| Excalidraw (sketches in notes) | Notes |
| Excel to CSV | Table Converter |
| Experimental design tool | Design of Experiments |
| Factory Load Calculator | Load and Energy Cost |
| Failure mode analysis (FMEA) | FMEA Worksheet |
| Falstad Circuit Simulator | Circuit Simulator |
| FAQ Schema Generator | Config File Generator |
| Fault tree editor | Fault Tree Analysis |
| Favicon Generator | Favicon and ICO |
| fdupes | Duplicate File Finder |
| Feedly and Inoreader (reading, rules) | RSS Studio |
| Final Cut Pro and iMovie | Video Studio |
| Final Draft, Highland and Trelby (screenplays with pages, scenes and voices) | Storyboard Studio |
| Fing | LAN Scanner |
| Finite automata designer | Finite Automata Designer |
| Firewall rule visualiser | Firewall Rule Visualiser |
| Firmware file inspector | Firmware File Inspector |
| Flashcards | Flashcards |
| Flexbox layout Generator | Flexbox |
| FlipHTML5 | Flipbook Editor |
| FlipHTML5 reader | Flipbook Reader |
| Fluid flow sandbox | Fluid Flow Sandbox |
| FluidSIM (basic circuits) | Pneumatic and Hydraulic Circuits |
| Font Squirrel Webfont Generator (web fonts by script with their style sheet) | Font Studio |
| FontDrop | Font File Explorer |
| FontForge (drawing letters, spacing, distances, OpenType rules, TTF, OTF, WOFF2 and UFO) | Font Studio |
| FormScanner and ZipGrade (bubble sheets read from scans and photographs) | Form & Survey Studio |
| Forward and inverse kinematics | Robot Arm Kinematics |
| Four-bar linkage synthesiser | Four-bar Linkage Synthesis |
| FreeConvert (documents, e-mails, PostScript, XPS, HEIC, tracing, archives) | File Converter |
| FreeFileSync (compare) | Folder Compare |
| FreeMoCap | Motion Capture |
| Freesound | Asset Finder |
| FTP test | Mail, FTP & SSH Server Test |
| Gamepad test | Gamepad Tester |
| gang-run and nesting calculators | Print Production Studio |
| GarageBand (instruments, drums, mixing) | Audio Studio |
| GD&T designer | GD&T Feature Control Frame |
| GeoGebra (geometry basics) | Geometry Lab |
| GeoGebra graphing (basic) | Graphing Calculator |
| geojson.io | Map Viewer (GeoJSON, KML, GPX) |
| Gerber and Excellon viewer | Gerber and Drill Viewer |
| gImageReader | PDF Studio |
| GIMP and Krita (painting, layers) | Image Studio |
| Git history simulator | Git Simulator |
| git mergetool | Git Workbench |
| GitHub Actions Generator | Config File Generator |
| GitHub diff view | Patch Viewer |
| gitk | Git Workbench |
| GitLab CI Pipeline Generator | Config File Generator |
| Glassmorphism Generator | Glassmorphism |
| glogg / klogg | Log Viewer |
| Google Docs, Sheets and Slides | Office Editor |
| Google Fonts downloads | Asset Finder |
| Google Forms, Microsoft Forms and Typeform (building forms, sharing them by address or QR code) | Form & Survey Studio |
| Google HAR Analyzer | HAR Viewer |
| Google Input Tools | Text Translator |
| Google Keep | Notes |
| Google My Maps | Map Maker |
| Google Slides (simple decks) | Slide Deck (reveal.js) |
| Google Translate | Text Translator |
| Google Trips | Trip Planner |
| GPX viewers | Map Viewer (GeoJSON, KML, GPX) |
| Gradient Generator | Gradient Generator |
| Gradient Image | Gradient Generator |
| Grafana Dashboard Generator | Config File Generator |
| Grammarly (offline and open source, simple use) | LanguageTool Server |
| GrapesJS | GrapesJS Page Builder |
| Graphite editor | Graphite Vector and Raster Editor |
| GraphvizOnline | Graphviz (DOT) Viewer |
| Grasshopper (visual programming) | NURBS Studio |
| Gravit Designer-style editor | SVG-Edit Vector Editor |
| Grid layout Generator | Grid |
| grpcurl | gRPC Client |
| GTKWave (digital signals) | Logic Analyser |
| Gzip compress / decompress | Gzip Compress |
| hadolint | Kubernetes, Compose, Terraform and Dockerfile Checker |
| Halftone generators | Dither and Halftone |
| Hash Identifier | Hash Identifier |
| Hash text | Hash and HMAC |
| hashID | Hash Identifier |
| Headliner (audiograms) | Audiobook & Podcast Studio |
| Heat sink calculator | Heat Sink Calculator |
| Heat transfer simulator | Heat Transfer Simulator |
| Helm Chart Generator | Config File Generator |
| Hex Decoder | Hex ↔ Text |
| Hex to Decimal Converter | Number Base Converter |
| HexEd.it | DOS Workshop |
| HexEd.it (viewing) | Hex Viewer |
| Heyzine | Flipbook Editor |
| Heyzine viewer | Flipbook Reader |
| Hindenburg Narrator | Audiobook & Podcast Studio |
| Hoppscotch | API Client |
| Hreflang Generator | Config File Generator |
| HTML Encoder / Decoder | HTML Entities |
| HTML Formatter | HTML Formatter |
| HTML to BBCode | BBCode ↔ HTML |
| HTML to JSX | HTML to JSX |
| HTML to Markdown Converter | HTML to Markdown |
| HTML WYSIWYG editor | HTML Editor (WYSIWYG) |
| Htpasswd Generator | Htpasswd Generator |
| HTTP archive timeline | HAR Viewer |
| HTTP headers checker | Website Status |
| HTTP status checker | Website Status |
| HTTrack | Website Copier |
| IBAN validator and parser | IBAN Validator |
| ICO Transparency Creator | Favicon and ICO |
| Iconify | Asset Finder |
| IconKitchen | App Icon Maker |
| IES/LDT photometric viewer | IES and LDT Photometric Viewer |
| Iframe generator | Iframe Generator |
| Illumination layout calculator | Illumination Layout |
| Image Base64 | Image to Base64 |
| Image Color Picker/Palette | Image Colour Picker |
| Image combiner sites | Image Stitcher |
| Image Compress | Image Converter |
| Image Crop | Image Crop |
| Image Fade Effect Generator | Image Fade |
| Image Filter | Image Filter |
| Image Filter (CSS) | Filter |
| Image Grayscale | Image Filter |
| Image processing pipeline | Image Processing Pipeline |
| Image Resize | Image Resize |
| Image Rotate | Image Rotate |
| Inkarnate | Map Maker |
| Inkscape (basics) | Vector Editor |
| Insomnia | API Client |
| Instagram grid makers | Image Splitter |
| Integral calculator | Calculus Solver |
| Interferometer simulator | Interferometer Simulator |
| Interrupt priority visualiser | Interrupt Priority Visualiser |
| Invoice with GST | GST Invoice |
| ios-resolution.com | Screen Size and Density |
| IP location | IP Geolocation (offline) |
| IP WHOIS | IP Lookup |
| iperf3 | LAN Speed Test |
| IPv4 address converter | IP Address Converter |
| IPv4 range expander | IP Address Converter |
| IPv6 ULA generator | IP Address Converter |
| ISO fits and tolerances explorer | ISO Fits and Tolerances |
| Issuu flipbooks | Flipbook Editor |
| Istio config generators | Config File Generator |
| izi.TRAVEL (audio guides, self-hosted) | Audiobook & Podcast Studio |
| iZotope RX (clicks, clipping, noise, tone range) | Audio Studio |
| JavaScript encode and decode | JavaScript Minifier |
| JavaScript Formatter | JavaScript Formatter |
| JDoodle (offline) | Code Runner |
| Jenkins Pipeline Generator | Config File Generator |
| Jest Config Generator | Config File Generator |
| Jmol | Molecule Viewer |
| JS Paint | Paint |
| js-dos (its emulators DOSBox and DOSBox-X; without the cloud) | DOS Player (js-dos) |
| JSCAD | JSCAD Playground |
| JSON Crack | JSON Graph |
| JSON diff | Diff Checker |
| JSON diff checkers | JSON Diff |
| JSON Formatter | JSON Formatter |
| JSON Resume themes | Resume Builder |
| JSON Schema visual designer | JSON Schema Designer |
| JSON to C# | JSON to Code |
| JSON to CSV Converter | JSON to CSV |
| JSON to Go | JSON to Code |
| JSON to GraphQL | JSON to Code |
| JSON to Java | JSON to Code |
| JSON to Mongoose | JSON to Code |
| JSON to MySQL | JSON to Code |
| JSON to Protobuf | JSON to Code |
| JSON to Python | JSON to Code |
| JSON to query string | Data Format Converter |
| JSON to TypeScript Converter | JSON to TypeScript |
| JSON to XML | Data Format Converter |
| JSON to Zod Schema | JSON to Code |
| JSON viewer | JSON Viewer |
| json-server | Mock API Server and Webhook Catcher |
| JSXGraph | JSXGraph Playground |
| JWT Decoder | JWT Decoder |
| JWT Encoder | JWT Encoder |
| jwt.io debugger | JWT Decoder |
| jwt.io encoder | JWT Encoder |
| Kahoot! | Live Quiz |
| KaiOS Manifest Convertor | KaiOS Manifest Maker |
| Kanban / Pomodoro | Kanban Board |
| Karnaugh map solvers | Karnaugh Map Solver |
| Kdenlive and Shotcut | Video Studio |
| KDiff3 | Git Workbench |
| Keccak-256 | Hash and HMAC |
| Keyboard test | Keyboard Tester |
| keybr.com | Touch Typing Tutor |
| Keycode info | Keycode Info |
| Keyshape | Animation Studio (Theatre.js) |
| Kinematic chain designer | Kinematic Chain (DH) Designer |
| Kiri:Moto | STL Slicer |
| KJots-style notes | Notebooks |
| KML to GPX converters | Map Viewer (GeoJSON, KML, GPX) |
| KoboToolbox (answers without a network, brought in later) | Form & Survey Studio |
| Koha, Evergreen and SLiMS (cataloguing, lending, a public catalogue; for one place and one desk, without a server) | Collection Studio |
| kube-linter | Kubernetes, Compose, Terraform and Dockerfile Checker |
| kube-score | Kubernetes, Compose, Terraform and Dockerfile Checker |
| Kubernetes topology designer | Kubernetes Topology |
| Kubernetes YAML generators | Config File Generator |
| Kundli software (AstroSage, Jagannatha Hora basics) | Kundli and Panchang |
| Kustomize Configuration Generator | Config File Generator |
| kVA to Amps Calculator | Power Converter (kW, kVA, Amps, hp) |
| kW to kVA Calculator | Power Converter (kW, kVA, Amps, hp) |
| L-network calculators | Smith Chart |
| LabVIEW front panels (simple cases) | Instrument Panel |
| LabVIEW-style virtual instruments | Virtual Instrument Lab |
| Lambda Config Generator | Config File Generator |
| LAN Speed Test | LAN Speed Test |
| LANChat | LAN Chat |
| LanguageTool (self-hosted server) | LanguageTool Server |
| Laser beam propagation simulator | Laser Beam Propagation |
| LaTeX to image converters | Equation Editor (LaTeX) |
| Leap year checker | Dates & Times |
| LED optical mixing simulator | LED Colour Mixing |
| Legacy Hindi font converter | Kruti Dev ⇄ Unicode |
| Lens assembly designer | Lens Assembly Designer |
| LESS to CSS | SCSS and Less to CSS |
| Libib, LibraryThing and BookBuddy (books by ISBN, lending to friends) | Collection Studio |
| LimeSurvey and SurveyMonkey (conditions, languages, charts and cross tables) | Form & Survey Studio |
| Limit calculator | Calculus Solver |
| Linkage (David Rector) | Mechanism Simulator |
| Linux package inspector | Linux Package Inspector |
| Liquid Studio (editors, data mapper, large files) | XML & JSON Studio |
| List converter | List Converter |
| List randomizer | Random Generator |
| llms.txt Generator | llms.txt Generator |
| LMMS (piano roll, step sequencer) | Audio Studio |
| lnav | Log Viewer |
| Load Factor Calculator | Load and Energy Cost |
| LogExpert | Log Viewer |
| Logic Friday (minimisation) | Karnaugh Map Solver |
| Logisim (basic logic) | Circuit Simulator |
| Loudspeaker enclosure designer | Loudspeaker Enclosure Designer |
| MAC address generator | MAC Address Lookup |
| MAC address lookup | LAN Scanner |
| MAC address lookup | MAC Address Lookup |
| macOS Large Type | Large Type |
| Mail server test | Mail, FTP & SSH Server Test |
| Maker.js | Maker.js Playground |
| mapshaper (viewing) | Map Viewer (GeoJSON, KML, GPX) |
| MarcEdit (MARC 21 files, MARCXML and lines of text read, changed and written) | Collection Studio |
| Markdown to HTML Converter | Markdown to HTML |
| Marp | Slide Deck (reveal.js) |
| Material Maker | Procedural Materials |
| Material Theme Builder | Material Theme Builder |
| Math evaluator | Math Evaluator |
| Mathcad worksheets (basic) | Calcpad Worksheet |
| Mathcha | Equation Editor (LaTeX) |
| Mathway (basic) | Algebra Solver |
| Matrix calculators | Matrix Calculator |
| Matrix Transform | Transform |
| Mbox viewers | Email Studio |
| MD5 hash generator | Hash and HMAC |
| Mechanism balancing calculator | Rotor Balancing |
| mechsim.app (linkages) | Mechanism Simulator |
| mechsimulator.com (cams, Geneva, gear trains) | Cams, Geneva Drive and Gear Trains |
| mechsimulator.com (engine cycles) | Engine and Power Cycles |
| mechsimulator.com (mechanisms) | Mechanism Simulator |
| mechsimulator.com (physics) | Mechanics Lab |
| mechsimulator.com (PLC ladder) | PLC Ladder Logic Simulator |
| mechsimulator.com (pneumatic and hydraulic circuits) | Pneumatic and Hydraulic Circuits |
| Media Localiser | Video Dubbing |
| MediaInfo | Media Info |
| Meld | Git Workbench |
| Meld (folders) | Folder Compare |
| Mentimeter | Live Quiz |
| Mermaid Live Editor | Mermaid Diagram Editor |
| Mesh Gradient Generator | Mesh Gradient |
| MeshLab (basics) | 3D Model Toolbox |
| Meshmixer (repair) | 3D Model Toolbox |
| Metabase (simple dashboards) | Data Dashboards |
| Method Draw | Vector Editor |
| Microphone array simulator | Microphone Array Simulator |
| Microphone test | Webcam & Microphone Tester |
| Microsoft Office | Office Editor |
| Microsoft Office Binder | Binder |
| Microsoft Paint | Paint |
| Military time converter | Dates & Times |
| Minify JS | JavaScript Minifier |
| miniserve | LAN File Sharing |
| Mock data generator | Mock Data Generator |
| Mockoon | Mock API Server and Webhook Catcher |
| MolView | Molecule Viewer |
| Money Manager apps | Money Tracker |
| MongoDB ObjectId generator | UUID and ID Generator |
| Monitor test | Monitor Tester |
| Monkeytype | Touch Typing Tutor |
| Monte Carlo simulation | Monte Carlo Simulation |
| Morse Code Translator | Morse Code |
| Motioning / Motionity | Motionity Motion Graphics |
| Motor FLA Calculator | Motor Current and Torque |
| Motor selection assistant | Motor Selection |
| Mouse test | Mouse Tester |
| MTA-STS checker | Email DNS Check |
| MuseScore (simple scores) | Sheet Music Writer |
| MX lookup | DNS Lookup |
| MX lookup | Email DNS Check |
| n8n (file workflows) | Workflow Builder |
| Name That Color | Colour Names |
| Nano ID generator | UUID and ID Generator |
| NAPS2, VueScan and Simple Scan (scanning with a scanner) | Scan Studio |
| NASM | DOS Workshop |
| NC Viewer | 3D Model and G-code Viewer |
| ncdu | Disk Usage |
| Netfabb Basic | 3D Model Toolbox |
| NetNewsWire, Liferea and FreshRSS (local reading) | RSS Studio |
| Network packet file inspector | Packet Capture Inspector |
| Network topology editor | Network Topology Editor |
| Nginx configuration designer | WireGuard Config Generator |
| No-crop apps | Social Media Sizer |
| Node-RED (file flows) | Workflow Builder |
| Nokia Composer (phones) | Ringtone Composer |
| Noteflight (basic) | Sheet Music Writer |
| Notion (pages) | Notes |
| Novorésumé | Resume Builder |
| NS lookup | DNS Lookup |
| NTLM hash | Hash and HMAC |
| Number to Words Converter | Number to Words |
| Numerical methods laboratory | Numerical Methods Lab |
| Numeronym generator | Numeronym Generator |
| Observable notebooks (D3 sketches) | D3.js Editor |
| OCRmyPDF | PDF Studio |
| Offline Files (simple use) | Briefcase |
| Okawa filter calculators | Filter Designer |
| OKLCH Converter | Colour Converter |
| Okular and Xournal++ annotation | PDF Reader |
| OLS client (SUMP) | Logic Analyser |
| Omni Calculator Biology | Biology Calculators |
| Omni Calculator Chemistry | Chemistry Calculators |
| Omni Calculator Construction | Construction Calculators |
| Omni Calculator Conversion | Conversion Calculators |
| Omni Calculator Ecology and Weather | Ecology and Weather Calculators |
| Omni Calculator Electronics | Electronics Calculators |
| Omni Calculator Engineering | Engineering Calculators |
| Omni Calculator Everyday Life | Everyday Life Calculators |
| Omni Calculator Finance | Finance Calculators |
| Omni Calculator Food | Food Calculators |
| Omni Calculator Health | Health Calculators |
| Omni Calculator Math | Math Calculators |
| Omni Calculator Other | Other Calculators |
| Omni Calculator Physics | Physics Calculators |
| Omni Calculator Sports | Sports Calculators |
| Omni Calculator Statistics | Statistics Calculators |
| Omni Molar Mass Calculator | Molar Mass Calculator |
| Omni Sunrise Calculator | Sunrise, Sun and Moon |
| OneCompiler | Code Runner |
| OneNote | Notes |
| online CSR and certificate generators | Certificate Maker |
| online CSV SQL tools | SQLite Browser |
| Online notepads | Scratchpad |
| online planispheres | Star Chart |
| online print-ready PDF checkers | PDF Print Preflight |
| Online REST client | HTTP Request |
| Online scientific calculators | Scientific Calculator |
| Online screen recorders | Screen and Voice Recorder |
| online screenshot annotators | Image Annotator |
| online Smith chart tools | Smith Chart |
| online STL repair and conversion sites | 3D Model Toolbox |
| Online subtitle converters | Subtitle Studio |
| online text-to-speech sites | Text to Speech |
| online video translators | Video Dubbing |
| online Web Serial terminals | Serial Monitor |
| ONLYOFFICE Docs | Office Editor |
| Open Asset Finder | Asset Finder |
| Open graph meta generator | Meta Tag Generator |
| Open port checker | Port Checker |
| OpenAPI specification designer | Swagger Editor (OpenAPI Designer) |
| OpenCut | OpenCut Video Editor |
| OpenPlan3D | Floor Planner |
| OpenSpeedTest | LAN Speed Test |
| Openverse | Asset Finder |
| OpenWeb Directory | OpenWeb Directory |
| Optical bench designer | Lens Assembly Designer |
| Optical Character Recognition | Text Recognition (OCR) |
| Optics bench simulators | Optics Bench |
| Optimisation workbench | Optimisation Workbench |
| Outlook (opening .msg files) | Email Studio |
| Outlook Safelink decoder | Link Unwrapper |
| oXygen XML Editor (editing, checking, XSLT debugging) | XML & JSON Studio |
| p5.js playground | p5.js Playground |
| Package.json Generator | Config File Generator |
| Paint 3D-style editor | 3D Paint |
| Paint.NET | Image Studio |
| Paintbrush | Paint |
| Pandoc (Markdown export) | Markdown Editor |
| Panel cut-list optimiser | Panel Cut List Optimiser |
| paper cutting calculators | Print Production Studio |
| Paper.js | Paper.js Playground |
| papersizes.org | Paper Sizes |
| Parametric enclosure designer | Finger-joint Box Maker |
| Parquet viewers | Parquet and Avro Viewer |
| Parser and grammar playground | Grammar Playground |
| Pascal Editor | Pascal 3D Building Editor |
| Password strength analyser | Password Strength |
| Paste-to-file sites | Paste Image |
| PCB stack-up designer | PCB Stack-up and Impedance |
| PDF compare | Diff Checker |
| PDF Redact Tools | PDF Studio |
| PDF signature checker | PDF Signature Checker |
| PDF to text | Document to Text |
| PDFCrowd | Web Page to PDF |
| PeaZip | Archive Studio |
| Percentage calculator | Percentage Calculator |
| Petri net simulator | Petri Net Simulator |
| Phaser | Game Studio |
| Phaser Editor 2D | Game Studio |
| Phaser Sandbox | Game Studio |
| PhET (geometric optics, bending light, wave interference) | Optics Bench |
| PhET (natural selection, gene expression) | Genetics Lab |
| PhET (neuron, diffusion) | Biology Lab |
| PhET (projectile motion, pendulum lab, masses and springs, collision lab, gravity and orbits, forces and motion) | Mechanics Lab |
| PhET (trig tour) | Geometry Lab |
| PhET (wave interference, sound waves, gas properties, charges and fields, Faraday’s law, buoyancy, fluid pressure and flow) | Waves, Heat and Fields Lab |
| Phone parser and formatter | Phone Number Parser |
| PhotoJoiner | Image Stitcher |
| Photopea and Pixlr | Image Studio |
| Photoshop soft proofing and Convert to Profile | Print Production Studio |
| PICSimLab (ESP32) | Circuit Simulator |
| PID controller tuner / simulator | PID Tuner and Simulator |
| piesocket tester | WebSocket and SSE Client |
| Pine Tools image splitter | Image Splitter |
| Piper | Text to Speech |
| Plask and Rokoko Video (markerless capture) | Motion Capture |
| Plasticity and Shapr3D (basic solids) | NURBS Studio |
| PLC simulators (basic ladder logic) | PLC Ladder Logic Simulator |
| PLX-DAQ | Data Logger |
| PNG Color Replacer | Colour Replacer |
| PNG to ICO Converter | Favicon and ICO |
| PNG to WebP Converter | Image Converter |
| Poly Haven | Asset Finder |
| PostCSS Config Generator | Config File Generator |
| Postman | API Client |
| Postman gRPC | gRPC Client |
| Postman WebSocket | WebSocket and SSE Client |
| Power BI Desktop (reports from files) | Data Dashboards |
| Power supply designer | Power Supply Designer |
| PowerRename | Bulk Rename |
| Previewed | Store Graphics Maker |
| Print Friendly & PDF | Web Page to PDF |
| Processing sketches for sensor read-outs | Instrument Panel |
| ProcThreeTree (TreeGen Studio) | TreeGen Studio |
| Programiz online compilers | Code Runner |
| Project folders | Projects |
| ProjectorCentral projection calculator | Projector Calculator |
| ProjectorCentral screen size calculator | Screen Size Calculator |
| Prometheus Config Generator | Config File Generator |
| Protocol Buffers schema editor | Protocol Buffers Editor |
| Ptable | Periodic Table |
| PubChem 3D viewer | Molecule Viewer |
| PubChem Periodic Table | Periodic Table |
| PulseView (viewing and decoding I²C, SPI, UART) | Logic Analyser |
| Punnett square calculators | Genetics Lab |
| PWM signal designer | PWM Designer |
| PX to REM Converter | PX ↔ REM |
| python -m http.server | LAN File Sharing |
| QBasic | DOS Workshop |
| QR code generator | QR Code Generator |
| Quizizz (live games) | Live Quiz |
| Random number generator | Random Generator |
| Random port generator | Random Generator |
| Random Word Generator | Random Words |
| Ratatype | Touch Typing Tutor |
| ray.so | Code Screenshot |
| RDAP lookup | Domain WHOIS and Expiry |
| React Flow | Digital Twin Dashboard |
| Reactive Resume | Resume Builder |
| Reaper and Ardour (multitrack editing, automation, buses) | Audio Studio |
| Recoll | Offline Search |
| Redirect checker | Website Status |
| Redirect link decoder | Link Unwrapper |
| Redocly preview | OpenAPI Viewer |
| Regex cheatsheet | Regex Cheat Sheet and Code |
| Regex code generator | Regex Cheat Sheet and Code |
| Register map editor | Register Map Editor |
| Release packaging wizard | Release Packaging Wizard |
| Remove extra spaces | Text Cleaner |
| Remove Line Breaks | Remove Line Breaks |
| RequestBin | Mock API Server and Webhook Catcher |
| Rete.js | Image Processing Pipeline |
| reveal-md | Slide Deck (reveal.js) |
| reveal.js | Slide Deck (reveal.js) |
| Reverse DNS | DNS Lookup |
| Rhinoceros 3D (core modelling) | NURBS Studio |
| Rive (simple scenes) | Animation Studio (Theatre.js) |
| Robot trajectory planner | Robot Trajectory Planner |
| robots.txt Generator | robots.txt Generator |
| Rollup Config Generator | Config File Generator |
| Roman numeral converter | Roman Numerals |
| Room acoustics simulator | Room Acoustics |
| ROT13 Encoder/Decoder | ROT13 and Caesar |
| RSC Periodic Table | Periodic Table |
| RSS-Bridge and PolitePol (feeds from pages) | RSS Studio |
| RTTTL editors and players | Ringtone Composer |
| Ruffle Flash player | Flash Player |
| S3 Bucket Policy Generator | Config File Generator |
| Saleae Logic (viewing exports) | Logic Analyser |
| Saturated steam table | Steam Tables |
| SBOM generator and viewer | SBOM Generator |
| ScanTailor (straightening, splitting and cleaning book pages) | Scan Studio |
| Schema.org Generator | Config File Generator |
| Science On a Sphere content preparation | Globe & 360 Studio |
| scipy.signal.butter | Filter Designer |
| Screen resolution | Monitor Tester |
| Screen size calculators | Screen Size and Density |
| screensiz.es | Screen Size and Density |
| SCSS to CSS | SCSS and Less to CSS |
| SculptGL | SculptGL |
| Section property calculators | Section Properties |
| Send Anywhere (local) | LAN File Sharing |
| Sensor fusion playground | Sensor Fusion Playground |
| Sequential function chart editor | Sequential Function Chart |
| Serial Studio (dashboards) | Instrument Panel |
| SerialPlot | Serial Plotter |
| SerialPlot logging | Data Logger |
| Service Worker Generator | Config File Generator |
| Servo choreography editor | Servo Choreography |
| Session save and restore | Projects |
| Settle Up | Bill Splitter |
| SHA-1 Hash Generator | Hash and HMAC |
| SHA-384 Hash Generator | Hash and HMAC |
| SHA-512 Hash Generator | Hash and HMAC |
| Shadcn Theme Generator | shadcn/ui Theme |
| Shavian transliterators | IPA and Shavian |
| Sheet-metal unfolding | Sheet Metal Flat Pattern |
| Sigil (editing EPUB: code and page view, contents, checks) | Ebook Studio |
| Signal processing workbench | Signal Processing Workbench |
| SimulIDE | Circuit Simulator |
| Sitemap XML Generator | Config File Generator |
| SiteSucker | Website Copier |
| Sketchfab downloads | Asset Finder |
| SketchForge 3D | Sketch & Extrude CAD |
| Sky charts | Star Chart |
| SkyCiv beam calculator | Beam Calculator |
| Slides.com | Slide Deck (reveal.js) |
| Slido | Live Quiz |
| Smallpdf and iLovePDF crop | PDF Crop |
| Smallpdf and iLovePDF form filling | PDF Form Filler |
| Smallpdf eSign | PDF Signer |
| SMath Studio (basic) | Calcpad Worksheet |
| Smith V4 | Smith Chart |
| SMTP test | Mail, FTP & SSH Server Test |
| Snagit and Greenshot editors | Image Annotator |
| Snapdrop | LAN File Sharing |
| SnapOtter Audio tools | Audio Toolkit |
| SnapOtter Background Remover | Background Remover |
| SnapOtter CSV tools | CSV Merge and Split |
| SnapOtter Duplicate finder | Duplicate Picture Finder |
| SnapOtter Face Blur | Face Blur |
| SnapOtter GIF maker | GIF Maker |
| SnapOtter Images to PDF | Pictures and PDF |
| SnapOtter Meme generator | Meme and Caption Maker |
| SnapOtter Object Eraser | Object Eraser |
| SnapOtter OCR | Text Recognition (OCR) |
| SnapOtter Passport photo | Passport and ID Photo |
| SnapOtter PDF compress | PDF Passwords and Compression |
| SnapOtter PDF merge | Merge and Organise PDF |
| SnapOtter PDF metadata | PDF Properties |
| SnapOtter PDF organise | Merge and Organise PDF |
| SnapOtter PDF page numbers | PDF Watermark and Page Numbers |
| SnapOtter PDF protect | PDF Passwords and Compression |
| SnapOtter PDF split | Split PDF |
| SnapOtter PDF to images | Pictures and PDF |
| SnapOtter PDF unlock | PDF Passwords and Compression |
| SnapOtter PDF watermark | PDF Watermark and Page Numbers |
| SnapOtter Screenshot beautifier | Screenshot Beautifier |
| SnapOtter Transcription | Transcription and Subtitles |
| SnapOtter Upscaler | Image Upscaler |
| SnapOtter Vectorize | Image to SVG (Trace) |
| SnapOtter Video tools | Video Toolkit |
| SnapOtter Watermark | Image Watermark |
| SnapOtter ZIP tools | Archive Studio |
| SoapUI (single requests) | XML & JSON Studio |
| Social image resizers | Social Media Sizer |
| Software licence compatibility | Licence Compatibility |
| Sourcetree (browsing) | Git Workbench |
| Speaker crossover designer | Speaker Crossover Designer |
| Speaker test | Speaker Tester |
| Spectral colour analyser | Spectral Colour Analyser |
| SpeedTree-style tree generators | TreeGen Studio |
| Spell checker | Spell Checker |
| Spendee | Money Tracker |
| SPF checker | Email DNS Check |
| Spirax Sarco steam tables | Steam Tables |
| Splitwise | Bill Splitter |
| Spotify for Creators and Buzzsprout (making the feed) | Audiobook & Podcast Studio |
| Spotlight | Offline Search |
| Spreadsheets of picture credits | Asset Credits |
| Spring visual designer | Spring Designer |
| SQL execution plan visualiser | SQL Plan Visualiser |
| SSH test | Mail, FTP & SSH Server Test |
| SSL checker | SSL Certificate Checker |
| SSL expiry checker | SSL Certificate Checker |
| StackEdit | Markdown Editor |
| State machine designer | State Machine Designer |
| State-space model editor | State-space Model Editor |
| Statistical process control | Statistical Process Control |
| Statistics calculators | Statistics |
| Stellarium (basic sky view) | Star Chart |
| Stepper motion profile generator | Stepper Motion Profile |
| Stereo 3D video makers | Globe & 360 Studio |
| Stirling PDF (bookmarks, attachments, overlay, colours, blank pages, sanitise, flatten, unlock forms, repair, get info, show JavaScript, extract images, single large page, page size, auto rotate, auto rename, split scanned photos, stamps, form fields, accessibility, timestamp) | PDF Toolbox |
| Stirling PDF (repair, remove images, greyscale) | PDF Passwords and Compression |
| Stirling PDF compare | PDF Compare |
| Stirling PDF viewer and annotations | PDF Reader |
| Storage speed test | Storage Speed Test |
| Storyboarder (drawing boards, timing them, its own files open here) | Storyboard Studio |
| StPageFlip | Flipbook Editor |
| String obfuscator | String Obfuscator |
| Strip HTML tags | Text Cleaner |
| Stripe Fee Calculator | Payment Fee Calculator |
| Subresource Integrity Generator | Hash and HMAC |
| Subtitle Edit (basic fixes) | Subtitle Studio |
| Sunburst Generator | Sunburst Generator |
| SunCalc | Sunrise, Sun and Moon |
| SVG Background Remover | SVG Background Remover |
| SVG Minifier | SVG Minifier |
| SVG placeholder generator | Placeholder Image |
| SVG to Compose | SVG, VectorDrawable and Compose |
| SVG to PNG Converter | SVG to PNG |
| SVG to React Component Converter | SVG to React |
| SVG Viewer | SVG Viewer |
| SVG-Edit | Vector Editor |
| SVG-Edit | SVG-Edit Vector Editor |
| SVG.js playground (JSFiddle, CodePen) | SVG.js Editor |
| svg2vector | SVG, VectorDrawable and Compose |
| Swagger Editor (viewing) | OpenAPI Viewer |
| SWFTools | SWF Inspector |
| Symbolab (basic) | Algebra Solver |
| Symbolab calculus | Calculus Solver |
| Syntax highlighter | Syntax Highlighter |
| Table converter | Table Converter |
| Tableau Public (simple dashboards) | Data Dashboards |
| Tables from scans to CSV | Table from Picture |
| Tailwind cheat sheet sites | Tailwind Cheat Sheet |
| Tailwind Colors | Tailwind Colours |
| Temperature converter | Unit Converter |
| Tera Term log | Data Logger |
| Terraform architecture designer | Terraform Architecture |
| Terraform AWS Module Generator | Config File Generator |
| Test data generator | Mock Data Generator |
| Text Compare | Diff Checker |
| Text repeater | Text Repeater |
| Text Reverser | Text Reverser |
| Text Shadow | Text Shadow |
| Text to NATO alphabet | NATO Phonetic Alphabet |
| tfsec | Kubernetes, Compose, Terraform and Dockerfile Checker |
| The True Size Of (thetruesize.com) | Map Maker |
| Theatre.js Studio | Animation Studio (Theatre.js) |
| Thermodynamic cycle simulators | Engine and Power Cycles |
| Thorium Reader and Foliate (reading with notes and search) | Ebook Studio |
| Thread and fastener designer | Thread Profile Designer |
| Three.js Editor | three.js Editor |
| ThreeJSTreeGen | Tree Generator |
| TI Filter Design Tool | Filter Designer |
| Time ago calculator | Dates & Times |
| Time sheet calculator | Time Sheet Calculator |
| Time tracker | Time Tracker |
| timeanddate.com meeting planner | Time Zone Planner |
| timeanddate.com sun calculator | Sunrise, Sun and Moon |
| Timecode calculators | Timecode Calculator |
| Timetable / exam planner | Exam & Study Planner |
| Tinkercad Circuits | Circuit Simulator |
| TLS checker | SSL Certificate Checker |
| Tolerance stack-up analyser | Tolerance Stack-up |
| TOML to YAML | Data Format Converter |
| Toon Boom Storyboard Pro (panels with layers, camera moves, animatics) | Storyboard Studio |
| toPhonetics | IPA and Shavian |
| Touch screen test | Touch & Stylus Tester |
| Traefik Config Generator | Config File Generator |
| transform.tools HTML to JSX | HTML to JSX |
| Transformer Calculator | Transformer Size |
| Transformer Size Calculator | Transformer Size |
| Transition | Transition |
| Tricount | Bill Splitter |
| TripIt | Trip Planner |
| Truss and frame analyser | Truss and Frame Analyser |
| TSL Node Editor | TSL Node Editor |
| Turbo C | DOS Workshop |
| Turbo Pascal | DOS Workshop |
| TXT lookup | DNS Lookup |
| typescale.com | Type Scale |
| Typing.com | Touch Typing Tutor |
| TypingClub | Touch Typing Tutor |
| Typora | Markdown Editor |
| ULID generator | UUID and ID Generator |
| uMap | Map Maker |
| Unbind (Office XP and 2003) | Binder |
| Unicode text styles | Fancy Text Styles |
| unicode-table.com | Glyph Browser |
| Unison and FreeFileSync two-way sync (simple use) | Briefcase |
| Unit converter | Unit Converter |
| Unix Timestamp Converter | Unix Timestamp |
| unscreen-style background replacement for studio shots | Green Screen Editor |
| Unsplash and Pexels apps | Asset Finder |
| untools thinking tools | Thinking Tools |
| UPS Capacity Calculator | UPS Sizing and Runtime |
| UPS Runtime Calculator | UPS Sizing and Runtime |
| URDF editor | URDF Editor |
| URL extractor | Extract from Text |
| USB descriptor file inspector | USB Descriptor Inspector |
| UTF-8 Decoder | UTF-8 Bytes |
| Utopia fluid type calculator | Type Scale |
| UUID & GUID Generator | UUID and ID Generator |
| Vellum and Reedsy Studio (a manuscript into a book) | Ebook Studio |
| Vibration spectrum analyser | Vibration Spectrum Analyser |
| viewstl.com | 3D Model and G-code Viewer |
| Visual regular expression debugger | Regex Debugger |
| Visual SQL query builder | Visual SQL Query Builder |
| Visualping and changedetection.io (watching pages) | RSS Studio |
| Vite Config Generator | Config File Generator |
| Voice recorder sites | Screen and Voice Recorder |
| VRAM calculator | AI Cost & VRAM Calculator |
| W3C Feed Validator | RSS Studio |
| Wakamai Fondue | Font File Explorer |
| WakeOnLAN apps | Wake-on-LAN |
| wakeonlan command | Wake-on-LAN |
| Wallet by BudgetBakers | Money Tracker |
| Wanderlog | Trip Planner |
| Wave Generator | Wave Generator |
| web2pdfconvert | Web Page to PDF |
| WebAssembly inspector | WebAssembly Inspector |
| WebAssembly playground | WebAssembly Playground |
| Webcam test | Webcam & Microphone Tester |
| webhook.site | Mock API Server and Webhook Catcher |
| Webpack Config Generator | Config File Generator |
| WebQC equation balancer | Chemistry Solver |
| WebQC molar mass | Molar Mass Calculator |
| WebRTC leak test | WebRTC Leak Check |
| Website down checker | Website Status |
| websocat | WebSocket and SSE Client |
| Week number | Dates & Times |
| Weibull analysis | Weibull Analysis |
| wget --mirror | Website Copier |
| What is my IP | IP Lookup |
| Whisper dictation | Transcription and Subtitles |
| WHOIS lookup | Domain WHOIS and Expiry |
| WiFi QR code generator | QR Code Generator |
| WinDirStat | Disk Usage |
| Windows Briefcase | Briefcase |
| Windows clipboard history | Clipboard History |
| Windows Search | Offline Search |
| Winmail.dat openers | Email Studio |
| WinMerge (folders) | Folder Compare |
| WinRAR (opening RAR) | Archive Studio |
| Wire gauge converters | Wire Gauge Chart |
| WireGuard config generators | WireGuard Config Generator |
| Wiring harness designer | Wiring Harness Designer |
| Wokwi (Uno, Mega, ATtiny85, Pico and ESP32) | Circuit Simulator |
| Wolfram Alpha calculus (basic) | Calculus Solver |
| Word compare | Diff Checker |
| Word mail merge | Certificates, Badges and Labels |
| Word to text | Document to Text |
| World Time Buddy | Time Zone Planner |
| XMind (simple mind maps) | Notes |
| XML diff | Diff Checker |
| XML Formatter | XML Formatter |
| XML Schema documentation generators (xs3p, DocFlex) | XML & JSON Studio |
| XML to JSON | Data Format Converter |
| XPath tester | XPath and CSS Selector Tester |
| xsd.exe, xjc and quicktype (classes from schemas) | XML & JSON Studio |
| XSLT transform | XSLT Transformer |
| Yahoo Pipes and Feed Informer (joining and filtering) | RSS Studio |
| YAML prettify | YAML Formatter |
| YAML to JSON Converter | YAML ↔ JSON |
| YAML to TOML | Data Format Converter |

### Not included

- **AI Dashboard Generator**: Depends on a hosted AI model to write its insights; there is no faithful offline equivalent.
- **Projector model database (ProjectorCentral)**: A catalogue of thousands of projectors needs constant updating from a web service; enter the throw ratio from the projector’s data sheet instead.
- **Ping and traceroute (DNS Checker)**: They need raw network sockets or administrator rights; Port Checker tests TCP reachability without either.
- **Reverse IP lookup (DNS Checker)**: Listing the sites on an address needs a commercial crawl database that changes daily; IP Lookup shows the owner from the registries, and IP Geolocation reads a DB-IP or MaxMind file you import.
- **Website speed test and blocklist checks (DNS Checker)**: They depend on measurement servers or blocklist operators that restrict automated queries.
- **Camera video recorder (IT Tools)**: Webcam & Microphone Tester previews cameras and saves stills, and Transcribe records dictation; long video recordings are better left to your system’s camera app.
- **Code formatters for C, Go and Python (freecodeformat)**: Each would add a compiler-sized WebAssembly download; use the language’s own formatter (clang-format, gofmt, ruff format).
- **Games and astrology calculators (CalcPanel)**: Outside the scope of a developer and engineering toolbox. Health and sports calculators are in the calculator library.
- **Medicine dose calculators (Omni Calculator: drug dosage, IV drip rate, insulin, paediatric doses)**: A wrong dose can cause serious harm, and safe dosing depends on the product label and a clinician’s judgement, so these are deliberately left out.
- **Omni Calculator: most of its 3,700 calculators**: The library covers about 220 of the most used ones in 18 categories, each solvable for any value; niche ones can be built in the Math Evaluator.
- **Omni Calculator: currency and live-price calculators**: They need exchange rates and prices from the internet; Benchtop’s calculators work offline.
- **Pantone colour lookup**: Pantone colour data is proprietary; Colour Converter covers RGB, HSL, HSV, CMYK and Lab.
- **CyberChef: Automated Validation Test Op**: An internal helper of CyberChef’s own test suite; every other CyberChef operation is in the Recipe tool.
- **AI writing tools (TinyWow: paraphraser, essay, story and e-mail writers, summariser, AI chat)**: They need a large language model, and Benchtop leaves LLM tools out by design. AI utilities that need no model are in: Token Counter, AI Cost & VRAM Calculator, Chat Text Tools and AI Image Metadata Check.
- **PlayCanvas Editor**: The editor runs against PlayCanvas’s hosted project service; the open-source engine alone has no editor.
- **LidoJS**: Its published packages carry no licence, so they cannot be redistributed.
- **WordNet dictionary**: The WordNet database would add about 30 MB to every installer; Spell Checker suggests spellings offline.
- **Chanakya, Shree-Lipi, Nudi and Baraha font converters**: Each legacy font uses its own glyph layout, and no mapping could be verified against real documents for this release; Kruti Dev 010 ⇄ Unicode is included.

### Differences from the web versions

- **llms.txt Generator** cannot fetch a sitemap; paste the sitemap XML instead.
- **HTML Playground** previews HTML and CSS, but scripts do not run in the preview (Bootstrap styles work; its interactive components need your real page).
- **CSS to Tailwind** converts declarations to utility classes but does not render the result to compare it visually.
- **Bootstrap Theme Builder** compiles Bootstrap 5.3.9 itself with Dart Sass; it ships five original starting themes rather than third-party theme galleries.
