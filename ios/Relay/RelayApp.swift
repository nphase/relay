import SwiftUI

extension Color {
    static let relay = Color(red: 0.41, green: 0.30, blue: 0.88)
    static let canvas = Color(uiColor: .systemGroupedBackground)
    static let surface = Color(uiColor: .secondarySystemGroupedBackground)
}

struct Mark: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach([34, 27, 20], id: \.self) { width in
                Capsule().frame(width: CGFloat(width), height: 8)
            }
        }
        .foregroundStyle(.white)
        .rotationEffect(.degrees(-10))
        .frame(width: 56, height: 56)
        .background(Color.relay.gradient, in: RoundedRectangle(cornerRadius: 16))
        .accessibilityHidden(true)
    }
}

@main
struct RelayApp: App {
    @StateObject private var session = Session()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            Group {
                if session.starting { ProgressView("Opening Relay") }
                else if let value = session.snapshot { Home(value: value) }
                else { Login() }
            }
            .environmentObject(session)
            .tint(.relay)
            .task { if session.starting { await session.restore() } }
            .onChange(of: phase) { _, next in
                if next == .background { session.stopSync() }
                if next == .active, session.api != nil {
                    session.startSync()
                    Task { await session.refresh() }
                }
            }
        }
    }
}

struct Login: View {
    @EnvironmentObject private var session: Session
    @AppStorage("relayOrigin") private var origin = ""
    @State private var address = ""
    @State private var code = ""
    @State private var challenge: String?
    @State private var working = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack { Mark(); Text("Relay").font(.largeTitle.bold()) }
                    .padding(.vertical, 28)
                Text(challenge == nil ? "Open your workspace" : "Check your email")
                    .font(.title2.bold())
                if challenge == nil {
                    VStack(alignment: .leading) {
                        Text("Relay server").font(.subheadline.bold())
                        TextField("https://your-relay-server", text: $origin)
                            .keyboardType(.URL).textContentType(.URL)
                    }
                    VStack(alignment: .leading) {
                        Text("Email address").font(.subheadline.bold())
                        TextField("you@company.com", text: $address)
                            .keyboardType(.emailAddress).textContentType(.emailAddress)
                    }
                } else {
                    Text("Enter the eight-digit code sent to \(address).").foregroundStyle(.secondary)
                    TextField("Sign-in code", text: $code).textContentType(.oneTimeCode)
                        .keyboardType(.numberPad).font(.title2.monospacedDigit())
                    Button("Change email or request a new code") {
                        code = ""; challenge = nil; session.loginError = nil
                    }
                }
                if let error = session.loginError { Text(error).font(.callout).foregroundStyle(.red) }
                Button {
                    working = true
                    Task {
                        defer { working = false }
                        do {
                            session.loginError = nil
                            let api = try RelayAPI(server: origin)
                            if let challenge {
                                let saved = try await api.verify(id: challenge, code: code)
                                try await session.connect(saved)
                            } else {
                                challenge = try await api.code(email: address.trimmingCharacters(in: .whitespaces))
                            }
                        } catch { session.loginError = error.localizedDescription }
                    }
                } label: {
                    if working { ProgressView().frame(maxWidth: .infinity) }
                    else { Text(challenge == nil ? "Send sign-in code" : "Sign in").frame(maxWidth: .infinity) }
                }
                .buttonStyle(.borderedProminent).controlSize(.large)
                .disabled(challenge == nil ? origin.isEmpty || address.isEmpty : code.count != 8)
                Divider()
                Button { session.sample() } label: {
                    Label("Explore a sample workspace", systemImage: "square.stack.3d.up")
                        .frame(maxWidth: .infinity)
                }
                Text("Sample edits stay on this iPhone. No server or account required.")
                    .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
            }
            .disabled(working).padding(24)
            .textFieldStyle(.roundedBorder)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
        }
        .scrollDismissesKeyboard(.interactively)
    }
}

