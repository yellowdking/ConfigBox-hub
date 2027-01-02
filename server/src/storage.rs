use std::fs;
use std::path::{Path, PathBuf};

pub fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    if let Some(s) = path.to_str() {
        if let Some(unc_rest) = s
            .strip_prefix(r"\\?\UNC\")
            .or_else(|| s.strip_prefix(r"\\?\unc\"))
        {
            return PathBuf::from(format!(r"\\{unc_rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

pub fn detect_data_root() -> (PathBuf, bool) {
    let dir = std::env::var_os("CONFIGBOX_DATA_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("./data"));
    let _ = fs::create_dir_all(&dir);
    let clean = fs::canonicalize(&dir)
        .map(strip_windows_verbatim)
        .unwrap_or_else(|_| strip_windows_verbatim(dir));
    (clean, true)
}

pub fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "无效的目标文件路径".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;

    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let tmp_path = parent.join(format!(".{file_name}.tmp"));

    fs::write(&tmp_path, bytes).map_err(|e| format!("写入临时文件失败: {e}"))?;
    if fs::rename(&tmp_path, target).is_err() {
        fs::write(target, bytes).map_err(|e| format!("写入目标文件失败: {e}"))?;
        let _ = fs::remove_file(&tmp_path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_windows_verbatim_prefixes() {
        assert_eq!(
            strip_windows_verbatim(PathBuf::from(r"\\?\D:\Data\configbox")),
            PathBuf::from(r"D:\Data\configbox")
        );
        assert_eq!(
            strip_windows_verbatim(PathBuf::from(r"\\?\UNC\Nas\Share\configbox")),
            PathBuf::from(r"\\Nas\Share\configbox")
        );
    }

    #[test]
    fn atomic_write_creates_parent_and_persists_bytes() {
        let dir = std::env::temp_dir().join(format!(
            "cb_storage_atomic_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let target = dir.join("nested").join("vault.bin");
        write_bytes_atomic(&target, b"hello-vault").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"hello-vault");
        write_bytes_atomic(&target, b"updated").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"updated");
        let _ = fs::remove_dir_all(&dir);
    }
}
