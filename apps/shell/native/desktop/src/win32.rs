use raw_window_handle::RawWindowHandle;
use std::cell::Cell;
use windows_sys::Win32::UI::WindowsAndMessaging::*;
thread_local! {static PARENT:Cell<isize>=const {Cell::new(0)};}
pub fn attach(handle: RawWindowHandle) {
    let RawWindowHandle::Win32(win) = handle else {
        panic!("expected HWND")
    };
    PARENT.set(win.hwnd.get());
}
pub fn container() -> usize {
    // SAFETY: the parent belongs to the current Rune thread. STATIC is a system class.
    unsafe {
        CreateWindowExW(
            0,
            windows_sys::w!("STATIC"),
            std::ptr::null(),
            WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            0,
            0,
            1,
            1,
            PARENT.get() as _,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null(),
        ) as usize
    }
}
pub fn hide(id: usize) {
    // SAFETY: the desktop owns this child until destroy.
    unsafe {
        ShowWindow(id as _, SW_HIDE);
    }
}
pub fn destroy(id: usize) {
    // SAFETY: called once on the thread that created this HWND.
    unsafe {
        DestroyWindow(id as _);
    }
}
pub fn place(parent: usize, child: usize, x: i32, y: i32, w: i32, h: i32) {
    // SAFETY: the CEF child and its container live on the Rune thread.
    unsafe {
        SetWindowPos(child as _, HWND_TOP, 0, 0, w, h, SWP_NOACTIVATE);
        SetWindowPos(
            parent as _,
            HWND_TOP,
            x,
            y,
            w,
            h,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}
pub fn adopt(parent: usize, handle: RawWindowHandle) -> usize {
    let RawWindowHandle::Win32(win) = handle else {
        panic!("expected HWND")
    };
    let child = win.hwnd.get() as _;
    // SAFETY: both windows were created on this UI thread. SetParent does not change window styles.
    unsafe {
        let style = GetWindowLongW(child, GWL_STYLE) as u32;
        SetWindowLongW(child, GWL_STYLE, ((style & !WS_POPUP) | WS_CHILD) as i32);
        SetParent(child, parent as _);
        ShowWindow(child, SW_SHOWNOACTIVATE);
    }
    child as usize
}

pub fn focus(id: usize) {
    unsafe {
        windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus(id as _);
    }
}

pub fn root() -> usize {
    PARENT.get() as usize
}
pub fn handle(raw: RawWindowHandle) -> usize {
    let RawWindowHandle::Win32(win) = raw else {
        panic!("expected HWND")
    };
    win.hwnd.get() as usize
}
pub fn reparent(child: usize, parent: usize) {
    // SAFETY: both HWNDs belong to Rune's UI thread. The container is already WS_CHILD.
    unsafe {
        SetParent(child as _, parent as _);
    }
}

pub fn open_link(url: &str) {
    let wide: Vec<_> = url.encode_utf16().chain([0]).collect();
    // SAFETY: the approved scheme is a NUL-terminated UTF-16 string for the duration of this call.
    unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(
            PARENT.get() as _,
            windows_sys::w!("open"),
            wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
    }
}
