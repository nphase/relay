import Foundation

struct ChecklistItem: Codable, Equatable {
    var text: String
    var done = false
}

struct Specification: Codable, Equatable {
    var requirements = ""
    var acceptance = ""
    var reference = ""
    var isEmpty: Bool { requirements.isEmpty && acceptance.isEmpty && reference.isEmpty }
}

struct Comment: Codable, Equatable {
    var user: String
    var text: String
    var at: Double
}

struct Attachment: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var size: Int
}

struct Upload: Codable {
    var name: String
    var data: Data
}

struct Card: Codable, Identifiable, Equatable {
    var id: Int
    var version: Int
    var title: String
    var status: Int
    var team: String
    var assignee: String
    var date: String
    var notes: String
    var items: [ChecklistItem]
    var comments: [Comment]
    var archived: Bool?
    var specification: Specification?
    var files: [Attachment]?
    var cover: String?

    static func blank(in project: Project, stack: Int, user: String) -> Self {
        Self(id: 0, version: 0, title: "", status: stack, team: project.teams.first ?? "General",
             assignee: user, date: "", notes: "", items: [], comments: [])
    }

    var spec: Specification {
        get { specification ?? Specification() }
        set { specification = newValue }
    }
    func matches(_ text: String) -> Bool {
        let terms = [title, team, notes, assignee, spec.requirements, spec.acceptance, spec.reference]
        return text.isEmpty || (terms + (files ?? []).map(\.name)).contains { $0.localizedCaseInsensitiveContains(text) }
    }
    static var dayFormat: DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }
    var day: Date {
        get { Self.dayFormat.date(from: date) ?? Date() }
        set { date = Self.dayFormat.string(from: newValue) }
    }
}

struct Project: Codable, Identifiable {
    var id: Int
    var name: String
    var workspace: String
    var context: String
    var role: String
    var owner: Bool
    var teams: [String]
    var columns: [String]
    var people: [String]
    var cards: [Card]
    var admin: Bool { role == "Admin" }
    var editable: Bool { admin || role == "Editor" }
    var active: [Card] { cards.filter { $0.archived != true } }
    func stack(_ index: Int) -> String { columns.indices.contains(index) ? columns[index] : "Unknown" }
}

struct Invitation: Codable, Identifiable {
    var id: Int
    var project: Int
    var issuer: String
    var role: String
    var name: String?
    var email: String
}

struct BoardState: Codable {
    var user: String
    var projects: [Project]
    var inbox: [Invitation]
    var invites: [Invitation]
    var live: Bool?

    func project(_ id: Int) -> Project? { projects.first { $0.id == id } }
    var contexts: [Project] {
        var seen = Set<String>()
        return projects.filter { seen.insert($0.workspace).inserted }
    }
}

struct RelayError: LocalizedError {
    var message: String
    var status: Int
    init(_ message: String, status: Int = 0) { self.message = message; self.status = status }
    var errorDescription: String? { message }
}

// Only writable fields cross the wire. The server owns comments, versions and file metadata.
struct EditPayload: Encodable {
    let id: Int?
    let version: Int?
    let title: String
    let status: Int
    let team: String
    let assignee: String
    let date: String
    let items: [ChecklistItem]
    let notes: String
    let specification: Specification
    init(_ c: Card) {
        id = c.id == 0 ? nil : c.id
        version = c.id == 0 ? nil : c.version
        title = c.title.trimmingCharacters(in: .whitespacesAndNewlines)
        status = c.status; team = c.team; assignee = c.assignee; date = c.date
        items = c.items; notes = c.notes; specification = c.spec
    }
}

enum Action {
    case save(Card, [Upload]), archive(Card, Bool), comment(Card, String), column(String)
    case invite(String, String), respond(Int, Bool), cancel(Int)

    var route: String {
        switch self {
        case .save: return "card"
        case .archive: return "archive"
        case .comment: return "comment"
        case .column: return "column"
        case .invite: return "invite"
        case .respond(_, let accept): return accept ? "accept" : "decline"
        case .cancel: return "cancel"
        }
    }

    func payload(project: Int) throws -> Data {
        struct Body: Encodable {
            let project: Int
            var card: EditPayload?
            var uploads: [Upload]?
            var archived: Bool?
            var text: String?
            var name: String?
            var email: String?
            var role: String?
            var id: Int?
        }
        var body = Body(project: project)
        switch self {
        case let .save(c, uploads):
            body.card = EditPayload(c); body.uploads = uploads
        case let .archive(c, value):
            body.card = EditPayload(c); body.archived = value
        case let .comment(c, message):
            body.card = EditPayload(c); body.text = message
        case let .column(name): body.name = name
        case let .invite(address, role): body.email = address; body.role = role
        case let .respond(id, _), let .cancel(id): body.id = id
        }
        return try JSONEncoder().encode(body)
    }
}

extension BoardState {
    mutating func simulate(_ action: Action, in id: Int) throws {
        guard let i = projects.firstIndex(where: { $0.id == id }), projects[i].editable else {
            throw RelayError("No edit access.")
        }
        var p = projects[i]
        switch action {
        case let .column(name):
            guard p.admin, !p.columns.contains(name), !name.isEmpty, p.columns.count < 20 else {
                throw RelayError("Choose a unique stack name. The limit is 20 stacks.")
            }
            p.columns.append(name)
        case .save(var draft, let uploads) where draft.id == 0 && uploads.isEmpty:
            draft.id = (p.cards.map(\.id).max() ?? 0) + 1
            draft.version = 1
            p.cards.append(draft)
        case .save(let card, _), .archive(let card, _), .comment(let card, _):
            guard let j = p.cards.firstIndex(where: { $0.id == card.id && $0.version == card.version }) else {
                throw RelayError("Card changed. Reopen to see the latest version.", status: 409)
            }
            switch action {
            case .save(let draft, _): p.cards[j] = draft
            case .archive(_, let value): p.cards[j].archived = value
            case .comment(_, let text):
                p.cards[j].comments.append(Comment(user: user, text: text, at: Date().timeIntervalSince1970 * 1000))
            default: break
            }
            p.cards[j].version += 1
        default: throw RelayError("This action requires a connected account.")
        }
        projects[i] = p
    }
}
