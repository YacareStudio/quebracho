use crate::models::LiveServerStatus;
use crate::state::{LiveServerHandle, LiveServerState};
use crate::utils::{is_path_within, normalize_lexical, normalize_path};
use mime_guess::MimeGuess;
use notify::{RecursiveMode, Watcher};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tiny_http::{Method, Response, Server, StatusCode};

/// First port tried. 5500 is also what the VS Code extension uses, so when it
/// is taken the next free one up to `LIVE_SERVER_PORT_LAST` is used instead.
const LIVE_SERVER_PORT_FIRST: u16 = 5500;
const LIVE_SERVER_PORT_LAST: u16 = 5510;

/// Endpoint the injected script polls; it answers the current change counter.
const RELOAD_ENDPOINT: &str = "/__quebracho/version";

/// Injected before `</body>` of every HTML page: polls the change counter and
/// reloads the page when files under the served root change.
const RELOAD_SCRIPT: &str = r#"<script>(function(){var v=null;function p(){fetch('/__quebracho/version',{cache:'no-store'}).then(function(r){return r.text()}).then(function(t){if(v!==null&&t!==v){location.reload();return}v=t;setTimeout(p,700)}).catch(function(){setTimeout(p,2000)})}p()})();</script>"#;

/// Translates a raw HTTP request target into a file path inside `root`.
///
/// Strips the query string / fragment, percent-decodes the path and rejects
/// anything that would escape the served directory (`..`, absolute paths,
/// Windows drive prefixes). Returns `None` when the request must be refused.
fn resolve_request_path(root: &Path, url: &str, index_file: &str) -> Option<PathBuf> {
    let path_part = url.split(['?', '#']).next().unwrap_or("");
    let decoded = urlencoding::decode(path_part).ok()?;

    // `\` and `:` are path syntax on Windows (separators, drive letters, NTFS
    // alternate data streams) but valid file-name characters on Linux/macOS.
    let separators: &[char] = if cfg!(windows) { &['/', '\\'] } else { &['/'] };

    let mut resolved = root.to_path_buf();
    for segment in decoded.split(separators) {
        match segment {
            "" | "." => continue,
            ".." => return None,
            _ => {}
        }
        if cfg!(windows) && segment.contains(':') {
            return None;
        }
        resolved.push(segment);
    }

    if resolved.as_path() == root {
        resolved.push(index_file);
    }

    let normalized = normalize_lexical(&resolved);
    if !is_path_within(&normalize_lexical(root), &normalized) {
        return None;
    }

    Some(normalized)
}

/// A symlink inside the served folder must not expose files outside it.
fn real_path_within(root: &Path, file: &Path) -> bool {
    match (fs::canonicalize(root), fs::canonicalize(file)) {
        (Ok(r), Ok(f)) => is_path_within(&r, &f),
        _ => false,
    }
}

/// Insert the auto-reload script before `</body>` (or append it).
fn inject_reload_script(html: Vec<u8>) -> Vec<u8> {
    let text = match String::from_utf8(html) {
        Ok(t) => t,
        Err(e) => return e.into_bytes(),
    };
    let lower = text.to_ascii_lowercase();
    match lower.rfind("</body>") {
        Some(idx) => {
            let mut out = String::with_capacity(text.len() + RELOAD_SCRIPT.len());
            out.push_str(&text[..idx]);
            out.push_str(RELOAD_SCRIPT);
            out.push_str(&text[idx..]);
            out.into_bytes()
        }
        None => format!("{text}{RELOAD_SCRIPT}").into_bytes(),
    }
}

fn bind_free_port() -> Result<(Server, u16), String> {
    let mut last_err = String::new();
    for port in LIVE_SERVER_PORT_FIRST..=LIVE_SERVER_PORT_LAST {
        match Server::http(("127.0.0.1", port)) {
            Ok(server) => return Ok((server, port)),
            Err(e) => last_err = e.to_string(),
        }
    }
    Err(format!(
        "live server bind failed: ports {LIVE_SERVER_PORT_FIRST}-{LIVE_SERVER_PORT_LAST} are busy ({last_err})"
    ))
}

fn status_of(state: &LiveServerState) -> LiveServerStatus {
    LiveServerStatus {
        active: state.active,
        port: if state.active { state.port } else { None },
        root: state.root.clone(),
        html_file: state.html_file.clone(),
        url: state.url.clone(),
    }
}

fn emit_live_status(app: &AppHandle, state: &LiveServerState) {
    let _ = app.emit("live-server:status", status_of(state));
}

