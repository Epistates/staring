//! Spawning helper programs such as `git` and `gh`.

use std::ffi::OsStr;
use std::process::Command;

/// A command for a program that runs without a window of its own.
///
/// Staring is a windowed app, so on Windows every console program it starts
/// (`git`, `gh`, an editor's `.cmd` launcher) would otherwise flash a console
/// window. Elsewhere this is a plain [`Command`].
pub fn background_command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// A command for a console program that should open in a window of its own,
/// such as a shell. On Windows a windowed app's children otherwise get no
/// console at all.
pub fn console_command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        command.creation_flags(CREATE_NEW_CONSOLE);
    }
    command
}
