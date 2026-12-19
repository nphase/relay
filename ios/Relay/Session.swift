import SwiftUI
import Security

enum Vault {
    static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Bundle.main.bundleIdentifier ?? "Relay",
         kSecAttrAccount as String: "session"]
    }

    static func save(_ credentials: Credentials) throws {
        var entry = query
        entry[kSecValueData as String] = try JSONEncoder().encode(credentials)
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        clear()
        guard SecItemAdd(entry as CFDictionary, nil) == errSecSuccess else {
            throw RelayError("Could not save your session in Keychain.")
        }
    }

    static func load() -> Credentials? {
        var request = query
        request[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess, let bytes = item as? Data else { return nil }
        return try? JSONDecoder().decode(Credentials.self, from: bytes)
    }
    static func clear() { SecItemDelete(query as CFDictionary) }
}

@MainActor
final class Session: ObservableObject {
    @Published var snapshot: BoardState?
    @Published var demo = false
    @Published var starting = true
    @Published var offline = false
    @Published var loginError: String?
    @Published var workspace = ""
    @Published var selected = 0

    private(set) var api: RelayAPI?
    private var sequence = 0
    private var sync: Task<Void, Never>?
    private var poll: Task<Void, Never>?
    private var socket: URLSessionWebSocketTask?
    private var connected = false

    var project: Project? { snapshot?.project(selected) }
    var samplePath: URL { URL.documentsDirectory.appendingPathComponent("sample-board.json") }

    func open(_ p: Project) { workspace = p.workspace; selected = p.id }

    private func display(_ value: BoardState) {
        snapshot = value
        if let p = value.project(selected) ?? value.projects.first { open(p) }
        offline = false
    }
    func restore() async {
        defer { starting = false }
        guard let saved = Vault.load() else { return }
        do { try await connect(saved) } catch { loginError = error.localizedDescription }
    }
    func connect(_ saved: Credentials) async throws {
        let client = try RelayAPI(server: saved.origin.absoluteString, token: saved.token)
        let state: BoardState
        do { state = try await client.state() } catch {
            if (error as? RelayError)?.status == 401 { Vault.clear() }
            throw error
        }
        try Vault.save(saved)
        api = client
        loginError = nil
        demo = false
        display(state)
        startSync()
    }
    func sample(reset: Bool = false) {
        do {
            guard let url = Bundle.main.url(forResource: "Sample", withExtension: "json") else {
                throw RelayError("Sample workspace unavailable.")
            }
            let decoder = JSONDecoder()
            var value = try decoder.decode(BoardState.self, from: Data(contentsOf: url))
            if !reset, let data = try? Data(contentsOf: samplePath), let saved = try? decoder.decode(BoardState.self, from: data) {
                value = saved
            }
            if reset { try? FileManager.default.removeItem(at: samplePath); selected = 0 }
            demo = true
            loginError = nil
            display(value)
        } catch { loginError = error.localizedDescription }
    }
    func refresh() async {
        guard let api else { return }
        sequence += 1
        let n = sequence
        do {
            let value = try await api.state()
            if n == sequence { display(value) }
        } catch {
            guard n == sequence, !Task.isCancelled else { return }
            if (error as? RelayError)?.status == 401 { expire() } else { offline = true }
        }
    }
    func perform(_ action: Action, in id: Int) async throws {
        if demo, var value = snapshot {
            try value.simulate(action, in: id)
            try JSONEncoder().encode(value).write(to: samplePath, options: [.atomic, .completeFileProtection])
            display(value)
        } else if let api {
            do {
                try await api.apply(action, project: id)
                await refresh()
            } catch {
                if (error as? RelayError)?.status == 401 { expire() }
                else { await refresh() }
                throw error
            }
        } else { throw RelayError("Sign in again.") }
    }
    func startSync() {
        guard let api, sync == nil else { return }
        sync = Task {
            var delay = 2
            while !Task.isCancelled, let ws = api.socket() {
                socket = ws
                ws.resume()
                do {
                    while !Task.isCancelled {
                        _ = try await ws.receive()
                        guard !Task.isCancelled else { return }
                        connected = true; delay = 2
                        await refresh()
                    }
                } catch {
                    guard !Task.isCancelled else { return }
                    connected = false
                    ws.cancel(with: .goingAway, reason: nil)
                    try? await Task.sleep(for: .seconds(delay))
                    delay = min(delay * 2, 30)
                }
            }
        }
        poll = Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(connected ? 60 : 8))
                if !Task.isCancelled { await refresh() }
            }
        }
    }
    func stopSync() {
        sequence += 1
        sync?.cancel(); poll?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil; sync = nil; poll = nil; connected = false
    }
    private func expire() {
        stopSync()
        if !demo { Vault.clear() }
        snapshot = nil; api = nil; selected = 0; workspace = ""; demo = false; offline = false
    }
    func leave() async {
        let old = api
        expire()
        do { try await old?.signOut() }
        catch { loginError = "Signed out on this device. Could not revoke the server session." }
    }
}
