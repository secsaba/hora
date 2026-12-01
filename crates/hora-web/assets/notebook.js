// The notebook (ADR 0019): notes and saved charts in this browser's IndexedDB, one for both languages, never sent to hora.

/** A same-site chart link (`/en/chart?…`, `/hu/chart?…` or the stored `chart?…`) as it is stored, without its language; null for anything else. */
export function chartLink(text, origin) {
  let url;
  try {
    url = new URL(text.trim(), `${origin}/en/`);
  } catch {
    return null;
  }
  return url.origin === origin && /^\/(en|hu)\/chart$/.test(url.pathname) && url.search.length > 1
    ? `chart${url.search}`
    : null;
}

/** The stored notebook's charts that are not in `base`, the notebook as last read or written; a link counts once per chart. */
export function added(base, stored) {
  const known = base.charts.map((chart) => chart.link);
  return stored.charts.filter((chart) => {
    const at = known.indexOf(chart.link);
    if (at >= 0) known.splice(at, 1);
    return at < 0;
  });
}

// A stored chart link's birth date and time as the link has them (untrusted, so only ever shown as text).
function birth(link) {
  const query = new URLSearchParams(link.slice(link.indexOf("?") + 1));
  return { date: query.get("date") ?? "", time: query.get("time") ?? "" };
}

/** A stored chart link's birth date, in the language's words, and time; a date not in `YYYY-MM-DD` as the link has it. */
export function born(link, lang) {
  const { date, time } = birth(link);
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) ?? [];
  const day = new Date(0);
  // setUTCFullYear, not Date.UTC, which reads years below 100 as 19xx; the calendar is the link's, the numbers shown as they are.
  if (y) day.setUTCFullYear(+y, m - 1, +d);
  const valid = y && day.getUTCMonth() === m - 1 && day.getUTCDate() === +d;
  const shown = valid ? day.toLocaleDateString(lang, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }) : date;
  return [shown, time].filter(Boolean).join(", ");
}

// Accents folded, so "kovacs" finds "Kovács".
const folded = (text, lang) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(lang);

/** Whether a search finds the chart: its query is part of the label, the note, or the birth date as shown or as `YYYY-MM-DD hh:mm`. */
export function found(chart, query, lang) {
  const { date, time } = birth(chart.link);
  // Joined by a line break, so no query spans two fields.
  return folded([chart.label, chart.note, `${date} ${time}`, born(chart.link, lang)].join("\n"), lang).includes(folded(query.trim(), lang));
}

/** The chart in `to` that is `chart` of `from`, read anew: the same copy of its link, since a link may be saved twice; null if gone. */
export function counterpart(chart, from, to) {
  const copy = from.filter((other) => other.link === chart.link).indexOf(chart);
  return to.filter((other) => other.link === chart.link)[copy] ?? null;
}

const importLimit = 16 * 1024 * 1024;

/** The notebook as the `hora-notebook.json` file export downloads, which import takes back. */
export function exportFile(book, origin) {
  // Unindented, so a notebook imported up to the limit exports within it; a link import refuses would refuse the file.
  const charts = book.charts.filter((chart) => chartLink(chart.link, origin));
  return new Blob([JSON.stringify({ version: 1, notes: book.notes, charts })], { type: "application/json" });
}

/** A notebook rebuilt from an exported file, which is untrusted; rejects with the reason the page shows. */
export async function imported(file, origin) {
  if (file.size > importLimit) throw new Error("too-big");
  let book;
  try {
    book = JSON.parse(await file.text());
  } catch {
    throw new Error("invalid");
  }
  if (typeof book !== "object" || book === null || Array.isArray(book)) throw new Error("invalid");
  // Only a numbered version is a hora notebook; any other JSON (a package.json, say) is not one.
  if (typeof book.version !== "number") throw new Error("invalid");
  if (book.version !== 1) throw new Error("version");
  const text = (value) => typeof value === "string";
  if (!text(book.notes) || !Array.isArray(book.charts)) throw new Error("invalid");
  // Built afresh from the checked fields only, so nothing else in the file is stored.
  const charts = book.charts.map((chart) => {
    if (!text(chart?.link) || !text(chart.label) || !text(chart.note)) throw new Error("invalid");
    const link = chartLink(chart.link, origin);
    if (!link) throw new Error("link");
    return { link, label: chart.label, note: chart.note };
  });
  return { notes: book.notes, charts };
}

