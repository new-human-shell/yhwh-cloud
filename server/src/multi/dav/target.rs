//! Resolve disk names via the user's directory, never via a raw OS path.
//! Mutations run inside the ordinary /.fs routes, including their write
//! guards, per-folder access rules, revision attribution and file events.
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::body::{to_bytes, Body};
use axum::http::{header, HeaderMap, HeaderValue, Method, Request, StatusCode};
use axum::response::Response;
use bytes::Bytes;
use dav_server::fs::{DavMetaData, FsError, FsResult};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use silverbullet_server_common::revision::CONTENT_REVISION_HEADER;
use silverbullet_server_common::types::parent_folders;
use tokio::sync::OnceCell;
use tower::ServiceExt;

use super::{max_bytes, Account};
use crate::auth::{AccessLevel, AccessPolicy};
use crate::multi::instance::SpaceInstance;
use crate::path_rules::{blocks_folder_delete, covering_folder};

#[derive(Debug, Clone, Default)]
pub(super) struct Meta {
    pub(super) folder: bool,
    pub(super) size: u64,
    pub(super) mtime: u64,
    pub(super) tag: Option<String>,
}

impl Meta {
    pub fn folder() -> Self {
        Self {
            folder: true,
            ..Default::default()
        }
    }

    fn from_headers(h: &HeaderMap) -> FsResult<Self> {
        let number = |name: &str| {
            h.get(name)
                .and_then(|value| value.to_str().ok()?.parse().ok())
                .ok_or(FsError::GeneralFailure)
        };
        Ok(Self {
            folder: false,
            size: number("x-content-length")?,
            mtime: number("x-last-modified")?,
            tag: Some(
                h.get(CONTENT_REVISION_HEADER)
                    .and_then(|v| v.to_str().ok())
                    .ok_or(FsError::GeneralFailure)?
                    .trim_matches('"')
                    .to_owned(),
            ),
        })
    }
}

impl DavMetaData for Meta {
    fn etag(&self) -> Option<String> {
        self.tag.clone()
    }
    fn len(&self) -> u64 {
        self.size
    }
    fn modified(&self) -> FsResult<SystemTime> {
        Ok(UNIX_EPOCH + Duration::from_millis(self.mtime))
    }
    fn is_dir(&self) -> bool {
        self.folder
    }
    fn is_symlink(&self) -> bool {
        false
    }
}

pub(super) fn visible(path: &str) -> bool {
    path.split('/')
        .all(|part| !part.is_empty() && !part.starts_with('.') && !part.contains(['\\', '\0']))
}

pub(super) struct Mount {
    pub instance: Arc<SpaceInstance>,
    pub account: Account,
    need_tags: bool,
    if_match: Option<HeaderValue>,
    // One listing per HTTP request. The embedded library is not user data.
    entries: OnceCell<BTreeMap<String, Meta>>,
    // dav-server reads the new entity tag immediately after a PUT.
    uploaded: OnceCell<(String, Meta)>,
}

impl Mount {
    pub fn new(
        instance: Arc<SpaceInstance>,
        account: Account,
        need_tags: bool,
        if_match: Option<HeaderValue>,
    ) -> Self {
        Self {
            instance,
            account,
            need_tags,
            if_match,
            entries: OnceCell::new(),
            uploaded: OnceCell::new(),
        }
    }

    pub async fn tagged(&self, mut entries: Vec<(String, Meta)>) -> FsResult<Vec<(String, Meta)>> {
        if !self.need_tags || entries.is_empty() {
            return Ok(entries);
        }
        let instance = self.instance.clone();
        let files = instance
            .source_view
            .as_ref()
            .ok_or(FsError::Forbidden)?
            .own_files()
            .clone();
        crate::router::run_blocking(move || {
            for (name, meta) in &mut entries {
                instance.dav_tags.fill(&*files, name, meta)?;
            }
            Ok(entries)
        })
        .await
        .map_err(|_| FsError::GeneralFailure)
    }

