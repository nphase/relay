import Foundation

@main
struct Check {
    static func main() throws {
        let data = try Data(contentsOf: URL(fileURLWithPath: "Relay/Sample.json"))
        var state = try JSONDecoder().decode(BoardState.self, from: data)
        precondition(state.contexts.count == 2 && state.projects.count == 4)
        let project = state.projects[0]
        precondition(project.active[0].matches("keyboard"))
        var newCard = Card.blank(in: project, stack: 0, user: state.user)
        newCard.title = "Phone draft"
        newCard.spec.requirements = "Support offline editing"
        newCard.items = [ChecklistItem(text: "Verify")]
        let payload = try Action.save(newCard, []).payload(project: project.id)
        let request = try JSONSerialization.jsonObject(with: payload) as! [String:Any]
        let sent = request["card"] as! [String:Any]
        precondition(sent["id"] == nil && sent["version"] == nil && sent["comments"] == nil)
        try state.simulate(.save(newCard, []), in: project.id)
        var card = state.projects[0].cards.last!
        try state.simulate(.column("Waiting"), in: project.id)
        card.status = 4
        try state.simulate(.save(card, []), in: project.id)
        do {
            try state.simulate(.save(card, []), in: project.id)
            fatalError("Stale edit accepted")
        } catch let e as RelayError { precondition(e.status == 409) }
        card = state.projects[0].cards.last!
        try state.simulate(.comment(card, "Ready"), in: project.id)
        card = state.projects[0].cards.last!
        precondition(card.comments.last?.text == "Ready")
        try state.simulate(.archive(card, true), in: project.id)
        precondition(state.projects[0].active.count == project.active.count)
        let roundTrip = try JSONDecoder().decode(BoardState.self, from: JSONEncoder().encode(state))
        precondition(roundTrip.projects[0].cards.last?.spec.requirements == "Support offline editing")
        precondition((try? RelayAPI(server: "http://example.org")) == nil)
        precondition((try? RelayAPI(server: "https://example.org/path")) == nil)
        precondition((try? RelayAPI(server: "https://example.org")) != nil)
        print("Relay Swift checks passed")
    }
}
