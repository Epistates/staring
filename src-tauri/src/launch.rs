//! Opening repositories in other applications: the file manager, an editor,
//! or a terminal.
//!
//! Each platform has its own catalog of known editors and terminals. The
//! catalog id is what Settings stores. Any other stored value is treated as a
//! custom choice: an application name on macOS, or a command line elsewhere.

use crate::models::{AppChoice, InstalledApps};
use crate::process::{background_command, console_command};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

/// An editor or terminal Staring knows how to find and start.
struct AppSpec {
    /// Stored in settings. On macOS this is the application's name.
    id: &'static str,
    label: &'static str,
    /// Application bundle names on macOS; program names looked up on `PATH`
    /// elsewhere, first match wins.
    programs: &'static [&'static str],
    /// Install locations under a folder named by an environment variable,
    /// for Windows programs that are often not on `PATH`.
    installs: &'static [(&'static str, &'static str)],
    /// Arguments, where `{path}` stands for the repository folder. The
    /// program always starts in that folder too.
    args: &'static [&'static str],
    /// A console program that needs a window of its own (Windows shells).
    console: bool,
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
const fn app(id: &'static str, label: &'static str, args: &'static [&'static str]) -> AppSpec {
    AppSpec {
        id,
        label,
        programs: &[],
        installs: &[],
        args,
        console: false,
    }
}

