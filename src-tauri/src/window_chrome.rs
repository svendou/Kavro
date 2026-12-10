use std::ffi::c_void;

type Handle = *mut c_void;

#[repr(C)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
struct WindowsVersion {
    size: u32,
    major: u32,
    minor: u32,
    build: u32,
    platform: u32,
    service_pack: [u16; 128],
}

#[link(name = "ntdll")]
extern "system" {
    fn RtlGetVersion(version: *mut WindowsVersion) -> i32;
}

pub fn mica_supported() -> bool {
    let mut version = WindowsVersion {
        size: std::mem::size_of::<WindowsVersion>() as u32,
        major: 0,
        minor: 0,
        build: 0,
        platform: 0,
        service_pack: [0; 128],
    };
    let status = unsafe { RtlGetVersion(&mut version) };
    status >= 0 && (version.major > 10 || (version.major == 10 && version.build >= 22_000))
}

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(
        window: Handle,
        attribute: u32,
        value: *const c_void,
        size: u32,
    ) -> i32;
}

#[link(name = "user32")]
extern "system" {
    fn GetWindowRect(window: Handle, rect: *mut Rect) -> i32;
    fn SetWindowRgn(window: Handle, region: Handle, redraw: i32) -> i32;
}

#[link(name = "gdi32")]
extern "system" {
    fn CreateRoundRectRgn(
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
        width: i32,
        height: i32,
    ) -> Handle;
    fn DeleteObject(object: Handle) -> i32;
}

pub fn round_corners(window: Handle, rounded: bool, scale: f64) {
    const WINDOW_CORNER_PREFERENCE: u32 = 33;
    let preference: u32 = if rounded { 2 } else { 1 };
    unsafe {
        if DwmSetWindowAttribute(
            window,
            WINDOW_CORNER_PREFERENCE,
            (&preference as *const u32).cast(),
            std::mem::size_of::<u32>() as u32,
        ) >= 0
        {
            return;
        }
        // Older Windows versions do not support the DWM corner preference.
        if !rounded {
            SetWindowRgn(window, std::ptr::null_mut(), 1);
            return;
        }
        let mut rect = Rect {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(window, &mut rect) == 0
            || rect.right <= rect.left
            || rect.bottom <= rect.top
        {
            return;
        }
        let diameter = (14.0 * scale).round() as i32;
        let region = CreateRoundRectRgn(
            0,
            0,
            rect.right - rect.left + 1,
            rect.bottom - rect.top + 1,
            diameter,
            diameter,
        );
        if !region.is_null() && SetWindowRgn(window, region, 1) == 0 {
            DeleteObject(region);
        }
    }
}
