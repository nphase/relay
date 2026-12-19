import Foundation

@main
struct Integration {
    static func main() async throws {
        var client = try RelayAPI(server: "https://127.0.0.1:3955")
        let challenge = try await client.code(email: "mobile@example.org")
        let code = try String(contentsOfFile: "/tmp/relay-code", encoding: .utf8)
        client.token = try await client.verify(id: challenge, code: code).token
        var state = try await client.state()
        let project = state.projects[0]
        try await client.apply(.column("Waiting"), project: project.id)
        var card = Card.blank(in: project, stack: 4, user: state.user)
        card.title = "Phone draft"
        card.spec.acceptance = "Can be reviewed on the board"
        card.items = [ChecklistItem(text: "Add product notes")]
        let contents = Data("Requirements".utf8)
        try await client.apply(.save(card, [Upload(name: "spec.txt", data: contents)]), project: project.id)
        state = try await client.state()
        let saved = state.projects[0].cards[0]
        precondition(saved.status == 4 && saved.spec.acceptance == card.spec.acceptance)
        let file = try await client.download(project: project.id, card: saved.id, file: saved.files![0])
        precondition(file == contents)
        try await client.apply(.comment(saved, "Looks good"), project: project.id)
        do {
            try await client.apply(.save(saved, []), project: project.id)
            fatalError("Stale save accepted")
        } catch let error as RelayError { precondition(error.status == 409) }
        try await client.apply(.invite("viewer@example.org", "Viewer"), project: project.id)
        state = try await client.state()
        precondition(state.invites.count == 1 && state.projects[0].cards[0].comments.count == 1)
        try await client.apply(.cancel(state.invites[0].id), project: project.id)
        try await client.signOut()
        do {
            _ = try await client.state()
            fatalError("Session still active")
        } catch let error as RelayError { precondition(error.status == 401) }
        print("Swift HTTPS integration passed")
    }
}