// Imported by the tests under node, where there is no page.
const page = globalThis.document?.getElementById("notebook");
if (page) open(page);

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function database() {
  const request = indexedDB.open("hora", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("notebook");
  return new Promise((resolve, reject) => {
    let blocked = false;
    // A tab still holding an older version open blocks the upgrade; fail rather than wait unseen.
    request.onblocked = () => {
      blocked = true;
      reject(new Error("the notebook's database is blocked by another tab"));
    };
    // Opened after all once that tab let go: nobody holds this connection, and left open it would block the next upgrade.
    request.onsuccess = () => (blocked ? request.result.close() : resolve(request.result));
    request.onerror = () => reject(request.error);
  });
}

async function read(db) {
  const book = await done(db.transaction("notebook").objectStore("notebook").get("notebook"));
  return book ?? { notes: "", charts: [] };
}

// The whole notebook in one record, so a later write never leaves half of an earlier one; read and written in one
// transaction, so no other tab's write falls between.
function update(db, change) {
  const transaction = db.transaction("notebook", "readwrite");
  const store = transaction.objectStore("notebook");
  const request = store.get("notebook");
  request.onsuccess = () => store.put(change(request.result ?? { notes: "", charts: [] }), "notebook");
  return committed(transaction);
}

function committed(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

/** Adds a chart to the stored notebook. */
export async function keep(link, label) {
  const stored = chartLink(link, location.origin);
  if (!stored) throw new Error(`not a chart link: ${link}`);
  const db = await database();
  try {
    await update(db, (book) => {
      book.charts.push({ link: stored, label, note: "" });
      return book;
    });
  } finally {
    // An open connection would block a later version's upgrade in another tab.
    db.close();
  }
}

async function open(page) {
  document.getElementById("needs-js").remove();
  const failed = document.getElementById("notebook-failed");
  const notes = document.getElementById("notes");
  const list = document.getElementById("charts");
  const row = document.getElementById("chart").content.firstElementChild;
  const paste = document.getElementById("paste");
  const link = document.getElementById("link");
  const refused = document.getElementById("link-refused");
  navigator.storage?.persist?.();
  let db, book;
  try {
    db = await database();
    book = await read(db);
  } catch {
    failed.hidden = false;
    // Never wired without the database; shown live, they would do nothing.
    for (const id of ["export", "import", "search", "sort"]) document.getElementById(id).disabled = true;
    return;
  } finally {
    // Shown only now: text typed before the stored notebook is read would be overwritten unsaved.
    page.hidden = false;
  }
  // A newer version opened in another tab waits for this connection; closed, its writes fail visibly.
  db.onversionchange = () => {
    db.close();
    failed.hidden = false;
  };
  let edits = 0;
  // The notebook as this page last read or wrote it.
  let base = structuredClone(book);
  function save() {
    edits++;
    // A closed connection throws at once; as a rejection it still shows the failure.
    Promise.resolve()
      .then(() => update(db, merge))
      .then(() => (failed.hidden = true), () => (failed.hidden = false));
  }

  const lang = document.documentElement.lang;
  const search = document.getElementById("search");
  const sort = document.getElementById("sort");
  const total = document.getElementById("total");
  const count = document.getElementById("count");
  const adder = document.getElementById("add");
  const notesFirst = document.getElementById("notes-first");
  const unlabelled = row.querySelector("a").textContent;
  const title = (chart) => chart.label.trim() || unlabelled;
  const firstLine = (text) => text.trim().split("\n", 1)[0];
  const collator = new Intl.Collator(lang, { numeric: true });
  const orders = {
    name: (a, b) => collator.compare(title(a), title(b)),
    date: (a, b) => collator.compare(sortable(a), sortable(b)),
  };
  const sortable = (chart) => Object.values(birth(chart.link)).join(" ");
  const plural = new Intl.PluralRules(lang);

  // #count holds the count messages, with {count} and {shown}; the language's plural rules pick one.
  function writeCount(element, of, shown) {
    const name = shown === undefined ? "data-" : "data-shown-";
    const text = count.getAttribute(name + plural.select(of)) ?? count.getAttribute(`${name}other`);
    element.textContent = text.replace("{count}", of).replace("{shown}", shown);
  }

  function recount() {
    writeCount(total.firstElementChild, book.charts.length);
    total.hidden = false;
    // Not the rows shown: the row being edited shows whether the search finds it or not.
    const matching = book.charts.filter((chart) => found(chart, search.value, lang)).length;
    if (search.value.trim()) writeCount(count, book.charts.length, matching);
    else writeCount(count, book.charts.length);
  }

  // A chart another tab added (the chart page's Save, say) is kept, though a reload skipped it; otherwise this page wins.
  function merge(stored) {
    for (const chart of added(base, stored)) {
      book.charts.push(chart);
      show(chart);
      // Not draw(): a redrawn list would take the caret from the field being typed in.
      if (found(chart, search.value, lang)) list[sort.value === "newest" ? "prepend" : "append"](rows.get(chart).item);
    }
    recount();
    base = structuredClone(book);
    return book;
  }

  let ids = 0;
  // Each shown chart's row, built once, so a search or sort only moves it; the one chart being edited, if any.
  let rows = new Map();
  let editing = null;
  const warning = document.getElementById("import-warning");

  // Text goes in as text and values only, never as HTML: a note or label is untrusted.
  function show(chart) {
    const item = row.cloneNode(true);
    const a = item.querySelector("a");
    const label = item.querySelector(".label");
    const note = item.querySelector(".note");
    const button = item.querySelector(".edit");
    const [editText, doneText] = button.children;
    const excerpt = item.querySelector(".excerpt");
    const editor = item.querySelector(".editor");
    const remove = item.querySelector(".delete");
    // Every row's buttons and fields read alike; the link's text says which chart they belong to.
    a.id = `chart-${++ids}`;
    editor.id = `chart-${ids}-editor`;
    button.setAttribute("aria-controls", editor.id);
    for (const field of [button, label, note, remove]) field.setAttribute("aria-describedby", a.id);
    const stored = chartLink(chart.link, location.origin);
    if (stored) a.href = `/${lang}/${stored}`;
    item.querySelector(".born").textContent = born(chart.link, lang);
    label.value = chart.label;
    note.value = chart.note;
    const name = () => (a.textContent = title(chart));
    const summarize = () => (excerpt.textContent = firstLine(chart.note));
    name();
    summarize();
    function toggle(open) {
      editor.hidden = !open;
      excerpt.hidden = open;
      editText.hidden = open;
      doneText.hidden = !open;
      button.setAttribute("aria-expanded", open);
    }
    rows.set(chart, { item, toggle, label });
    label.addEventListener("input", () => {
      chart.label = label.value;
      name();
      save();
    });
    note.addEventListener("input", () => {
      chart.note = note.value;
      summarize();
      save();
    });
    button.addEventListener("click", () => {
      // Sorted again only as a row closes, so a row never moves while its label is typed.
      if (editing !== chart) {
        edit(chart);
        draw();
        label.focus();
        return;
      }
      edit(null);
      draw();
      (button.isConnected ? button : search).focus();
    });
    remove.addEventListener("click", () => {
      // splice(-1) would delete the last chart, not this one.
      const at = book.charts.indexOf(chart);
      if (at >= 0) book.charts.splice(at, 1);
      rows.delete(chart);
      if (editing === chart) editing = null;
      item.remove();
      recount();
      // Its count of charts to lose is stale now.
      warning.hidden = true;
      // The row and its buttons are gone; left there, focus falls to the top of the page.
      search.focus();
      save();
    });
    return item;
  }

  // Opens one chart's row for editing, closing any other; null closes them all.
  function edit(chart) {
    rows.get(editing)?.toggle(false);
    editing = chart;
    if (!chart) return;
    rows.get(chart).toggle(true);
  }

  // The chart being edited stays shown, whatever the search: added by link, it matches nothing yet.
  function draw() {
    const shown = book.charts.filter((chart) => chart === editing || found(chart, search.value, lang));
    if (sort.value === "newest") shown.reverse();
    else shown.sort(orders[sort.value]);
    list.replaceChildren(...shown.map((chart) => rows.get(chart).item));
    recount();
  }

  // Its charts are new objects, `reopen` the one left open; the import warning's count of charts to lose is stale now.
  function fill(reopen = null) {
    notes.value = book.notes;
    notesFirst.textContent = firstLine(book.notes);
    rows = new Map();
    editing = null;
    book.charts.forEach(show);
    edit(reopen);
    draw();
    warning.hidden = true;
  }
  fill();

  notes.addEventListener("input", () => {
    book.notes = notes.value;
    notesFirst.textContent = firstLine(book.notes);
    save();
  });
  search.addEventListener("input", draw);
  sort.addEventListener("change", draw);

  paste.addEventListener("submit", (event) => {
    event.preventDefault();
    const stored = chartLink(link.value, location.origin);
    refused.hidden = Boolean(stored);
    if (!stored) {
      link.setAttribute("aria-invalid", "true");
      // Described by the refusal only while it shows, or a screen reader reads it on every visit.
      link.setAttribute("aria-describedby", refused.id);
      link.focus();
      return;
    }
    link.removeAttribute("aria-invalid");
    link.removeAttribute("aria-describedby");
    link.value = "";
    const chart = { link: stored, label: "", note: "" };
    book.charts.push(chart);
    warning.hidden = true;
    show(chart);
    adder.open = false;
    edit(chart);
    draw();
    // Focused after draw(), which would take focus from it.
    rows.get(chart).label.focus();
    save();
  });

  const exported = document.getElementById("exported");
  const results = document.getElementById("import-result").children;
  const importer = document.getElementById("import-file");
  // The field is hidden behind its button, which takes the focus and the refusal's description.
  const chooser = document.getElementById("import");
  chooser.addEventListener("click", () => importer.click());
  let incoming;

  // Never exported or not for 30 days shows as stale.
  const staleAfter = 30 * 24 * 60 * 60 * 1000;

  // Kept under its own key, so it is never exported, merged or compared with the notebook.
  function showExported(time) {
    if (!time) return;
    const when = new Date(time);
    const at = exported.querySelector("time");
    const lang = document.documentElement.lang;
    at.dateTime = when.toISOString();
    at.title = when.toLocaleString(lang, { dateStyle: "long", timeStyle: "short" });
    // In days, which is what staleness is counted in; "today" for less than one.
    const days = Math.floor((Date.now() - time) / (24 * 60 * 60 * 1000));
    at.textContent = new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-days, "day");
    exported.hidden = false;
    exported.classList.toggle("stale", Date.now() - time > staleAfter);
    document.getElementById("never-exported").hidden = true;
  }

  function exportNow() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(exportFile(book, location.origin));
    a.download = "hora-notebook.json";
    a.click();
    // Revoked at once, some browsers would cancel the download.
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    // shortcut: a page cannot see a cancelled save dialog, so this is when export was asked for; no upgrade path exists.
    const now = Date.now();
    showExported(now);
    Promise.resolve()
      .then(() => {
        const transaction = db.transaction("notebook", "readwrite");
        transaction.objectStore("notebook").put(now, "exported");
        return committed(transaction);
      })
      // Only the time is lost, not the notebook: notebook-failed would wrongly stop reload().
      .catch(() => {});
  }
  document.getElementById("export").addEventListener("click", exportNow);

  importer.addEventListener("change", async () => {
    const file = importer.files[0];
    // Cleared, so choosing the same file again (after a fix, say) is a change too.
    importer.value = "";
    for (const result of results) result.hidden = true;
    chooser.removeAttribute("aria-describedby");
    warning.hidden = true;
    if (!file) return;
    try {
      incoming = await imported(file, location.origin);
    } catch (error) {
      refuse(document.getElementById(`import-${error.message}`) ?? document.getElementById("import-invalid"));
      return;
    }
    // What the import replaces is the stored notebook too: another tab may have saved charts this page has not read.
    let stored;
    try {
      stored = await read(db);
    } catch {
      failed.hidden = false;
      return;
    }
    const lost = book.charts.length + added(base, stored).length;
    if (!lost && !book.notes && !stored.notes) return replace();
    document.getElementById("import-lost").textContent = lost;
    warning.hidden = false;
    document.getElementById("import-export").focus();
  });

  // Described by the refusal only while it shows, as the pasted link is.
  function refuse(reason) {
    reason.hidden = false;
    chooser.setAttribute("aria-describedby", reason.id);
  }

  // A plain replace, not save(): its merge would bring back every stored chart the file does not hold.
  async function replace() {
    const next = incoming;
    warning.hidden = true;
    edits++;
    // An edit made during the write would be merged into the import, and the old notebook stored with it.
    page.inert = true;
    try {
      await Promise.resolve().then(() => update(db, () => next));
    } catch (error) {
      if (error?.name === "QuotaExceededError") refuse(document.getElementById("import-quota"));
      else failed.hidden = false;
      return;
    } finally {
      page.inert = false;
      // The warning's buttons are hidden now; left there, focus falls to the top of the page.
      chooser.focus();
    }
    book = next;
    base = structuredClone(next);
    fill();
    failed.hidden = true;
    document.getElementById("imported").hidden = false;
  }
  document.getElementById("import-export").addEventListener("click", () => {
    exportNow();
    document.getElementById("import-replace").focus();
  });
  document.getElementById("import-replace").addEventListener("click", replace);
  document.getElementById("import-cancel").addEventListener("click", () => {
    warning.hidden = true;
    chooser.focus();
  });

  // Another tab (the other language, say) may have changed the notebook meanwhile; redrawing an unchanged one would lose the caret.
  async function reload() {
    // After a failed write the shown notebook is the only copy of the latest edits.
    if (document.visibilityState !== "visible" || !failed.hidden) return;
    const before = edits;
    try {
      const latest = await read(db);
      // An edit made while reading is newer than what the read returned.
      if (edits !== before || JSON.stringify(latest) === JSON.stringify(book)) return;
      // Redrawn, the row being edited stays open, with the caret where it was if it was there.
      const open = editing && counterpart(editing, book.charts, latest.charts);
      const field = editing && rows.get(editing).item.contains(document.activeElement) ? document.activeElement : null;
      book = latest;
      base = structuredClone(latest);
      fill(open);
      if (!field) return;
      if (!open) return search.focus();
      const again = rows.get(open).item.querySelector(`.${field.classList[0]}`);
      again.focus();
      if (typeof field.selectionStart === "number") again.setSelectionRange(field.selectionStart, field.selectionEnd);
    } catch {
      failed.hidden = false;
    }
  }
  document.addEventListener("visibilitychange", reload);
  // Two windows side by side both stay visible, so only focus says the other one may have written.
  addEventListener("focus", reload);

  // Read last, so every control is wired meanwhile; a connection closed by another tab's upgrade throws at once.
  const time = await Promise.resolve()
    .then(() => done(db.transaction("notebook").objectStore("notebook").get("exported")))
    .catch(() => null);
  // An export made while reading is newer.
  if (exported.hidden) showExported(time);
}
