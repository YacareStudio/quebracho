use crate::models::{FsChangeEvent, TreeNode};
use crate::state::WorkspaceState;
use crate::storage::{JsonPrefsStore, PrefsStore};
use crate::utils::{
    is_ignored_dir_name, normalize_lexical, normalize_path, resolve_user_path_in_workspace,
    resolve_user_path_in_workspace_nofollow,
};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

fn read_directory_recursive(dir_path: &std::path::Path, depth: usize) -> Vec<TreeNode> {
    if depth > 10 {
        return vec![];
    }

    let entries = match fs::read_dir(dir_path) {
        Ok(v) => v,
        Err(_) => return vec![],
    };

    // Stat each entry once (the sort comparator used to stat on every compare).
    let mut items: Vec<_> = entries
        .filter_map(Result::ok)
        .map(|entry| {
            let path = entry.path();
            let is_dir = path.is_dir();
            let is_symlink = entry.file_type().map(|t| t.is_symlink()).unwrap_or(false);
            (entry, path, is_dir, is_symlink)
        })
        .collect();
    items.sort_by(
        |(a, _, a_is_dir, _), (b, _, b_is_dir, _)| match (a_is_dir, b_is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a
                .file_name()
                .to_string_lossy()
                .to_lowercase()
                .cmp(&b.file_name().to_string_lossy().to_lowercase()),
        },
    );

    let mut nodes = Vec::new();

    for (entry, path, is_dir, is_symlink) in items {
        let name = entry.file_name().to_string_lossy().to_string();

        if is_ignored_dir_name(&name) {
            continue;
        }

        // Symlinked directories are listed but not expanded: links pointing to
        // an ancestor (common on Linux/macOS, e.g. virtualenv `lib64 -> lib`)
        // would otherwise be walked again and again up to the depth limit.
        let children = if is_dir && !is_symlink {
            Some(read_directory_recursive(&path, depth + 1))
        } else if is_dir {
            Some(Vec::new())
        } else {
            None
        };

        nodes.push(TreeNode {
            id: normalize_path(&path),
            name,
            path: normalize_path(&path),
            node_type: if is_dir {
                "directory".into()
            } else {
                "file".into()
            },
            children,
        });
    }

    nodes
}

// `async`: walks the whole tree; keep it off the main (UI) thread.
#[tauri::command(async)]
pub fn read_directory(
    state: State<'_, Mutex<WorkspaceState>>,
    dir_path: String,
) -> Result<Vec<TreeNode>, String> {
    let safe_dir = resolve_user_path_in_workspace(&state, &dir_path)?;
    Ok(read_directory_recursive(&safe_dir, 0))
}

#[tauri::command]
pub fn read_file(
    state: State<'_, Mutex<WorkspaceState>>,
    file_path: String,
) -> Result<String, String> {
    let safe_file = resolve_user_path_in_workspace(&state, &file_path)?;
    read_text_for_editor(&safe_file)
}

/// Files above this size are refused: copying them over IPC into Monaco
/// freezes the UI. The renderer maps the error code to a readable message.
pub const MAX_EDITOR_FILE_BYTES: u64 = 50 * 1024 * 1024;

/// Read a text file for the editor. Errors carry stable codes the renderer
/// translates: `FILE_TOO_LARGE:<bytes>`, `BINARY_FILE`, `NOT_UTF8`.
fn read_text_for_editor(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Failed to read file: {e}"))?;
    if meta.len() > MAX_EDITOR_FILE_BYTES {
        return Err(format!("FILE_TOO_LARGE:{}", meta.len()));
    }
    let bytes = fs::read(path).map_err(|e| format!("Failed to read file: {e}"))?;
    // Same heuristic as git: a NUL byte near the start means binary.
    if bytes.iter().take(8000).any(|b| *b == 0) {
        return Err("BINARY_FILE".into());
    }
    String::from_utf8(bytes).map_err(|_| "NOT_UTF8".to_string())
}

