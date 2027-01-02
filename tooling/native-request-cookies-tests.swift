// Sends real requests to the test's server, set up the way Capacitor does it.
import Foundation

@main
enum NativeRequestCookiesTests {
    static let base = URL(string: CommandLine.arguments[1])!
    static let storage = HTTPCookieStorage.shared

    static func get(_ session: URLSession, _ path: String) {
        let done = DispatchSemaphore(value: 0)
        session.dataTask(with: base.appendingPathComponent(path)) { _, response, error in
            precondition((response as? HTTPURLResponse)?.statusCode == 200, "\(path): \(String(describing: error))")
            done.signal()
        }.resume()
        done.wait()
    }

    /// As Capacitor's HTTP plugin does with an answer's cookies.
    static func store(_ name: String) {
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": "\(name)=1; Path=/"], for: base)
        precondition(cookies.count == 1)
        storage.setCookies(cookies, for: base, mainDocumentURL: nil)
    }

    static func main() {
        storage.cookieAcceptPolicy = .always
        store("earlier")
        get(.shared, "before")

        NativeRequestCookies.turnOff()
        for (name, session) in [("shared", URLSession.shared), ("default", URLSession(configuration: .default))] {
            get(session, "first-\(name)")
            store("copied")
            get(session, "second-\(name)")
        }
        precondition(storage.cookies?.isEmpty ?? true, "cookies were kept")
    }
}
