import SwiftUI
import UniformTypeIdentifiers
import QuickLook

struct CardDetail: View {
    @EnvironmentObject private var session: Session
    @Environment(\.dismiss) private var dismiss
    let projectID: Int
    @State private var draft: Card
    @State private var baseline: Card
    @State private var uploads: [Upload] = []
    @State private var importing = false
    @State private var preview: URL?
    @State private var folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    @State private var busy = false
    @State private var errorText: String?
    @State private var message = ""
    @State private var discard = false

    init(projectID: Int, original: Card) {
        self.projectID = projectID
        _draft = State(initialValue: original)
        _baseline = State(initialValue: original)
    }
    private var project: Project? { session.snapshot?.project(projectID) }
    private var current: Card? { project?.cards.first { $0.id == draft.id } }
    private var changed: Bool { draft != baseline || !uploads.isEmpty }
    private var stale: Bool { draft.id != 0 && current?.version != baseline.version }
    private var write: Bool { project?.editable == true }
    private var valid: Bool {
        !draft.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        draft.title.utf16.count <= 100 && draft.items.allSatisfy {
            !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.text.utf16.count <= 100
        } && (draft.spec.reference.isEmpty || URL(string: draft.spec.reference)?.scheme == "https")
    }

    var body: some View {
        Group {
            if let p = project {
                Form {
                    if stale {
                        Section {
                            Text("Someone updated this card. Reload before saving. Your edits will be discarded.").foregroundStyle(.orange)
                            Button("Reload latest version") {
                                if let current { baseline = current; draft = current; uploads = [] }
                            }
                        }
                    }
                    fields(p).disabled(!write)
                    specification
                    checklist.disabled(!write)
                    if !session.demo { attachments }
                    if draft.id != 0 {
                        discussion
                        if write {
                            Section {
                                Button(draft.archived == true ? "Restore card" : "Archive card", role: .destructive) {
                                    submit(.archive(baseline, draft.archived != true))
                                }.disabled(changed || stale)
                            }
                        }
                    }
                }
            } else {
                ContentUnavailableView("Project unavailable", systemImage: "lock")
            }
        }
        .navigationTitle(draft.id == 0 ? "New card" : "Card details")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .interactiveDismissDisabled(changed || busy || !message.isEmpty)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close") {
                    if changed || !message.isEmpty { discard = true } else { dismiss() }
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                if busy { ProgressView() }
                else if write {
                    Button("Save") { submit(.save(draft, uploads)) }
                        .disabled(!valid || stale || !changed || !message.isEmpty)
                }
            }
        }
        .disabled(busy)
        .confirmationDialog("Discard your draft?", isPresented: $discard) {
            Button("Discard", role: .destructive) { dismiss() }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
            do { try stage(result.get()) } catch { errorText = error.localizedDescription }
        }
        .quickLookPreview($preview)
        .onDisappear { if preview == nil { try? FileManager.default.removeItem(at: folder) } }
        .relayError($errorText)
    }

    private func fields(_ p: Project) -> some View {
        Section {
            TextField("Card title", text: $draft.title, axis: .vertical).font(.headline)
            Picker("Stack", selection: $draft.status) {
                ForEach(p.columns.indices, id: \.self) { Text(p.columns[$0]).tag($0) }
            }
            Picker("Team", selection: $draft.team) {
                ForEach(p.teams, id: \.self) { Text($0).tag($0) }
            }
            Picker("Assignee", selection: $draft.assignee) {
                Text("Unassigned").tag("")
                ForEach(p.people, id: \.self) { Text($0).tag($0) }
            }
            Toggle("Due date", isOn: Binding(get: { !draft.date.isEmpty }, set: {
                if $0 { draft.day = Date() } else { draft.date = "" }
            }))
            if !draft.date.isEmpty {
                DatePicker("Due", selection: $draft.day, displayedComponents: .date)
            }
            TextField("Notes", text: $draft.notes, axis: .vertical).lineLimit(2...10)
        }
    }

    private var specification: some View {
        Section("Product specification") {
            if write {
                TextField("Requirements", text: $draft.spec.requirements, axis: .vertical).lineLimit(2...16)
                TextField("Acceptance criteria", text: $draft.spec.acceptance, axis: .vertical).lineLimit(2...16)
                TextField("Reference link (https://)", text: $draft.spec.reference)
                    .textInputAutocapitalization(.never).keyboardType(.URL).autocorrectionDisabled()
            } else {
                if !draft.spec.requirements.isEmpty { Text(draft.spec.requirements).textSelection(.enabled) }
                if !draft.spec.acceptance.isEmpty { Text(draft.spec.acceptance).textSelection(.enabled) }
                if draft.spec.isEmpty { Text("No specification yet").foregroundStyle(.secondary) }
            }
            if let url = URL(string: draft.spec.reference), url.scheme == "https" {
                Link("Open reference", destination: url)
            }
        }
    }

    private var checklist: some View {
        Section("Checklist") {
            ForEach(draft.items.indices, id: \.self) { i in
                HStack {
                    Button {
                        draft.items[i].done.toggle()
                    } label: {
                        Image(systemName: draft.items[i].done ? "checkmark.circle.fill" : "circle")
                    }.buttonStyle(.borderless).accessibilityLabel(draft.items[i].done ? "Mark incomplete" : "Complete item")
                    TextField("Checklist item", text: $draft.items[i].text, axis: .vertical)
                        .strikethrough(draft.items[i].done)
                }
            }.onDelete { draft.items.remove(atOffsets: $0) }
            if write && draft.items.count < 100 {
                Button("Add item", systemImage: "plus") { draft.items.append(ChecklistItem(text: "")) }
            }
        }
    }

    private var attachments: some View {
        Section("Attachments") {
            ForEach(draft.files ?? []) { file in
                Button(file.name, systemImage: "doc") { download(file) }
            }
            ForEach(uploads.indices, id: \.self) { i in
                Text("Pending · " + uploads[i].name)
            }.onDelete { uploads.remove(atOffsets: $0) }
            if write {
                Button("Attach a file", systemImage: "paperclip") { importing = true }
                Text("PDF, Office, images or text. Up to 5 MB per save.").font(.caption).foregroundStyle(.secondary)
            }
        }
    }
    private var discussion: some View {
        Section("Discussion") {
            ForEach(draft.comments.indices, id: \.self) { i in
                let comment = draft.comments[i]
                VStack(alignment: .leading, spacing: 5) {
                    Text(comment.user).font(.subheadline.bold())
                    Text(comment.text)
                    Text(Date(timeIntervalSince1970: comment.at / 1000), style: .relative)
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            if write {
                if changed { Text("Save edits before commenting.").font(.caption) }
                TextField("Comment", text: $message, axis: .vertical).disabled(changed || stale)
                Button("Post comment") {
                    submit(.comment(baseline, message), close: false)
                }.disabled(changed || stale || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
    }

    private func submit(_ action: Action, close: Bool = true) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await session.perform(action, in: projectID)
                if close { dismiss() }
                else if let current { baseline = current; draft = current; message = "" }
            } catch { errorText = error.localizedDescription }
        }
    }

    private func stage(_ url: URL) throws {
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        let allowed = ["pdf","docx","xlsx","pptx","txt","md","csv","png","jpg","jpeg","webp"]
        let room = 5 * 1024 * 1024 - uploads.reduce(0) { $0 + $1.data.count }
        guard allowed.contains(url.pathExtension.lowercased()), url.lastPathComponent.utf16.count <= 180,
              (draft.files?.count ?? 0) + uploads.count < 20 else { throw RelayError("Unsupported file or attachment limit reached.") }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: room + 1), !data.isEmpty, data.count <= room else {
            throw RelayError("Select nonempty files totaling up to 5 MB.")
        }
        uploads.append(Upload(name: url.lastPathComponent, data: data))
    }

    private func download(_ file: Attachment) {
        guard let api = session.api else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let bytes = try await api.download(project: projectID, card: draft.id, file: file)
                let ext = (file.name as NSString).pathExtension
                let url = folder.appendingPathComponent(file.id).appendingPathExtension(ext)
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                try bytes.write(to: url, options: [.atomic, .completeFileProtection])
                preview = url
            } catch { errorText = error.localizedDescription }
        }
    }
}