    pub async fn entries(&self) -> FsResult<&BTreeMap<String, Meta>> {
        self.entries
            .get_or_try_init(|| async {
                let files = self
                    .instance
                    .source_view
                    .as_ref()
                    .ok_or(FsError::Forbidden)?
                    .own_files()
                    .clone();
                let listing = crate::router::run_blocking(move || files.fetch_listing())
                    .await
                    .map_err(|_| FsError::GeneralFailure)?;
                let mut entries = BTreeMap::new();
                for path in listing
                    .folders
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|p| visible(p))
                {
                    entries.insert(path, Meta::folder());
                }
                for file in listing.files.into_iter().filter(|f| visible(&f.name)) {
                    for parent in parent_folders(&file.name) {
                        entries
                            .entry(parent.to_owned())
                            .or_insert_with(Meta::folder);
                    }
                    entries.insert(
                        file.name,
                        Meta {
                            folder: false,
                            tag: None,
                            size: file.size.max(0) as u64,
                            mtime: file.last_modified.max(0) as u64,
                        },
                    );
                }
                Ok(entries)
            })
            .await
    }
}

#[derive(Clone)]
pub(super) struct Target {
    pub mount: Arc<Mount>,
    pub path: String,
}

impl Target {
    pub fn writable(&self) -> bool {
        let policy = &self.mount.instance.access_policy;
        let who = Some(self.mount.account.0.as_str());
        !self.path.is_empty()
            && policy.level_for(who) == AccessLevel::Write
            && covering_folder(&policy.read_only_folders(who), &self.path).is_none()
    }

    pub fn tree_writable(&self) -> bool {
        self.writable()
            && !blocks_folder_delete(
                &self
                    .mount
                    .instance
                    .access_policy
                    .read_only_folders(Some(&self.mount.account.0)),
                &self.path,
            )
    }

    pub async fn stat(&self) -> FsResult<Meta> {
        if let Some((path, meta)) = self.mount.uploaded.get() {
            if self.path == *path {
                return Ok(meta.clone());
            }
        }
        if self.path.is_empty() {
            return Ok(Meta::folder());
        }
        let meta = self
            .mount
            .entries()
            .await?
            .get(&self.path)
            .cloned()
            .ok_or(FsError::NotFound)?;
        if meta.folder || !self.mount.need_tags {
            return Ok(meta);
        }
        Ok(self
            .mount
            .tagged(vec![(self.path.clone(), meta)])
            .await?
            .remove(0)
            .1)
    }

    async fn request(
        &self,
        method: Method,
        folder: bool,
        data: Bytes,
        condition: Option<(header::HeaderName, HeaderValue)>,
    ) -> FsResult<Response> {
        if !visible(&self.path) || (method != Method::GET && !self.writable()) {
            return Err(FsError::Forbidden);
        }
        let route = self
            .mount
            .instance
            .router
            .as_ref()
            .ok_or(FsError::Forbidden)?;
        let name = self
            .path
            .split('/')
            .map(|part| utf8_percent_encode(part, NON_ALPHANUMERIC).to_string())
            .collect::<Vec<_>>()
            .join("/");
        let suffix = if folder { "/" } else { "" };
        let mut req = Request::builder()
            .method(method)
            .uri(format!("/.fs/{name}{suffix}"))
            .extension(self.mount.account.clone())
            .header(header::ACCEPT, "application/octet-stream");
        if let Some((key, value)) = condition {
            req = req.header(key, value);
        }
        let res = route
            .clone()
            .oneshot(
                req.body(Body::from(data))
                    .map_err(|_| FsError::GeneralFailure)?,
            )
            .await
            .unwrap();
        match res.status() {
            status if status.is_success() => Ok(res),
            StatusCode::NOT_FOUND => Err(FsError::NotFound),
            StatusCode::CONFLICT | StatusCode::PRECONDITION_FAILED => Err(FsError::Exists),
            StatusCode::PAYLOAD_TOO_LARGE => Err(FsError::TooLarge),
            status if status.is_client_error() => Err(FsError::Forbidden),
            _ => Err(FsError::GeneralFailure),
        }
    }

