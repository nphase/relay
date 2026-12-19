export function seed() {
  const teams = ["Product", "Design", "Engineering", "Marketing"];
  const people = [
    "Alex Morgan",
    "Maya Chen",
    "Noah Park",
    "Olivia Reed",
    "Leo Diaz",
  ];
  const rows = [
    ["Map onboarding flow", "Design", 1, 12, 0, 2],
    ["Audit mobile navigation", "Product", 0, 14, 0, 3],
    ["Define analytics events", "Engineering", 2, 16, 0, 0],
    ["Draft release notes", "Marketing", 3, 18, 0, 1],
    ["Launch page visuals", "Design", 1, 10, 1, 3, "hills"],
    ["Build sign-up API", "Engineering", 2, 11, 1, 4],
    ["Prepare beta survey", "Product", 0, 13, 1, 2],
    ["Review pricing copy", "Marketing", 3, 9, 2, 2],
    ["Dashboard components", "Design", 4, 10, 2, 3, "tiles"],
    ["Check OAuth scopes", "Engineering", 2, 12, 2, 1],
    ["Finalize launch brief", "Product", 0, 5, 3, 3],
    ["Set up staging environment", "Engineering", 2, 6, 3, 2],
    ["Brand guidelines", "Design", 1, 8, 3, 0],
  ];
  const projects = [
    "Product launch",
    "Website refresh",
    "Growth experiments",
    "Client portal",
  ].map((name, i) => ({
    id: i + 1,
    name,
    context: i === 3 ? "Studio clients" : "Northstar",
    teams,
    people,
    cards: (i
      ? [
          ["Plan " + name.toLowerCase(), "Product", 0, 15, 0, 2],
          ["Research audience", "Design", 1, 10, 1, 0],
        ]
      : rows
    ).map(([title, team, person, day, status, n, cover], j) => ({
      id: i * 100 + j + 1,
      title,
      team,
      person,
      status,
      cover,
      date: "2026-06-" + String(day).padStart(2, "0"),
      notes: "",
      items: [
        "Agree on scope",
        "Prepare first draft",
        "Review with team",
        "Share handoff",
      ]
        .slice(0, n)
        .map((text, k) => ({ text, done: status === 3 || k < status })),
    })),
  }));
  return { projects, next: 500, invites: [], keys: [] };
}
