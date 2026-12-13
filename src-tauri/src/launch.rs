//! Opening repositories in other applications: the file manager, an editor,
//! or a terminal.

use crate::models::{AppChoice, InstalledApps};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Editors in preference order for the default choice.
const EDITORS: &[&str] = &[
    "Visual Studio Code",
    "Cursor",
    "Zed",
    "Zed Preview",
    "Windsurf",
    "Sublime Text",
    "Nova",
    "BBEdit",
    "TextMate",
    "Fleet",
    "RustRover",
    "IntelliJ IDEA",
    "IntelliJ IDEA CE",
    "WebStorm",
    "PyCharm",
    "PyCharm CE",
    "GoLand",
    "Android Studio",
    "Xcode",
];

const TERMINALS: &[&str] = &[
    "Terminal",
    "iTerm",
    "Ghostty",
    "Warp",
    "WezTerm",
    "Alacritty",
    "kitty",
    "Hyper",
];

fn application_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/Applications/Utilities"),
        PathBuf::from("/System/Applications"),
        PathBuf::from("/System/Applications/Utilities"),
    ];
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join("Applications"));
    }
    dirs
}

fn installed(names: &[&str]) -> Vec<AppChoice> {
    if !cfg!(target_os = "macos") {
        return Vec::new();
    }
    let dirs = application_dirs();
    names
        .iter()
        .filter(|name| {
            dirs.iter()
                .any(|dir| dir.join(format!("{name}.app")).exists())
        })
        .map(|name| AppChoice {
            id: name.to_string(),
            label: name.to_string(),
        })
        .collect()
}

pub fn installed_apps() -> InstalledApps {
    InstalledApps {
        editors: installed(EDITORS),
        terminals: installed(TERMINALS),
    }
}

fn run(mut command: Command) -> Result<(), String> {
    let status = command
        .status()
        .map_err(|error| format!("Could not launch application: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("The application could not open this path.".to_string())
    }
}

pub fn open_path(path: &str) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let mut command = Command::new("open");
        command.arg(path);
        run(command)
    } else if cfg!(target_os = "windows") {
        let mut command = Command::new("cmd");
        command.args(["/C", "start", "", path]);
        run(command)
    } else {
        let mut command = Command::new("xdg-open");
        command.arg(path);
        run(command)
    }
}

pub fn reveal_path(path: &str) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let mut command = Command::new("open");
        command.args(["-R", path]);
        run(command)
    } else if cfg!(target_os = "windows") {
        let mut command = Command::new("explorer");
        command.arg(format!("/select,{path}"));
        // Explorer exits non-zero even when it succeeds.
        command
            .status()
            .map(|_| ())
            .map_err(|error| format!("Could not launch Explorer: {error}"))
    } else {
        let parent = Path::new(path)
            .parent()
            .map(|parent| parent.to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string());
        let mut command = Command::new("xdg-open");
        command.arg(parent);
        run(command)
    }
}

/// Opens `path` with a macOS application by name, or runs `app` as a
/// command with the path as its last argument elsewhere.
fn open_with(app: &str, path: &str) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let mut command = Command::new("open");
        command.args(["-a", app, path]);
        run(command)
    } else {
        let mut parts = app.split_whitespace();
        let program = parts.next().ok_or("No application configured.")?;
        let mut command = Command::new(program);
        command.args(parts).arg(path).current_dir(path);
        command
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("Could not launch {program}: {error}"))
    }
}

pub fn open_in_editor(path: &str, editor: Option<&str>) -> Result<(), String> {
    if let Some(editor) = editor.filter(|editor| !editor.trim().is_empty()) {
        return open_with(editor.trim(), path);
    }
    if let Some(default) = installed(EDITORS).first() {
        return open_with(&default.id, path);
    }
    let mut command = Command::new("code");
    command.arg(path);
    run(command).map_err(|_| {
        "No editor found. Choose one in Settings, or install the `code` command.".to_string()
    })
}

pub fn open_in_terminal(path: &str, terminal: Option<&str>) -> Result<(), String> {
    let terminal = terminal
        .map(str::trim)
        .filter(|terminal| !terminal.is_empty());
    if cfg!(target_os = "macos") {
        return open_with(terminal.unwrap_or("Terminal"), path);
    }
    match terminal {
        Some(terminal) => open_with(terminal, path),
        None => Command::new("x-terminal-emulator")
            .current_dir(path)
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("Could not open a terminal: {error}")),
    }
}
