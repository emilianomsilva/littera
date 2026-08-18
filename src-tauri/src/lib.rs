use fs2::FileExt;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

mod mermaid;

struct PendingFiles(Mutex<Vec<String>>);

// Path validation for all custom filesystem commands. We reject non-absolute
// paths, null bytes, and path traversal attempts so the renderer can never
// ask us to reach outside what the user is browsing.
const MAX_FILE_BYTES: u64 = 100 * 1024 * 1024; // 100 MB safety cap on reads

fn validate_path(path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Err("Empty path".to_string());
    }
    if path.contains('\0') {
        return Err("Path contains null byte".to_string());
    }
    let p = std::path::Path::new(path);
    let is_abs = p.is_absolute()
        || (path.len() >= 3
            && path.as_bytes()[1] == b':'
            && (path.as_bytes()[2] == b'/' || path.as_bytes()[2] == b'\\')
            && path.as_bytes()[0].is_ascii_alphabetic());
    if !is_abs {
        return Err(format!("Path must be absolute: {}", path));
    }
    // Reject ".." segments anywhere in the path.
    if p.components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
        || path.split(['/', '\\']).any(|segment| segment == "..")
    {
        return Err(format!("Path must not contain '..': {}", path));
    }
    Ok(())
}

fn read_file_safe(path: &str) -> Result<String, String> {
    validate_path(path)?;
    let meta = std::fs::metadata(path).map_err(|e| format!("Failed to stat file: {}", e))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err(format!(
            "File exceeds the {} MB size limit",
            MAX_FILE_BYTES / (1024 * 1024)
        ));
    }
    std::fs::read_to_string(path).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
fn get_pending_files(state: tauri::State<PendingFiles>) -> Vec<String> {
    state.0.lock().unwrap().drain(..).collect::<Vec<_>>()
}

#[tauri::command]
fn read_file_raw(path: String) -> Result<String, String> {
    read_file_safe(&path)
}

