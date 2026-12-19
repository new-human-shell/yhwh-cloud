//! /dav/ is a virtual directory. Its children are the same URL prefixes
//! this account can open from /home. Never expose the parent data folder.
use std::collections::BTreeMap;
use std::sync::Arc;

use axum::http::{HeaderMap, HeaderValue, StatusCode};
use dav_server::davpath::DavPath;
use dav_server::fs::{
    DavDirEntry, DavFile, DavFileSystem, DavMetaData, FsError, FsFuture, FsResult, FsStream,
    OpenOptions, ReadDirMeta,
};

use super::target::{visible, Mount};
use super::{file, Account, Meta, MultiManager, Target, PREFIX};
use crate::multi::config::Binding;
use tokio::sync::OnceCell;

#[derive(Clone)]
pub(super) struct Directories {
    mounts: Arc<BTreeMap<String, Arc<Mount>>>,
    prepared: Arc<OnceCell<(String, Vec<Entry>)>>,
}

impl Directories {
    pub fn new(
        manager: &MultiManager,
        username: &str,
        need_tags: bool,
        if_match: Option<HeaderValue>,
    ) -> Self {
        let mut mounts = BTreeMap::new();
        for (space, instance, _) in manager.grantable(username, false) {
            let Binding::Prefix { prefix } = space.binding else {
                continue;
            };
            let key = prefix.trim_matches('/');
            if !space.listed
                || !space.can_open
                || instance.router.is_none()
                || instance.mounts.is_some()
                || !visible(key)
                || key.contains('/')
                || key == "dav"
            {
                continue;
            }
            mounts.insert(
                key.to_owned(),
                Arc::new(Mount::new(
                    instance,
                    Account(username.to_owned()),
                    need_tags,
                    if_match.clone(),
                )),
            );
        }
        Self {
            mounts: Arc::new(mounts),
            prepared: Default::default(),
        }
    }

    fn target(&self, path: &DavPath) -> FsResult<Target> {
        let name = std::str::from_utf8(path.as_bytes())
            .map_err(|_| FsError::Forbidden)?
            .trim_matches('/');
        if !visible(name) {
            return Err(FsError::Forbidden);
        }
        let (key, path) = name.split_once('/').unwrap_or((name, ""));
        let mount = self.mounts.get(key).ok_or(FsError::NotFound)?.clone();
        Ok(Target {
            mount,
            path: path.to_owned(),
        })
    }

    // dav-server suppresses read_dir errors once the 207 response starts.
    // Never let a transient digest failure look like an empty remote folder.
    pub async fn prepare_listing(&self, path: &DavPath) -> Result<(), StatusCode> {
        if path.as_bytes() == b"/" {
            return Ok(());
        }
        let target = self.target(path).map_err(|_| StatusCode::NOT_FOUND)?;
        let stat = target.stat().await.map_err(|e| match e {
            FsError::NotFound => StatusCode::NOT_FOUND,
            _ => StatusCode::SERVICE_UNAVAILABLE,
        })?;
        if stat.is_dir() {
            let entries = children(&target)
                .await
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            let _ = self.prepared.set((
                path.as_url_string().trim_end_matches('/').to_owned(),
                entries,
            ));
        }
        Ok(())
    }

    pub fn writable(&self, path: &DavPath) -> bool {
        self.target(path).is_ok_and(|target| target.writable())
    }

    pub async fn check_destination(
        &self,
        headers: &HeaderMap,
        origin: &str,
        source: &DavPath,
    ) -> Result<(), StatusCode> {
        let raw = headers
            .get("destination")
            .and_then(|v| v.to_str().ok())
            .ok_or(StatusCode::BAD_REQUEST)?;
        let path = if raw.starts_with('/') {
            raw
        } else {
            raw.strip_prefix(origin)
                .filter(|s| s.starts_with('/'))
                .ok_or(StatusCode::FORBIDDEN)?
        };
        let mut dest = DavPath::new(path).map_err(|_| StatusCode::BAD_REQUEST)?;
        dest.set_prefix(PREFIX).map_err(|_| StatusCode::FORBIDDEN)?;
        let src = self.target(source).map_err(|_| StatusCode::NOT_FOUND)?;
        let dst = self.target(&dest).map_err(|_| StatusCode::FORBIDDEN)?;
        if !dst.tree_writable()
            || !Arc::ptr_eq(&src.mount, &dst.mount)
            || src.path == dst.path
            || dst.path.starts_with(&format!("{}/", src.path))
            || src.path.starts_with(&format!("{}/", dst.path))
        {
            return Err(StatusCode::FORBIDDEN);
        }
        if dst.stat().await.is_ok_and(|m| m.is_dir()) {
            return Err(StatusCode::PRECONDITION_FAILED);
        }
        Ok(())
    }
}

