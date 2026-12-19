//! Mount the directories visible to an account at /dav/. Only the HTTPS
//! primary origin accepts passwords. No session, cookie or second user DB.
mod file;
mod folders;
mod tags;
mod target;
pub(crate) use tags::Tags;

use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use base64::{engine::general_purpose::STANDARD, Engine};
use dav_server::davpath::DavPath;
use dav_server::{memls::MemLs, DavHandler, DavMethod, DavMethodSet};

use super::dispatch::{primary_host_matches, same_origin_request};
use super::manager::MultiManager;
use crate::auth::{is_secure_request, lockout::ClientPeer, AuthOutcome, LoginManager};
use folders::Directories;
use target::{Meta, Target};

// As with /.fs, each PUT is one complete revision. Bound the in-memory file.
fn max_bytes() -> usize {
    static LIMIT: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    *LIMIT.get_or_init(|| {
        std::env::var("YHWH_DAV_MAX_MIB")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|size| (1..=1024).contains(size))
            .unwrap_or(64)
            * 1024
            * 1024
    })
}
const PREFIX: &str = "/dav";

#[derive(Clone)]
pub(crate) struct Account(String);

impl Account {
    pub(crate) fn outcome(&self) -> AuthOutcome {
        AuthOutcome::user(self.0.clone())
    }
}

#[derive(Clone)]
struct Dav {
    manager: Arc<MultiManager>,
    login: Arc<LoginManager>,
    locks: Box<MemLs>,
}

pub fn router(manager: Arc<MultiManager>, login: Arc<LoginManager>) -> Router {
    Router::new()
        .route(PREFIX, any(serve))
        .route("/dav/", any(serve))
        .route("/dav/{*path}", any(serve))
        .with_state(Dav {
            manager,
            login,
            locks: MemLs::new(),
        })
}

fn credentials(headers: &HeaderMap) -> Option<(String, String)> {
    let (scheme, encoded) = headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("basic") {
        return None;
    }
    let decoded = String::from_utf8(STANDARD.decode(encoded.trim()).ok()?).ok()?;
    let (name, password) = decoded.split_once(':')?;
    Some((name.to_owned(), password.to_owned()))
}

fn challenge() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        [(
            header::WWW_AUTHENTICATE,
            r#"Basic realm="YHWH Cloud", charset="UTF-8""#,
        )],
    )
        .into_response()
}

async fn serve(
    ClientPeer(peer): ClientPeer,
    State(state): State<Dav>,
    mut req: Request,
) -> Response {
    let Some(origin) = state.manager.primary_url() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !origin.starts_with("https://")
        || !is_secure_request(req.headers())
        || !primary_host_matches(&origin, req.headers())
        || !same_origin_request(Some(&origin), req.headers())
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    if req.method() == Method::OPTIONS {
        return (
            StatusCode::OK,
            [
                ("dav", "1,2"),
                ("ms-author-via", "DAV"),
                (
                    "allow",
                    "OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, COPY, MOVE, DELETE, LOCK, UNLOCK",
                ),
            ],
        )
            .into_response();
    }
    let Some((username, password)) = credentials(req.headers()) else {
        return challenge();
    };
    req.headers_mut().remove(header::AUTHORIZATION);
    req.headers_mut().remove(header::COOKIE);
    match state
        .login
        .check_password(peer, req.headers(), &username, password)
        .await
    {
        Ok(true) => {}
        Ok(false) => return challenge(),
        Err(limited) => return limited.into_response(),
    }
    // dav-server evaluates validators before streaming the body. Keep the
    // same condition for the atomic operation at flush time, where another
    // client may already have saved a new revision.
    let writing = matches!(*req.method(), Method::PUT | Method::DELETE);
    let if_match = if writing {
        req.headers().get(header::IF_MATCH).cloned()
    } else {
        None
    };
    let create_only = writing && req.headers().contains_key(header::IF_NONE_MATCH);
    if writing
        && (if_match.as_ref().is_some_and(|value| {
            value != "*"
                && !value.to_str().is_ok_and(|s| {
                    s.strip_prefix("\"sha256:")
                        .and_then(|s| s.strip_suffix('"'))
                        .is_some_and(|hex| {
                            hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit())
                        })
                })
        }) || req.headers().get_all(header::IF_MATCH).iter().count() > 1
            || req.headers().get_all(header::IF_NONE_MATCH).iter().count() > 1
            || (create_only
                && (if_match.is_some()
                    || req.method() == Method::DELETE
                    || req.headers()[header::IF_NONE_MATCH] != "*")))
    {
        return StatusCode::PRECONDITION_FAILED.into_response();
    }
    let conditional = if_match.is_some() || create_only;
    let need_tags = req.method().as_str() == "PROPFIND"
        || req.headers().contains_key(header::IF_MATCH)
        || req.headers().contains_key("if");
    let dirs = Directories::new(&state.manager, &username, need_tags, if_match);

    let mut path = match DavPath::from_uri(req.uri()) {
        Ok(p) => p,
        Err(_) => return StatusCode::BAD_REQUEST.into_response(),
    };
    if path.set_prefix(PREFIX).is_err() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let method = req.method().as_str();
    if method == "PROPFIND" && req.headers().get("depth").is_some_and(|d| d == "1") {
        if let Err(status) = dirs.prepare_listing(&path).await {
            return status.into_response();
        }
    }
    // Never let a recursive operation start at the virtual root or a mount.
    if !matches!(method, "PROPFIND" | "HEAD" | "GET") && !dirs.writable(&path) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if matches!(method, "MOVE" | "COPY") {
        if let Err(status) = dirs.check_destination(req.headers(), &origin, &path).await {
            return status.into_response();
        }
        // No delete-before-copy: a failed copy must leave the original intact.
        if method == "COPY" {
            req.headers_mut()
                .insert("overwrite", header::HeaderValue::from_static("F"));
        }
    }
    if req.headers().contains_key(header::CONTENT_RANGE) {
        return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
    }
    req.headers_mut().remove("x-expected-entity-length");
    let mut methods = DavMethodSet::all();
    methods.remove(DavMethod::Patch);
    methods.remove(DavMethod::PropPatch);
    let handler = DavHandler::builder()
        .strip_prefix(PREFIX)
        .filesystem(Box::new(dirs))
        .locksystem(state.locks)
        .principal(username)
        .methods(methods)
        .allow_infinity_depth(false)
        .autoindex(false)
        .build_handler();
    let mut res = handler.handle(req).await.into_response();
    // FsError::Exists is how the DAV adapter represents a lost race in
    // /.fs. dav-server maps it to 405 outside open(); report the real 412.
    if conditional && res.status() == StatusCode::METHOD_NOT_ALLOWED {
        *res.status_mut() = StatusCode::PRECONDITION_FAILED;
    }
    let headers = res.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        header::HeaderValue::from_static("sandbox; default-src 'none'"),
    );
    res
}
