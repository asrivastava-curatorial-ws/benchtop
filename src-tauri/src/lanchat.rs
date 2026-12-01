//! LAN Chat: messages, files, voice, video and screen sharing between Benchtop users on
//! the same network, with no server, account, STUN or TURN anywhere.
//!
//! * Identity: each installation has an Ed25519 key pair (kept in the app data folder).
//!   Two people compare the safety number both screens show to know they reached each
//!   other; after that the key is remembered and a changed key is reported.
//! * Discovery: a signed announcement every few seconds by UDP broadcast and multicast on
//!   port 47820.  Peers can also be added by address when the network blocks broadcasts.
//! * Sessions: TCP with an authenticated key exchange (ephemeral X25519, both sides sign
//!   the transcript with their identity keys) and ChaCha20-Poly1305 for every frame.
//! * Permissions: a first contact, every file and every call must be accepted by the person
//!   receiving it; media and file data for anything not accepted is dropped here.

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use ring::{aead, agreement, digest, hkdf};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::{mpsc, watch};
use tokio::time::timeout;

pub const DISCOVERY_PORT: u16 = 47_820;
const MULTICAST: Ipv4Addr = Ipv4Addr::new(239, 255, 71, 20);
const PROTOCOL: &[u8] = b"benchtop-lanchat-1";
/// Largest plain frame (a file chunk or a slice of a recording).
const MAX_FRAME: usize = 1 << 20;
const FILE_CHUNK: usize = 256 * 1024;
const ANNOUNCE_EVERY: Duration = Duration::from_secs(4);
/// A peer not heard from for this long is no longer listed.
const PEER_EXPIRY: Duration = Duration::from_secs(20);

const KIND_JSON: u8 = 1;
const KIND_FILE: u8 = 2;
const KIND_MEDIA: u8 = 3;

/* ---------------------------------------------------------------- identity -- */

pub struct Identity {
    pair: Ed25519KeyPair,
    public: [u8; 32],
}

impl Identity {
    pub fn generate() -> Result<(Identity, Vec<u8>), String> {
        let document = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
            .map_err(|_| "Could not make a key pair.".to_string())?;
        let bytes = document.as_ref().to_vec();
        Ok((Identity::from_pkcs8(&bytes)?, bytes))
    }

    pub fn from_pkcs8(bytes: &[u8]) -> Result<Identity, String> {
        let pair = Ed25519KeyPair::from_pkcs8(bytes)
            .map_err(|_| "The LAN Chat key is damaged.".to_string())?;
        let mut public = [0u8; 32];
        public.copy_from_slice(pair.public_key().as_ref());
        Ok(Identity { pair, public })
    }

    /// Loads the key from `folder`, making one on first use.
    pub fn load(folder: &Path) -> Result<Identity, String> {
        let file = folder.join("identity.pk8");
        if let Ok(bytes) = std::fs::read(&file) {
            return Identity::from_pkcs8(&bytes);
        }
        crate::files::create_private_dir(folder).map_err(|error| error.to_string())?;
        let (identity, bytes) = Identity::generate()?;
        write_private(&file, &bytes)?;
        Ok(identity)
    }

    pub fn key(&self) -> String {
        B64.encode(self.public)
    }

    fn sign(&self, message: &[u8]) -> Vec<u8> {
        self.pair.sign(message).as_ref().to_vec()
    }
}

fn write_private(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    options
        .open(file)
        .and_then(|mut handle| handle.write_all(bytes))
        .map_err(|error| format!("Could not save {}: {error}", file.display()))
}

fn verify(key: &[u8], message: &[u8], signature: &[u8]) -> bool {
    UnparsedPublicKey::new(&ED25519, key)
        .verify(message, signature)
        .is_ok()
}

