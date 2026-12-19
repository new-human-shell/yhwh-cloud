use std::fmt;
use std::io::{Cursor, Seek, SeekFrom};

use bytes::{Buf, BufMut, Bytes};
use dav_server::fs::{DavFile, DavMetaData, FsError, FsFuture, FsResult, OpenOptions};

use super::{max_bytes, Meta, Target};

enum File {
    Read(Cursor<Bytes>, Meta),
    Put(Target, OpenOptions, Vec<u8>),
}

impl fmt::Debug for File {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("WebDAV file")
    }
}

pub(super) async fn open(target: Target, options: OpenOptions) -> FsResult<Box<dyn DavFile>> {
    if options.read && !options.write {
        let (data, meta) = target.read().await?;
        if data.len() > max_bytes() {
            return Err(FsError::TooLarge);
        }
        return Ok(Box::new(File::Read(Cursor::new(data), meta)));
    }
    if !options.write || options.append || options.read {
        return Err(FsError::NotImplemented);
    }
    if options.size.is_some_and(|len| len > max_bytes() as u64) {
        return Err(FsError::TooLarge);
    }
    match target.stat().await {
        Ok(_) if options.create_new => return Err(FsError::Exists),
        Ok(meta) if meta.is_dir() => return Err(FsError::Forbidden),
        Ok(_) => {}
        Err(FsError::NotFound) if options.create => {}
        Err(err) => return Err(err),
    }
    if !options.truncate {
        // The route rejects PATCH and ranged PUT. LOCK opens a missing file
        // without truncation and drops the handle without calling flush.
        if !options.create || options.size.is_some() {
            return Err(FsError::NotImplemented);
        }
        let meta = target.put(Bytes::new(), true).await?;
        return Ok(Box::new(File::Read(Cursor::new(Bytes::new()), meta)));
    }
    Ok(Box::new(File::Put(target, options, Vec::new())))
}

impl DavFile for File {
    fn metadata(&mut self) -> FsFuture<'_, Box<dyn DavMetaData>> {
        Box::pin(async move {
            let meta = match self {
                Self::Read(_, meta) => meta.clone(),
                Self::Put(target, _, _) => target.stat().await?,
            };
            Ok(Box::new(meta) as Box<dyn DavMetaData>)
        })
    }

    fn read_bytes(&mut self, count: usize) -> FsFuture<'_, Bytes> {
        Box::pin(async move {
            let Self::Read(cursor, _) = self else {
                return Err(FsError::Forbidden);
            };
            let data = cursor.get_ref();
            let start = cursor.position().min(data.len() as u64) as usize;
            let end = start.saturating_add(count).min(data.len());
            let chunk = data.slice(start..end);
            cursor.set_position(end as u64);
            Ok(chunk)
        })
    }

    fn seek(&mut self, pos: SeekFrom) -> FsFuture<'_, u64> {
        Box::pin(async move {
            let Self::Read(cursor, _) = self else {
                return Err(FsError::NotImplemented);
            };
            cursor.seek(pos).map_err(|_| FsError::GeneralFailure)
        })
    }

    fn write_buf(&mut self, buf: Box<dyn Buf + Send>) -> FsFuture<'_, ()> {
        Box::pin(async move {
            let Self::Put(_, _, data) = self else {
                return Err(FsError::Forbidden);
            };
            if buf.remaining() > max_bytes() - data.len() {
                return Err(FsError::TooLarge);
            }
            data.put(buf);
            Ok(())
        })
    }

    fn write_bytes(&mut self, buf: Bytes) -> FsFuture<'_, ()> {
        self.write_buf(Box::new(buf))
    }

    fn flush(&mut self) -> FsFuture<'_, ()> {
        Box::pin(async move {
            let Self::Put(target, options, data) = self else {
                return Ok(());
            };
            // dav-server checks the length *after* flush and sends 400 on
            // mismatch. Never publish a partial upload or write on drop.
            if options.size.is_some_and(|len| len != data.len() as u64) {
                return Ok(());
            }
            let bytes = Bytes::from(std::mem::take(data));
            let meta = target.put(bytes.clone(), options.create_new).await?;
            *self = Self::Read(Cursor::new(bytes), meta);
            Ok(())
        })
    }
}
