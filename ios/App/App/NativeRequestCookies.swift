import Foundation

/// The app's own requests neither keep nor send cookies.
///
/// A gateway such as Cloudflare Access answers the extra headers of a saved
/// server with a session cookie. Kept, that cookie let the app in by itself:
/// wrong or removed headers went on working until it expired, and it lay in a
/// file in Library/Cookies. URLSession and Capacitor's HTTP plugin both store
/// cookies in this shared storage, and Capacitor's CapacitorCookies setting
/// stops neither on iOS.
///
/// Web pages shown in the app keep theirs, which WebKit stores on its own.
enum NativeRequestCookies {
    static func turnOff() {
        let storage = HTTPCookieStorage.shared
        // What earlier versions stored. One by one: removeCookies(since:)
        // leaves them in the file on iOS.
        storage.cookies?.forEach(storage.deleteCookie)
        storage.cookieAcceptPolicy = .never
    }
}