fn stop_running(state: &mut LiveServerState) {
    if let Some(handle) = state.handle.take() {
        let _ = handle.stop_tx.send(());
        let _ = handle.thread.join();
        drop(handle.watcher);
    }
    state.active = false;
    state.port = None;
    state.root = None;
    state.html_file = None;
    state.url = None;
}

fn serve_request(request: tiny_http::Request, root: &Path, index_file: &str, version: &AtomicU64) {
    if request.method() != &Method::Get && request.method() != &Method::Head {
        let _ = request.respond(Response::empty(StatusCode(405)));
        return;
    }

    if request.url().split('?').next() == Some(RELOAD_ENDPOINT) {
        let body = version.load(Ordering::Relaxed).to_string();
        let _ = request.respond(Response::from_string(body));
        return;
    }

    let mut full = match resolve_request_path(root, request.url(), index_file) {
        Some(p) => p,
        None => {
            let _ = request.respond(Response::empty(StatusCode(403)));
            return;
        }
    };

    // `/docs/` → `/docs/index.html`, like any static server.
    if full.is_dir() {
        full.push("index.html");
    }

    if !full.is_file() {
        let _ = request.respond(Response::empty(StatusCode(404)));
        return;
    }
    if !real_path_within(root, &full) {
        let _ = request.respond(Response::empty(StatusCode(403)));
        return;
    }

    match fs::read(&full) {
        Ok(bytes) => {
            let mime = MimeGuess::from_path(&full).first_or_octet_stream();
            let is_html = mime.essence_str() == "text/html";
            let bytes = if is_html {
                inject_reload_script(bytes)
            } else {
                bytes
            };
            let mut response = Response::from_data(bytes);
            if let Ok(header) = tiny_http::Header::from_bytes("Content-Type", mime.to_string()) {
                response = response.with_header(header);
            }
            if let Ok(header) = tiny_http::Header::from_bytes("Cache-Control", "no-store") {
                response = response.with_header(header);
            }
            let _ = request.respond(response);
        }
        Err(_) => {
            let _ = request.respond(Response::empty(StatusCode(500)));
        }
    }
}

#[tauri::command]
pub fn live_server_start(
    app: AppHandle,
    live_state: State<'_, Mutex<LiveServerState>>,
    html_path: String,
) -> Result<LiveServerStatus, String> {
    let html = PathBuf::from(html_path.clone());
    if !html.exists() {
        return Err("html file does not exist".into());
    }
    let root = html.parent().ok_or("html has no parent")?.to_path_buf();
    let html_file = html
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .ok_or("invalid html filename")?;

    {
        let mut s = live_state
            .lock()
            .map_err(|_| "live server state lock failed")?;
        stop_running(&mut s);
        emit_live_status(&app, &s);
    }

    let (server, port) = bind_free_port()?;
    let (tx, rx): (Sender<()>, Receiver<()>) = mpsc::channel();
    let root_clone = root.clone();
    let html_clone = html_file.clone();

    // Change counter for auto-reload. A watcher failure only disables reload.
    let version = Arc::new(AtomicU64::new(0));
    let version_for_watcher = Arc::clone(&version);
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res {
            if !event.kind.is_access() {
                version_for_watcher.fetch_add(1, Ordering::Relaxed);
            }
        }
    })
    .and_then(|mut w| w.watch(&root, RecursiveMode::Recursive).map(|_| w))
    .ok();

    let handle = thread::spawn(move || loop {
        if rx.try_recv().is_ok() {
            break;
        }

        match server.recv_timeout(Duration::from_millis(150)) {
            Ok(Some(request)) => serve_request(request, &root_clone, &html_clone, &version),
            Ok(None) => {}
            Err(_) => break,
        }
    });

    let mut s = live_state
        .lock()
        .map_err(|_| "live server state lock failed")?;
    s.active = true;
    s.port = Some(port);
    s.root = Some(normalize_path(&root));
    s.html_file = Some(html_file);
    s.url = Some(format!("http://127.0.0.1:{port}/"));
    s.handle = Some(LiveServerHandle {
        stop_tx: tx,
        thread: handle,
        watcher,
    });
    emit_live_status(&app, &s);

    Ok(status_of(&s))
}

#[tauri::command]
pub fn live_server_stop(
    app: AppHandle,
    live_state: State<'_, Mutex<LiveServerState>>,
) -> Result<bool, String> {
    let mut s = live_state
        .lock()
        .map_err(|_| "live server state lock failed")?;
    stop_running(&mut s);
    emit_live_status(&app, &s);
    Ok(true)
}

