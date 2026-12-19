//! Cache content digests for repeated DAV directory scans. A listing is not
//! authority for a write: the /.fs handler verifies it again under its lock.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::SystemTime;

use sha2::{Digest, Sha256};
use silverbullet_server_common::{SpaceError, SpacePrimitives};

use super::Meta;

#[derive(PartialEq)]
struct Stamp {
    modified: SystemTime,
    size: u64,
    #[cfg(unix)]
    change: (u64, u64, i64, i64),
}

#[derive(Default)]
pub(crate) struct Tags {
    root: PathBuf,
    entries: Mutex<HashMap<String, (Stamp, String)>>,
}

impl Tags {
    pub fn new(root: &str) -> Self {
        Self {
            root: PathBuf::from(root),
            ..Default::default()
        }
    }

    // Only paths in this account's own visible listing reach here. Probe
    // sub-ms timestamps and inode identity, avoiding ambiguous size + mtime
    // cache hits after e.g. a same-length atomic save that preserved mtime.
    fn stamp(&self, name: &str) -> Result<Stamp, SpaceError> {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;

        let m = self.root.join(name).metadata()?;
        if !m.is_file() {
            return Err(SpaceError::NotFound);
        }
        Ok(Stamp {
            modified: m.modified()?,
            size: m.len(),
            #[cfg(unix)]
            change: (m.dev(), m.ino(), m.ctime(), m.ctime_nsec()),
        })
    }

    pub(super) fn fill(
        &self,
        files: &dyn SpacePrimitives,
        name: &str,
        meta: &mut Meta,
    ) -> Result<(), SpaceError> {
        if meta.folder {
            return Ok(());
        }
        let stamp = self.stamp(name)?;
        meta.size = stamp.size;
        meta.mtime = stamp
            .modified
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        if let Some((old, tag)) = self.entries.lock().unwrap().get(name) {
            if *old == stamp {
                meta.tag = Some(tag.clone());
                return Ok(());
            }
        }

        // Read through the normal disk stack, and in bounded pieces even
        // for files larger than this server allows in an HTTP transfer.
        let mut hash = Sha256::new();
        let mut offset = 0;
        while offset < stamp.size {
            let count = (stamp.size - offset).min(1024 * 1024) as usize;
            let (chunk, _) = files.read_file_range(name, offset, count)?;
            if chunk.len() != count {
                return Err(SpaceError::NotFound);
            }
            hash.update(chunk);
            offset += count as u64;
        }
        if self.stamp(name)? != stamp {
            return Err(SpaceError::Io(std::io::Error::other(
                "file changed during DAV listing",
            )));
        }
        let tag = format!("sha256:{:x}", hash.finalize());
        meta.tag = Some(tag.clone());
        let mut entries = self.entries.lock().unwrap();
        if entries.len() >= 100_000 {
            entries.clear();
        }
        entries.insert(name.to_owned(), (stamp, tag));
        Ok(())
    }
}
