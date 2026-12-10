// mpv inside the app's window on macOS. The commands the page sends it are
// parsed on every platform, so their tests run everywhere.

#[cfg(target_os = "macos")]
mod apply;
pub mod command;
#[cfg(target_os = "macos")]
mod native;
#[cfg(target_os = "macos")]
mod player;

#[cfg(target_os = "macos")]
pub use player::MpvEngine;