/// The number two people read out to each other: the same on both screens, and different
/// for any other pair of keys (60 digits from SHA-256 of the two keys in order).
pub fn safety_number(a: &[u8], b: &[u8]) -> String {
    let (first, second) = if a <= b { (a, b) } else { (b, a) };
    let mut context = digest::Context::new(&digest::SHA256);
    context.update(b"benchtop-lanchat-safety-1");
    context.update(first);
    context.update(second);
    let hash = context.finish();
    hash.as_ref()
        .chunks(2)
        .take(12)
        .map(|pair| {
            format!(
                "{:05}",
                (u32::from(pair[0]) << 8 | u32::from(pair[1])) % 100_000
            )
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/* ------------------------------------------------------------ announcements -- */

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Announcement {
    pub t: String,
    pub name: String,
    pub key: String,
    pub port: u16,
    pub ts: u64,
    pub sig: String,
}

fn announcement_text(name: &str, key: &str, port: u16, ts: u64) -> Vec<u8> {
    let mut text = PROTOCOL.to_vec();
    text.extend_from_slice(format!("|{name}|{key}|{port}|{ts}").as_bytes());
    text
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default()
}

pub fn announce(identity: &Identity, name: &str, port: u16) -> Announcement {
    let key = identity.key();
    let ts = unix_now();
    let sig = B64.encode(identity.sign(&announcement_text(name, &key, port, ts)));
    Announcement {
        t: "benchtop-lanchat".into(),
        name: name.into(),
        key,
        port,
        ts,
        sig,
    }
}

/// The announcement if it is well formed and signed by the key it names.
pub fn check_announcement(bytes: &[u8]) -> Option<Announcement> {
    let value: Announcement = serde_json::from_slice(bytes).ok()?;
    if value.t != "benchtop-lanchat" || value.name.chars().count() > 64 || value.port == 0 {
        return None;
    }
    let key = B64.decode(&value.key).ok()?;
    let sig = B64.decode(&value.sig).ok()?;
    (key.len() == 32
        && verify(
            &key,
            &announcement_text(&value.name, &value.key, value.port, value.ts),
            &sig,
        ))
    .then_some(value)
}

/* ----------------------------------------------------------------- sessions -- */

struct HkdfLen(usize);

impl hkdf::KeyType for HkdfLen {
    fn len(&self) -> usize {
        self.0
    }
}

/// One direction of an encrypted session.
pub struct Cipher {
    key: aead::LessSafeKey,
    counter: u64,
}

impl Cipher {
    fn new(key: &[u8]) -> Result<Cipher, String> {
        let unbound =
            aead::UnboundKey::new(&aead::CHACHA20_POLY1305, key).map_err(|_| "bad key")?;
        Ok(Cipher {
            key: aead::LessSafeKey::new(unbound),
            counter: 0,
        })
    }

    fn nonce(&mut self) -> Result<aead::Nonce, String> {
        let mut bytes = [0u8; 12];
        bytes[4..].copy_from_slice(&self.counter.to_be_bytes());
        self.counter = self
            .counter
            .checked_add(1)
            .ok_or("The session is worn out; reconnect.")?;
        Ok(aead::Nonce::assume_unique_for_key(bytes))
    }

    pub fn seal(&mut self, mut plain: Vec<u8>) -> Result<Vec<u8>, String> {
        let nonce = self.nonce()?;
        self.key
            .seal_in_place_append_tag(nonce, aead::Aad::empty(), &mut plain)
            .map_err(|_| "Could not encrypt.".to_string())?;
        Ok(plain)
    }

    pub fn open(&mut self, mut sealed: Vec<u8>) -> Result<Vec<u8>, String> {
        let nonce = self.nonce()?;
        let length = self
            .key
            .open_in_place(nonce, aead::Aad::empty(), &mut sealed)
            .map_err(|_| {
                "A message failed its integrity check; the connection was closed.".to_string()
            })?
            .len();
        sealed.truncate(length);
        Ok(sealed)
    }
}

pub struct Keys {
    pub peer: [u8; 32],
    pub send: Cipher,
    pub receive: Cipher,
}

fn transcript(role: u8, base: &[u8]) -> Vec<u8> {
    let mut message = vec![role];
    message.extend_from_slice(base);
    message
}

/// The authenticated key exchange.  Initiator: magic, identity, ephemeral key; responder:
/// the same plus its signature of the transcript; initiator: its signature.  Both derive
/// one key per direction with HKDF-SHA256 from the X25519 secret.
pub async fn handshake<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(
    stream: &mut S,
    identity: &Identity,
    initiator: bool,
) -> Result<Keys, String> {
    let rng = SystemRandom::new();
    let ephemeral = agreement::EphemeralPrivateKey::generate(&agreement::X25519, &rng)
        .map_err(|_| "Could not make a session key.")?;
    let mut mine = [0u8; 32];
    mine.copy_from_slice(
        ephemeral
            .compute_public_key()
            .map_err(|_| "Could not make a session key.")?
            .as_ref(),
    );
    let io = |error: std::io::Error| format!("The connection broke during the handshake: {error}");
    let mut hello = PROTOCOL.to_vec();
    hello.extend_from_slice(&identity.public);
    hello.extend_from_slice(&mine);
    let (peer_identity, peer_ephemeral, base);
    if initiator {
        stream.write_all(&hello).await.map_err(io)?;
        let mut reply = vec![0u8; PROTOCOL.len() + 32 + 32 + 64];
        stream.read_exact(&mut reply).await.map_err(io)?;
        if &reply[..PROTOCOL.len()] != PROTOCOL {
            return Err("That address is not a Benchtop LAN Chat.".into());
        }
        let rest = &reply[PROTOCOL.len()..];
        peer_identity = <[u8; 32]>::try_from(&rest[..32]).expect("32 bytes");
        peer_ephemeral = <[u8; 32]>::try_from(&rest[32..64]).expect("32 bytes");
        base = [
            PROTOCOL,
            &mine,
            &peer_ephemeral,
            &identity.public,
            &peer_identity,
        ]
        .concat();
        if !verify(&peer_identity, &transcript(b'R', &base), &rest[64..128]) {
            return Err("The other side could not prove its identity.".into());
        }
        stream
            .write_all(&identity.sign(&transcript(b'I', &base)))
            .await
            .map_err(io)?;
    } else {
        let mut first = vec![0u8; PROTOCOL.len() + 64];
        stream.read_exact(&mut first).await.map_err(io)?;
        if &first[..PROTOCOL.len()] != PROTOCOL {
            return Err("Something that is not Benchtop LAN Chat connected.".into());
        }
        let rest = &first[PROTOCOL.len()..];
        peer_identity = <[u8; 32]>::try_from(&rest[..32]).expect("32 bytes");
        peer_ephemeral = <[u8; 32]>::try_from(&rest[32..64]).expect("32 bytes");
        base = [
            PROTOCOL,
            &peer_ephemeral,
            &mine,
            &peer_identity,
            &identity.public,
        ]
        .concat();
        hello.extend_from_slice(&identity.sign(&transcript(b'R', &base)));
        stream.write_all(&hello).await.map_err(io)?;
        let mut signature = [0u8; 64];
        stream.read_exact(&mut signature).await.map_err(io)?;
        if !verify(&peer_identity, &transcript(b'I', &base), &signature) {
            return Err("The other side could not prove its identity.".into());
        }
    }
    if peer_identity == identity.public {
        return Err("That is this computer's own chat.".into());
    }
    let salt = digest::digest(&digest::SHA256, &base);
    let okm = agreement::agree_ephemeral(
        ephemeral,
        &agreement::UnparsedPublicKey::new(&agreement::X25519, peer_ephemeral),
        |shared| {
            let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, salt.as_ref()).extract(shared);
            let mut out = [0u8; 64];
            prk.expand(&[b"benchtop-lanchat-1 keys"], HkdfLen(64))
                .and_then(|okm| okm.fill(&mut out))
                .map(|_| out)
        },
    )
    .map_err(|_| "The session keys could not be agreed.")?
    .map_err(|_| "The session keys could not be derived.")?;
    let (initiator_to_responder, responder_to_initiator) = okm.split_at(32);
    let (send, receive) = if initiator {
        (initiator_to_responder, responder_to_initiator)
    } else {
        (responder_to_initiator, initiator_to_responder)
    };
    Ok(Keys {
        peer: peer_identity,
        send: Cipher::new(send)?,
        receive: Cipher::new(receive)?,
    })
}

pub async fn write_frame<W: tokio::io::AsyncWrite + Unpin>(
    writer: &mut W,
    cipher: &mut Cipher,
    plain: Vec<u8>,
) -> Result<(), String> {
    let sealed = cipher.seal(plain)?;
    let mut framed = (sealed.len() as u32).to_be_bytes().to_vec();
    framed.extend_from_slice(&sealed);
    writer
        .write_all(&framed)
        .await
        .map_err(|error| error.to_string())
}

pub async fn read_frame<R: tokio::io::AsyncRead + Unpin>(
    reader: &mut R,
    cipher: &mut Cipher,
) -> Result<Vec<u8>, String> {
    let mut length = [0u8; 4];
    reader
        .read_exact(&mut length)
        .await
        .map_err(|error| error.to_string())?;
    let length = u32::from_be_bytes(length) as usize;
    if !(17..=MAX_FRAME + 64).contains(&length) {
        return Err("The other side sent a frame of an impossible size.".into());
    }
    let mut sealed = vec![0u8; length];
    reader
        .read_exact(&mut sealed)
        .await
        .map_err(|error| error.to_string())?;
    cipher.open(sealed)
}

/* -------------------------------------------------------------------- state -- */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub key: String,
    pub name: String,
    pub address: String,
    pub port: u16,
    pub known: bool,
    #[serde(skip)]
    seen: Option<Instant>,
}

#[derive(Default, Serialize, Deserialize, Clone)]
struct Contacts(HashMap<String, Contact>);

#[derive(Serialize, Deserialize, Clone)]
struct Contact {
    name: String,
    added: u64,
}

struct Incoming {
    name: String,
    size: u64,
    file: Option<std::fs::File>,
    part: PathBuf,
    written: u64,
    hasher: digest::Context,
    reported: Instant,
}

#[derive(Default)]
struct SessionState {
    accepted: bool,
    remote_accepted: bool,
    name: String,
    streams_in: HashSet<u8>,
    incoming: HashMap<String, Incoming>,
    outgoing: HashMap<String, PathBuf>,
}

struct Session {
    /// Messages, sent before any queued file or media data.
    tx: mpsc::UnboundedSender<Vec<u8>>,
    /// File chunks and recordings: a short queue, so a large file never fills memory.
    bulk: mpsc::Sender<Vec<u8>>,
    state: Arc<Mutex<SessionState>>,
    safety: String,
    close: Arc<tokio::sync::Notify>,
}

impl Session {
    fn end(&self) {
        self.close.notify_one();
    }
}

struct Chat {
    identity: Arc<Identity>,
    name: String,
    port: u16,
    folder: PathBuf,
    peers: Arc<Mutex<HashMap<String, Peer>>>,
    sessions: Arc<Mutex<HashMap<String, Session>>>,
    contacts: Arc<Mutex<Contacts>>,
    stop: watch::Sender<bool>,
    media: Channel<InvokeResponseBody>,
}

#[derive(Default)]
pub struct LanChatState(tokio::sync::Mutex<Option<Arc<Chat>>>);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poison| poison.into_inner())
}

