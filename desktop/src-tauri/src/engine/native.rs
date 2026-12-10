// The in-window mpv library (native/macos/nuvio_mpv.m), loaded at start. Every
// call into it is here: the rest of the engine never touches a raw pointer.

use std::ffi::{c_char, c_void, CString};
use std::path::Path;

use libloading::Library;

type Create = unsafe extern "C" fn(*mut c_void) -> *mut c_void;
type Load = unsafe extern "C" fn(*mut c_void, *const c_char, f64) -> i32;
type Set = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> i32;
type Run = unsafe extern "C" fn(*mut c_void, *const c_char) -> i32;
type GetDouble = unsafe extern "C" fn(*mut c_void, *const c_char) -> f64;
type GetFlag = unsafe extern "C" fn(*mut c_void, *const c_char) -> i32;
type GetString = unsafe extern "C" fn(*mut c_void, *const c_char, *mut c_char, i32) -> i32;
type SetVisible = unsafe extern "C" fn(*mut c_void, i32);
type PollEnd = unsafe extern "C" fn(*mut c_void) -> i32;

/// The library's player handle: a retained NuvioMpvPlayer, whose every AppKit
/// call hops to the main thread and whose libmpv calls are thread-safe.
#[derive(Clone, Copy)]
pub struct Player(*mut c_void);
// SAFETY: see above: the handle is safe to use from any thread.
unsafe impl Send for Player {}

fn text(value: &str) -> CString {
    CString::new(value.replace('\0', "")).unwrap_or_default()
}

pub struct Native {
    _library: Library,
    create: Create,
    load: Load,
    set: Set,
    command: Run,
    get_double: GetDouble,
    get_flag: GetFlag,
    get_string: GetString,
    set_visible: SetVisible,
    poll_end: PollEnd,
}

// SAFETY, for every call below: the handle came from `create` and lives as
// long as the app, and every string is NUL-terminated.
impl Native {
    pub fn open(path: &Path) -> Result<Self, libloading::Error> {
        // SAFETY: the library is ours, and every symbol is read with the
        // signature it is declared with there.
        unsafe {
            let library = Library::new(path)?;
            Ok(Self {
                create: *library.get(b"nuvio_mpv_create\0")?,
                load: *library.get(b"nuvio_mpv_load\0")?,
                set: *library.get(b"nuvio_mpv_set\0")?,
                command: *library.get(b"nuvio_mpv_command\0")?,
                get_double: *library.get(b"nuvio_mpv_get_double\0")?,
                get_flag: *library.get(b"nuvio_mpv_get_flag\0")?,
                get_string: *library.get(b"nuvio_mpv_get_string\0")?,
                set_visible: *library.get(b"nuvio_mpv_set_visible\0")?,
                poll_end: *library.get(b"nuvio_mpv_poll_end\0")?,
                _library: library,
            })
        }
    }

    /// A player under the content of `window` (a live NSWindow), hidden until
    /// shown; None when anything fails.
    pub fn create(&self, window: *mut c_void) -> Option<Player> {
        let player = unsafe { (self.create)(window) };
        (!player.is_null()).then_some(Player(player))
    }

    /// Opens `url` at `start` seconds; negative when mpv refused it.
    pub fn load(&self, player: Player, url: &str, start: f64) -> i32 {
        unsafe { (self.load)(player.0, text(url).as_ptr(), start) }
    }

    pub fn set(&self, player: Player, name: &str, value: &str) {
        unsafe { (self.set)(player.0, text(name).as_ptr(), text(value).as_ptr()) };
    }

    /// Arguments joined by newlines, as the library splits them.
    pub fn command(&self, player: Player, arguments: &[&str]) -> i32 {
        unsafe { (self.command)(player.0, text(&arguments.join("\n")).as_ptr()) }
    }

    /// NaN until mpv has reported the property.
    pub fn get_double(&self, player: Player, name: &str) -> f64 {
        unsafe { (self.get_double)(player.0, text(name).as_ptr()) }
    }

    pub fn get_flag(&self, player: Player, name: &str) -> bool {
        unsafe { (self.get_flag)(player.0, text(name).as_ptr()) == 1 }
    }

    /// The property as text, or None when it is unset or longer than `limit`.
    pub fn get_string(&self, player: Player, name: &str, limit: usize) -> Option<String> {
        let mut buffer = vec![0u8; limit];
        let length = unsafe {
            (self.get_string)(
                player.0,
                text(name).as_ptr(),
                buffer.as_mut_ptr().cast(),
                limit as i32,
            )
        };
        let length = usize::try_from(length)
            .ok()
            .filter(|length| *length < limit)?;
        Some(String::from_utf8_lossy(&buffer[..length]).into_owned())
    }

    pub fn set_visible(&self, player: Player, visible: bool) {
        unsafe { (self.set_visible)(player.0, i32::from(visible)) };
    }

    /// Drains mpv's events; negative once it gave up on the source.
    pub fn poll_end(&self, player: Player) -> i32 {
        unsafe { (self.poll_end)(player.0) }
    }
}
