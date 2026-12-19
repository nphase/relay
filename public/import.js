// Parse locally. Only the normalized board is submitted after confirmation.
function trelloBoard(source) {
  const clean = (value, max = 100) =>
    String(value ?? "")
      .trim()
      .replace(/[\x00-\x1f]/g, " ")
      .slice(0, max);
  if (!Array.isArray(source.lists) || !Array.isArray(source.cards))
    throw Error("Choose a Trello board JSON export.");
  const lists = source.lists
    .filter((l) => !l.closed)
    .sort((a, b) => a.pos - b.pos);
  if (!lists.length || lists.length > 20)
    throw Error("Import requires 1–20 open lists.");
  const columns = lists.map((l) => clean(l.name) || "Untitled");
  if (new Set(columns).size !== columns.length)
    throw Error("Rename duplicate lists before importing.");
  const cards = source.cards
    .filter((c) => !c.closed && lists.some((l) => l.id === c.idList))
    .sort((a, b) => a.pos - b.pos)
    .map((c) => {
      const items = (source.checklists || [])
        .filter((x) => x.idCard === c.id)
        .flatMap((x) => x.checkItems || [])
        .map((x) => ({
          text: clean(x.name) || "Item",
          done: x.state === "complete",
        }));
      if (
        items.length > 100 ||
        c.name?.length > 100 ||
        c.desc?.length > 10000 ||
        items.some((x) => !x.text)
      )
        throw Error(
          "A card exceeds the limit of 100 title characters, 10,000 notes characters or 100 checklist items.",
        );
      return {
        title: clean(c.name) || "Untitled",
        notes: c.desc || "",
        status: lists.findIndex((l) => l.id === c.idList),
        date: c.due ? new Date(c.due).toISOString().slice(0, 10) : "",
        items,
        team: "General",
        assignee: "",
      };
    });
  if (cards.length > 1000)
    throw Error("Import up to 1,000 active cards at a time.");
  return { name: clean(source.name) || "Imported project", columns, cards };
}
if (typeof module !== "undefined") module.exports = trelloBoard;
