import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct Credentials: Codable {
    let origin: URL
    let token: String
}

final class RedirectGuard: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct RelayAPI {
    let origin: URL
    var token: String?
    static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 25
        return URLSession(configuration: config, delegate: RedirectGuard(), delegateQueue: nil)
    }()

    init(server: String, token: String? = nil) throws {
        let raw = server.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let u = URLComponents(string: raw), u.scheme == "https",
              let host = u.host, !host.isEmpty, u.user == nil, u.password == nil,
              u.query == nil, u.fragment == nil, ["", "/"].contains(u.path),
              let url = u.url else { throw RelayError("Use the HTTPS address of your Relay server, without a path.") }
        origin = url
        self.token = token
    }

    private func request(_ path: String, body: Data? = nil) -> URLRequest {
        var request = URLRequest(url: origin.appendingPathComponent("api/" + path))
        if let token { request.setValue("__Host-relay=" + token, forHTTPHeaderField: "Cookie") }
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        return request
    }

    private func send(_ path: String, body: Data? = nil) async throws -> (Data, HTTPURLResponse) {
        struct Failure: Decodable { let error: String }
        let (data, response) = try await Self.session.data(for: request(path, body: body))
        guard let http = response as? HTTPURLResponse else { throw RelayError("No response from Relay.") }
        guard 200..<300 ~= http.statusCode else {
            let reason = try? JSONDecoder().decode(Failure.self, from: data)
            throw RelayError(reason?.error ?? "Relay returned HTTP \(http.statusCode).", status: http.statusCode)
        }
        return (data, http)
    }

    func code(email: String) async throws -> String {
        struct Challenge: Decodable { let id: String }
        let (data, _) = try await send("code", body: JSONEncoder().encode(["email": email]))
        return try JSONDecoder().decode(Challenge.self, from: data).id
    }
    func verify(id: String, code: String) async throws -> Credentials {
        let (_, http) = try await send("verify", body: JSONEncoder().encode(["id": id, "code": code]))
        guard let cookie = http.value(forHTTPHeaderField: "Set-Cookie"),
              let pair = cookie.split(separator: ";").first,
              pair.hasPrefix("__Host-relay=") else { throw RelayError("Missing secure Relay session.") }
        let value = String(pair.dropFirst("__Host-relay=".count))
        guard value.count == 64, value.allSatisfy({ $0.isHexDigit }) else { throw RelayError("Invalid session.") }
        return Credentials(origin: origin, token: value)
    }
    func state() async throws -> BoardState {
        let (data, _) = try await send("state")
        return try JSONDecoder().decode(BoardState.self, from: data)
    }
    func apply(_ action: Action, project: Int) async throws {
        _ = try await send(action.route, body: action.payload(project: project))
    }
    func download(project: Int, card: Int, file: Attachment) async throws -> Data {
        guard file.id.count == 64, file.id.allSatisfy({ $0.isHexDigit }) else { throw RelayError("Invalid file ID.") }
        let (data, _) = try await send("files/\(project)/\(card)/\(file.id)")
        guard data.count == file.size else { throw RelayError("Incomplete file.") }
        return data
    }
    func signOut() async throws { _ = try await send("logout", body: Data("{}".utf8)) }

    #if os(iOS)
    func socket() -> URLSessionWebSocketTask? {
        guard let token, var parts = URLComponents(url: origin, resolvingAgainstBaseURL: false) else { return nil }
        parts.scheme = "wss"; parts.path = "/live"
        guard let url = parts.url else { return nil }
        var request = URLRequest(url: url)
        request.setValue("__Host-relay=" + token, forHTTPHeaderField: "Cookie")
        request.setValue(origin.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")), forHTTPHeaderField: "Origin")
        return Self.session.webSocketTask(with: request)
    }
    #endif
}
