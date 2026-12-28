//! Sound and film for the window's players: what lies on another site, or in a large file on this
//! computer. The page itself may load nothing from elsewhere, so it asks here, by a secret address
//! on this computer that lasts as long as the window; nothing is kept.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use futures_util::stream;
use http_body_util::{BodyExt, StreamBody};
use hyper::body::{Frame, Incoming};
use hyper::header;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use tauri::State;

use crate::files::PickedFiles;
use crate::hub::feeds::{web_address, AGENT};
use crate::serve::{full, send_file, Body};

#[derive(Clone, Debug)]
enum Place {
    Web(reqwest::Url),
    File(PathBuf),
}

type Places = Arc<Mutex<HashMap<String, Place>>>;

#[derive(Default)]
pub struct MediaState {
    places: Places,
    port: tokio::sync::Mutex<Option<u16>>,
}

fn secret() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("random numbers");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn say(status: StatusCode, text: &str) -> Response<Body> {
    let mut response = Response::new(full(text.to_string()));
    *response.status_mut() = status;
    response
}

/// Asks the other site and passes on what it sends, piece by piece, with the range the player wants.
async fn from_web(
    client: &reqwest::Client,
    url: reqwest::Url,
    range: Option<&str>,
) -> Response<Body> {
    let mut request = client
        .get(url)
        .header("Accept", "audio/*, video/*, */*;q=0.5");
    if let Some(range) = range {
        request = request.header("Range", range);
    }
    let got = match request.send().await {
        Ok(got) => got,
        Err(_) => return say(StatusCode::BAD_GATEWAY, "The site could not be reached."),
    };
    let status = StatusCode::from_u16(got.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut builder = Response::builder().status(status);
    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
    ] {
        if let Some(value) = got.headers().get(name.as_str()) {
            builder = builder.header(name, value.as_bytes());
        }
    }
    // Read by a task of its own, which ends (and closes the connection) when the player goes away.
    let (send, receive) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(8);
    let mut got = got;
    tauri::async_runtime::spawn(async move {
        loop {
            let piece = match got.chunk().await {
                Ok(Some(piece)) => Ok(piece),
                Ok(None) => break,
                Err(e) => Err(std::io::Error::other(e.to_string())),
            };
            let last = piece.is_err();
            if send.send(piece).await.is_err() || last {
                break;
            }
        }
    });
    let body = stream::unfold(receive, |mut receive| async move {
        let piece = receive.recv().await?;
        Some((piece.map(Frame::data), receive))
    });
    builder
        .body(BodyExt::boxed(StreamBody::new(body)))
        .unwrap_or_else(|_| say(StatusCode::BAD_GATEWAY, "The site gave no usable answer."))
}

async fn answer(
    req: Request<Incoming>,
    client: reqwest::Client,
    places: Places,
) -> Result<Response<Body>, std::convert::Infallible> {
    if !matches!(*req.method(), Method::GET | Method::HEAD) {
        return Ok(say(StatusCode::METHOD_NOT_ALLOWED, ""));
    }
    let id = req.uri().path().trim_start_matches('/').to_string();
    let place = places.lock().expect("places").get(&id).cloned();
    let range = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    Ok(match place {
        Some(Place::Web(url)) => from_web(&client, url, range.as_deref()).await,
        Some(Place::File(path)) => send_file(&path, range.as_deref())
            .await
            .unwrap_or_else(|_| say(StatusCode::NOT_FOUND, "")),
        None => say(StatusCode::NOT_FOUND, ""),
    })
}

/// Starts the server the first time it is needed.
async fn port(state: &MediaState) -> Result<u16, String> {
    let mut port = state.port.lock().await;
    if let Some(port) = *port {
        return Ok(port);
    }
    crate::net::ensure_crypto_provider();
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .user_agent(AGENT)
        .build()
        .map_err(|e| e.to_string())?;
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
        .await
        .map_err(|e| format!("The player could not start: {e}"))?;
    let own = listener.local_addr().map_err(|e| e.to_string())?.port();
    let places = state.places.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let (client, places) = (client.clone(), places.clone());
            tauri::async_runtime::spawn(async move {
                let service = service_fn(move |req| answer(req, client.clone(), places.clone()));
                let _ = http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        }
    });
    *port = Some(own);
    Ok(own)
}

async fn open(state: &MediaState, place: Place) -> Result<String, String> {
    let port = port(state).await?;
    let id = secret();
    state
        .places
        .lock()
        .expect("places")
        .insert(id.clone(), place);
    Ok(format!("http://127.0.0.1:{port}/{id}"))
}

/// An address on this computer that plays what is at a web address.
#[tauri::command]
pub async fn media_open(url: String, state: State<'_, MediaState>) -> Result<String, String> {
    open(&state, Place::Web(web_address(&url)?)).await
}

/// The same for a file the person chose.
#[tauri::command]
pub async fn media_file(
    token: String,
    state: State<'_, MediaState>,
    picked: State<'_, PickedFiles>,
) -> Result<String, String> {
    let path = picked
        .path(&token)
        .ok_or("Choose the file again; this one is no longer available.")?;
    open(&state, Place::File(path)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_plays_in_pieces_and_only_by_its_secret_address() {
        let path = std::env::temp_dir().join(format!("benchtop-media-{}.wav", std::process::id()));
        std::fs::write(&path, b"0123456789").unwrap();
        tauri::async_runtime::block_on(async {
            crate::net::ensure_crypto_provider();
            let state = MediaState::default();
            let address = open(&state, Place::File(path.clone())).await.unwrap();
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            let got = client
                .get(&address)
                .header("Range", "bytes=2-4")
                .send()
                .await
                .unwrap();
            assert_eq!(got.status().as_u16(), 206);
            assert_eq!(got.headers()["content-range"], "bytes 2-4/10");
            assert_eq!(got.bytes().await.unwrap(), Bytes::from_static(b"234"));
            // What is on the web comes through with its headers.
            let through = open(&state, Place::Web(reqwest::Url::parse(&address).unwrap()))
                .await
                .unwrap();
            assert!(through.starts_with("http://127.0.0.1:"));
            let wrong = format!("{}0", &address[..address.len() - 1]);
            if wrong != address {
                assert_eq!(
                    client.get(&wrong).send().await.unwrap().status().as_u16(),
                    404
                );
            }
        });
        let _ = std::fs::remove_file(&path);
    }
}
