import SwiftUI

struct Board: View {
    @EnvironmentObject private var session: Session
    let project: Project
    let value: BoardState
    @State private var stack = 0
    @State private var query = ""
    @State private var team = ""
    @State private var mine = false
    @State private var draft: Card?
    @State private var adding = false
    @State private var name = ""
    @State private var inviting = false
    @State private var errorText: String?

    private var cards: [Card] {
        project.active.filter {
            $0.matches(query) && (!mine || $0.assignee == value.user) && (team.isEmpty || $0.team == team)
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Text(project.name).font(.title.bold())
                Spacer()
                if project.editable {
                    Button { draft = .blank(in: project, stack: stack, user: value.user) } label: {
                        Label("Add card", systemImage: "plus").font(.subheadline.bold())
                    }.buttonStyle(.borderedProminent)
                }
            }.padding(.horizontal)
            stackPicker
            TabView(selection: $stack) {
                ForEach(project.columns.indices, id: \.self) { i in
                    lane(i).tag(i)
                }
            }.tabViewStyle(.page(indexDisplayMode: .never))
        }
        .background(Color.canvas)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Menu {
                    ForEach(value.contexts) { context in
                        Section(context.context) {
                            ForEach(value.projects.filter { $0.workspace == context.workspace }) { p in
                                Button(p.name) { session.open(p) }
                            }
                        }
                    }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "square.stack.3d.up.fill")
                        Text(project.context).font(.subheadline.bold()).lineLimit(1)
                        Image(systemName: "chevron.down").font(.caption2.bold())
                    }
                }.accessibilityLabel("Switch project, \(project.context)")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Toggle("Assigned to me", isOn: $mine)
                    Picker("Team", selection: $team) {
                        Text("All teams").tag("")
                        ForEach(project.teams, id: \.self) { Text($0).tag($0) }
                    }
                    if project.admin {
                        Button("Add stack", systemImage: "plus.rectangle") { adding = true }
                        if !session.demo {
                            Button("Invite people", systemImage: "person.badge.plus") { inviting = true }
                        }
                    }
                    NavigationLink("Archived cards") {
                        List(project.cards.filter { $0.archived == true }) { card in
                            NavigationLink(card.title) { CardDetail(projectID: project.id, original: card) }
                        }.navigationTitle("Archive")
                    }
                } label: {
                    Image(systemName: mine || !team.isEmpty ? "line.3.horizontal.decrease.circle.fill" : "ellipsis.circle")
                }.accessibilityLabel("Board options")
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Search cards and specs")
        .sheet(item: $draft) { card in
            NavigationStack { CardDetail(projectID: project.id, original: card) }
        }
        .sheet(isPresented: $inviting) {
            NavigationStack { InviteView(projectID: project.id) }
        }
        .alert("Add stack", isPresented: $adding) {
            TextField("Stack name", text: $name)
            Button("Cancel", role: .cancel) { name = "" }
            Button("Add") { createStack() }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .relayError($errorText)
    }

    private var stackPicker: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(project.columns.indices, id: \.self) { i in
                        Button {
                            withAnimation { stack = i }
                        } label: {
                            HStack(spacing: 6) {
                                Text(project.columns[i]).font(.subheadline.weight(.semibold))
                                Text(String(cards.filter { $0.status == i }.count))
                                    .font(.caption.bold().monospacedDigit())
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background(.secondary.opacity(0.13), in: Capsule())
                            }
                            .padding(.horizontal, 13).padding(.vertical, 10)
                            .foregroundStyle(i == stack ? Color.white : Color.secondary)
                            .background(i == stack ? Color.relay : Color.surface, in: Capsule())
                        }.id(i).accessibilityAddTraits(i == stack ? .isSelected : [])
                    }
                    if project.admin {
                        Button("Add stack", systemImage: "plus") { adding = true }.font(.subheadline.bold())
                            .padding(.horizontal, 8)
                    }
                }.padding(.horizontal).padding(.vertical, 14)
            }
            .onChange(of: stack) { _, i in
                withAnimation { reader.scrollTo(i, anchor: .center) }
            }
        }
    }

    private func lane(_ i: Int) -> some View {
        let visible = cards.filter { $0.status == i }
        return ScrollView {
            LazyVStack(spacing: 13) {
                if visible.isEmpty {
                    ContentUnavailableView("No cards here", systemImage: "rectangle.stack", description:
                        Text(mine || !team.isEmpty || !query.isEmpty ? "Try changing the filters." : project.columns[i]))
                }
                ForEach(visible) { card in
                    Button { draft = card } label: {
                        CardTile(card: card, teamIndex: project.teams.firstIndex(of: card.team) ?? 0)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        if project.editable {
                            ForEach(project.columns.indices, id: \.self) { target in
                                if target != i {
                                    Button("Move to " + project.columns[target], systemImage: "arrow.right") {
                                        move(card, to: target)
                                    }
                                }
                            }
                        }
                    }
                }
                if project.editable {
                    Button("Add card", systemImage: "plus.circle") {
                        draft = .blank(in: project, stack: i, user: value.user)
                    }.padding()
                }
            }.padding(.horizontal).padding(.vertical, 4)
        }.refreshable { await session.refresh() }
    }

    private func move(_ card: Card, to index: Int) {
        var next = card
        next.status = index
        Task {
            do {
                try await session.perform(.save(next, []), in: project.id)
                withAnimation { stack = index }
            } catch { errorText = error.localizedDescription }
        }
    }
    private func createStack() {
        let text = name.trimmingCharacters(in: .whitespacesAndNewlines)
        name = ""
        Task {
            do {
                try await session.perform(.column(text), in: project.id)
                if let i = session.snapshot?.project(project.id)?.columns.firstIndex(of: text) { stack = i }
            } catch { errorText = error.localizedDescription }
        }
    }
}

