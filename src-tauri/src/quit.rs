// AppKit's Quit menu and Dock bypass Tauri's window close request.
use objc2::{
    runtime::{AnyObject, Imp, Sel},
    sel, MainThreadMarker,
};
use objc2_app_kit::{NSApplication, NSApplicationTerminateReply as Reply};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter};

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &NSApplication) -> Reply {
    if let Some(app) = APP.get() {
        let _ = app.emit("neroli-request-close", ());
        return Reply::TerminateCancel;
    }
    Reply::TerminateNow
}

pub fn install(app: &AppHandle) {
    let mtm = MainThreadMarker::new().expect("main thread");
    let delegate = NSApplication::sharedApplication(mtm)
        .delegate()
        .expect("application delegate");
    let object: &AnyObject = (&*delegate).as_ref();
    let class = object.class();
    // SAFETY: applicationShouldTerminate: returns NSUInteger and receives
    // self, _cmd and NSApplication*. Only add the missing optional method,
    // never replace another delegate implementation.
    unsafe {
        let imp = std::mem::transmute::<
            extern "C-unwind" fn(&AnyObject, Sel, &NSApplication) -> Reply,
            Imp,
        >(should_terminate);
        let added = objc2::ffi::class_addMethod(
            std::ptr::from_ref(class).cast_mut(),
            sel!(applicationShouldTerminate:),
            imp,
            c"Q@:@".as_ptr(),
        );
        assert!(
            added.as_bool(),
            "applicationShouldTerminate already installed"
        );
    }
    let _ = APP.set(app.clone());
}
