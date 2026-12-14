pub mod child_env;

use crate::models::AppConfig;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const MAX_FILE_BYTES: usize = 1024 * 1024;

/// Directory names that should never be walked into when scanning a workspace
/// (dependency/build/VCS folders). Centralised so every traversal agrees.
pub const IGNORED_DIR_NAMES: [&str; 4] = ["node_modules", "dist", "target", ".git"];

/// Whether a path component (file or directory name) should be skipped when
/// walking a workspace tree.
pub fn is_ignored_dir_name(name: &str) -> bool {
    IGNORED_DIR_NAMES.contains(&name)
}

pub fn normalize_api_key(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("Bearer ") {
        return rest.trim().to_string();
    }
    if let Some(rest) = trimmed.strip_prefix("bearer ") {
        return rest.trim().to_string();
    }
    trimmed.to_string()
}

pub fn normalize_path(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

pub fn normalize_lexical(path: &Path) -> PathBuf {
    use std::path::Component;

    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(prefix) => out.push(prefix.as_os_str()),
            Component::RootDir => out.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                let _ = out.pop();
            }
            Component::Normal(segment) => out.push(segment),
        }
    }
    out
}

pub fn is_path_within(base: &Path, target: &Path) -> bool {
    let base_norm = normalize_path(&normalize_lexical(base));
    let target_norm = normalize_path(&normalize_lexical(target));

    if cfg!(windows) {
        let base_l = base_norm.to_lowercase();
        let target_l = target_norm.to_lowercase();
        if target_l == base_l {
            return true;
        }
        let prefix = format!("{}\\", base_l.trim_end_matches(['\\', '/']));
        target_l.starts_with(&prefix)
    } else {
        if target_norm == base_norm {
            return true;
        }
        let prefix = format!("{}/", base_norm.trim_end_matches('/'));
        target_norm.starts_with(&prefix)
    }
}

/// Lexical checks cannot see symbolic links: `proj/link -> ~/.ssh` passes them.
/// This resolves the deepest existing ancestor of `path` and verifies that its
/// real location is still under the real `root`. With `follow_final`, a link at
/// `path` itself is followed too (reads/writes go through it); without it, the
/// link is the target (delete/rename act on the link, not on what it points to).
pub fn ensure_real_path_within(root: &Path, path: &Path, follow_final: bool) -> Result<(), String> {
    let Ok(root_real) = fs::canonicalize(root) else {
        // Root does not exist (yet): nothing on disk can redirect the path.
        return Ok(());
    };
    let Some(mut existing) = (if follow_final {
        Some(path)
    } else {
        path.parent()
    }) else {
        return Ok(());
    };
    while fs::symlink_metadata(existing).is_err() {
        match existing.parent() {
            Some(parent) => existing = parent,
            None => return Ok(()),
        }
    }
    let real = fs::canonicalize(existing)
        .map_err(|_| "path cannot be resolved (broken symbolic link?)".to_string())?;
    if !is_path_within(&root_real, &real) {
        return Err("path escapes workspace through a symbolic link".into());
    }
    Ok(())
}

pub fn resolve_user_path_in_workspace(
    state: &tauri::State<'_, std::sync::Mutex<crate::state::WorkspaceState>>,
    path_input: &str,
) -> Result<PathBuf, String> {
    resolve_user_path_in_workspace_opts(state, path_input, true)
}

/// Like [`resolve_user_path_in_workspace`], but a symbolic link at the final
/// component is not followed. For delete/rename, which act on the link itself.
pub fn resolve_user_path_in_workspace_nofollow(
    state: &tauri::State<'_, std::sync::Mutex<crate::state::WorkspaceState>>,
    path_input: &str,
) -> Result<PathBuf, String> {
    resolve_user_path_in_workspace_opts(state, path_input, false)
}

fn resolve_user_path_in_workspace_opts(
    state: &tauri::State<'_, std::sync::Mutex<crate::state::WorkspaceState>>,
    path_input: &str,
    follow_final: bool,
) -> Result<PathBuf, String> {
    let watched_root = {
        let s = state.lock().map_err(|_| "workspace state lock failed")?;
        s.watched_path.clone()
    };

    let mut candidate = PathBuf::from(path_input);
    if candidate.is_relative() {
        if let Some(root) = &watched_root {
            candidate = root.join(candidate);
        } else {
            return Err("relative path requires an active workspace".into());
        }
    }

    let normalized = normalize_lexical(&candidate);

    if let Some(root) = watched_root {
        let root_norm = normalize_lexical(&root);
        if !is_path_within(&root_norm, &normalized) {
            return Err("path outside active workspace".into());
        }
        ensure_real_path_within(&root_norm, &normalized, follow_final)?;
    }

    Ok(normalized)
}

/// The agent commands receive the workspace root from the renderer. Accept it
/// only if it is the workspace the backend actually opened, so a compromised
/// or confused renderer cannot widen the agent's reach to, say, `/`.
pub fn ensure_active_workspace(
    state: &tauri::State<'_, std::sync::Mutex<crate::state::WorkspaceState>>,
    workspace_path: &str,
) -> Result<(), String> {
    let active = {
        let s = state.lock().map_err(|_| "workspace state lock failed")?;
        s.watched_path.clone()
    };
    let Some(active) = active else {
        return Err("no active workspace".into());
    };
    if is_same_path(&active, Path::new(workspace_path)) {
        Ok(())
    } else {
        Err("workspace does not match the active workspace".into())
    }
}