struct InviteView: View {
    @EnvironmentObject private var session: Session
    @Environment(\.dismiss) private var dismiss
    let projectID: Int
    @State private var email = ""
    @State private var role = "Viewer"
    @State private var errorText: String?
    @State private var busy = false

    var body: some View {
        Form {
            Section("Project access") {
                TextField("Email address", text: $email)
                    .textInputAutocapitalization(.never).keyboardType(.emailAddress).autocorrectionDisabled()
                Picker("Role", selection: $role) {
                    ForEach(["Viewer", "Editor", "Admin"], id: \.self) { Text($0).tag($0) }
                }
                Text("Members can see all project cards, attachments and member emails. Admins can manage access.")
                    .font(.footnote).foregroundStyle(.secondary)
                Button("Send invitation") { apply(.invite(email, role)) }.disabled(email.isEmpty)
            }
            Section("Pending invitations") {
                ForEach((session.snapshot?.invites ?? []).filter { $0.project == projectID }) { invite in
                    VStack(alignment: .leading) {
                        Text(invite.email)
                        Text(invite.role).font(.caption).foregroundStyle(.secondary)
                    }.swipeActions {
                        Button("Cancel", role: .destructive) { apply(.cancel(invite.id)) }
                    }
                }
            }
        }
        .navigationTitle("Invite people")
        .toolbar { Button("Done") { dismiss() } }
        .disabled(busy)
        .relayError($errorText)
    }
    private func apply(_ action: Action) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await session.perform(action, in: projectID)
                email = ""
            } catch { errorText = error.localizedDescription }
        }
    }
}