fn emit(app: &AppHandle, value: Value) {
    let _ = app.emit("lanchat", value);
}

fn load_contacts(folder: &Path) -> Contacts {
    std::fs::read(folder.join("contacts.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_contacts(folder: &Path, contacts: &Contacts) {
    if let Ok(bytes) = serde_json::to_vec_pretty(contacts) {
        let _ = write_private(&folder.join("contacts.json"), &bytes);
    }
}

fn json_frame(value: &Value) -> Vec<u8> {
    let mut frame = vec![KIND_JSON];
    frame.extend_from_slice(value.to_string().as_bytes());
    frame
}

fn file_id() -> String {
    let mut bytes = [0u8; 8];
    let _ = SystemRandom::new().fill(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The folder received files go to.
fn received_folder(app: &AppHandle) -> PathBuf {
    app.path()
        .download_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Benchtop LAN Chat")
}

/* ---------------------------------------------------------------- discovery -- */

fn discovery_socket() -> std::io::Result<UdpSocket> {
    use socket2::{Domain, Protocol, SockAddr, Socket, Type};
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    socket.set_reuse_address(true)?;
    socket.set_broadcast(true)?;
    socket.set_nonblocking(true)?;
    socket.bind(&SockAddr::from(SocketAddr::from((
        [0, 0, 0, 0],
        DISCOVERY_PORT,
    ))))?;
    let _ = socket.join_multicast_v4(&MULTICAST, &Ipv4Addr::UNSPECIFIED);
    let _ = socket.set_multicast_loop_v4(true);
    UdpSocket::from_std(socket.into())
}

/// The directed broadcast address of this computer's LAN (a /24 guess), and the global one.
fn broadcast_targets() -> Vec<SocketAddr> {
    let mut targets = vec![
        SocketAddr::from((Ipv4Addr::BROADCAST, DISCOVERY_PORT)),
        SocketAddr::from((MULTICAST, DISCOVERY_PORT)),
    ];
    if let Some(IpAddr::V4(ip)) = crate::serve::lan_address() {
        let o = ip.octets();
        targets.push(SocketAddr::from(([o[0], o[1], o[2], 255], DISCOVERY_PORT)));
    }
    targets
}

async fn discovery(
    app: AppHandle,
    chat: Arc<Chat>,
    socket: UdpSocket,
    mut stop: watch::Receiver<bool>,
) {
    let mut buffer = vec![0u8; 2048];
    let mut tick = tokio::time::interval(ANNOUNCE_EVERY);
    let own = chat.identity.key();
    loop {
        tokio::select! {
            _ = stop.changed() => return,
            _ = tick.tick() => {
                let message = serde_json::to_vec(&announce(&chat.identity, &chat.name, chat.port)).unwrap_or_default();
                for target in broadcast_targets() {
                    let _ = socket.send_to(&message, target).await;
                }
                let mut changed = false;
                lock(&chat.peers).retain(|_, peer| {
                    let keep = peer.seen.is_some_and(|seen| seen.elapsed() < PEER_EXPIRY);
                    changed |= !keep;
                    keep
                });
                if changed {
                    emit(&app, json!({"type": "peers", "peers": peer_list(&chat)}));
                }
            }
            received = socket.recv_from(&mut buffer) => {
                let Ok((length, from)) = received else { continue };
                let Some(found) = check_announcement(&buffer[..length]) else { continue };
                if found.key == own {
                    continue;
                }
                let known = lock(&chat.contacts).0.contains_key(&found.key);
                let peer = Peer {
                    key: found.key.clone(),
                    name: found.name,
                    address: from.ip().to_string(),
                    port: found.port,
                    known,
                    seen: Some(Instant::now()),
                };
                let fresh = lock(&chat.peers)
                    .insert(found.key, peer.clone())
                    .map_or(true, |old| old.name != peer.name || old.address != peer.address || old.port != peer.port);
                if fresh {
                    emit(&app, json!({"type": "peers", "peers": peer_list(&chat)}));
                }
            }
        }
    }
}

fn peer_list(chat: &Chat) -> Vec<Peer> {
    let mut peers: Vec<Peer> = lock(&chat.peers).values().cloned().collect();
    peers.sort_by_key(|a| a.name.to_lowercase());
    peers
}

/* ------------------------------------------------------------------ session -- */

/// Runs a connected, authenticated session until either side closes it.
async fn run_session(
    app: AppHandle,
    chat: Arc<Chat>,
    stream: TcpStream,
    keys: Keys,
    initiator: bool,
) {
    let key = B64.encode(keys.peer);
    let safety = safety_number(&chat.identity.public, &keys.peer);
    let known = lock(&chat.contacts).0.contains_key(&key);
    let peer_name = lock(&chat.peers)
        .get(&key)
        .map(|peer| peer.name.clone())
        .or_else(|| lock(&chat.contacts).0.get(&key).map(|c| c.name.clone()))
        .unwrap_or_else(|| "Unknown".into());
    let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let (bulk, mut bulk_rx) = mpsc::channel::<Vec<u8>>(32);
    let close = Arc::new(tokio::sync::Notify::new());
    let state = Arc::new(Mutex::new(SessionState {
        // Whoever starts a chat has chosen to; a known contact is accepted as before.
        accepted: initiator || known,
        name: peer_name.clone(),
        ..SessionState::default()
    }));
    if let Some(old) = lock(&chat.sessions).insert(
        key.clone(),
        Session {
            tx: tx.clone(),
            bulk: bulk.clone(),
            state: state.clone(),
            safety: safety.clone(),
            close: close.clone(),
        },
    ) {
        old.end();
    }
    let Keys {
        mut send,
        mut receive,
        ..
    } = keys;
    let (mut reader, mut writer) = stream.into_split();
    let accepted_now = lock(&state).accepted;
    // Say who we are and whether we accept; the other side shows "waiting" until we do.
    let _ = tx.send(json_frame(
        &json!({"type": "hello", "name": chat.name, "accepted": accepted_now}),
    ));
    emit(
        &app,
        json!({"type": "session", "key": key, "name": peer_name, "safety": safety, "accepted": accepted_now, "known": known, "initiator": initiator}),
    );
    let writer_task = tokio::spawn(async move {
        loop {
            let plain = tokio::select! {
                biased;
                Some(plain) = rx.recv() => plain,
                Some(plain) = bulk_rx.recv() => plain,
                else => break,
            };
            if write_frame(&mut writer, &mut send, plain).await.is_err() {
                break;
            }
        }
        let _ = writer.shutdown().await;
    });
    let mut stop = chat.stop.subscribe();
    let reason = loop {
        let frame = tokio::select! {
            _ = stop.changed() => break "LAN Chat stopped.".to_string(),
            _ = close.notified() => break "Disconnected.".to_string(),
            frame = read_frame(&mut reader, &mut receive) => frame,
        };
        let plain = match frame {
            Ok(plain) if !plain.is_empty() => plain,
            Ok(_) => continue,
            Err(error) => break error,
        };
        if let Err(error) = dispatch(&app, &chat, &key, &state, &tx, &bulk, plain) {
            break error;
        }
    };
    // Only remove the entry if it is still this session (a reconnect may have replaced it).
    {
        let mut sessions = lock(&chat.sessions);
        if sessions
            .get(&key)
            .is_some_and(|session| Arc::ptr_eq(&session.state, &state))
        {
            sessions.remove(&key);
        }
    }
    for (id, incoming) in lock(&state).incoming.drain() {
        drop(incoming.file);
        let _ = std::fs::remove_file(&incoming.part);
        emit(
            &app,
            json!({"type": "file-failed", "key": key, "id": id, "message": "The connection closed."}),
        );
    }
    writer_task.abort();
    emit(
        &app,
        json!({"type": "closed", "key": key, "reason": reason}),
    );
}

fn dispatch(
    app: &AppHandle,
    chat: &Arc<Chat>,
    key: &str,
    state: &Arc<Mutex<SessionState>>,
    tx: &mpsc::UnboundedSender<Vec<u8>>,
    bulk: &mpsc::Sender<Vec<u8>>,
    plain: Vec<u8>,
) -> Result<(), String> {
    let accepted = lock(state).accepted;
    match plain[0] {
        KIND_JSON => {
            let value: Value = serde_json::from_slice(&plain[1..])
                .map_err(|_| "The other side sent a damaged message.")?;
            let kind = value
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            match kind.as_str() {
                "hello" => {
                    let name: String = value
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("Unknown")
                        .chars()
                        .filter(|c| !c.is_control())
                        .take(64)
                        .collect();
                    let remote_accepted = value
                        .get("accepted")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    {
                        let mut s = lock(state);
                        s.name = name.clone();
                        s.remote_accepted = remote_accepted;
                    }
                    emit(
                        app,
                        json!({"type": "hello", "key": key, "name": name, "accepted": remote_accepted}),
                    );
                }
                // Nothing but the greeting is taken from someone this user has not accepted.
                _ if !accepted => {}
                "file-offer" => {
                    let id = value
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    let name = crate::safe_file_name(
                        value.get("name").and_then(Value::as_str).unwrap_or("file"),
                    );
                    let size = value.get("size").and_then(Value::as_u64).unwrap_or(0);
                    if id.len() != 16 || !id.chars().all(|c| c.is_ascii_hexdigit()) {
                        return Ok(());
                    }
                    lock(state).incoming.insert(
                        id.clone(),
                        Incoming {
                            name: name.clone(),
                            size,
                            file: None,
                            part: PathBuf::new(),
                            written: 0,
                            hasher: digest::Context::new(&digest::SHA256),
                            reported: Instant::now(),
                        },
                    );
                    emit(
                        app,
                        json!({"type": "file-offer", "key": key, "id": id, "name": name, "size": size}),
                    );
                }
                "file-accept" | "file-decline" => {
                    let id = value
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    let path = lock(state).outgoing.remove(&id);
                    if let Some(path) = path {
                        if kind == "file-accept" {
                            tokio::spawn(send_file(
                                app.clone(),
                                key.to_string(),
                                tx.clone(),
                                bulk.clone(),
                                id,
                                path,
                            ));
                        } else {
                            emit(app, json!({"type": "file-declined", "key": key, "id": id}));
                        }
                    }
                }
                "file-done" => {
                    let id = value
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    let expected = value
                        .get("sha256")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    let incoming = lock(state).incoming.remove(&id);
                    if let Some(incoming) = incoming {
                        finish_file(app, key, &id, incoming, &expected);
                    }
                }
                "call-accept" | "call-end" | "call-decline" => {
                    if kind == "call-end" {
                        if let Some(stream) = value.get("stream").and_then(Value::as_u64) {
                            lock(state).streams_in.remove(&(stream as u8));
                        }
                    }
                    emit(
                        app,
                        json!({"type": "message", "key": key, "message": value}),
                    );
                }
                "text" | "call-offer" | "typing" | "read" => {
                    emit(
                        app,
                        json!({"type": "message", "key": key, "message": value}),
                    );
                }
                _ => {}
            }
        }
        KIND_FILE if accepted => {
            if plain.len() < 17 {
                return Ok(());
            }
            let id: String = plain[1..9].iter().map(|b| format!("{b:02x}")).collect();
            let offset = u64::from_be_bytes(plain[9..17].try_into().expect("8 bytes"));
            let data = &plain[17..];
            let mut guard = lock(state);
            let Some(incoming) = guard.incoming.get_mut(&id) else {
                return Ok(());
            };
            let Some(file) = incoming.file.as_mut() else {
                // Data for a file this user has not accepted is dropped.
                return Ok(());
            };
            if offset != incoming.written || incoming.written + data.len() as u64 > incoming.size {
                return Err("A file arrived out of order; the connection was closed.".into());
            }
            use std::io::Write;
            file.write_all(data)
                .map_err(|error| format!("Could not save the file: {error}"))?;
            incoming.hasher.update(data);
            incoming.written += data.len() as u64;
            if incoming.reported.elapsed() > Duration::from_millis(250) {
                incoming.reported = Instant::now();
                emit(
                    app,
                    json!({"type": "file-progress", "key": key, "id": id, "done": incoming.written, "size": incoming.size, "incoming": true}),
                );
            }
        }
        KIND_MEDIA if accepted => {
            if plain.len() < 2 || !lock(state).streams_in.contains(&plain[1]) {
                // Media for a call this user has not accepted is dropped.
                return Ok(());
            }
            let key_bytes = key.as_bytes();
            let mut packet = Vec::with_capacity(plain.len() + key_bytes.len() + 2);
            packet.push(key_bytes.len() as u8);
            packet.extend_from_slice(key_bytes);
            packet.extend_from_slice(&plain[1..]);
            let _ = chat.media.send(InvokeResponseBody::Raw(packet));
        }
        _ => {}
    }
    Ok(())
}

fn finish_file(app: &AppHandle, key: &str, id: &str, mut incoming: Incoming, expected: &str) {
    let Some(file) = incoming.file.take() else {
        return;
    };
    drop(file);
    let actual: String = incoming
        .hasher
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if incoming.written != incoming.size || !actual.eq_ignore_ascii_case(expected) {
        let _ = std::fs::remove_file(&incoming.part);
        emit(
            app,
            json!({"type": "file-failed", "key": key, "id": id, "message": "The file arrived damaged and was deleted."}),
        );
        return;
    }
    let folder = incoming
        .part
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let target = crate::apps::unique_path(&folder, &incoming.name);
    match std::fs::rename(&incoming.part, &target) {
        Ok(()) => emit(
            app,
            json!({"type": "file-received", "key": key, "id": id, "name": incoming.name, "path": target.display().to_string(), "size": incoming.size}),
        ),
        Err(error) => emit(
            app,
            json!({"type": "file-failed", "key": key, "id": id, "message": error.to_string()}),
        ),
    }
}

async fn send_file(
    app: AppHandle,
    key: String,
    tx: mpsc::UnboundedSender<Vec<u8>>,
    bulk: mpsc::Sender<Vec<u8>>,
    id: String,
    path: PathBuf,
) {
    let result: Result<(), String> = async {
        let mut file = tokio::fs::File::open(&path).await.map_err(|error| error.to_string())?;
        let size = file.metadata().await.map_err(|error| error.to_string())?.len();
        let id_bytes: Vec<u8> = (0..8)
            .map(|i| u8::from_str_radix(&id[i * 2..i * 2 + 2], 16).unwrap_or_default())
            .collect();
        let mut hasher = digest::Context::new(&digest::SHA256);
        let mut offset = 0u64;
        let mut buffer = vec![0u8; FILE_CHUNK];
        let mut reported = Instant::now();
        loop {
            let read = file.read(&mut buffer).await.map_err(|error| error.to_string())?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
            let mut frame = vec![KIND_FILE];
            frame.extend_from_slice(&id_bytes);
            frame.extend_from_slice(&offset.to_be_bytes());
            frame.extend_from_slice(&buffer[..read]);
            // Waits while the queue is full, so a large file never fills memory.
            bulk.send(frame).await.map_err(|_| "The connection closed.".to_string())?;
            offset += read as u64;
            if reported.elapsed() > Duration::from_millis(250) {
                reported = Instant::now();
                emit(&app, json!({"type": "file-progress", "key": key, "id": id, "done": offset, "size": size, "incoming": false}));
            }
        }
        let sha: String = hasher.finish().as_ref().iter().map(|b| format!("{b:02x}")).collect();
        tx.send(json_frame(&json!({"type": "file-done", "id": id, "sha256": sha})))
            .map_err(|_| "The connection closed.".to_string())?;
        emit(&app, json!({"type": "file-sent", "key": key, "id": id, "size": size}));
        Ok(())
    }
    .await;
    if let Err(message) = result {
        emit(
            &app,
            json!({"type": "file-failed", "key": key, "id": id, "message": message}),
        );
    }
}

async fn accept_loop(
    app: AppHandle,
    chat: Arc<Chat>,
    listener: TcpListener,
    mut stop: watch::Receiver<bool>,
) {
    loop {
        let (mut stream, _) = tokio::select! {
            _ = stop.changed() => return,
            accepted = listener.accept() => match accepted {
                Ok(pair) => pair,
                Err(_) => continue,
            },
        };
        let app = app.clone();
        let chat = chat.clone();
        tokio::spawn(async move {
            let _ = stream.set_nodelay(true);
            match timeout(
                Duration::from_secs(10),
                handshake(&mut stream, &chat.identity, false),
            )
            .await
            {
                Ok(Ok(keys)) => run_session(app, chat, stream, keys, false).await,
                Ok(Err(message)) => emit(&app, json!({"type": "error", "message": message})),
                Err(_) => {}
            }
        });
    }
}

/* ----------------------------------------------------------------- commands -- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatInfo {
    pub key: String,
    pub name: String,
    pub port: u16,
    pub address: Option<String>,
    pub peers: Vec<Peer>,
    pub contacts: Vec<(String, String)>,
    pub discovery: bool,
    pub folder: String,
}

fn info(app: &AppHandle, chat: &Chat, discovery: bool) -> ChatInfo {
    ChatInfo {
        key: chat.identity.key(),
        name: chat.name.clone(),
        port: chat.port,
        address: crate::serve::lan_address().map(|ip| ip.to_string()),
        peers: peer_list(chat),
        contacts: lock(&chat.contacts)
            .0
            .iter()
            .map(|(key, contact)| (key.clone(), contact.name.clone()))
            .collect(),
        discovery,
        folder: received_folder(app).display().to_string(),
    }
}

async fn current(state: &LanChatState) -> Result<Arc<Chat>, String> {
    state
        .0
        .lock()
        .await
        .clone()
        .ok_or_else(|| "Start LAN Chat first.".to_string())
}

/// Starts listening and announcing (or returns the running chat).  `media` receives the
/// accepted calls' recordings as [key length][key][stream][bytes].
#[tauri::command]
pub async fn lanchat_start(
    app: AppHandle,
    name: String,
    port: Option<u16>,
    media: Channel<InvokeResponseBody>,
    state: State<'_, LanChatState>,
) -> Result<ChatInfo, String> {
    let mut guard = state.0.lock().await;
    if let Some(chat) = guard.as_ref() {
        return Ok(info(&app, chat, true));
    }
    let name: String = name
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect::<String>()
        .trim()
        .to_string();
    let name = if name.is_empty() {
        "Benchtop".to_string()
    } else {
        name
    };
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("lanchat");
    let identity = Arc::new(Identity::load(&folder)?);
    let listener = match TcpListener::bind(SocketAddr::from((
        [0, 0, 0, 0],
        port.unwrap_or(DISCOVERY_PORT + 1),
    )))
    .await
    {
        Ok(listener) => listener,
        Err(_) => TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], 0)))
            .await
            .map_err(|error| format!("Could not listen for chats: {error}"))?,
    };
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let (stop, _) = watch::channel(false);
    let chat = Arc::new(Chat {
        identity,
        name,
        port,
        contacts: Arc::new(Mutex::new(load_contacts(&folder))),
        folder,
        peers: Arc::new(Mutex::new(HashMap::new())),
        sessions: Arc::new(Mutex::new(HashMap::new())),
        stop,
        media,
    });
    tokio::spawn(accept_loop(
        app.clone(),
        chat.clone(),
        listener,
        chat.stop.subscribe(),
    ));
    let discovery_on = match discovery_socket() {
        Ok(socket) => {
            tokio::spawn(discovery(
                app.clone(),
                chat.clone(),
                socket,
                chat.stop.subscribe(),
            ));
            true
        }
        Err(_) => false,
    };
    let result = info(&app, &chat, discovery_on);
    *guard = Some(chat);
    Ok(result)
}

#[tauri::command]
pub async fn lanchat_stop(state: State<'_, LanChatState>) -> Result<(), String> {
    if let Some(chat) = state.0.lock().await.take() {
        let _ = chat.stop.send(true);
        for (_, session) in lock(&chat.sessions).drain() {
            session.end();
        }
    }
    Ok(())
}

/// Connects to a peer: its key (as discovered) or an address ("192.168.1.20:47821").
#[tauri::command]
pub async fn lanchat_connect(
    app: AppHandle,
    target: String,
    state: State<'_, LanChatState>,
) -> Result<(), String> {
    let chat = current(&state).await?;
    let target = target.trim().to_string();
    let (address, expected) = match lock(&chat.peers).get(&target) {
        Some(peer) => (
            format!("{}:{}", peer.address, peer.port),
            Some(peer.key.clone()),
        ),
        None => (
            if target.contains(':') {
                target.clone()
            } else {
                format!("{target}:{}", DISCOVERY_PORT + 1)
            },
            None,
        ),
    };
    let addresses: Vec<SocketAddr> = tokio::net::lookup_host(address.as_str())
        .await
        .map_err(|_| format!("{address} is not an address on this network."))?
        .collect();
    let first = addresses.first().copied().ok_or("No address.")?;
    let mut stream = timeout(Duration::from_secs(6), TcpStream::connect(first))
        .await
        .map_err(|_| {
            format!(
                "{address} did not answer. Is LAN Chat open there, and does the firewall allow it?"
            )
        })?
        .map_err(|error| format!("Could not reach {address}: {error}"))?;
    let _ = stream.set_nodelay(true);
    let keys = timeout(
        Duration::from_secs(10),
        handshake(&mut stream, &chat.identity, true),
    )
    .await
    .map_err(|_| "The other side did not finish the handshake.".to_string())??;
    if let Some(expected) = expected {
        if B64.encode(keys.peer) != expected {
            return Err("The computer that answered is not the one that announced itself. Nothing was sent.".into());
        }
    }
    tokio::spawn(run_session(app, chat, stream, keys, true));
    Ok(())
}

/// Accepts (and remembers) or declines a first contact.
#[tauri::command]
pub async fn lanchat_accept(
    key: String,
    accept: bool,
    state: State<'_, LanChatState>,
) -> Result<(), String> {
    let chat = current(&state).await?;
    let sessions = lock(&chat.sessions);
    let session = sessions
        .get(&key)
        .ok_or("That chat is no longer connected.")?;
    if accept {
        let name = {
            let mut s = lock(&session.state);
            s.accepted = true;
            s.name.clone()
        };
        lock(&chat.contacts).0.insert(
            key.clone(),
            Contact {
                name,
                added: unix_now(),
            },
        );
        save_contacts(&chat.folder, &lock(&chat.contacts));
        if let Some(peer) = lock(&chat.peers).get_mut(&key) {
            peer.known = true;
        }
        let _ = session.tx.send(json_frame(
            &json!({"type": "hello", "name": chat.name, "accepted": true}),
        ));
    } else {
        let _ = session.tx.send(json_frame(
            &json!({"type": "hello", "name": chat.name, "accepted": false}),
        ));
        // Let the refusal go out before the connection closes.
        let close = session.close.clone();
        drop(sessions);
        lock(&chat.sessions).remove(&key);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            close.notify_one();
        });
    }
    Ok(())
}

/// Sends a message: {type: "text" | "call-offer" | "call-accept" | "call-decline" | "call-end" | "typing" | "read", …}.
#[tauri::command]
pub async fn lanchat_send(
    key: String,
    message: Value,
    state: State<'_, LanChatState>,
) -> Result<(), String> {
    let chat = current(&state).await?;
    let kind = message
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !matches!(
        kind,
        "text" | "call-offer" | "call-accept" | "call-decline" | "call-end" | "typing" | "read"
    ) {
        return Err("That kind of message cannot be sent.".into());
    }
    if message.to_string().len() > 64 * 1024 {
        return Err("The message is too long (64 kB at most).".into());
    }
    let sessions = lock(&chat.sessions);
    let session = sessions.get(&key).ok_or("That person is not connected.")?;
    {
        let mut s = lock(&session.state);
        if !s.accepted {
            return Err("Accept the chat first.".into());
        }
        // Accepting a call lets that stream's media through.
        if kind == "call-accept" {
            if let Some(stream) = message.get("stream").and_then(Value::as_u64) {
                s.streams_in.insert(stream as u8);
            }
        }
        if kind == "call-end" || kind == "call-decline" {
            if let Some(stream) = message.get("stream").and_then(Value::as_u64) {
                s.streams_in.remove(&(stream as u8));
            }
        }
    }
    session
        .tx
        .send(json_frame(&message))
        .map_err(|_| "That person is no longer connected.".to_string())
}

/// Offers a file chosen in the "Open" dialog; it is sent once the other side accepts.
#[tauri::command]
pub async fn lanchat_send_file(
    app: AppHandle,
    key: String,
    token: String,
    state: State<'_, LanChatState>,
    picked: State<'_, crate::files::PickedFiles>,
) -> Result<String, String> {
    let chat = current(&state).await?;
    let path = picked.path(&token).ok_or("Choose the file again.")?;
    let size = std::fs::metadata(&path)
        .map_err(|error| error.to_string())?
        .len();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    let id = file_id();
    let sessions = lock(&chat.sessions);
    let session = sessions.get(&key).ok_or("That person is not connected.")?;
    if !lock(&session.state).accepted {
        return Err("Accept the chat first.".into());
    }
    lock(&session.state).outgoing.insert(id.clone(), path);
    session
        .tx
        .send(json_frame(
            &json!({"type": "file-offer", "id": id, "name": name, "size": size}),
        ))
        .map_err(|_| "That person is no longer connected.".to_string())?;
    emit(
        &app,
        json!({"type": "file-offered", "key": key, "id": id, "name": name, "size": size}),
    );
    Ok(id)
}

/// Accepts or declines a file offered by a peer.
#[tauri::command]
pub async fn lanchat_file_answer(
    app: AppHandle,
    key: String,
    id: String,
    accept: bool,
    state: State<'_, LanChatState>,
) -> Result<(), String> {
    let chat = current(&state).await?;
    let sessions = lock(&chat.sessions);
    let session = sessions.get(&key).ok_or("That person is not connected.")?;
    if accept {
        let folder = received_folder(&app);
        std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        let mut s = lock(&session.state);
        let incoming = s
            .incoming
            .get_mut(&id)
            .ok_or("That file is no longer offered.")?;
        let part = crate::apps::unique_path(&folder, &format!("{}.part", incoming.name));
        incoming.file = Some(std::fs::File::create(&part).map_err(|error| error.to_string())?);
        incoming.part = part;
    } else {
        lock(&session.state).incoming.remove(&id);
    }
    session
        .tx
        .send(json_frame(
            &json!({"type": if accept { "file-accept" } else { "file-decline" }, "id": id}),
        ))
        .map_err(|_| "That person is no longer connected.".to_string())
}

/// A slice of a call's recording.  Raw body; headers x-key and x-stream.
#[tauri::command]
pub async fn lanchat_media(
    request: Request<'_>,
    state: State<'_, LanChatState>,
) -> Result<(), String> {
    let chat = current(&state).await?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Send the recording as raw bytes.".into());
    };
    if bytes.len() > MAX_FRAME - 2 {
        return Err("That slice is too large.".into());
    }
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_string()
    };
    let key = percent_encoding::percent_decode_str(&header("x-key"))
        .decode_utf8_lossy()
        .into_owned();
    let stream: u8 = header("x-stream")
        .parse()
        .map_err(|_| "Missing stream number.")?;
    let bulk = lock(&chat.sessions)
        .get(&key)
        .filter(|session| lock(&session.state).accepted)
        .map(|session| session.bulk.clone())
        .ok_or("That person is not connected.")?;
    let mut frame = Vec::with_capacity(bytes.len() + 2);
    frame.push(KIND_MEDIA);
    frame.push(stream);
    frame.extend_from_slice(bytes);
    bulk.send(frame)
        .await
        .map_err(|_| "That person is no longer connected.".to_string())
}

#[tauri::command]
pub async fn lanchat_disconnect(key: String, state: State<'_, LanChatState>) -> Result<(), String> {
    let chat = current(&state).await?;
    if let Some(session) = lock(&chat.sessions).remove(&key) {
        session.end();
    }
    Ok(())
}

/// Forgets a contact: the next chat with that key must be accepted again.
#[tauri::command]
pub async fn lanchat_forget(key: String, state: State<'_, LanChatState>) -> Result<(), String> {
    let chat = current(&state).await?;
    lock(&chat.contacts).0.remove(&key);
    save_contacts(&chat.folder, &lock(&chat.contacts));
    if let Some(peer) = lock(&chat.peers).get_mut(&key) {
        peer.known = false;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub key: String,
    pub name: String,
    pub safety: String,
    pub accepted: bool,
    pub remote_accepted: bool,
}

#[tauri::command]
pub async fn lanchat_sessions(state: State<'_, LanChatState>) -> Result<Vec<SessionInfo>, String> {
    let chat = current(&state).await?;
    let sessions = lock(&chat.sessions);
    Ok(sessions
        .iter()
        .map(|(key, session)| {
            let s = lock(&session.state);
            SessionInfo {
                key: key.clone(),
                name: s.name.clone(),
                safety: session.safety.clone(),
                accepted: s.accepted,
                remote_accepted: s.remote_accepted,
            }
        })
        .collect())
}

/// Stops LAN Chat when Benchtop quits.
pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<LanChatState>() {
        if let Ok(mut guard) = state.0.try_lock() {
            if let Some(chat) = guard.take() {
                let _ = chat.stop.send(true);
                for (_, session) in lock(&chat.sessions).drain() {
                    session.end();
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn announcements_are_signed() {
        let (identity, _) = Identity::generate().unwrap();
        let message = announce(&identity, "Lab PC", 47821);
        let bytes = serde_json::to_vec(&message).unwrap();
        assert_eq!(check_announcement(&bytes), Some(message.clone()));
        let mut forged = message.clone();
        forged.name = "Someone else".into();
        assert!(check_announcement(&serde_json::to_vec(&forged).unwrap()).is_none());
        let mut moved = message;
        moved.port = 9;
        assert!(check_announcement(&serde_json::to_vec(&moved).unwrap()).is_none());
        assert!(check_announcement(b"not json").is_none());
    }

    #[test]
    fn safety_numbers_match_on_both_sides() {
        let (a, _) = Identity::generate().unwrap();
        let (b, _) = Identity::generate().unwrap();
        let (c, _) = Identity::generate().unwrap();
        let ab = safety_number(&a.public, &b.public);
        assert_eq!(ab, safety_number(&b.public, &a.public));
        assert_ne!(ab, safety_number(&a.public, &c.public));
        assert_eq!(ab.split(' ').count(), 12);
    }

    #[tokio::test]
    async fn sessions_are_authenticated_and_encrypted() {
        let (alice, _) = Identity::generate().unwrap();
        let (bob, _) = Identity::generate().unwrap();
        let (mut left, mut right) = tokio::io::duplex(4096);
        let bob_key = bob.public;
        let alice_key = alice.public;
        let responder = tokio::spawn(async move {
            let mut keys = handshake(&mut right, &bob, false).await.unwrap();
            assert_eq!(keys.peer, alice_key);
            let plain = read_frame(&mut right, &mut keys.receive).await.unwrap();
            assert_eq!(plain, b"hello bob");
            write_frame(&mut right, &mut keys.send, b"hello alice".to_vec())
                .await
                .unwrap();
        });
        let mut keys = handshake(&mut left, &alice, true).await.unwrap();
        assert_eq!(keys.peer, bob_key);
        write_frame(&mut left, &mut keys.send, b"hello bob".to_vec())
            .await
            .unwrap();
        assert_eq!(
            read_frame(&mut left, &mut keys.receive).await.unwrap(),
            b"hello alice"
        );
        responder.await.unwrap();
    }

    #[tokio::test]
    async fn a_tampered_frame_is_refused() {
        let (alice, _) = Identity::generate().unwrap();
        let (bob, _) = Identity::generate().unwrap();
        let (mut left, mut right) = tokio::io::duplex(4096);
        let responder = tokio::spawn(async move {
            handshake(&mut right, &bob, false)
                .await
                .map(|keys| (keys, right))
        });
        let mut keys = handshake(&mut left, &alice, true).await.unwrap();
        let (mut bob_keys, mut right) = responder.await.unwrap().unwrap();
        let mut sealed = keys.send.seal(b"secret".to_vec()).unwrap();
        sealed[0] ^= 1;
        let mut framed = (sealed.len() as u32).to_be_bytes().to_vec();
        framed.extend_from_slice(&sealed);
        left.write_all(&framed).await.unwrap();
        assert!(read_frame(&mut right, &mut bob_keys.receive).await.is_err());
    }

    #[tokio::test]
    async fn an_impostor_cannot_finish_the_handshake() {
        let (alice, _) = Identity::generate().unwrap();
        let (mut left, mut right) = tokio::io::duplex(4096);
        // Something that answers with a valid shape but a signature by another key.
        let (mallory, _) = Identity::generate().unwrap();
        let (claimed, _) = Identity::generate().unwrap();
        let fake = tokio::spawn(async move {
            let mut first = vec![0u8; PROTOCOL.len() + 64];
            right.read_exact(&mut first).await.unwrap();
            let mut reply = PROTOCOL.to_vec();
            reply.extend_from_slice(&claimed.public);
            reply.extend_from_slice(&[9u8; 32]);
            reply.extend_from_slice(&mallory.sign(b"anything"));
            right.write_all(&reply).await.unwrap();
        });
        assert!(handshake(&mut left, &alice, true).await.is_err());
        fake.await.unwrap();
    }
}