#[tauri::command]
fn detach_tab(
    app_handle: tauri::AppHandle,
    path: Option<String>,
    name: Option<String>,
    text: Option<String>,
) -> Result<(), String> {
    let window_label = format!(
        "win-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );

    let mut query_params = vec!["detached=true".to_string()];
    if let Some(ref p) = path {
        query_params.push(format!("path={}", urlencoding::encode(p)));
    }
    if let Some(ref n) = name {
        query_params.push(format!("name={}", urlencoding::encode(n)));
    }
    if let Some(ref t) = text {
        query_params.push(format!("text={}", urlencoding::encode(t)));
    }

    let url = format!("index.html?{}", query_params.join("&"));

    let win_title = name.as_deref().unwrap_or("FeatherMD");

    tauri::WebviewWindowBuilder::new(
        &app_handle,
        window_label,
        tauri::WebviewUrl::App(url.into()),
    )
    .title(win_title)
    .inner_size(800.0, 600.0)
    .build()
    .map_err(|e| e.to_string())?;

    Ok(())
}

fn percent_decode(s: &str) -> String {
    let mut bytes = Vec::new();
    let mut chars = s.bytes();
    while let Some(b) = chars.next() {
        if b == b'%' {
            if let (Some(h1), Some(h2)) = (chars.next(), chars.next()) {
                let hex = [h1, h2];
                if let Ok(hex_str) = std::str::from_utf8(&hex) {
                    if let Ok(decoded) = u8::from_str_radix(hex_str, 16) {
                        bytes.push(decoded);
                        continue;
                    }
                }
                bytes.push(b'%');
                bytes.push(h1);
                bytes.push(h2);
            } else {
                bytes.push(b'%');
            }
        } else {
            bytes.push(b);
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn strip_file_url(raw: &str) -> String {
    let decoded = percent_decode(raw);
    if let Some(rest) = decoded.strip_prefix("file://localhost") {
        rest.to_string()
    } else if let Some(rest) = decoded.strip_prefix("file://") {
        if rest.starts_with('/') {
            rest.to_string()
        } else {
            format!("/{rest}")
        }
    } else {
        decoded
    }
}

const MD_EXTENSIONS: [&str; 7] = [
    ".md",
    ".markdown",
    ".mdown",
    ".mkdn",
    ".mdwn",
    ".mdtxt",
    ".mdtext",
];

// FeatherMD is the continuation of ArtyMD. Its Tauri identifier changed from
// com.artymd.app to com.feathermd.app, which changes where the OS stores the
// app's user data (LocalStorage/WebView data). On first launch under the new
// identifier, copy any pre-existing ArtyMD data directory into the new one so
// existing users keep their sessions and settings.
fn migrate_user_data_dir(app: &tauri::AppHandle) {
    let old_identifier = "com.artymd.app";
    let old_dir = app.path().app_data_dir().map(|d| {
        d.parent()
            .map(|p| p.join(old_identifier))
            .unwrap_or_else(|| d.clone())
    });
    let new_dir = app.path().app_data_dir();
    match (old_dir, new_dir) {
        (Ok(old), Ok(new)) if old.exists() && !new.exists() => {
            if let Some(parent) = new.parent() {
                if let Err(e) = std::fs::create_dir_all(parent) {
                    eprintln!("Failed to create FeatherMD data dir: {}", e);
                    return;
                }
            }
            match copy_dir_recursive(&old, &new) {
                Ok(_) => println!(
                    "Migrated user data from {} to {}",
                    old.display(),
                    new.display()
                ),
                Err(e) => eprintln!("Failed to migrate user data from {}: {}", old.display(), e),
            }
        }
        _ => {}
    }
}

fn copy_dir_recursive(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    if !to.exists() {
        std::fs::create_dir_all(to)?;
    }
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn filter_md_args(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .map(|a| strip_file_url(a))
        .filter(|a| {
            let lower = a.to_lowercase();
            MD_EXTENSIONS.iter().any(|ext| lower.ends_with(ext))
        })
        .collect()
}

fn lockfile_path() -> std::path::PathBuf {
    #[cfg(unix)]
    {
        let base = std::env::var_os("XDG_RUNTIME_DIR")
            .or_else(|| std::env::var_os("TMPDIR"))
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from("/tmp"));
        base.join(format!("feathermd-{}.lock", unsafe { libc::getuid() }))
    }
    #[cfg(not(unix))]
    {
        std::env::temp_dir().join("feathermd.lock")
    }
}

fn argsfile_path() -> std::path::PathBuf {
    #[cfg(unix)]
    {
        let base = std::env::var_os("XDG_RUNTIME_DIR")
            .or_else(|| std::env::var_os("TMPDIR"))
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from("/tmp"));
        base.join(format!("feathermd-{}.args", unsafe { libc::getuid() }))
    }
    #[cfg(not(unix))]
    {
        std::env::temp_dir().join("feathermd.args")
    }
}

#[tauri::command]
fn set_default_markdown_handler() -> Result<String, String> {
    #[cfg(target_os = "linux")]
    {
        let output = std::process::Command::new("xdg-mime")
            .args(["default", "FeatherMD.desktop", "text/markdown"])
            .output()
            .map_err(|e| format!("Failed to execute xdg-mime: {}", e))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("xdg-mime failed: {}", stderr));
        }
        Ok("FeatherMD set as default markdown handler".to_string())
    }
    #[cfg(target_os = "macos")]
    {
        match std::process::Command::new("duti")
            .args(["-s", "com.feathermd.app", "net.daringfireball.markdown", "all"])
            .output()
        {
            Ok(out) if out.status.success() => {
                Ok("FeatherMD set as default markdown handler".to_string())
            }
            _ => Err("Could not set default handler automatically. Please set manually in System Settings > General > Default Apps.".to_string())
        }
    }
    #[cfg(target_os = "windows")]
    {
        let exe_path =
            std::env::current_exe().map_err(|e| format!("Failed to get executable path: {}", e))?;
        let exe_str = exe_path.to_string_lossy().to_string();
        let _ = std::process::Command::new("cmd")
            .args(["/C", "assoc", ".md=FeatherMD.md"])
            .output();
        match std::process::Command::new("cmd")
            .args(["/C", "ftype", "FeatherMD.md", &format!("\"{}\" \"%1\"", exe_str)])
            .output()
        {
            Ok(out) if out.status.success() => {
                Ok("FeatherMD set as default markdown handler".to_string())
            }
            _ => Err("Could not set default handler automatically. Please set manually in Settings > Default Apps.".to_string())
        }
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        Err("Platform not supported for setting default handler".to_string())
    }
}

#[tauri::command]
fn fix_mermaid_diagram(code: String) -> mermaid::MermaidFixResult {
    mermaid::fix_mermaid_diagram(&code)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let md_files = filter_md_args(&std::env::args().collect::<Vec<_>>());

    let lock_path = lockfile_path();
    let lock_file = match std::fs::OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)
    {
        Ok(f) => f,
        Err(e) => {
            eprintln!("Failed to open lockfile {}: {}", lock_path.display(), e);
            std::process::exit(1);
        }
    };

    if lock_file.try_lock_exclusive().is_ok() {
        let app = tauri::Builder::default()
            .plugin(tauri_plugin_fs::init())
            .plugin(tauri_plugin_dialog::init())
            .plugin(tauri_plugin_window_state::Builder::default().build())
            .manage(PendingFiles(Mutex::new(md_files.clone())))
            .invoke_handler(tauri::generate_handler![
                get_pending_files,
                set_default_markdown_handler,
                read_file_raw,
                detach_tab,
                fix_mermaid_diagram
            ])
            .setup(|app| {
                migrate_user_data_dir(app.handle());

                if cfg!(debug_assertions) {
                    app.handle().plugin(
                        tauri_plugin_log::Builder::default()
                            .level(log::LevelFilter::Info)
                            .build(),
                    )?;
                }

                let app_handle = app.handle().clone();
                std::thread::spawn(move || {
                    let args_path = argsfile_path();
                    let mut last_mtime = std::fs::metadata(&args_path)
                        .ok()
                        .and_then(|m| m.modified().ok());
                    loop {
                        std::thread::sleep(std::time::Duration::from_millis(400));
                        let mtime = match std::fs::metadata(&args_path)
                            .ok()
                            .and_then(|m| m.modified().ok())
                        {
                            Some(t) => t,
                            None => continue,
                        };
                        if Some(mtime) == last_mtime {
                            continue;
                        }
                        last_mtime = Some(mtime);
                        let contents = match std::fs::read_to_string(&args_path) {
                            Ok(s) => s,
                            Err(_) => continue,
                        };
                        if contents.is_empty() {
                            continue;
                        }
                        let _ = std::fs::write(&args_path, "");
                        let files: Vec<String> = contents.lines().map(|s| s.to_string()).collect();
                        if !files.is_empty() {
                            let _ = app_handle.emit("open-files", files);
                            if let Some(window) = app_handle.get_webview_window("main") {
                                let _ = window.set_focus();
                            }
                        }
                    }
                });

                Ok(())
            })
            .run(tauri::generate_context!())
            .expect("error while running tauri application");

        let _ = app;
    } else {
        let args_path = argsfile_path();
        if !md_files.is_empty() {
            let mut contents = String::new();
            for f in &md_files {
                contents.push_str(f);
                contents.push('\n');
            }
            let _ = std::fs::write(&args_path, contents);
        }
        eprintln!(
            "Another instance of FeatherMD is already running. Forwarding files and exiting."
        );
        std::process::exit(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_path_accepts_absolute_paths() {
        #[cfg(not(windows))]
        assert!(validate_path("/home/user/doc.md").is_ok());
        #[cfg(windows)]
        {
            assert!(validate_path("C:\\Users\\user\\doc.md").is_ok());
            assert!(validate_path("C:/Users/user/doc.md").is_ok());
        }
    }

    #[test]
    fn validate_path_rejects_relative_paths() {
        assert!(validate_path("relative/doc.md").is_err());
        assert!(validate_path("").is_err());
    }

    #[test]
    fn validate_path_rejects_null_bytes() {
        #[cfg(not(windows))]
        assert!(validate_path("/home/user/doc\0.md").is_err());
        #[cfg(windows)]
        assert!(validate_path("C:\\Users\\user\\doc\0.md").is_err());
    }

    #[test]
    fn validate_path_rejects_parent_dir_traversal() {
        #[cfg(not(windows))]
        assert!(validate_path("/home/user/../../etc/passwd").is_err());
        #[cfg(windows)]
        {
            assert!(validate_path("C:\\home\\user\\..\\..\\etc\\passwd").is_err());
            assert!(validate_path("C:/home/user/../../etc/passwd").is_err());
        }
    }

    #[test]
    fn filter_md_args_only_keeps_markdown_files() {
        let args = vec![
            "feathermd".to_string(),
            "/tmp/doc.md".to_string(),
            "/tmp/notes.markdown".to_string(),
            "/tmp/script.sh".to_string(),
            "/tmp/data.json".to_string(),
            "/tmp/readme.mdown".to_string(),
        ];
        let filtered = filter_md_args(&args);
        assert_eq!(filtered.len(), 3);
        assert!(filtered.iter().all(|f| f.contains("doc.md")
            || f.contains("notes.markdown")
            || f.contains("readme.mdown")));
    }

    #[test]
    fn filter_md_args_strips_file_urls() {
        let args = vec!["feathermd".to_string(), "file:///tmp/doc.md".to_string()];
        let filtered = filter_md_args(&args);
        assert_eq!(filtered, vec!["/tmp/doc.md"]);
    }
}
