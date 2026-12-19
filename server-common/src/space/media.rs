//! Single-copy media for a dedicated server-owned box. An uploaded file and
//! its Git LFS object are two directory entries for one read-only inode.
//! Every write is a replacement. Never enable this in an editable checkout.
use crate::revision::sha256_hex;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

const MEDIA: &[&str] = &[
    "mp4", "m4v", "mov", "avi", "webm", "mkv", "mpg", "mpeg", "3gp", "m4a", "mp3", "wav", "flac",
    "ogg", "opus", "gif", "png", "jpg", "jpeg", "heic", "webp", "tif", "tiff", "pdf", "zip",
];

fn matches(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|ext| MEDIA.iter().any(|s| s.eq_ignore_ascii_case(ext)))
}

/// .git/info/attributes must select the same set as the file writer.
pub fn attributes() -> String {
    let mut rules = String::new();
    for extension in MEDIA {
        rules.push_str("*.");
        for c in extension.chars() {
            if c.is_ascii_alphabetic() {
                rules.push_str(&format!("[{c}{}]", c.to_ascii_uppercase()));
            } else {
                rules.push(c);
            }
        }
        rules.push_str(" filter=lfs diff=lfs merge=lfs -text\n");
    }
    rules
}

fn object(root: &Path, hash: &str) -> PathBuf {
    root.join(".git/lfs/objects")
        .join(&hash[..2])
        .join(&hash[2..4])
        .join(hash)
}

/// A partial file is never visible at the object path. A duplicate upload
/// reuses an existing object only after comparing all bytes. Existing files
/// from before single-copy mode may still have writable LFS cache entries.
pub(super) fn write(root: &Path, path: &str, tmp: &Path, data: &[u8]) -> io::Result<bool> {
    if !matches(path) || data.is_empty() {
        return Ok(false);
    }
    let dst = object(root, &sha256_hex(data));
    fs::create_dir_all(dst.parent().unwrap())?;
    let mut file = fs::File::create_new(tmp)?;
    file.write_all(data)?;
    let mut permissions = file.metadata()?.permissions();
    permissions.set_readonly(true);
    file.set_permissions(permissions)?;
    drop(file);
    match fs::hard_link(tmp, &dst) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            if !dst.symlink_metadata()?.is_file() {
                return Err(io::Error::other("Invalid Git LFS object"));
            }
            let mut existing = fs::File::open(&dst)?;
            if existing.metadata()?.len() != data.len() as u64 {
                return Err(io::Error::other("Git LFS object size mismatch"));
            }
            let mut bytes = [0u8; 65536];
            for part in data.chunks(bytes.len()) {
                existing.read_exact(&mut bytes[..part.len()])?;
                if &bytes[..part.len()] != part {
                    return Err(io::Error::other("Git LFS object content mismatch"));
                }
            }
            let mut permissions = existing.metadata()?.permissions();
            permissions.set_readonly(true);
            existing.set_permissions(permissions)?;
            fs::remove_file(tmp)?;
            fs::hard_link(dst, tmp)?;
        }
        Err(e) => return Err(e),
    }
    Ok(true)
}

/// Resolve only canonical pointers from our own box. A history read must
/// never fetch data over the network or lend a path to an external filter.
pub fn history(root: &Path, path: &str, data: Vec<u8>) -> io::Result<Vec<u8>> {
    if !matches(path) || data.len() > 256 {
        return Ok(data);
    }
    let Some(pointer) = std::str::from_utf8(&data)
        .ok()
        .and_then(|s| s.strip_prefix("version https://git-lfs.github.com/spec/v1\noid sha256:"))
        .and_then(|s| s.strip_suffix('\n'))
    else {
        return Ok(data);
    };
    let Some((hash, size)) = pointer.split_once("\nsize ") else {
        return Ok(data);
    };
    if hash.len() != 64 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Ok(data);
    }
    let Ok(size) = size.parse::<u64>() else {
        return Ok(data);
    };
    let path = object(root, hash);
    if !path.symlink_metadata()?.is_file() || path.metadata()?.len() != size {
        return Err(io::Error::other("Missing or damaged Git LFS object"));
    }
    let payload = fs::read(path)?;
    if sha256_hex(&payload) != hash {
        return Err(io::Error::other("Git LFS object content mismatch"));
    }
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_changes_keep_the_old_payload_and_reuse_identical_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let tmp = root.join(".upload");
        let payload = b"first";
        let hash = sha256_hex(payload);
        let pointer =
            format!("version https://git-lfs.github.com/spec/v1\noid sha256:{hash}\nsize 5\n");
        assert!(!write(root, "movie.mp4.md", &tmp, payload).unwrap());
        assert!(write(root, "movie.Mp4", &tmp, payload).unwrap());
        fs::rename(&tmp, root.join("movie.Mp4")).unwrap();
        assert!(write(root, "second.mov", &tmp, payload).unwrap());
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!(tmp.metadata().unwrap().nlink(), 3);
        }
        fs::remove_file(&tmp).unwrap();
        assert!(write(root, "movie.Mp4", &tmp, b"second").unwrap());
        fs::rename(&tmp, root.join("movie.Mp4")).unwrap();
        assert_eq!(
            history(root, "movie.Mp4", pointer.as_bytes().to_vec()).unwrap(),
            payload
        );
        assert_eq!(fs::read(root.join("movie.Mp4")).unwrap(), b"second");
        fs::remove_file(object(root, &hash)).unwrap();
        assert!(history(root, "movie.Mp4", pointer.into_bytes()).is_err());
    }
}
