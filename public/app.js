const $ = (s) => document.querySelector(s),
  modal = $("dialog"),
  icons = () => lucide.createIcons();
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
const icon = (n) => `<i data-lucide="${n}"></i>`;
const btn = (i, t, call, cls = "", a = t) =>
  `<button class="${cls}" aria-label="${esc(a)}" onclick="${call}">${i ? icon(i) : ""}${t}</button>`;
const colors = ["#267c69", "#8051cb", "#366ed4", "#c36a23", "#b74480"];
let states = ["To do", "In progress", "In review", "Done"];
const statusIcons = [
  "circle-dashed",
  "circle-dot",
  "circle-ellipsis",
  "circle-check-big",
];
const avatar = (i) =>
  i < 0
    ? '<span class="avatar" title="Unassigned">–</span>'
    : `<span class="avatar" title="${esc(p.people[i])}" style="background:${["#dbd6ff", "#ffd6b9", "#bce6e2", "#f8cce1", "#f8de97"][i % 5]}">${esc(
        d.demo && p.people[i] === d.user
          ? "AM"
          : p.people[i].includes("@")
            ? p.people[i].slice(0, 2).toUpperCase()
            : p.people[i]
                .split(" ")
                .slice(0, 2)
                .map((x) => x[0])
                .join(""),
      )}</span>`;
let d,
  p,
  id = Number(localStorage.project),
  list = false,
  team = "",
  mine = false,
  q = "",
  timer;