#[tauri::command]
pub fn read_image_data_url(
    state: State<'_, Mutex<WorkspaceState>>,
    file_path: String,
) -> Result<std::collections::HashMap<String, serde_json::Value>, String> {
    use base64::{engine::general_purpose, Engine as _};
    use std::path::Path;

    let safe_file = resolve_user_path_in_workspace(&state, &file_path)?;
    let bytes = fs::read(&safe_file).map_err(|e| format!("Failed to read image: {e}"))?;
    let mime = match Path::new(&safe_file)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    };
    let data_url = format!(
        "data:{};base64,{}",
        mime,
        general_purpose::STANDARD.encode(&bytes)
    );
    let mut out = std::collections::HashMap::new();
    out.insert("dataUrl".to_string(), serde_json::Value::String(data_url));
    out.insert(
        "size".to_string(),
        serde_json::Value::Number((bytes.len() as u64).into()),
    );
    Ok(out)
}

#[tauri::command]
pub fn write_file(
    state: State<'_, Mutex<WorkspaceState>>,
    file_path: String,
    content: String,
) -> Result<bool, String> {
    let safe_file = resolve_user_path_in_workspace(&state, &file_path)?;
    if let Some(parent) = safe_file.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to prepare parent dirs: {e}"))?;
    }
    fs::write(safe_file, content).map_err(|e| format!("Failed to write file: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn create_file(
    state: State<'_, Mutex<WorkspaceState>>,
    file_path: String,
) -> Result<bool, String> {
    let safe_file = resolve_user_path_in_workspace(&state, &file_path)?;
    if safe_file.exists() {
        return Err("File already exists".into());
    }
    fs::write(safe_file, "").map_err(|e| format!("Failed to create file: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn create_directory(
    state: State<'_, Mutex<WorkspaceState>>,
    dir_path: String,
) -> Result<bool, String> {
    let safe_dir = resolve_user_path_in_workspace(&state, &dir_path)?;
    fs::create_dir_all(safe_dir).map_err(|e| format!("Failed to create directory: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn delete_item(
    state: State<'_, Mutex<WorkspaceState>>,
    item_path: String,
) -> Result<bool, String> {
    let p = resolve_user_path_in_workspace_nofollow(&state, &item_path)?;
    // symlink_metadata: a link to a directory is removed as a link, never by
    // recursing into (and deleting) whatever it points to.
    let is_real_dir = fs::symlink_metadata(&p)
        .map(|m| m.file_type().is_dir())
        .unwrap_or(false);
    if is_real_dir {
        fs::remove_dir_all(&p).map_err(|e| format!("Failed to delete directory: {e}"))?;
    } else {
        fs::remove_file(&p).map_err(|e| format!("Failed to delete file: {e}"))?;
    }
    Ok(true)
}

#[tauri::command]
pub fn rename_item(
    state: State<'_, Mutex<WorkspaceState>>,
    old_path: String,
    new_path: String,
) -> Result<bool, String> {
    let old_safe = resolve_user_path_in_workspace_nofollow(&state, &old_path)?;
    let new_safe = resolve_user_path_in_workspace(&state, &new_path)?;
    fs::rename(old_safe, new_safe).map_err(|e| format!("Failed to rename: {e}"))?;
    Ok(true)
}

/// Whether `path` lies inside an ignored directory (`node_modules`, `target`, ...)
/// below `root`. Build tools write thousands of files there; forwarding those
/// events would flood the renderer with tree refreshes.
fn is_in_ignored_dir(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .map(|rel| {
            rel.components()
                .any(|c| is_ignored_dir_name(&c.as_os_str().to_string_lossy()))
        })
        .unwrap_or(false)
}

/// Start watching `root`.
///
/// On Linux, inotify needs one watch per directory and a recursive watch would
/// also descend into `node_modules`/`target`, exhausting the per-user
/// `max_user_watches` limit (shared with every other app). So each relevant
/// directory is watched individually. FSEvents (macOS) and
/// ReadDirectoryChangesW (Windows) watch a whole tree with a single handle.
fn watch_tree(watcher: &mut RecommendedWatcher, root: &Path) -> notify::Result<()> {
    #[cfg(target_os = "linux")]
    {
        watcher.watch(root, RecursiveMode::NonRecursive)?;
        let dirs = walkdir::WalkDir::new(root)
            .min_depth(1)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| {
                e.file_type().is_dir() && !is_ignored_dir_name(&e.file_name().to_string_lossy())
            })
            .flatten();
        for dir in dirs {
            if let Err(e) = watcher.watch(dir.path(), RecursiveMode::NonRecursive) {
                // Out of inotify watches: keep the ones already registered
                // rather than failing the whole workspace.
                if matches!(e.kind, notify::ErrorKind::MaxFilesWatch) {
                    eprintln!("watcher: inotify watch limit reached, tree partially watched");
                    break;
                }
            }
        }
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    {
        watcher.watch(root, RecursiveMode::Recursive)
    }
}

#[tauri::command]
pub fn watch_workspace(
    app: AppHandle,
    state: State<'_, Mutex<WorkspaceState>>,
    dir_path: String,
) -> Result<bool, String> {
    let watch_path = normalize_lexical(&PathBuf::from(dir_path.clone()));
    if !watch_path.is_dir() {
        return Err("watch path is not a directory".into());
    }

    // Record the workspace root before creating the watcher: path containment
    // (editor and agent commands) must apply even if watching fails (e.g. the
    // inotify limit), and must never keep pointing at the previous workspace.
    {
        let mut s = state.lock().map_err(|_| "workspace state lock failed")?;
        s.watcher = None;
        s.watched_path = Some(watch_path.clone());
    }

    let app_clone = app.clone();
    let (event_tx, event_rx) = mpsc::channel::<FsChangeEvent>();

    thread::spawn(move || {
        while let Ok(mut latest) = event_rx.recv() {
            while let Ok(next_evt) = event_rx.recv_timeout(Duration::from_millis(120)) {
                latest = next_evt;
            }
            let _ = app_clone.emit("fs:changed", latest);
        }
    });

    // Directories created after startup need their own watch on Linux. The watch
    // can't be added from the notify callback (it runs on the backend's event
    // thread, which `watch()` waits on), so new dirs are handed to this thread.
    let (new_dir_tx, new_dir_rx) = mpsc::channel::<PathBuf>();
    let app_for_dirs = app.clone();
    thread::spawn(move || {
        while let Ok(dir) = new_dir_rx.recv() {
            let state = app_for_dirs.state::<Mutex<WorkspaceState>>();
            let Ok(mut s) = state.lock() else { break };
            // Ignore stragglers from a previous workspace's watcher.
            if !s
                .watched_path
                .as_deref()
                .is_some_and(|root| dir.starts_with(root))
            {
                continue;
            }
            match s.watcher.as_mut() {
                Some(w) => {
                    let _ = watch_tree(w, &dir);
                }
                None => break,
            }
        }
    });

    let root_for_events = watch_path.clone();
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if let Ok(event) = res {
            let reason = format!("{:?}", event.kind);
            if let Some(path) = event.paths.first() {
                if is_in_ignored_dir(&root_for_events, path) {
                    return;
                }
                if cfg!(target_os = "linux") && event.kind.is_create() && path.is_dir() {
                    let _ = new_dir_tx.send(path.clone());
                }
                let _ = event_tx.send(FsChangeEvent {
                    reason,
                    path: normalize_path(path),
                });
            }
        }
    })
    .map_err(|e| format!("watcher create failed: {e}"))?;

    watch_tree(&mut watcher, &watch_path).map_err(|e| format!("watcher start failed: {e}"))?;

    let mut s = state.lock().map_err(|_| "workspace state lock failed")?;
    s.watched_path = Some(watch_path);
    s.watcher = Some(watcher);
    Ok(true)
}

#[tauri::command]
pub fn unwatch_workspace(state: State<'_, Mutex<WorkspaceState>>) -> Result<bool, String> {
    let mut s = state.lock().map_err(|_| "workspace state lock failed")?;
    s.watcher = None;
    s.watched_path = None;
    Ok(true)
}

#[tauri::command]
pub fn remember_workspace(
    prefs: State<'_, JsonPrefsStore>,
    workspace_path: String,
) -> Result<bool, String> {
    let mut cfg = prefs.load()?;
    cfg.last_workspace = Some(workspace_path);
    prefs.save(&cfg)?;
    Ok(true)
}

#[tauri::command]
pub fn get_last_workspace(prefs: State<'_, JsonPrefsStore>) -> Result<Option<String>, String> {
    let cfg = prefs.load()?;
    Ok(cfg.last_workspace)
}

#[cfg(test)]
mod tests {
    use super::is_in_ignored_dir;
    use crate::utils::resolve_within_workspace;
    use std::path::Path;

    #[test]
    fn test_is_in_ignored_dir() {
        let root = Path::new("/ws");
        assert!(is_in_ignored_dir(
            root,
            Path::new("/ws/node_modules/x/index.js")
        ));
        assert!(is_in_ignored_dir(
            root,
            Path::new("/ws/src-tauri/target/debug/a.o")
        ));
        assert!(!is_in_ignored_dir(root, Path::new("/ws/src/target.ts")));
        assert!(!is_in_ignored_dir(root, Path::new("/ws/app/main.tsx")));
    }

    #[test]
    fn test_read_text_for_editor_codes() {
        use super::read_text_for_editor;
        use std::fs;
        let dir = std::env::temp_dir().join(format!("quebracho-read-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let text = dir.join("a.txt");
        fs::write(&text, "hola\n").unwrap();
        assert_eq!(read_text_for_editor(&text).unwrap(), "hola\n");
        let bin = dir.join("b.bin");
        fs::write(&bin, [0x89, b'P', b'N', b'G', 0, 1, 2]).unwrap();
        assert_eq!(read_text_for_editor(&bin).unwrap_err(), "BINARY_FILE");
        let latin1 = dir.join("c.txt");
        fs::write(&latin1, [b'a', 0xE9, b'b']).unwrap();
        assert_eq!(read_text_for_editor(&latin1).unwrap_err(), "NOT_UTF8");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_resolve_within_workspace_relative() {
        let tmp = std::env::temp_dir().join("quebracho-test-resolve-relative");
        let _ = std::fs::create_dir_all(&tmp);
        let tmp_str = tmp.to_string_lossy().to_string();
        let r = resolve_within_workspace(&tmp_str, "src/main.rs").unwrap();
        let path = r.to_string_lossy().to_string();
        assert!(
            path.ends_with("src\\main.rs") || path.ends_with("src/main.rs"),
            "path: {}",
            path
        );
    }

    #[test]
    fn test_resolve_within_workspace_absolute() {
        let tmp = std::env::temp_dir().join("quebracho-test-resolve-abs");
        let _ = std::fs::create_dir_all(&tmp);
        let tmp_str = tmp.to_string_lossy().to_string();
        let abs = tmp.join("Cargo.toml").to_string_lossy().to_string();
        let r = resolve_within_workspace(&tmp_str, &abs).unwrap();
        assert!(r.to_string_lossy().contains("Cargo.toml"));
    }

    #[test]
    fn test_resolve_within_workspace_traversal_rejected() {
        let tmp = std::env::temp_dir().join("quebracho-test-resolve-traversal");
        let _ = std::fs::create_dir_all(&tmp);
        let tmp_str = tmp.to_string_lossy().to_string();
        let r = resolve_within_workspace(&tmp_str, "../outside");
        assert!(r.is_err());
    }

    #[test]
    fn test_resolve_within_workspace_symlink_like() {
        let tmp = std::env::temp_dir().join("quebracho-test-resolve-symlink");
        let _ = std::fs::create_dir_all(&tmp);
        let tmp_str = tmp.to_string_lossy().to_string();
        let r = resolve_within_workspace(&tmp_str, "foo/./bar");
        assert!(r.is_ok());
    }
}
