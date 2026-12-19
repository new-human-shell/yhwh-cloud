//! Read-only browser presentation settings. Never expose an arbitrary
//! dot-path or allow a remote writer to install executable shell config.
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Serialize;

use crate::auth::Actor;
use crate::state::ServerState;

#[derive(Default, Serialize)]
struct Appearance {
    settings: String,
    snippets: BTreeMap<String, String>,
}

fn directory(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.is_dir())
}

fn text(path: &Path, limit: usize) -> Option<String> {
    let info = path.symlink_metadata().ok()?;
    if !info.is_file() || info.len() > limit as u64 {
        return None;
    }
    let mut result = String::new();
    fs::File::open(path)
        .ok()?
        .take(limit as u64 + 1)
        .read_to_string(&mut result)
        .ok()?;
    (result.len() <= limit).then_some(result)
}

fn read(root: &Path) -> Appearance {
    let mut out = Appearance::default();
    let config = root.join(".yhwh");
    if directory(&config) {
        if let Some(settings) = text(&config.join("settings"), 64 * 1024) {
            for line in settings.lines() {
                let Some((key, _)) = line.split_once(['\t', '=', ' ']) else {
                    continue;
                };
                if matches!(key.trim(), "size" | "font-size" | "line-width" | "snippets" | "mode") {
                    out.settings.push_str(line);
                    out.settings.push('\n');
                }
            }
        }
    }
    let mut remaining = 2 * 1024 * 1024;
    for hidden in [root.join(".obsidian"), config] {
        let snippets = hidden.join("snippets");
        if !directory(&hidden) || !directory(&snippets) {
            continue;
        }
        let Ok(entries) = fs::read_dir(snippets) else {
            continue;
        };
        for file in entries.flatten().take(2048) {
            let Ok(name) = file.file_name().into_string() else {
                continue;
            };
            if name.starts_with('.') || !name.to_ascii_lowercase().ends_with(".css") {
                continue;
            }
            if let Some(css) = text(&file.path(), remaining.min(512 * 1024)) {
                remaining -= css.len();
                out.snippets.insert(name, css);
            }
        }
    }
    out
}

pub async fn get_appearance(
    State(state): State<Arc<ServerState>>,
    Extension(actor): Extension<Actor>,
) -> Response {
    if state.boot_config.account_managed && actor.username.is_none() {
        return StatusCode::FORBIDDEN.into_response();
    }
    match crate::router::run_blocking(move || Ok(read(Path::new(&state.space_folder_path)))).await {
        Ok(appearance) => Json(appearance).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_only_display_keys_and_regular_stylesheets() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        let css = root.join(".obsidian/snippets");
        fs::create_dir_all(&css).unwrap();
        fs::create_dir(root.join(".yhwh")).unwrap();
        fs::write(
            root.join(".yhwh/settings"),
            "size 18\npassword=a\n# mode=test\nmode=exodus",
        )
        .unwrap();
        fs::write(css.join("enabled.css"), "h2{}").unwrap();
        fs::write(css.join("a.js"), "no").unwrap();
        fs::write(css.join(".hidden.css"), "no").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join(".yhwh/settings"), css.join("linked.css")).unwrap();
        let appearance = read(root);
        assert_eq!(appearance.settings, "size 18\nmode=exodus\n");
        assert_eq!(appearance.snippets.len(), 1);
        assert_eq!(appearance.snippets["enabled.css"], "h2{}");
    }
}