// Builders for the catalogs; macOS bundles need none of them, and only
// Windows apps have install locations or need a console.
impl AppSpec {
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    const fn programs(mut self, programs: &'static [&'static str]) -> Self {
        self.programs = programs;
        self
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    const fn installs(mut self, installs: &'static [(&'static str, &'static str)]) -> Self {
        self.installs = installs;
        self
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    const fn console(mut self) -> Self {
        self.console = true;
        self
    }
}

/// A macOS application, found by its bundle name and opened with `open -a`.
#[cfg(target_os = "macos")]
const fn bundle(name: &'static str) -> AppSpec {
    AppSpec {
        id: name,
        label: name,
        programs: &[],
        installs: &[],
        args: &[],
        console: false,
    }
}

// Catalogs list apps in preference order: the first one installed is the
// default.

#[cfg(target_os = "macos")]
const EDITORS: &[AppSpec] = &[
    bundle("Visual Studio Code"),
    bundle("Cursor"),
    bundle("Zed"),
    bundle("Zed Preview"),
    bundle("Windsurf"),
    bundle("Sublime Text"),
    bundle("Nova"),
    bundle("BBEdit"),
    bundle("TextMate"),
    bundle("Fleet"),
    bundle("RustRover"),
    bundle("IntelliJ IDEA"),
    bundle("IntelliJ IDEA CE"),
    bundle("WebStorm"),
    bundle("PyCharm"),
    bundle("PyCharm CE"),
    bundle("GoLand"),
    bundle("Android Studio"),
    bundle("Xcode"),
];

#[cfg(target_os = "macos")]
const TERMINALS: &[AppSpec] = &[
    bundle("Terminal"),
    bundle("iTerm"),
    bundle("Ghostty"),
    bundle("Warp"),
    bundle("WezTerm"),
    bundle("Alacritty"),
    bundle("kitty"),
    bundle("Hyper"),
];

#[cfg(windows)]
const EDITORS: &[AppSpec] = &[
    app("code", "Visual Studio Code", &["{path}"])
        .programs(&["code"])
        .installs(&[
            ("LOCALAPPDATA", r"Programs\Microsoft VS Code\Code.exe"),
            ("ProgramFiles", r"Microsoft VS Code\Code.exe"),
        ]),
    app("cursor", "Cursor", &["{path}"])
        .programs(&["cursor"])
        .installs(&[("LOCALAPPDATA", r"Programs\cursor\Cursor.exe")]),
    app("zed", "Zed", &["{path}"])
        .programs(&["zed"])
        .installs(&[("LOCALAPPDATA", r"Programs\Zed\Zed.exe")]),
    app("windsurf", "Windsurf", &["{path}"])
        .programs(&["windsurf"])
        .installs(&[("LOCALAPPDATA", r"Programs\Windsurf\Windsurf.exe")]),
    app("subl", "Sublime Text", &["{path}"])
        .programs(&["subl"])
        .installs(&[("ProgramFiles", r"Sublime Text\subl.exe")]),
    app("rustrover", "RustRover", &["{path}"]).programs(&["rustrover"]),
    app("idea", "IntelliJ IDEA", &["{path}"]).programs(&["idea", "idea64"]),
    app("webstorm", "WebStorm", &["{path}"]).programs(&["webstorm", "webstorm64"]),
    app("pycharm", "PyCharm", &["{path}"]).programs(&["pycharm", "pycharm64"]),
    app("goland", "GoLand", &["{path}"]).programs(&["goland", "goland64"]),
    app("clion", "CLion", &["{path}"]).programs(&["clion", "clion64"]),
];

#[cfg(windows)]
const TERMINALS: &[AppSpec] = &[
    app("wt", "Windows Terminal", &["-d", "{path}"])
        .programs(&["wt"])
        .installs(&[("LOCALAPPDATA", r"Microsoft\WindowsApps\wt.exe")]),
    app("pwsh", "PowerShell", &[])
        .programs(&["pwsh"])
        .installs(&[("ProgramFiles", r"PowerShell\7\pwsh.exe")])
        .console(),
    app("powershell", "Windows PowerShell", &[])
        .programs(&["powershell"])
        .console(),
    app("cmd", "Command Prompt", &[]).programs(&["cmd"]).console(),
    app("git-bash", "Git Bash", &["--cd={path}"])
        .installs(&[("ProgramFiles", r"Git\git-bash.exe")]),
    app("wezterm", "WezTerm", &["start", "--cwd", "{path}"])
        .programs(&["wezterm-gui", "wezterm"]),
    app("alacritty", "Alacritty", &["--working-directory", "{path}"]).programs(&["alacritty"]),
];

#[cfg(not(any(target_os = "macos", windows)))]
const EDITORS: &[AppSpec] = &[
    app("code", "Visual Studio Code", &["{path}"]).programs(&["code"]),
    app("codium", "VSCodium", &["{path}"]).programs(&["codium"]),
    app("cursor", "Cursor", &["{path}"]).programs(&["cursor"]),
    app("zed", "Zed", &["{path}"]).programs(&["zed", "zeditor", "zedit"]),
    app("windsurf", "Windsurf", &["{path}"]).programs(&["windsurf"]),
    app("subl", "Sublime Text", &["{path}"]).programs(&["subl"]),
    app("rustrover", "RustRover", &["{path}"]).programs(&["rustrover"]),
    app("idea", "IntelliJ IDEA", &["{path}"]).programs(&["idea", "intellij-idea-ultimate"]),
    app("idea-community", "IntelliJ IDEA CE", &["{path}"])
        .programs(&["intellij-idea-community", "idea-community"]),
    app("webstorm", "WebStorm", &["{path}"]).programs(&["webstorm"]),
    app("pycharm", "PyCharm", &["{path}"]).programs(&["pycharm", "pycharm-professional"]),
    app("pycharm-community", "PyCharm CE", &["{path}"])
        .programs(&["pycharm-community"]),
    app("goland", "GoLand", &["{path}"]).programs(&["goland"]),
    app("clion", "CLion", &["{path}"]).programs(&["clion"]),
    app("kate", "Kate", &["{path}"]).programs(&["kate"]),
];

#[cfg(not(any(target_os = "macos", windows)))]
const TERMINALS: &[AppSpec] = &[
    app("x-terminal-emulator", "Default terminal", &[]).programs(&["x-terminal-emulator"]),
    app("gnome-terminal", "GNOME Terminal", &["--working-directory={path}"])
        .programs(&["gnome-terminal"]),
    app("ptyxis", "Ptyxis", &["--working-directory={path}"]).programs(&["ptyxis"]),
    app("gnome-console", "Console", &["--working-directory={path}"]).programs(&["kgx"]),
    app("konsole", "Konsole", &["--workdir", "{path}"]).programs(&["konsole"]),
    app("xfce4-terminal", "Xfce Terminal", &["--working-directory={path}"])
        .programs(&["xfce4-terminal"]),
    app("tilix", "Tilix", &["--working-directory={path}"]).programs(&["tilix"]),
    app("ghostty", "Ghostty", &["--working-directory={path}"]).programs(&["ghostty"]),
    app("kitty", "kitty", &["--directory", "{path}"]).programs(&["kitty"]),
    app("alacritty", "Alacritty", &["--working-directory", "{path}"]).programs(&["alacritty"]),
    app("wezterm", "WezTerm", &["start", "--cwd", "{path}"]).programs(&["wezterm"]),
    app("foot", "foot", &["--working-directory={path}"]).programs(&["foot"]),
    app("xterm", "XTerm", &[]).programs(&["xterm"]),
];

/// Where an installed app was found.
enum Located {
    /// A macOS application bundle name, for `open -a`.
    #[cfg(target_os = "macos")]
    Bundle(&'static str),
    /// An executable to run directly.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Program(PathBuf),
}

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
fn locate(spec: &AppSpec) -> Option<Located> {
    application_dirs()
        .iter()
        .any(|dir| dir.join(format!("{}.app", spec.id)).exists())
        .then_some(Located::Bundle(spec.id))
}

#[cfg(not(target_os = "macos"))]
fn locate(spec: &AppSpec) -> Option<Located> {
    spec.programs
        .iter()
        .find_map(|program| which::which(program).ok())
        .or_else(|| {
            spec.installs.iter().find_map(|(variable, relative)| {
                let path = PathBuf::from(std::env::var_os(variable)?).join(relative);
                // Not `exists()`: Windows app execution aliases such as
                // `wt.exe` are reparse points that cannot be followed.
                std::fs::symlink_metadata(&path).is_ok().then_some(path)
            })
        })
        .map(Located::Program)
}

fn available(catalog: &'static [AppSpec]) -> impl Iterator<Item = (&'static AppSpec, Located)> {
    catalog
        .iter()
        .filter_map(|spec| locate(spec).map(|located| (spec, located)))
}

fn choices(catalog: &'static [AppSpec]) -> Vec<AppChoice> {
    available(catalog)
        .map(|(spec, _)| AppChoice {
            id: spec.id.to_string(),
            label: spec.label.to_string(),
        })
        .collect()
}

pub fn installed_apps() -> InstalledApps {
    InstalledApps {
        editors: choices(EDITORS),
        terminals: choices(TERMINALS),
    }
}

/// Expands `{path}` in catalog arguments.
fn expand_args(args: &[&str], path: &Path) -> Vec<OsString> {
    args.iter()
        .map(|arg| match arg.split_once("{path}") {
            Some((before, after)) => {
                let mut expanded = OsString::from(before);
                expanded.push(path.as_os_str());
                expanded.push(after);
                expanded
            }
            None => OsString::from(arg),
        })
        .collect()
}

/// Starts a program and returns without waiting for it to exit. A thread
/// waits instead, so a closed editor or terminal leaves no zombie process.
fn spawn(mut command: Command, name: &str) -> Result<(), String> {
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not launch {name}: {error}"))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Runs a launcher that exits once the application has opened, such as
/// macOS `open`, and reports whether it succeeded.
#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
fn open_bundle(name: &str, path: &Path) -> Result<(), String> {
    let mut command = Command::new("open");
    command.arg("-a").arg(name).arg(path);
    run(command)
}

fn launch(spec: &AppSpec, located: Located, path: &Path) -> Result<(), String> {
    match located {
        #[cfg(target_os = "macos")]
        Located::Bundle(name) => open_bundle(name, path),
        Located::Program(program) => {
            let mut command = if spec.console {
                console_command(&program)
            } else {
                background_command(&program)
            };
            command.args(expand_args(spec.args, path)).current_dir(path);
            spawn(command, spec.label)
        }
    }
}

/// A choice that is not in the catalog: an application name on macOS, or a
/// command line elsewhere, run in the folder with the folder as its last
/// argument.
fn launch_custom(choice: &str, path: &Path, console: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = console;
        open_bundle(choice, path)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut parts = choice.split_whitespace();
        let program = parts.next().ok_or("No application configured.")?;
        // Resolve through PATH (and PATHEXT on Windows) so `.cmd` launchers work.
        let resolved = which::which(program).unwrap_or_else(|_| PathBuf::from(program));
        let mut command = if console {
            console_command(&resolved)
        } else {
            background_command(&resolved)
        };
        command.args(parts).arg(path).current_dir(path);
        spawn(command, program)
    }
}

fn existing_dir(path: &str) -> Result<&Path, String> {
    let path = Path::new(path);
    if path.is_dir() {
        Ok(path)
    } else {
        Err(format!("{} is not a folder.", path.display()))
    }
}

/// Opens `path` with the configured app, or the first installed one.
fn open_with(
    catalog: &'static [AppSpec],
    choice: Option<&str>,
    path: &str,
    console: bool,
    none_found: &str,
) -> Result<(), String> {
    let path = existing_dir(path)?;
    let choice = choice.map(str::trim).filter(|choice| !choice.is_empty());
    if let Some(choice) = choice {
        return match catalog.iter().find(|spec| spec.id == choice) {
            Some(spec) => match locate(spec) {
                Some(located) => launch(spec, located, path),
                None => Err(format!(
                    "{} is not installed. Choose another in Settings.",
                    spec.label
                )),
            },
            None => launch_custom(choice, path, console),
        };
    }
    match available(catalog).next() {
        Some((spec, located)) => launch(spec, located, path),
        None => Err(none_found.to_string()),
    }
}

pub fn open_in_editor(path: &str, editor: Option<&str>) -> Result<(), String> {
    open_with(
        EDITORS,
        editor,
        path,
        false,
        "No editor found. Install one, or choose one in Settings.",
    )
}

pub fn open_in_terminal(path: &str, terminal: Option<&str>) -> Result<(), String> {
    open_with(
        TERMINALS,
        terminal,
        path,
        true,
        "No terminal found. Choose one in Settings.",
    )
}

/// Opens a file or folder with its default application.
pub fn open_path(path: &str) -> Result<(), String> {
    tauri_plugin_opener::open_path(path, None::<&str>)
        .map_err(|error| format!("Could not open {path}: {error}"))
}

/// Shows a file or folder selected in the system file manager.
pub fn reveal_path(path: &str) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(path)
        .map_err(|error| format!("Could not show {path}: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn catalog_ids_are_unique_and_complete() {
        for catalog in [EDITORS, TERMINALS] {
            let mut ids = HashSet::new();
            for spec in catalog {
                assert!(ids.insert(spec.id), "duplicate id {}", spec.id);
                assert!(!spec.label.is_empty());
                if !cfg!(target_os = "macos") {
                    assert!(
                        !spec.programs.is_empty() || !spec.installs.is_empty(),
                        "{} has nowhere to look",
                        spec.id
                    );
                }
            }
        }
    }

    #[test]
    fn editors_receive_the_folder() {
        if cfg!(target_os = "macos") {
            return;
        }
        for spec in EDITORS {
            assert!(
                spec.args.iter().any(|arg| arg.contains("{path}")),
                "{} would open without the folder",
                spec.id
            );
        }
    }

    #[test]
    fn expands_the_path_placeholder() {
        let path = Path::new("/work/my app");
        assert_eq!(
            expand_args(&["--working-directory={path}", "-x", "{path}"], path),
            vec![
                OsString::from("--working-directory=/work/my app"),
                OsString::from("-x"),
                OsString::from("/work/my app"),
            ]
        );
        assert!(expand_args(&[], path).is_empty());
    }

    #[test]
    fn rejects_a_missing_folder() {
        let missing = std::env::temp_dir().join("staring-launch-missing-folder");
        let error = open_in_editor(&missing.to_string_lossy(), Some("anything")).unwrap_err();
        assert!(error.contains("is not a folder"), "{error}");
    }

    #[test]
    fn reports_a_catalog_app_that_is_not_installed() {
        if cfg!(target_os = "macos") {
            return;
        }
        // Skipped on machines where the last terminal in the catalog
        // happens to be installed.
        let folder = std::env::temp_dir();
        let spec = &TERMINALS[TERMINALS.len() - 1];
        if locate(spec).is_some() {
            return;
        }
        let error = open_in_terminal(&folder.to_string_lossy(), Some(spec.id)).unwrap_err();
        assert!(error.contains("is not installed"), "{error}");
    }
}
