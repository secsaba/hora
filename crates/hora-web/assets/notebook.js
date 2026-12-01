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

  // A chart another tab added (the chart page's Save, say) is kept, though a reload skipped it; otherwise this page wins.
  function merge(stored) {
    for (const chart of added(base, stored)) {
      book.charts.push(chart);
      list.append(show(chart));
    }
    base = structuredClone(book);
    return book;
  }

  let rows = 0;

  // Text goes in as text and values only, never as HTML: a note or label is untrusted.
  function show(chart) {
    const item = row.cloneNode(true);
    const a = item.querySelector("a");
    const unlabelled = a.textContent;
    const label = item.querySelector(".label");
    const note = item.querySelector(".note");
    const name = () => (a.textContent = chart.label.trim() || unlabelled);
    // Every row's fields read "Label", "Note" and "Delete"; the link's text says which chart they belong to.
    a.id = `chart-${++rows}`;
    for (const field of [label, note, item.querySelector("button")]) field.setAttribute("aria-describedby", a.id);
    const stored = chartLink(chart.link, location.origin);
    if (stored) a.href = `/${document.documentElement.lang}/${stored}`;
    label.value = chart.label;
    note.value = chart.note;
    name();
    label.addEventListener("input", () => {
      chart.label = label.value;
      name();
      save();
    });
    note.addEventListener("input", () => {
      chart.note = note.value;
      save();
    });
    item.querySelector("button").addEventListener("click", () => {
      // splice(-1) would delete the last chart, not this one.
      const at = book.charts.indexOf(chart);
      if (at >= 0) book.charts.splice(at, 1);
      item.remove();
      save();
    });
    return item;
  }

  function fill() {
    notes.value = book.notes;
    list.replaceChildren(...book.charts.map(show));
  }
  fill();

  notes.addEventListener("input", () => {
    book.notes = notes.value;
    save();
  });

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
    const item = show(chart);
    list.append(item);
    item.querySelector(".label").focus();
    save();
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
      book = latest;
      base = structuredClone(latest);
      fill();
    } catch {
      failed.hidden = false;
    }
  }
  document.addEventListener("visibilitychange", reload);
  // Two windows side by side both stay visible, so only focus says the other one may have written.
  addEventListener("focus", reload);
}