/// Lexical path equality (case-insensitive on Windows).
pub fn is_same_path(a: &Path, b: &Path) -> bool {
    let a = normalize_lexical(a);
    let b = normalize_lexical(b);
    is_path_within(&a, &b) && is_path_within(&b, &a)
}

pub fn app_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let p = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("config dir error: {e}"))?;
    fs::create_dir_all(&p).map_err(|e| format!("mkdir config dir error: {e}"))?;
    Ok(p.join("quebracho-config.json"))
}

pub fn load_app_config(path: &Path) -> AppConfig {
    if !path.exists() {
        let legacy_path = path.with_file_name("quebracho-config.json");
        if legacy_path.exists() {
            return match fs::read_to_string(legacy_path) {
                Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
                Err(_) => AppConfig::default(),
            };
        }
    }

    if !path.exists() {
        return AppConfig::default();
    }
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => AppConfig::default(),
    }
}

pub fn save_app_config(path: &Path, cfg: &AppConfig) -> Result<(), String> {
    let json =
        serde_json::to_string_pretty(cfg).map_err(|e| format!("serialize config error: {e}"))?;
    fs::write(path, json).map_err(|e| format!("write config error: {e}"))
}

pub fn read_text_file_safe(path: &Path) -> Option<String> {
    let metadata = fs::metadata(path).ok()?;
    if metadata.len() as usize > MAX_FILE_BYTES {
        return None;
    }
    fs::read_to_string(path).ok()
}

pub fn resolve_within_workspace(workspace_path: &str, ruta: &str) -> Result<PathBuf, String> {
    let workspace = normalize_lexical(&PathBuf::from(workspace_path));
    if !workspace.exists() {
        return Err("workspace does not exist".into());
    }

    let candidate = {
        let p = PathBuf::from(ruta);
        if p.is_absolute() {
            p
        } else {
            workspace.join(p)
        }
    };

    let norm = normalize_lexical(&candidate);

    if !is_path_within(&workspace, &norm) {
        return Err("path escapes workspace".into());
    }
    ensure_real_path_within(&workspace, &norm, true)?;

    Ok(norm)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_lexical() {
        assert_eq!(
            normalize_lexical(Path::new("./foo/bar")),
            PathBuf::from("foo/bar")
        );
        assert_eq!(
            normalize_lexical(Path::new("foo/../bar")),
            PathBuf::from("bar")
        );
        assert_eq!(
            normalize_lexical(Path::new("foo//bar")),
            PathBuf::from("foo/bar")
        );
        assert_eq!(
            normalize_lexical(Path::new("foo/bar/")),
            PathBuf::from("foo/bar")
        );
    }

    #[test]
    fn test_is_path_within() {
        let base = Path::new("/workspace");
        assert!(is_path_within(base, Path::new("/workspace")));
        assert!(is_path_within(base, Path::new("/workspace/src")));
        assert!(!is_path_within(base, Path::new("/workspace/../etc")));
        assert!(!is_path_within(base, Path::new("/other")));
    }

    #[test]
    fn test_resolve_user_path_in_workspace() {
        // We can't easily test the Tauri State variant here without mocking,
        // so we test resolve_within_workspace which uses the same logic.
        let tmp = std::env::temp_dir().join("quebracho-test-resolve");
        let _ = fs::create_dir_all(&tmp);
        let tmp_str = tmp.to_string_lossy().to_string();

        // relative path
        let r = resolve_within_workspace(&tmp_str, "src/main.rs");
        assert!(r.is_ok());
        let path = r.unwrap().to_string_lossy().to_string();
        assert!(
            path.ends_with("src\\main.rs") || path.ends_with("src/main.rs"),
            "path: {}",
            path
        );

        // absolute path inside workspace
        let abs = tmp.join(" Cargo.toml").to_string_lossy().to_string();
        let r = resolve_within_workspace(&tmp_str, &abs);
        assert!(r.is_ok());

        // absolute path outside workspace
        let r = resolve_within_workspace(&tmp_str, "/etc/passwd");
        assert!(r.is_err());

        // non-existent relative is still resolved
        let r = resolve_within_workspace(&tmp_str, "does-not-exist.txt");
        assert!(r.is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn test_symlink_escaping_workspace_is_rejected() {
        let base = std::env::temp_dir().join(format!("quebracho-symlink-{}", std::process::id()));
        let ws = base.join("ws");
        let outside = base.join("outside");
        fs::create_dir_all(&ws).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), "x").unwrap();
        std::os::unix::fs::symlink(&outside, ws.join("link-dir")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), ws.join("link-file")).unwrap();
        fs::create_dir_all(ws.join("inner")).unwrap();
        std::os::unix::fs::symlink(ws.join("inner"), ws.join("link-inner")).unwrap();
        let ws_str = ws.to_string_lossy().to_string();

        // Through a directory link, existing or new file: rejected.
        assert!(resolve_within_workspace(&ws_str, "link-dir/secret.txt").is_err());
        assert!(resolve_within_workspace(&ws_str, "link-dir/new/file.txt").is_err());
        // A file link pointing outside: rejected when followed...
        assert!(resolve_within_workspace(&ws_str, "link-file").is_err());
        // ...but the link itself may be deleted/renamed.
        assert!(ensure_real_path_within(&ws, &ws.join("link-file"), false).is_ok());
        // Links that stay inside the workspace keep working.
        assert!(resolve_within_workspace(&ws_str, "link-inner/a.txt").is_ok());

        let _ = fs::remove_dir_all(&base);
    }
}