let seq = 0;
async function refresh(background = false) {
  const n = ++seq;
  const r = await fetch("/api/state");
  if (n !== seq) return;
  if (r.status === 401) {
    signedOut();
    return;
  }
  if (!r.ok) throw Error("Connection interrupted");
  const data = await r.json();
  if (n !== seq) return;
  if (
    background &&
    modal.open &&
    data.projects.some((x) => x.id === id && x.role === p?.role)
  ) {
    pendingRefresh = true;
    return;
  }
  if (background && JSON.stringify(data) === JSON.stringify(d)) return;
  if (background && modal.open) modal.close();
  const previous = d;
  d = data;
  openLive();
  if (!d.projects.length) {
    $("aside").innerHTML = "";
    $("main").innerHTML = btn("plus", "New context", "createProject(true)");
    return;
  }
  if (!previous && d.live && /^#consent=[a-f0-9]{64}$/.test(location.hash))
    setTimeout(consent, 0);
  else if (!previous && d.inbox.length) setTimeout(inbox, 0);
  p = d.projects.find((x) => x.id === id) || d.projects[0];
  id = p.id;
  render();
}
async function post(op, body = {}) {
  const r = await fetch("/api/" + op, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, project: id }),
  });
  if (!r.ok) {
    const error = (await r.json()).error;
    if (r.status === 401 && d) signedOut();
    if (r.status === 409 && op === "card")
      modal.addEventListener("close", () => refresh(), { once: true });
    throw Error(error);
  }
  return await r.json();
}
function selectProject(n) {
  localStorage.project = id = n;
  p = d.projects.find((x) => x.id === id);
  team = q = "";
  mine = false;
  modal.close();
  document.body.classList.remove("open");
  render();
}
function filterTeam(i) {
  team = p.teams[i] === team ? "" : p.teams[i];
  document.body.classList.remove("open");
  render();
}
function render() {
  states = p.columns;
  const admin = p.role === "Admin",
    write = p.role !== "Viewer";
  const scroll = $(".board,.list");
  const top = scroll?.scrollTop || 0,
    left = scroll?.scrollLeft || 0;
  const starred = localStorage["star" + id] === "yes";
  $("aside").innerHTML =
    `<div class="row logo"><div class="mark"></div>Relay</div>
 <button class="context" onclick="contexts()"><b>${esc(p.context[0].toUpperCase())}</b><span>${esc(p.context)}</span><div class="end">${icon("chevrons-up-down")}</div></button>
 ${btn("user-round-check", "My tasks", "mine=!mine;document.body.classList.remove('open');render()", mine ? "active" : "")}
 ${btn("star", "Favorites", "favorites()")}
 <h4 class="row">Projects${p.owner ? btn("plus", "", "createProject()", "", "Add project") : ""}</h4>
 ${d.projects
   .filter((x) => x.workspace === p.workspace)
   .map((x, i) =>
     btn(
       ["rocket", "panels-top-left", "chart-no-axes-combined"][i] || "folder",
       `<span>${esc(x.name)}</span>`,
       `selectProject(${x.id})`,
       x.id === id ? "active" : "",
       x.name,
     ),
   )
   .join("")}
 <h4 class="row">Teams${admin ? btn("plus", "", "createTeam()", "", "Add team") : ""}</h4>
 ${p.teams.map((t, i) => btn("", `<i class="dot" style="background:${colors[i % 5]}"></i><span>${esc(t)}</span>`, `filterTeam(${i})`, team === t ? "active" : "", t)).join("")}
 <div style="min-height:20px"></div>
 ${btn("archive", "Archived cards", "archiveList()")}
 ${admin ? btn("settings", "Project settings", "settings()") : ""}
 ${!d.demo ? btn("mail", "Invitations (" + d.inbox.length + ")", "inbox()") : ""}
 <footer>${avatar(p.people.indexOf(d.user))}<div class="clip">${d.demo ? "Alex Morgan" : esc(d.user)}<small>${d.demo ? "Demo workspace" : p.role}</small></div>${d.demo ? "" : btn("log-out", "", "logout()", "end", "Sign out")}</footer>`;
  $("main").innerHTML =
    `<header>${btn("panel-left", "", "document.body.classList.toggle(innerWidth<=850?'open':'hide')", "", "Toggle sidebar")}<span class="clip">${esc(p.context)}</span>${icon("chevron-right")}<b class="clip">${esc(p.name)}</b>
 ${btn("search", "", "searchCards()", "end", "Search cards")}${btn("plug", "MCP", "connect()", "outline")}${admin ? btn("user-plus", "Invite", "invite()", "primary") : ""}</header>
 <section><div class="row"><h1>${esc(p.name)}</h1>${btn("star", "", `localStorage.star${id}='${starred ? "no" : "yes"}';render()`, starred ? "active" : "", "Toggle favorite")}
 <div class="stack end">${p.people
   .slice(0, 5)
   .map((_, i) => avatar(i))
   .join("")}</div>
 ${write ? btn("plus", "Add card", "edit()", "primary") : ""}</div>
 <nav>${btn("columns-3", "Board", "list=false;render()", "tab " + (!list ? "selected" : ""))}${btn("list", "List", "list=true;render()", "tab " + (list ? "selected" : ""))}
 ${btn("list-filter", esc(team || "Filter"), "filters()", "end " + (team || mine || q ? "active" : ""), "Filter")}
 ${btn("arrow-up-down", "Sort", "sortCards()")}</nav></section>
 ${mine || team || q ? btn("x", esc([mine ? "My tasks" : "", team, q].filter(Boolean).join(" · ")), "mine=false;team=q='';render()", "active", "Clear filters") : ""}
 <div class="${list ? "list" : "board"}" style="${list ? "" : "--columns:" + states.length}">${states
   .map((s, i) => {
     const cards = p.cards.filter(
       (c) =>
         !c.archived &&
         c.status === i &&
         (!team || c.team === team) &&
         (!mine || c.assignee === d.user) &&
         [
           c.title,
           c.notes,
           ...Object.values(c.specification || {}),
           ...(c.files || []).map((f) => f.name),
         ]
           .join(" ")
           .toLowerCase()
           .includes(q.toLowerCase()),
     );
     if (localStorage.sort === "Due date")
       cards.sort((a, b) => (a.date || "z").localeCompare(b.date || "z"));
     if (localStorage.sort === "Title")
       cards.sort((a, b) => a.title.localeCompare(b.title));
     return `<div class="lane" ondragover="event.preventDefault();this.classList.add('over')" ondragleave="this.classList.remove('over')" ondrop="move(event,${i})">
 <div class="row heading"><div class="row" style="color:${["#858b99", "#517eeb", "#e29a2e", "#32a878"][i]}">${icon(statusIcons[i] || "circle")}</div>${esc(s)}<span class="count">${cards.length}</span>${write ? btn("plus", "", `edit(0,${i})`, "end", "Add to " + s) : ""}</div>${cards.map(tile).join("")}${write ? btn("plus", "Add card", `edit(0,${i})`, "add") : ""}</div>`;
   })
   .join("")}</div>`;
  const area = $(".board,.list");
  area.scrollTop = top;
  area.scrollLeft = left;
  icons();
}
function tile(c) {
  const color = colors[p.teams.indexOf(c.team) % 5];
  return `<article tabindex="0" role="button" draggable="${p.role !== "Viewer"}" data-id="${c.id}"  ondragstart="event.dataTransfer.setData('text/plain',${c.id})" onclick="edit(${c.id})" onkeydown="if(event.key==='Enter')edit(${c.id})">
 ${c.cover ? `<div class="cover ${c.cover}"></div>` : ""}
 <span class="tag clip" style="color:${color};background:${color}16">${esc(c.team)}</span>
 ${hasSpec(c) ? '<span class="specbadge">Spec</span>' : ""}
 <b>${esc(c.title)}</b><footer>${c.date ? `<span class="row">${icon("calendar-days")}${new Date(c.date + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>` : ""}
 ${c.items.length ? `<span class="row">${icon("list-checks")}${c.items.filter((x) => x.done).length}/${c.items.length}</span>` : ""}${c.files?.length ? `<span class="row" title="Attachments">${icon("paperclip")}${c.files.length}</span>` : ""}<div class="end">${avatar(c.person)}</div></footer></article>`;
}
async function move(e, status) {
  e.preventDefault();
  e.currentTarget.classList.remove("over");
  const card = p.cards.find(
    (c) => c.id === Number(e.dataTransfer.getData("text/plain")),
  );
  const before = Number(e.target.closest("article")?.dataset.id) || null;
  if (card && before !== card.id && p.role !== "Viewer") {
    await post("move", {
      card: { id: card.id, version: card.version },
      status,
      before,
    });
    await refresh();
  }
}
function popup(title, body, save, label = "Save") {
  modal.innerHTML =
    `<div class="row"><h2>${esc(title)}</h2>${btn("x", "", "modal.close()", "end", "Close")}</div>` +
    (save
      ? `<form>${body}<strong style="color:#a53648"></strong><button class="primary">${label}</button></form>`
      : body);
  if (save)
    modal.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target;
      try {
        form.querySelector("button").disabled = true;
        const next = await save(Object.fromEntries(new FormData(form)));
        modal.close();
        await refresh();
        if (next) next();
      } catch (err) {
        form.querySelector("strong").textContent = err.message;
        form.querySelector("button").disabled = false;
      }
    };
  icons();
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
const field = (label, key, val = "", type = "text", extra = "required") =>
  `<label>${label}<input name="${key}" type="${type}" value="${esc(val)}" maxlength="100" ${extra}></label>`;
const choices = (label, key, opts, val) =>
  `<label>${label}<select name="${key}">${opts.map((x) => `<option ${x === val ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>`;
function edit(n, status = 0) {
  const c = p.cards.find((x) => x.id === n) || {
    title: "",
    status,
    team: team || p.teams[0],
    assignee: d.user,
    date: "",
    items: [],
    notes: "",
  };
  popup(
    n ? "Edit card" : "Add card",
    field("Title", "title", c.title) +
      `<div class="row">${choices("Status", "status", states, states[c.status])}${choices("Team", "team", p.teams, c.team)}</div><div class="row">${choices("Assignee", "assignee", ["Unassigned", ...p.people], c.assignee || "Unassigned")}${field("Due date", "date", c.date, "date", "")}</div>
 <label>Notes<textarea maxlength="10000" name="notes">${esc(c.notes)}</textarea></label>
 ${cardDetails(c)}
 ${c.items.map((x, i) => `<label class="row"><input type="checkbox" name="check${i}" ${x.done ? "checked" : ""}>${esc(x.text)}</label>`).join("")}
 ${field("Add checklist item", "item", "", "text", "")}`,
    async (f) => {
      const items = c.items.map((x, i) => ({ ...x, done: !!f["check" + i] }));
      if (f.item.trim()) items.push({ text: f.item, done: false });
      await post("card", {
        uploads: await readFiles(),
        remove: (c.files || [])
          .filter((file) => f["remove" + file.id])
          .map((file) => file.id),
        card: {
          id: c.id,
          version: c.version,
          title: f.title,
          notes: f.notes,
          team: f.team,
          date: f.date,
          specification: {
            requirements: f.requirements,
            acceptance: f.acceptance,
            reference: f.reference,
          },
          items,
          status: states.indexOf(f.status),
          assignee: f.assignee === "Unassigned" ? "" : f.assignee,
        },
      });
    },
    n ? "Save changes" : "Create card",
  );
  if (p.role === "Viewer") {
    modal.querySelector("h2").textContent = "Card details";
    modal
      .querySelectorAll("input,textarea,select")
      .forEach((x) => (x.disabled = true));
    modal.querySelector("form button").remove();
    modal.querySelector("form").onsubmit = (e) => e.preventDefault();
  }
  if (n) {
    modal.insertAdjacentHTML(
      "beforeend",
      "<h4>Discussion</h4>" +
        (c.comments || [])
          .map(
            (x) =>
              `<p><b>${esc(x.user)}</b> · ${new Date(x.at).toLocaleString()}<br>${esc(x.text)}</p>`,
          )
          .join("") +
        (p.role === "Viewer"
          ? ""
          : btn("message-square", "Add comment", `comment(${n})`) +
            btn(
              "archive",
              c.archived ? "Restore card" : "Archive card",
              `archiveCard(${n})`,
            )),
    );
    icons();
  }
}
function contexts() {
  const seen = new Set();
  popup(
    "Switch context",
    d.projects
      .filter((x) => !seen.has(x.workspace) && seen.add(x.workspace))
      .map((x) =>
        btn("layers", esc(x.context), `selectProject(${x.id})`, "", x.context),
      )
      .join("") + btn("plus", "New context", "createProject(true)"),
  );
}
function createProject(newContext = false) {
  popup(
    newContext ? "New context" : "New project",
    (newContext ? field("Context name", "context") : "") +
      field("Project name", "name"),
    async (f) => {
      const result = await post("project", {
        ...f,
        newContext,
        context: f.context || p?.context,
      });
      return () => selectProject(result.id);
    },
    "Create",
  );
}
function createTeam() {
  popup("Add project team", field("Team name", "name"), async (f) => {
    await post("team", f);
  });
}
function favorites() {
  popup(
    "Favorites",
    d.projects
      .filter(
        (x) =>
          x.workspace === p.workspace && localStorage["star" + x.id] === "yes",
      )
      .map((x) =>
        btn("star", esc(x.name), `selectProject(${x.id})`, "", x.name),
      )
      .join("") || "<p>Star a project to save it here.</p>",
  );
}
function filters() {
  popup(
    "Filter cards",
    choices("Team", "team", ["All teams", ...p.teams], team) +
      `<label class="row"><input type="checkbox" name="mine" ${mine ? "checked" : ""}>Assigned to me</label>`,
    (f) => {
      team = f.team === "All teams" ? "" : f.team;
      mine = !!f.mine;
    },
    "Apply filters",
  );
}
function searchCards() {
  popup(
    "Search this board",
    field(
      "Title, notes, specification or file name",
      "query",
      q,
      "text",
      "autofocus",
    ),
    (f) => {
      q = f.query;
    },
    "Search",
  );
}
function sortCards() {
  popup(
    "Sort cards",
    choices(
      "Order",
      "sort",
      ["Board order", "Due date", "Title"],
      localStorage.sort,
    ),
    (f) => {
      localStorage.sort = f.sort;
    },
    "Apply",
  );
}
function connect(key) {
  const active = d.keys.includes(id);
  popup(
    "MCP access",
    `<p>This personal key expires in 30 days. Read-only access to ${esc(p.name)}. A client with the key can call read_board to retrieve active cards, specifications, attachment metadata and assignees in this project.</p><label>Streamable HTTP endpoint<input readonly value="${location.origin}/mcp"></label><p>Use a Bearer token. Cloud preview authentication may block external clients.</p>` +
      (key
        ? `<label>Copy this key now<textarea readonly>${key}</textarea></label>`
        : "") +
      (active
        ? btn(
            "unplug",
            "Revoke project key",
            "changeKey('disconnect')",
            "outline",
          )
        : btn(
            "key",
            "Create read-only key",
            "changeKey('connect')",
            "primary",
          )),
  );
  if (d.live) {
    modal.insertAdjacentHTML(
      "beforeend",
      "<h4>Delegated access</h4><p>Connect an administrator-registered OAuth client at the endpoint above. Grants last one hour.</p>" +
        d.delegated
          .map((g, i) =>
            g.project === id
              ? btn(
                  "unplug",
                  "Revoke " + esc(g.client),
                  `revokeClient(${i})`,
                  "outline",
                )
              : "",
          )
          .join(""),
    );
    icons();
  }
}
async function changeKey(op) {
  const result = await post(op);
  await refresh();
  connect(result.key);
}
document.querySelector("main").addEventListener("click", (e) => {
  if (!e.target.closest("button")) document.body.classList.remove("open");
});
function notify(message) {
  const t = $("#toast");
  t.textContent = message;
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (t.hidden = true), 5500);
}
window.addEventListener("unhandledrejection", (e) => {
  if (modal.open)
    modal.insertAdjacentHTML(
      "beforeend",
      `<p role="alert">${esc(e.reason.message)}</p>`,
    );
  else notify(e.reason.message);
});
function signedOut(challenge, email = "") {
  stopLive();
  d = p = undefined;
  modal.close();
  document.body.className = "auth";
  $("aside").innerHTML = "";
  $("main").innerHTML =
    `<div id="login"><div class="row logo"><div class="mark"></div>Relay</div><h2>${challenge ? "Check your email" : "Sign in or create an account"}</h2><p>${challenge ? "Enter the eight-digit code sent to " + esc(email) + ". It expires in ten minutes." : "Use the email address where you received your invitation."}</p><form>${challenge ? field("Sign-in code", "code", "", "text", 'required inputmode="numeric" autocomplete="one-time-code"') : field("Email address", "email", "", "email")}<strong role="alert"></strong><button class="primary">${challenge ? "Sign in" : "Send code"}</button></form>${challenge ? btn("arrow-left", "Start again", "signedOut()") : ""}</div>`;
  icons();
  $("#login form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    form.querySelector("button").disabled = true;
    const fields = Object.fromEntries(new FormData(form));
    try {
      if (challenge) {
        await post("verify", { id: challenge, ...fields });
        document.body.className = "";
        await refresh();
      } else {
        const r = await post("code", fields);
        signedOut(r.id, fields.email);
      }
    } catch (err) {
      form.querySelector("strong").textContent = err.message;
      form.querySelector("button").disabled = false;
    }
  };
}
async function logout() {
  await post("logout");
  signedOut();
}
function inbox() {
  popup(
    "Invitations",
    d.inbox
      .map(
        (i) =>
          `<div class="dialog-item">${esc(i.name)} · ${i.role}<p>From ${esc(i.issuer)} · expires ${new Date(i.expires).toLocaleDateString()}</p><div class="row">${btn("check", "Accept", `respond(${i.id},true)`, "primary")}${btn("x", "Decline", `respond(${i.id},false)`)}</div></div>`,
      )
      .join("") || "<p>No pending invitations.</p>",
  );
}
async function respond(n, accept) {
  const result = await post(accept ? "accept" : "decline", { id: n });
  modal.close();
  await refresh();
  if (accept) selectProject(result.id);
  else inbox();
}
const roles = ["Viewer", "Editor", "Admin"];
function invite() {
  popup(
    "Invite to " + p.name,
    `<p>${d.demo ? "Preview only. Drafts send no email and grant no access." : "An email invitation will expire in 72 hours. Acceptance gives access to all cards and member emails in this project."}</p>` +
      field("Email address", "email", "", "email") +
      choices("Project role", "role", roles) +
      "<small>Viewers read cards. Editors can change them. Admins also manage access.</small>",
    async (f) => {
      await post("invite", f);
      return invite;
    },
    d.demo ? "Save invitation draft" : "Send invitation",
  );
  for (const i of d.invites.filter((i) => i.project === id))
    modal.insertAdjacentHTML(
      "beforeend",
      `<p>${esc(i.email)} · ${i.role}</p>${btn("trash-2", d.demo ? "Remove draft" : "Cancel invitation", `removeDraft(${i.id})`)}`,
    );
  modal.insertAdjacentHTML(
    "beforeend",
    "<h4>Members</h4>" +
      p.people
        .map((u, i) =>
          btn("user", esc(u) + " · " + p.members[u], `member(${i})`, "", u),
        )
        .join(""),
  );
  icons();
}
async function removeDraft(n) {
  await post("cancel", { id: n });
  await refresh();
  invite();
}
function member(i) {
  const u = p.people[i];
  const grants = p.groups
    .filter((g) => g.users.includes(u))
    .map((g) => g.name + " (" + g.role + ")");
  const details = `<p>Team grants · ${esc(grants.join(", ") || "None")}</p>`;
  if (u === p.creator || u === d.user)
    return popup(u, details + "<p>Owner and self access are protected.</p>");
  popup(
    u,
    details +
      choices("Direct role", "role", [...roles, "Remove"], p.members[u]) +
      "<p>Highest role wins. Remove revokes all team and direct access to this project, including personal MCP keys.</p>",
    async (f) => {
      await post("member", { email: u, ...f });
      return invite;
    },
    "Update access",
  );
}
function settings() {
  popup(
    "Project settings",
    (p.owner ? btn("upload", "Import Trello board", "importBoard()") : "") +
      btn("pencil", "Rename project", "renameProject()") +
      btn("users", "Members and invitations", "invite()") +
      btn("history", "Recent activity", "historyLog()") +
      btn("download", "Export project JSON", "exportProject()") +
      "<h4>Project teams</h4>" +
      p.groups
        .map((g, i) =>
          btn(
            "users",
            esc(g.name) + " · " + g.users.length,
            `group(${i})`,
            "",
            g.name,
          ),
        )
        .join("") +
      btn("plus", "Add team", "createTeam()") +
      "<h4>Columns</h4>" +
      states
        .map((s, i) => btn("pencil", esc(s), `column(${i})`, "", s))
        .join("") +
      btn("plus", "Add column", "column()"),
  );
}
function exportProject() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(p, null, 2)], { type: "application/json" }),
  );
  a.download = "relay-project-" + id + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function historyLog() {
  popup(
    "Recent activity",
    p.history
      .map(
        (x) =>
          `<p>${esc(x.user)} · ${esc(x.action)} ${esc(x.detail)}<small>${new Date(x.at).toLocaleString()}</small></p>`,
      )
      .join(""),
  );
}
function group(i) {
  const g = p.groups[i];
  popup(
    g.name,
    choices("Minimum role for this team", "role", roles, g.role) +
      "<p>Members retain any higher direct or team role. Invite new people from Members first.</p>" +
      p.people
        .map(
          (u, j) =>
            `<label class="row"><input type="checkbox" name="user${j}" ${g.users.includes(u) ? "checked" : ""}>${esc(u)}</label>`,
        )
        .join(""),
    async (f) => {
      await post("group", {
        name: g.name,
        role: f.role,
        users: p.people.filter((_, j) => f["user" + j]),
      });
      return settings;
    },
  );
}
function renameProject() {
  popup("Rename project", field("Project name", "name", p.name), async (f) => {
    await post("rename", f);
  });
}
function column(index) {
  popup(
    index === undefined ? "Add column" : "Rename column",
    field("Column name", "name", states[index]),
    async (f) => {
      await post("column", { ...f, index });
    },
  );
}
function archiveList() {
  popup(
    "Archived cards",
    p.cards
      .filter((c) => c.archived)
      .map((c) => btn("archive", esc(c.title), `edit(${c.id})`, "", c.title))
      .join("") || "<p>No archived cards.</p>",
  );
}
function cardRef(n) {
  return { id: n, version: p.cards.find((c) => c.id === n).version };
}
function comment(n) {
  popup(
    "Add comment",
    '<label>Message<textarea name="text" required maxlength="4000"></textarea></label>',
    async (f) => {
      await post("comment", { ...f, card: cardRef(n) });
      return () => edit(n);
    },
    "Post comment",
  );
}
async function archiveCard(n) {
  await post("archive", {
    card: cardRef(n),
    archived: !p.cards.find((c) => c.id === n).archived,
  });
  modal.close();
  await refresh();
}
let socket,
  retryTimer,
  syncTimer,
  retryDelay = 1000,
  pendingRefresh = false;
