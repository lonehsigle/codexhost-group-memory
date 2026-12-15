import { createGroups } from "./groups.mjs";
import { parseLearnings } from "./learning-import.mjs";
import { translate } from "./locale.mjs";
import { matchesTerms, searchTerms } from "./query.mjs";

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

const row = (...children) => element("div", "ml-row", ...children);
const hint = (text) => element("p", "ml-muted", text);
const heading = (text) => element("h3", "", text);
const kinds = ["rule", "decision", "correction", "error", "pattern", "state"];

function field(label, maxLength, value = "", multiline = false) {
  const input = element(multiline ? "textarea" : "input", "ml-field");
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  input.maxLength = maxLength;
  input.value = value;
  return input;
}

export function mount(root, api) {
  let chinese = api.locale.startsWith("zh");
  const text = (key) => translate(chinese, key);
  const shell = element("div", "ml-app");
  const status = element("div", "ml-status");
  status.setAttribute("role", "status");
  const navigation = element("nav", "ml-nav");
  const main = element("section", "ml-main");
  const view = element("div", "ml-view", navigation, main);
  shell.append(status, view);
  root.replaceChildren(shell);
  let busy = false;
  let selected = "global";
  let libraries = new Map();
  let connectionError = "";
  let current;
  let archived = false;
  let onList = false;
  let searchText = "";
  let filterKind = "";
  let filterText = "";
  let learningKind = "";
  let learningText = "";
  const library = () => libraries.get(selected);
  const isGroup = () => selected.startsWith("group:");
  const name = (entry) => (entry.scope === "global" ? text("global") : entry.title);

  async function invoke(method, params = {}) {
    api.signal.throwIfAborted();
    const response = await api.backend.invoke(method, params);
    api.signal.throwIfAborted();
    if (response.error) throw new Error(response.error);
    return response.value;
  }
  const groups = createGroups(api, invoke);

  async function run(operation) {
    if (busy || api.signal.aborted) return;
    busy = true;
    shell.setAttribute("aria-busy", "true");
    status.classList.remove("ml-error");
    status.textContent = text("loading");
    try {
      const message = await operation();
      status.textContent = message ? text(message) : "";
    } catch (error) {
      status.classList.add("ml-error");
      status.textContent = text(error.message);
    } finally {
      busy = false;
      shell.setAttribute("aria-busy", "false");
    }
  }

  function button(label, onClick, style = "") {
    const node = element("button", style, label);
    node.type = "button";
    node.onclick = () => run(onClick);
    return node;
  }
  const action = (key, callback, style) => button(text(key), callback, style);
  const back = () => action("back", showList);

  function choice(options, initial, label) {
    const select = element("select", "ml-field");
    select.setAttribute("aria-label", label);
    for (const [value, title] of options) {
      const option = element("option", "", title);
      option.value = value;
      select.append(option);
    }
    select.value = initial;
    return select;
  }

  async function refresh() {
    const saved = await invoke("scopes");
    const next = new Map([["global", { scope: "global", title: text("global") }]]);
    for (const entry of saved) next.set(entry.scope, entry);
    connectionError = "";
    try {
      for (const room of await groups.list()) next.set(room.scope, room);
    } catch (error) {
      connectionError = error.message === "cli" ? "cli" : "unavailable";
    }
    libraries = next;
    await open(libraries.has(selected) ? selected : "global");
  }

  async function open(scope, focusId) {
    const entry = libraries.get(scope);
    if (!entry) throw new Error("conflict");
    const data = await invoke("read", { scope, lastSeq: entry.lastSeq ?? 0 });
    if (scope !== selected || focusId) archived = false;
    if (scope !== selected || focusId) filterKind = filterText = "";
    if (scope !== selected) learningKind = learningText = "";
    current = data;
    selected = scope;
    drawNavigation();
    showList();
    if (focusId) {
      const target = Array.from(main.children).find((child) => child.id === focusId);
      target?.scrollIntoView?.({ block: "nearest" });
      target?.classList.add("ml-highlight");
    }
  }

  function drawNavigation() {
    const query = field(text("search"), 200, searchText);
    query.type = "search";
    query.oninput = () => {
      searchText = query.value;
    };
    const search = async () => {
      if (!query.value.trim()) return showList();
      const matches = await invoke("search", { query: query.value });
      onList = false;
      main.replaceChildren(row(back(), heading(text("search"))), hint(text("searchHint")));
      if (!matches.length) main.append(hint(text("emptySearch")));
      for (const entry of matches) {
        main.append(
          element(
            "article",
            "ml-item",
            hint(`${name(entry)} · ${text(entry.kind)}`),
            element("p", "", entry.text),
            row(
              copy(entry),
              action("open", () => open(entry.scope, entry.id)),
            ),
          ),
        );
      }
    };
    query.onkeydown = (event) => {
      if (!event.isComposing && event.key === "Enter") void run(search);
    };
    navigation.replaceChildren(
      element("div", "ml-search", query, action("find", search)),
      row(action("addScope", scopeForm), action("refresh", refresh)),
    );
    for (const group of [false, true]) {
      const entries = [...libraries.values()].filter(
        (entry) => entry.scope.startsWith("group:") === group,
      );
      const list = element("div", "ml-scopes");
      navigation.append(heading(text(group ? "group" : "private")), list);
      for (const entry of entries) {
        const type = entry.scope.split(":")[0];
        const prefix = type === "project" || type === "agent" ? `${text(type)} · ` : "";
        const node = button(prefix + name(entry), () => open(entry.scope));
        node.title = node.textContent;
        if (entry.scope === selected) node.setAttribute("aria-current", "page");
        list.append(node);
      }
      if (group && (!entries.length || connectionError))
        navigation.append(hint(text(connectionError || "noGroups")));
    }
  }

  function scopeForm() {
    const type = choice(
      ["project", "agent"].map((kind) => [kind, text(kind)]),
      "project",
      text("addScope"),
    );
    const title = field(text("name"), 120);
    title.onkeydown = (event) => {
      if (!event.isComposing && event.key === "Enter") void run(create);
    };
    const create = async () => {
      const value = title.value.trim();
      if (!value) throw new Error("invalid");
      const scope = `${type.value}:${value}`;
      if (!libraries.has(scope)) {
        await invoke("change", { scope, title: value, version: 0, action: "create" });
        libraries.set(scope, { scope, title: value });
      }
      await open(scope);
    };
    onList = false;
    main.replaceChildren(
      row(back(), heading(text("addScope"))),
      type,
      title,
      row(action("create", create, "ml-primary")),
    );
    title.focus();
  }

  async function change(patch, version = current.version) {
    await invoke("change", {
      scope: selected,
      title: name(library()),
      version,
      ...patch,
    });
    if (patch.action === "promote") {
      archived = false;
      filterKind = filterText = "";
    }
    await open(selected);
    return isGroup() ? "changed" : "saved";
  }

  function draftRecovery(contents, reload = () => open(selected)) {
    let stale = false;
    const node = element(
      "div", "ml-recovery",
      hint(text("draftHint")),
      row(
        action("copyDraft", async () => {
          await navigator.clipboard.writeText(contents());
          return "copied";
        }),
        action("discardDraft", reload),
      ),
    );
    node.hidden = true;
    const protect = async (operation) => {
      if (stale) throw new Error("draftConflict");
      try {
        return await operation();
      } catch (error) {
        if (error.message !== "conflict") throw error;
        stale = true;
        node.hidden = false;
        throw new Error("draftConflict");
      }
    };
    return { node, protect };
  }

  function editor(item) {
    const version = current.version;
    const kind = choice(
      kinds.map((key) => [key, text(key)]),
      item?.kind ?? "decision",
      text("kind"),
    );
    const input = field(text("text"), 500, item?.text, true);
    const counter = hint("");
    const count = () => {
      counter.textContent = `${input.value.length} / 500 · ${text("saveHint")}`;
    };
    input.oninput = count;
    input.onkeydown = (event) => {
      if (event.isComposing || busy) return;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void run(save);
      else if (event.key === "Escape") showList();
    };
    count();
    const recovery = draftRecovery(() => markdown({ kind: kind.value, text: input.value }));
    const save = () => recovery.protect(() => {
      const entry = { kind: kind.value, text: input.value };
      return change(
        item
          ? { action: "edit", id: item.id, ...entry }
          : {
              action: "add",
              entries: [{ ...entry, seq: library().lastSeq ?? 0 }],
            },
        version,
      );
    });
    onList = false;
    main.replaceChildren(
      heading(`${name(library())} · ${text(item ? "edit" : "add")}`),
      kind,
      input,
      counter,
      recovery.node,
      row(action("save", save, "ml-primary"), action("cancel", showList)),
    );
    input.focus();
  }

  const markdown = (item) => `- [${text(item.kind)}] ${item.text}`;
  function copy(item) {
    return action("copy", async () => {
      await navigator.clipboard.writeText(markdown(item));
      return "copied";
    });
  }

  function renderItem(item) {
    const update = (key) => () => change({ action: key, id: item.id });
    const meta = [text(item.kind)];
    if (item.pinned) meta.push(text("pinned"));
    if (item.source) meta.push(item.source);
    if (item.seq && (item.source || isGroup())) meta.push(`#${item.seq}`);
    if (!item.active && !item.archived) meta.push(text("inactive"));
    const controls = row();
    if (item.hasLearnings) controls.append(action("evidence", () => inbox(false, item.id)));
    if (!archived) {
      for (const key of ["helpful", "harmful"])
        controls.append(button(`${text(key)} ${item[key]}`, update(key)));
      controls.append(
        action(item.pinned ? "unpin" : "pinned", update("pinned")),
        action("edit", () => editor(item)),
      );
    }
    controls.append(copy(item), action(archived ? "unarchive" : "archived", update("archived")));
    if (archived)
      controls.append(
        action("delete", () => {
          onList = false;
          main.replaceChildren(
            heading(text("confirmDelete")),
            element("p", "", item.text),
            row(action("cancel", showList), action("delete", update("delete"), "ml-danger")),
          );
        }),
      );
    const article = element(
      "article",
      "ml-item",
      hint(meta.join(" · ")),
      element("p", "", item.text),
      controls,
    );
    article.id = item.id;
    article.dataset.kind = item.kind;
    article.dataset.text = item.text;
    return article;
  }

  function showList() {
    const room = library();
    const title = element("h2", "", name(room));
    const tools = row(action("add", () => editor(), "ml-primary"));
    if (!isGroup() || room.roomId) tools.append(action("review", review));
    tools.append(action("inbox", inbox));
    if (room.roomId) tools.append(action("publish", () => preview(false)));
    tools.append(action("history", history));
    main.replaceChildren(
      row(title, hint(`v${current.version}`)),
      tools,
      hint(text(room.roomId ? "notes" : isGroup() ? "offline" : "manual")),
    );
    const tabs = row();
    for (const flag of [false, true]) {
      const count = current.items.filter((item) => item.archived === flag).length;
      const tab = button(`${text(flag ? "archive" : "live")} ${count}`, () => {
        archived = flag;
        showList();
      });
      tab.setAttribute("aria-pressed", String(archived === flag));
      tabs.append(tab);
    }
    main.append(tabs);
    const visible = current.items.filter((item) => item.archived === archived);
    if (!visible.length)
      main.append(
        hint(archived ? text("archive") + " · 0" : text(isGroup() ? "emptyGroup" : "empty")),
      );
    const articles = visible.map(renderItem);
    if (visible.length || filterKind || filterText) main.append(filters(articles));
    main.append(...articles);
    if (visible.length)
      tools.append(
        action("copyAll", async () => {
          const shown = visible.filter((_, index) => !articles[index].hidden);
          if (!shown.length) return "noMatch";
          await navigator.clipboard.writeText(shown.map(markdown).join("\n"));
          return "copied";
        }),
      );
    if (room.roomId) main.append(row(action("remove", () => preview(true), "ml-quiet")));
    onList = true;
  }

  function filters(articles, learning = false) {
    const availableKinds = learning ? [...kinds, "suggestion"] : kinds;
    const kind = choice(
      [["", text("allKinds")], ...availableKinds.map((key) => [key, text(key)])],
      learning ? learningKind : filterKind,
      text("kind"),
    );
    const query = field(text(learning ? "learningFilter" : "filter"), 200, learning ? learningText : filterText);
    query.type = "search";
    const summary = hint("");
    summary.setAttribute("aria-live", "polite");
    const apply = () => {
      if (learning) {
        learningKind = kind.value;
        learningText = query.value;
      } else {
        filterKind = kind.value;
        filterText = query.value;
      }
      const terms = searchTerms(query.value);
      for (const article of articles)
        article.hidden =
          Boolean(kind.value && article.dataset.kind !== kind.value) ||
          !matchesTerms([article.dataset.text], terms);
      const shown = articles.filter((article) => !article.hidden).length;
      summary.textContent =
        shown === articles.length
          ? ""
          : `${text(shown ? "showing" : learning ? "noLearningMatch" : "noMatch")}${shown ? ` ${shown} / ${articles.length}` : ""}`;
    };
    kind.onchange = apply;
    query.oninput = apply;
    apply();
    return element("div", "ml-filter", kind, query, summary);
  }

  const inboxBack = () => action("back", inbox);
  const sourceLabel = (entry) => entry.seq ? `${entry.source} #${entry.seq}` : entry.source;

  async function inbox(done = false, memoryId) {
    const topics = await invoke("learnings", { scope: selected });
    onList = false;
    if (memoryId) {
      const linked = topics.find((group) => group.events.some((event) => event.memoryId === memoryId));
      if (!linked) throw new Error("conflict");
      return learningDetail(linked);
    }
    const tools = row(action("record", learningForm, "ml-primary"), action("paste", pasteForm));
    if (!isGroup() || library().roomId) tools.append(action("fromChat", () => review(true)));
    const tabs = row();
    main.replaceChildren(
      row(back(), heading(`${name(library())} · ${text("inbox")}`)),
      hint(text("inboxHint")),
      tools,
      tabs,
    );
    for (const flag of [false, true]) {
      const matches = topics.filter((group) => (group.events[0].status !== "pending") === flag);
      const label = `${text(flag ? "reviewed" : "pending")} ${matches.length}`;
      const tab = button(label, () => inbox(flag));
      tab.setAttribute("aria-pressed", String(flag === done));
      tabs.append(tab);
      if (flag !== done) continue;
      if (!matches.length) main.append(hint(text(done ? "noReviewed" : "noPending")));
      const pendingCount = (group) => group.events.filter((event) => event.status === "pending").length;
      matches.sort((left, right) =>
        pendingCount(right) - pendingCount(left) || right.events[0].id - left.events[0].id);
      const articles = [];
      for (const group of matches) {
        const latest = group.events[0];
        const article = element(
          "article", "ml-item",
          hint([text(group.kind), group.pattern, `${text("sources")} ${group.events.length}`,
            `${text("pending")} ${pendingCount(group)}`,
            text(latest.status)].filter(Boolean).join(" · ")),
          element("p", "", latest.text),
          row(action(done ? "evidence" : "decide", () => learningDetail(group)), hint(sourceLabel(latest))),
        );
        article.dataset.kind = group.kind;
        article.dataset.text = [group.pattern, ...group.events.flatMap((event) =>
          [event.text, sourceLabel(event), event.note ?? ""])].join(" ");
        articles.push(article);
      }
      if (articles.length || learningKind || learningText) main.append(filters(articles, true));
      main.append(...articles);
    }
  }

  async function record(entries) {
    const { added } = await invoke("record", { scope: selected, entries });
    await inbox();
    return added ? "recorded" : "alreadyRecorded";
  }

  function learningForm() {
    const kind = choice(
      ["correction", "error", "suggestion", "pattern"].map((key) => [key, text(key)]),
      "correction",
      text("kind"),
    );
    const source = field(text("source"), 256);
    const pattern = field(text("patternKey"), 100);
    const summary = field(text("summary"), 500, "", true);
    const save = () => record([
      { kind: kind.value, source: source.value, pattern: pattern.value, text: summary.value },
    ]);
    main.replaceChildren(
      row(inboxBack(), heading(`${name(library())} · ${text("record")}`)),
      hint(text("sourceHint")), kind, source, pattern, summary,
      row(action("enqueue", save, "ml-primary")),
    );
    source.focus();
  }

  function pasteForm() {
    const input = field(text("paste"), 65537, "", true);
    main.replaceChildren(
      row(inboxBack(), heading(`${name(library())} · ${text("paste")}`)),
      hint(text("pasteHint")), input,
      row(action("parse", () => candidates(parseLearnings(input.value), true), "ml-primary")),
    );
    input.focus();
  }

  function learningDetail({ kind, pattern, events }) {
    const version = current.version;
    const latest = events[0];
    const pending = events.filter((event) => event.status === "pending");
    const memoryId = events.find((event) => event.memoryId)?.memoryId;
    const memory = current.items.find((item) => item.id === memoryId && !item.archived);
    const date = (time) => new Date(time).toLocaleString(chinese ? "zh-CN" : "en");
    main.replaceChildren(
      row(action("back", () => inbox(!pending.length)), heading(`${name(library())} · ${text(kind)}`)),
      hint([pattern, `${text("sources")} ${events.length}`, `${text("pending")} ${pending.length}`]
        .filter(Boolean).join(" · ")),
    );
    for (const entry of events) {
      const article = element(
        "article", "ml-item",
        hint(`${sourceLabel(entry)} · ${date(entry.created)} · ${text(entry.status)}`),
        element("p", "", entry.text),
      );
      if (entry.reviewed)
        article.append(hint([date(entry.reviewed), entry.version && `v${entry.version}`, entry.note]
          .filter(Boolean).join(" · ")));
      main.append(article);
    }
    if (memory) main.append(row(action("open", () => open(selected, memory.id)), memory.text));
    if (!pending.length) return;
    const type = choice(
      kinds.map((key) => [key, text(key)]),
      memory?.kind ?? (kind === "suggestion" ? "pattern" : kind),
      text("kind"),
    );
    const conclusion = field(text("conclusion"), 500, memory?.text, true);
    const note = field(text("note"), 300);
    const recovery = draftRecovery(
      () => [markdown({ kind: type.value, text: conclusion.value }), note.value].filter(Boolean).join("\n\n"),
      async () => {
        await open(selected);
        await inbox();
      },
    );
    const promote = () => recovery.protect(() => change({
      action: "promote", id: latest.id, kind: type.value, text: conclusion.value,
      note: note.value, replace: memory?.id,
    }, version));
    const ignore = () => recovery.protect(async () => {
      await invoke("ignore", { scope: selected, id: latest.id, note: note.value });
      await inbox();
      return "ignored";
    });
    main.append(
      heading(text("decide")), hint(text("decisionHint")), type, conclusion, note,
      recovery.node,
      row(action(memory ? "revise" : "promote", promote, "ml-primary"), action("ignore", ignore)),
    );
  }

  function review(occurrences = false) {
    const room = library();
    const thread = field(text("thread"), 256);
    onList = false;
    main.replaceChildren(
      row(occurrences ? inboxBack() : back(), heading(`${name(room)} · ${text(occurrences ? "fromChat" : "review")}`)),
      hint(text(isGroup() ? "localReview" : "threadHint")),
    );
    if (occurrences) main.append(hint(text("occurrencesHint")));
    if (!isGroup()) main.append(thread);
    main.append(
      row(
        action(
          "extract",
          async () => {
            if (!isGroup() && !thread.value.trim()) throw new Error("thread");
            const entries = isGroup()
              ? await groups.review(room, occurrences)
              : await invoke("review", { scope: selected, thread: thread.value.trim(), occurrences });
            if (!entries.length) return "none";
            candidates(entries, occurrences);
          },
          "ml-primary",
        ),
      ),
    );
    if (!occurrences && room.members?.length) {
      const people = room.members.map((member) => [
        member.memberId,
        `${member.displayName} (@${member.handle})`,
      ]);
      const member = choice(people, people[0][0], text("reflect"));
      main.append(
        heading(text("reflect")),
        hint(text("cost")),
        member,
        row(
          action("send", async () => {
            await groups.reflect(room, member.value, chinese);
            return "sent";
          }),
        ),
      );
    }
  }

  function candidates(entries, queue = false) {
    onList = false;
    main.replaceChildren(row(queue ? inboxBack() : back(), heading(text(queue ? "enqueue" : "candidates"))));
    if (queue) main.append(hint(text("inboxHint")));
    const chosen = new Set();
    const boxes = [];
    const saveKey = queue ? "enqueue" : "accept";
    const save = action(
      saveKey,
      () => queue ? record([...chosen]) : change({ action: "add", entries: [...chosen] }),
      "ml-primary",
    );
    const all = element("input", "");
    all.type = "checkbox";
    const sync = () => {
      save.disabled = !chosen.size;
      save.textContent = `${text(saveKey)}${chosen.size ? ` (${chosen.size})` : ""}`;
      all.checked = chosen.size === entries.length;
      all.indeterminate = chosen.size > 0 && !all.checked;
    };
    all.onchange = () => {
      for (const [index, box] of boxes.entries()) {
        box.checked = all.checked;
        if (all.checked) chosen.add(entries[index]);
        else chosen.delete(entries[index]);
      }
      sync();
    };
    main.append(
      element("label", "ml-candidate ml-all", all, element("span", "", text("selectAll"))),
    );
    for (const entry of entries) {
      const check = element("input", "");
      check.type = "checkbox";
      boxes.push(check);
      check.onchange = () => {
        if (check.checked) chosen.add(entry);
        else chosen.delete(entry);
        sync();
      };
      main.append(
        element(
          "label",
          "ml-candidate",
          check,
          element("span", "", [text(entry.kind), queue ? sourceLabel(entry) : `#${entry.seq}`,
            entry.pattern, entry.text].filter(Boolean).join(" · ")),
        ),
      );
    }
    main.append(row(save, action("cancel", queue ? inbox : showList)));
    sync();
  }

  async function history() {
    const versions = await invoke("history", { scope: selected });
    onList = false;
    main.replaceChildren(
      row(back(), heading(`${name(library())} · ${text("history")}`)),
      hint(text("restoreHint")),
    );
    if (!versions.length) main.append(hint(text("initial")));
    for (const entry of versions) {
      const date = new Date(entry.updated).toLocaleString(chinese ? "zh-CN" : "en");
      const label = `v${entry.version} · ${date} · ${text(entry.action === "restore" ? "restoreVersion" : entry.action)} · ${entry.count}`;
      main.append(
        button(
          label,
          async () => {
            const items = await invoke("history", { scope: selected, version: entry.version });
            main.replaceChildren(
              row(action("back", history), heading(label)),
              hint(text("restoreHint")),
            );
            if (entry.version < current.version)
              main.append(
                row(
                  action(
                    "restore",
                    () => change({ action: "restore", restore: entry.version }),
                    "ml-primary",
                  ),
                ),
              );
            for (const item of items)
              main.append(element("p", "ml-item", `${text(item.kind)} · ${item.text}`));
          },
          "ml-version",
        ),
      );
    }
  }

  async function preview(remove) {
    const plan = await groups.preview(library(), current.version, chinese, remove);
    onList = false;
    main.replaceChildren(
      row(back(), heading(`${name(library())} · ${text("publish")}`)),
      hint(text("notes")),
      hint(`${plan.shown} / ${plan.total} · ${plan.bytes} / ${plan.limit} B`),
    );
    if (!remove && plan.shown < plan.total) main.append(hint(text("truncated")));
    main.append(element("pre", "ml-preview", plan.next || text("clear")));
    if (!plan.changed) return "unchanged";
    main.append(
      row(
        action(
          remove || !plan.shown ? "removeConfirm" : "apply",
          async () => {
            await plan.publish();
            showList();
            return "published";
          },
          "ml-primary",
        ),
        action("cancel", showList),
      ),
    );
  }

  const stop = api.onLocaleChange((locale) => {
    chinese = locale.startsWith("zh");
    if (current && !busy) {
      drawNavigation();
      if (onList) showList();
    }
  });
  navigation.append(action("refresh", refresh));
  void run(refresh);
  return () => {
    stop();
    root.replaceChildren();
  };
}