struct Home: View {
    @EnvironmentObject private var session: Session
    let value: BoardState
    @State private var tab = 0

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack {
                if let p = session.project {
                    Board(project: p, value: value).id(p.id)
                } else { ContentUnavailableView("No project access", systemImage: "lock") }
            }
            .tabItem { Label("Board", systemImage: "rectangle.split.3x1") }.tag(0)
            NavigationStack {
                List {
                    ForEach(value.contexts) { context in
                        Section(context.context) {
                            ForEach(value.projects.filter { $0.workspace == context.workspace }) { project in
                                Button {
                                    session.open(project); tab = 0
                                } label: {
                                    HStack {
                                        Image(systemName: "square.stack.3d.up").foregroundStyle(Color.relay)
                                        VStack(alignment: .leading) {
                                            Text(project.name).font(.headline)
                                            Text("\(project.active.count) cards · \(project.role)").font(.caption).foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        if session.selected == project.id { Image(systemName: "checkmark").foregroundStyle(Color.relay) }
                                    }
                                }.foregroundStyle(.primary)
                            }
                        }
                    }
                }
                .navigationTitle("Projects").refreshable { await session.refresh() }
            }.tabItem { Label("Projects", systemImage: "square.grid.2x2") }.tag(1)
            NavigationStack {
                TaskList(value: value)
            }.tabItem { Label("My tasks", systemImage: "person.crop.circle.badge.checkmark") }.tag(2)
            NavigationStack {
                Account(value: value)
            }.tabItem { Label("Account", systemImage: "person.crop.circle") }.badge(value.inbox.count).tag(3)
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if session.offline {
                Button("Sync interrupted · Retry") { Task { await session.refresh() } }
                    .font(.footnote.bold()).padding(8).frame(maxWidth: .infinity)
                    .background(Color.orange.opacity(0.18))
            }
        }
    }
}

struct TaskList: View {
    let value: BoardState
    var body: some View {
        List {
            ForEach(value.projects) { project in
                let tasks = project.active.filter { $0.assignee == value.user }
                if !tasks.isEmpty {
                    Section(project.context + " / " + project.name) {
                        ForEach(tasks) { card in
                            NavigationLink {
                                CardDetail(projectID: project.id, original: card)
                            } label: {
                                VStack(alignment: .leading) {
                                    Text(card.title)
                                    Text(project.stack(card.status)).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            }
        }
        .overlay {
            if !value.projects.contains(where: { $0.active.contains { $0.assignee == value.user } }) {
                ContentUnavailableView("Nothing assigned", systemImage: "checkmark.circle")
            }
        }
        .navigationTitle("My tasks")
    }
}

struct Account: View {
    @EnvironmentObject private var session: Session
    let value: BoardState
    @State private var errorText: String?
    @State private var resetting = false
    var body: some View {
        List {
            Section {
                HStack {
                    Mark()
                    VStack(alignment: .leading) {
                        Text(value.user).font(.headline)
                        Text(session.demo ? "Sample workspace" : session.api?.origin.host ?? "").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if !value.inbox.isEmpty {
                Section("Invitations") {
                    ForEach(value.inbox) { invitation in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(invitation.name ?? "Project").font(.headline)
                            Text("\(invitation.role) · From \(invitation.issuer)").font(.caption)
                            HStack {
                                Button("Accept") { respond(invitation, true) }.buttonStyle(.borderedProminent)
                                Button("Decline") { respond(invitation, false) }.buttonStyle(.bordered)
                            }
                        }
                    }
                }
            }
            if let errorText { Text(errorText).foregroundStyle(.red) }
            if session.demo {
                Button("Reset sample data", role: .destructive) { resetting = true }
                    .confirmationDialog("Discard all sample changes?", isPresented: $resetting) {
                        Button("Reset", role: .destructive) { session.sample(reset: true) }
                    }
            }
            Button(session.demo ? "Leave sample workspace" : "Sign out") { Task { await session.leave() } }
        }
        .navigationTitle("Account").refreshable { await session.refresh() }
    }

    private func respond(_ invite: Invitation, _ accept: Bool) {
        Task {
            do {
                try await session.perform(.respond(invite.id, accept), in: invite.project)
                if accept, let project = session.snapshot?.project(invite.project) { session.open(project) }
            } catch { errorText = error.localizedDescription }
        }
    }
}