function stopLive() {
  clearTimeout(retryTimer);
  clearTimeout(syncTimer);
  const old = socket;
  socket = null;
  old?.close();
}
function syncSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (d) refresh(true).catch(() => notify("Unable to sync. Retrying…"));
  }, 150);
}
function openLive() {
  if (!d?.live || socket) return;
  const url = new URL("/live", location.href);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = (socket = new WebSocket(url));
  ws.onopen = () => {
    retryDelay = 1000;
  };
  ws.onmessage = (e) => {
    if (e.data === "refresh") syncSoon();
  };
  ws.onclose = () => {
    if (ws !== socket) return;
    socket = null;
    if (d?.live) {
      retryTimer = setTimeout(openLive, retryDelay + Math.random() * 500);
      retryDelay = Math.min(30000, 2 * retryDelay);
      syncSoon();
    }
  };
}
modal.addEventListener("close", () => {
  if (pendingRefresh) {
    pendingRefresh = false;
    syncSoon();
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && d) syncSoon();
});
let lastSync = Date.now();
setInterval(() => {
  if (!d || document.hidden) return;
  if (socket?.readyState === WebSocket.OPEN && Date.now() - lastSync < 60000)
    return;
  lastSync = Date.now();
  syncSoon();
}, 8000);
async function consent() {
  const ticket = location.hash.slice(9);
  history.replaceState(null, "", location.pathname);
  const res = await fetch("/api/consent/" + encodeURIComponent(ticket));
  if (!res.ok)
    return notify(
      "Authorization request expired. Please reconnect your client.",
    );
  const info = await res.json();
  popup(
    "Authorize MCP access",
    `<p><b>${esc(info.name)}</b> wants to read one project for an hour. It can read active cards, specifications, member details and attachment names. It cannot change cards or download files.</p>
 <p>Signed in as ${esc(d.user)} · Return to ${esc(new URL(info.redirect).origin)}</p>
 <label>Project<select id="grantProject"><option value="">Choose a project</option>${d.projects.map((x) => `<option value="${x.id}">${esc(x.context)} / ${esc(x.name)} (#${x.id})</option>`).join("")}</select></label>
 <div class="row"><button id="deny">Deny</button><button class="primary" id="allow" disabled>Allow read access</button></div>`,
  );
  $("#grantProject").onchange = () => {
    $("#allow").disabled = !$("#grantProject").value;
  };
  const decide = async (allow) => {
    const result = await post("consent", {
      ticket,
      allow,
      project: Number($("#grantProject").value),
    });
    location.assign(result.location);
  };
  $("#allow").onclick = () => decide(true);
  $("#deny").onclick = () => decide(false);
}
async function revokeClient(index) {
  await post("revoke", { client: d.delegated[index].client });
  await refresh();
  connect();
}
refresh();

function importBoard() {
  popup(
    "Import Trello board",
    '<p>Choose a JSON export. Review the counts before creating a private project in this context.</p><input type="file" accept=".json,application/json" id="boardfile" required>',
    async () => {
      const file = $("#boardfile").files[0];
      if (file.size > 30000000)
        throw Error("Choose a file smaller than 30 MB.");
      const board = trelloBoard(JSON.parse(await file.text()));
      if (new Blob([JSON.stringify(board)]).size > 3000000)
        throw Error("Normalized board exceeds 3 MB.");
      return () =>
        popup(
          "Confirm import",
          field("New project name", "name", board.name) +
            "<p>" +
            board.columns.length +
            " lists and " +
            board.cards.length +
            " active cards with notes, UTC due dates and checklists. List names and checklist text are limited to 100 characters. Archived content, comments, labels, members and attachments are excluded. No invitations will be sent.</p>",
          async (f) => {
            if (
              d.projects.some(
                (x) => x.workspace === p.workspace && x.name === f.name,
              )
            )
              throw Error("Choose a unique project name.");
            const result = await post("import", { ...board, ...f });
            return () => selectProject(result.id);
          },
          "Create private project",
        );
    },
    "Review import",
  );
}
function hasSpec(c) {
  return Object.values(c.specification || {}).some(Boolean);
}
function cardDetails(c) {
  const spec = c.specification || {},
    viewer = p.role === "Viewer";
  return `<details class="spec" ${hasSpec(c) ? "open" : ""}>
 <summary>${icon("file-text")} Product specification</summary>
 <label>Requirements<textarea maxlength="20000" name="requirements" placeholder="What should this product do? Include constraints and edge cases.">${esc(spec.requirements || "")}</textarea></label>
 <label>Acceptance criteria<textarea maxlength="10000" name="acceptance" placeholder="How will we know it works?">${esc(spec.acceptance || "")}</textarea></label>
 <label>Reference link<input type="url" pattern="https://.*" maxlength="2048" placeholder="https://…" name="reference" value="${esc(spec.reference || "")}"></label>
 ${spec.reference ? `<a href="${esc(spec.reference)}" target="_blank" rel="noopener noreferrer">Open saved reference ↗</a>` : ""}
 </details>
 <div class="files"><div class="row">${icon("paperclip")} Attachments (${c.files?.length || 0})</div>
 ${(c.files || []).map((file) => `<div class="row file"><a class="clip" download href="/api/files/${id}/${c.id}/${file.id}">${esc(file.name)}</a><small>${Math.ceil(file.size / 1024)} KB</small>${viewer ? "" : `<label class="row end"><input type="checkbox" name="remove${file.id}">Remove</label>`}</div>`).join("")}
 ${viewer ? "" : `<label>Attach files<input type="file" id="uploads" multiple accept=".pdf,.docx,.xlsx,.pptx,.md,.txt,.csv,.png,.jpg,.jpeg,.webp"></label><small>PDF, Office, text or images · 5 MB per save. All project members can download these files.</small>`}
 </div>`;
}
async function readFiles() {
  const files = Array.from($("#uploads").files);
  if (
    files.some((f) => !f.size) ||
    files.reduce((sum, f) => sum + f.size, 0) > 5 * 1024 * 1024
  )
    throw Error("Choose nonempty files totaling up to 5 MB.");
  if (
    files.some(
      (f) => !/\.(pdf|docx|xlsx|pptx|txt|md|csv|png|jpe?g|webp)$/i.test(f.name),
    )
  )
    throw Error(
      "Choose PDF, DOCX, XLSX, PPTX, TXT, MD, CSV, PNG, JPEG or WebP files.",
    );
  return Promise.all(
    files.map(
      (file) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve({ name: file.name, data: reader.result.split(",")[1] });
          reader.onerror = () => reject(Error("Could not read " + file.name));
          reader.readAsDataURL(file);
        }),
    ),
  );
}