#[tauri::command]
pub fn live_server_status(
    live_state: State<'_, Mutex<LiveServerState>>,
) -> Result<LiveServerStatus, String> {
    let s = live_state
        .lock()
        .map_err(|_| "live server state lock failed")?;
    Ok(status_of(&s))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> PathBuf {
        PathBuf::from("/srv/site")
    }

    #[test]
    fn serves_index_for_root_request() {
        let resolved = resolve_request_path(&root(), "/", "index.html").unwrap();
        assert_eq!(resolved, normalize_lexical(&root().join("index.html")));
    }

    #[test]
    fn strips_query_string_and_fragment() {
        let resolved = resolve_request_path(&root(), "/app.css?v=3", "index.html").unwrap();
        assert_eq!(resolved, normalize_lexical(&root().join("app.css")));

        let resolved = resolve_request_path(&root(), "/?v=3", "index.html").unwrap();
        assert_eq!(resolved, normalize_lexical(&root().join("index.html")));
    }

    #[test]
    fn percent_decodes_the_path() {
        let resolved = resolve_request_path(&root(), "/my%20file.css", "index.html").unwrap();
        assert_eq!(resolved, normalize_lexical(&root().join("my file.css")));
    }

    #[test]
    fn rejects_directory_traversal() {
        assert!(resolve_request_path(&root(), "/../../etc/passwd", "index.html").is_none());
        assert!(resolve_request_path(&root(), "/assets/../../secret", "index.html").is_none());
        assert!(resolve_request_path(&root(), "/%2e%2e/secret", "index.html").is_none());
        #[cfg(windows)]
        {
            assert!(resolve_request_path(&root(), "/..\\secret", "index.html").is_none());
            assert!(resolve_request_path(&root(), "/C:/Windows/win.ini", "index.html").is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn allows_colons_and_backslashes_in_unix_names() {
        // Valid file-name characters on Linux/macOS; still confined to root.
        let resolved = resolve_request_path(&root(), "/a:b.css", "index.html").unwrap();
        assert_eq!(resolved, normalize_lexical(&root().join("a:b.css")));
        let resolved = resolve_request_path(&root(), "/..%5Csecret", "index.html").unwrap();
        assert_eq!(resolved, normalize_lexical(&root().join("..\\secret")));
    }

    #[test]
    fn injects_reload_script_before_body_end() {
        let out = String::from_utf8(inject_reload_script(
            b"<html><body><p>x</p></BODY></html>".to_vec(),
        ))
        .unwrap();
        let script = out.find(RELOAD_ENDPOINT).unwrap();
        assert!(script < out.find("</BODY>").unwrap());

        let out = String::from_utf8(inject_reload_script(b"<p>sin body</p>".to_vec())).unwrap();
        assert!(out.starts_with("<p>sin body</p>") && out.contains(RELOAD_ENDPOINT));
    }

    #[test]
    fn keeps_nested_paths_inside_the_root() {
        let resolved = resolve_request_path(&root(), "/assets/js/app.js", "index.html").unwrap();
        assert_eq!(
            resolved,
            normalize_lexical(&root().join("assets").join("js").join("app.js"))
        );
    }

    /// End-to-end over a real socket: HTML injection, directory index,
    /// reload counter, 404 and traversal refusal.
    #[test]
    fn serves_files_over_http() {
        use std::io::{Read, Write};

        let root = std::env::temp_dir().join(format!("quebracho-live-{}", std::process::id()));
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("index.html"), "<html><body>raiz</body></html>").unwrap();
        fs::write(root.join("docs").join("index.html"), "<p>docs</p>").unwrap();
        fs::write(root.join("app.css"), "body{}").unwrap();

        let server = Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let version = Arc::new(AtomicU64::new(7));
        let (root_t, version_t) = (root.clone(), Arc::clone(&version));
        let worker = thread::spawn(move || {
            for _ in 0..6 {
                let req = server.recv().unwrap();
                serve_request(req, &root_t, "index.html", &version_t);
            }
        });

        let get = |path: &str| -> String {
            let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(
                stream,
                "GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let mut out = String::new();
            stream.read_to_string(&mut out).unwrap();
            out
        };

        let index = get("/");
        assert!(index.starts_with("HTTP/1.1 200"));
        assert!(index.contains("raiz") && index.contains(RELOAD_ENDPOINT));
        let docs = get("/docs/");
        assert!(docs.contains("docs") && docs.contains(RELOAD_ENDPOINT));
        let css = get("/app.css");
        assert!(css.contains("body{}") && !css.contains(RELOAD_ENDPOINT));
        assert!(get(RELOAD_ENDPOINT).ends_with("7"));
        assert!(get("/nope.js").starts_with("HTTP/1.1 404"));
        assert!(get("/../secret").starts_with("HTTP/1.1 403"));

        worker.join().unwrap();
        let _ = fs::remove_dir_all(&root);
    }
}