#[derive(Clone)]
struct Entry(String, Meta);

async fn children(dir: &Target) -> FsResult<Vec<Entry>> {
    let mut selected = Vec::new();
    for (name, meta) in dir.mount.entries().await? {
        let parent = name.rsplit_once('/').map_or("", |(p, _)| p);
        if parent == dir.path {
            selected.push((name.clone(), meta.clone()));
        }
    }
    Ok(dir
        .mount
        .tagged(selected)
        .await?
        .into_iter()
        .map(|(name, meta)| Entry(name.rsplit('/').next().unwrap().to_owned(), meta))
        .collect())
}

impl DavDirEntry for Entry {
    fn name(&self) -> Vec<u8> {
        self.0.as_bytes().to_vec()
    }
    fn metadata(&self) -> FsFuture<'_, Box<dyn DavMetaData>> {
        Box::pin(async move { Ok(Box::new(self.1.clone()) as Box<dyn DavMetaData>) })
    }
}

impl DavFileSystem for Directories {
    fn metadata<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, Box<dyn DavMetaData>> {
        Box::pin(async move {
            let meta = if path.as_bytes() == b"/" {
                Meta::folder()
            } else {
                self.target(path)?.stat().await?
            };
            Ok(Box::new(meta) as Box<dyn DavMetaData>)
        })
    }

    fn symlink_metadata<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, Box<dyn DavMetaData>> {
        self.metadata(path)
    }

    fn read_dir<'a>(
        &'a self,
        path: &'a DavPath,
        _: ReadDirMeta,
    ) -> FsFuture<'a, FsStream<Box<dyn DavDirEntry>>> {
        Box::pin(async move {
            let mut entries = Vec::new();
            if path.as_bytes() == b"/" {
                for key in self.mounts.keys() {
                    entries.push(Entry(key.clone(), Meta::folder()));
                }
            } else {
                let dir = self.target(path)?;
                if !dir.stat().await?.is_dir() {
                    return Err(FsError::NotFound);
                }
                entries = match self.prepared.get() {
                    Some((key, values)) if key == path.as_url_string().trim_end_matches('/') => {
                        values.clone()
                    }
                    _ => children(&dir).await?,
                };
            }
            let stream = tokio_stream::iter(
                entries
                    .into_iter()
                    .map(|entry| Ok(Box::new(entry) as Box<dyn DavDirEntry>)),
            );
            Ok(Box::pin(stream) as FsStream<Box<dyn DavDirEntry>>)
        })
    }

    fn open<'a>(
        &'a self,
        path: &'a DavPath,
        options: OpenOptions,
    ) -> FsFuture<'a, Box<dyn DavFile>> {
        Box::pin(async move { file::open(self.target(path)?, options).await })
    }

    fn create_dir<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, ()> {
        Box::pin(async move { self.target(path)?.mkdir().await })
    }

    fn remove_dir<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, ()> {
        Box::pin(async move { self.target(path)?.delete(true, None).await })
    }

    fn remove_tree<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, ()> {
        Box::pin(async move {
            if !self.target(path)?.tree_writable() {
                return Err(FsError::Forbidden);
            }
            // Use dav-server's traversal. Each item is subject to /.fs rules.
            Err(FsError::NotImplemented)
        })
    }

    fn remove_file<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, ()> {
        Box::pin(async move { self.target(path)?.delete(false, None).await })
    }

    fn copy<'a>(&'a self, from: &'a DavPath, to: &'a DavPath) -> FsFuture<'a, ()> {
        Box::pin(async move {
            let (data, _) = self.target(from)?.read().await?;
            self.target(to)?.put(data, true).await.map(|_| ())
        })
    }

    fn rename<'a>(&'a self, from: &'a DavPath, to: &'a DavPath) -> FsFuture<'a, ()> {
        Box::pin(async move { self.target(from)?.rename(&self.target(to)?, false).await })
    }

    fn rename_replace<'a>(&'a self, from: &'a DavPath, to: &'a DavPath) -> FsFuture<'a, ()> {
        Box::pin(async move { self.target(from)?.rename(&self.target(to)?, true).await })
    }
}
