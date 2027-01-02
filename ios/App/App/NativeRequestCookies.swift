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
/// This goes for every native request: saved servers, ZenNotes Cloud (which
/// signs in with a token) and link cards, whose desktop version keeps no
/// cookies either. Web pages shown in the app keep theirs, which WebKit stores
/// on its own.
///
/// The policy stops cookies that come with an answer, not a direct
/// `setCookie(_:)`. Capacitor's web view cookie observer uses that one, but it
/// is never kept alive; look again when Capacitor is updated.
enum NativeRequestCookies {
    static func turnOff() {
        let storage = HTTPCookieStorage.shared
        // First, so that no answer can store one after the deletion.
        storage.cookieAcceptPolicy = .never
        // What earlier versions stored: the policy alone would still send it.
        // One by one: removeCookies(since:) leaves them in the file on iOS.
        storage.cookies?.forEach(storage.deleteCookie)
    }
}