struct CardTile: View {
    let card: Card
    let teamIndex: Int
    var hue: Color { [Color.teal, Color.purple, Color.blue, Color.orange, Color.pink][teamIndex % 5] }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let cover = card.cover {
                Image(cover).resizable().scaledToFill().frame(maxWidth: .infinity)
                    .frame(height: 124).clipped().clipShape(RoundedRectangle(cornerRadius: 10))
                    .accessibilityHidden(true)
            }
            HStack {
                Text(card.team).font(.caption.weight(.semibold)).foregroundStyle(hue)
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(hue.opacity(0.12), in: RoundedRectangle(cornerRadius: 7))
                Spacer()
                if !card.spec.isEmpty {
                    Label("Spec", systemImage: "doc.text").font(.caption.bold()).foregroundStyle(Color.relay)
                }
            }
            Text(card.title).font(.headline).multilineTextAlignment(.leading)
            HStack(spacing: 12) {
                if !card.date.isEmpty {
                    Label(card.day.formatted(.dateTime.month(.abbreviated).day()), systemImage: "calendar")
                }
                if !card.items.isEmpty {
                    Label("\(card.items.filter { $0.done }.count)/\(card.items.count)", systemImage: "checklist")
                }
                if let files = card.files, !files.isEmpty { Label(String(files.count), systemImage: "paperclip") }
                if !card.comments.isEmpty { Label(String(card.comments.count), systemImage: "bubble.left") }
                Spacer()
                if !card.assignee.isEmpty {
                    Text(initials).font(.caption2.bold()).frame(width: 30, height: 30)
                        .background(hue.opacity(0.15), in: Circle()).foregroundStyle(hue)
                        .accessibilityLabel(card.assignee)
                }
            }.font(.caption.weight(.medium)).foregroundStyle(.secondary)
        }
        .padding(16).background(Color.surface, in: RoundedRectangle(cornerRadius: 17))
        .overlay(RoundedRectangle(cornerRadius: 17).stroke(.secondary.opacity(0.11)))
        .shadow(color: .black.opacity(0.035), radius: 3, y: 2)
    }
    private var initials: String {
        let parts = card.assignee.split(separator: " ")
        if parts.count > 1 { return parts.prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased() }
        return card.assignee.prefix(2).uppercased()
    }
}

extension View {
    func relayError(_ error: Binding<String?>) -> some View {
        alert("Relay", isPresented: Binding(get: { error.wrappedValue != nil }, set: { if !$0 { error.wrappedValue = nil } })) {
            Button("OK") { error.wrappedValue = nil }
        } message: { Text(error.wrappedValue ?? "") }
    }
}