    async fn revision(&self) -> FsResult<(Bytes, Meta, HeaderValue)> {
        let stat = self.stat().await?;
        if stat.is_dir() {
            return Err(FsError::Forbidden);
        }
        if stat.len() > max_bytes() as u64 {
            return Err(FsError::TooLarge);
        }
        let res = self.request(Method::GET, false, Bytes::new(), None).await?;
        let meta = Meta::from_headers(res.headers())?;
        let revision = res
            .headers()
            .get(CONTENT_REVISION_HEADER)
            .cloned()
            .ok_or(FsError::GeneralFailure)?;
        let bytes = to_bytes(res.into_body(), max_bytes())
            .await
            .map_err(|_| FsError::TooLarge)?;
        Ok((bytes, meta, revision))
    }

    pub async fn read(&self) -> FsResult<(Bytes, Meta)> {
        let (bytes, meta, _) = self.revision().await?;
        Ok((bytes, meta))
    }

    pub async fn put(&self, data: Bytes, create_new: bool) -> FsResult<Meta> {
        let condition = if create_new {
            Some((header::IF_NONE_MATCH, HeaderValue::from_static("*")))
        } else {
            self.mount.if_match.clone().map(|v| (header::IF_MATCH, v))
        };
        let res = self.request(Method::PUT, false, data, condition).await?;
        let meta = Meta::from_headers(res.headers())?;
        let _ = self.mount.uploaded.set((self.path.clone(), meta.clone()));
        Ok(meta)
    }

    pub async fn mkdir(&self) -> FsResult<()> {
        self.request(Method::PUT, true, Bytes::new(), None)
            .await
            .map(|_| ())
    }

    pub async fn delete(&self, folder: bool, revision: Option<HeaderValue>) -> FsResult<()> {
        self.request(
            Method::DELETE,
            folder,
            Bytes::new(),
            revision
                .or_else(|| self.mount.if_match.clone())
                .map(|v| (header::IF_MATCH, v)),
        )
        .await
        .map(|_| ())
    }

    pub async fn rename(&self, to: &Self, replace: bool) -> FsResult<()> {
        if !self.tree_writable() || !to.tree_writable() || !Arc::ptr_eq(&self.mount, &to.mount) {
            return Err(FsError::Forbidden);
        }
        if !self.stat().await?.is_dir() {
            let (data, _, revision) = self.revision().await?;
            to.put(data, !replace).await?;
            return self.delete(false, Some(revision)).await;
        }
        if replace {
            return Err(FsError::Exists);
        }
        // Populate the destination before deleting anything. Only remove
        // source files whose revision still matches the exact copy we made.
        let prefix = format!("{}/", self.path);
        let mut dirs = vec![self.clone()];
        let mut copied = Vec::new();
        to.mkdir().await?;
        for (name, meta) in self.mount.entries().await? {
            let Some(child) = name.strip_prefix(&prefix) else {
                continue;
            };
            let src = Self {
                mount: self.mount.clone(),
                path: name.clone(),
            };
            let dst = Self {
                mount: to.mount.clone(),
                path: format!("{}/{child}", to.path),
            };
            if meta.is_dir() {
                dst.mkdir().await?;
                dirs.push(src);
            } else {
                let (data, _, revision) = src.revision().await?;
                dst.put(data, true).await?;
                copied.push((src, revision));
            }
        }
        for (file, revision) in copied {
            file.delete(false, Some(revision)).await?;
        }
        for dir in dirs.into_iter().rev() {
            dir.delete(true, None).await?;
        }
        Ok(())
    }
}
