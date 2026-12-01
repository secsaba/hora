// Run by `cargo test` (the_notebook_script_passes_its_own_tests); not served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { added, born, chartLink, counterpart, found, exportFile, imported, keep } from "./notebook.js";

const site = "https://hora.example";

test("a chart link in either language is kept without its language", () => {
  assert.equal(chartLink(`${site}/en/chart?date=1984-05-12&time=14:30`, site), "chart?date=1984-05-12&time=14:30");
  assert.equal(chartLink(`${site}/hu/chart?a=1#x`, site), "chart?a=1");
  assert.equal(chartLink(`  /hu/chart?a=1 `, site), "chart?a=1");
});

test("a stored link passes again", () => {
  assert.equal(chartLink("chart?a=1", site), "chart?a=1");
});

test("anything but a same-site chart link with a query is refused", () => {
  for (const text of [
    "https://evil.example/en/chart?a=1",
    "//evil.example/en/chart?a=1",
    "http://hora.example/en/chart?a=1",
    `${site}/en/kb/rasi?a=1`,
    `${site}/de/chart?a=1`,
    `${site}/en/chart`,
    `${site}/en/chart?`,
    `${site}/en/chart/x?a=1`,
    `${site}/EN/chart?a=1`,
    `${site}/chart?a=1`,
    "javascript:alert(1)//en/chart?a=1",
    "chart",
    "../chart?a=1",
    "",
    "not a link",
  ]) {
    assert.equal(chartLink(text, site), null, text);
  }
});

test("a chart's birth date is shown in the language's words, its time as the link has it", () => {
  assert.equal(born("chart?date=1984-05-12&time=14:30&latitude=47.1", "en"), "May 12, 1984, 14:30");
  assert.equal(born("chart?time=14%3A30%3A15&date=1984-05-12", "hu"), "1984. máj. 12., 14:30:15");
  assert.equal(born("chart?date=0045-03-01", "en"), "Mar 1, 45");
  assert.equal(born("chart?date=1984-05-12", "en"), "May 12, 1984");
  assert.equal(born("chart?latitude=47.1", "en"), "");
  // Not a day: shown as the link has it, and only ever as text.
  assert.equal(born("chart?date=1984-02-30", "en"), "1984-02-30");
  assert.equal(born("chart?date=%3Cb%3E", "en"), "<b>");
});

test("a search finds a chart by part of its label, note or birth date, whatever the case or accents", () => {
  const chart = { link: "chart?date=1984-05-12&time=14:30", label: "Kovács Dániel", note: "Moon in Rohini.\nSister of Anna." };
  for (const query of ["", "  ", "kovács", "KOVACS", "daniel", "rohini", "sister of", "1984-05", "05-12", " 1984 ", "1984-05-12 14:30", "12 14:3", "máj. 12", "maj"]) {
    assert.ok(found(chart, query, "hu"), query);
  }
  assert.ok(found(chart, "May 12, 1984", "en"));
  for (const query of ["anna kovács", "1985", "chart", "date="]) {
    assert.ok(!found(chart, query, "hu"), query);
  }
});

test("the chart being edited is found again in a notebook read anew, by its link and which copy of it", () => {
  const chart = (link, label = "") => ({ link, label, note: "" });
  const was = [chart("chart?a=1"), chart("chart?b=2", "first"), chart("chart?b=2", "second")];
  // Another tab relabelled the second copy and added a chart before it.
  const now = [chart("chart?c=3"), chart("chart?a=1"), chart("chart?b=2", "first"), chart("chart?b=2", "renamed")];
  assert.equal(counterpart(was[2], was, now), now[3]);
  assert.equal(counterpart(was[0], was, now), now[1]);
  // Deleted there: nothing to keep open.
  assert.equal(counterpart(was[2], was, now.slice(0, 3)), null);
});

test("a chart saved by another tab is added; this page's own edits and deletions are not undone", () => {
  const chart = (link, label = "") => ({ link, label, note: "" });
  const base = { notes: "", charts: [chart("chart?a=1"), chart("chart?b=2")] };
  // Another tab relabelled a, this page deleted b, the chart page saved c and a second a.
  const stored = { notes: "x", charts: [chart("chart?a=1", "A"), chart("chart?b=2"), chart("chart?c=3"), chart("chart?a=1")] };
  assert.deepEqual(added(base, stored), [chart("chart?c=3"), chart("chart?a=1")]);
  assert.deepEqual(added(base, base), []);
});

// Just the IndexedDB that keep() uses: one store of records, each request answered on a later turn as a browser does.
function fakeIndexedDB(records) {
  const later = (step) => setTimeout(step);
  const fake = {
    open() {
      const request = {};
      fake.db = {
        closed: false,
        close() {
          this.closed = true;
        },
        transaction() {
          const transaction = {};
          transaction.objectStore = () => ({
            get(key) {
              const got = {};
              later(() => {
                got.result = structuredClone(records.get(key));
                got.onsuccess?.();
                later(() => transaction.oncomplete?.());
              });
              return got;
            },
            put(value, key) {
              records.set(key, structuredClone(value));
            },
          });
          return transaction;
        },
      };
      later(() => {
        request.result = fake.db;
        request.onsuccess();
      });
      return request;
    },
  };
  return fake;
}

test("keep stores the chart's link without its language, with its label, after what the notebook holds", async () => {
  globalThis.location = { origin: site };
  const records = new Map();
  const fake = (globalThis.indexedDB = fakeIndexedDB(records));
  await keep(`${site}/hu/chart?date=2000-04-09`, "first");
  assert.deepEqual(records.get("notebook"), { notes: "", charts: [{ link: "chart?date=2000-04-09", label: "first", note: "" }] });
  assert.ok(fake.db.closed);
  records.set("notebook", { notes: "mine", charts: [{ link: "chart?a=1", label: "a", note: "n" }] });
  // Issue #321: cast, cast another in place, save: the URL as it is then is the chart kept.
  await keep(`${site}/en/chart?a=2`, "second");
  assert.deepEqual(records.get("notebook"), {
    notes: "mine",
    charts: [
      { link: "chart?a=1", label: "a", note: "n" },
      { link: "chart?a=2", label: "second", note: "" },
    ],
  });
  await assert.rejects(keep(`${site}/en/notebook`, "x"));
  assert.equal(records.get("notebook").charts.length, 2);
});

test("an exported notebook imports as it was, a note holding HTML included", async () => {
  const book = {
    notes: "<b>mine</b>",
    charts: [
      { link: "chart?a=1", label: "a", note: "<script>alert(1)</script>" },
      { link: "chart?a=1", label: "", note: "" },
    ],
  };
  const file = exportFile(book, site);
  assert.equal(file.type, "application/json");
  assert.deepEqual(JSON.parse(await file.text()), { version: 1, ...book });
  assert.deepEqual(await imported(file, site), book);
  assert.deepEqual(await imported(exportFile({ notes: "", charts: [] }, site), site), { notes: "", charts: [] });
});

test("a stored link that import would refuse is left out of the export, so the file still imports", async () => {
  const good = { link: "chart?a=1", label: "", note: "" };
  const file = exportFile({ notes: "", charts: [good, { link: "https://evil.example/en/chart?a=1", label: "", note: "" }] }, site);
  assert.deepEqual(await imported(file, site), { notes: "", charts: [good] });
});

test("an import is rejected whole, with its reason, for any field or link that fails the checks", async () => {
  const file = (value) => new Blob([typeof value === "string" ? value : JSON.stringify(value)]);
  const chart = { link: "chart?a=1", label: "", note: "" };
  const book = { version: 1, notes: "", charts: [chart] };
  const refused = (value, reason) => assert.rejects(imported(file(value), site), { message: reason }, JSON.stringify(value));
  await refused({ ...book, version: 2 }, "version");
  for (const value of [
    { ...book, version: "1" },
    { notes: "", charts: [] },
    { name: "x", version: "1.0.0" },
    "not json",
    "null",
    "[]",
    { ...book, notes: undefined },
    { ...book, notes: 1 },
    { ...book, charts: undefined },
    { ...book, charts: {} },
    { ...book, charts: [null] },
    { ...book, charts: [{ ...chart, label: undefined }] },
    { ...book, charts: [{ ...chart, note: null }] },
    { ...book, charts: [{ ...chart, link: 1 }] },
  ]) {
    await refused(value, "invalid");
  }
  for (const link of ["https://evil.example/en/chart?a=1", "/en/kb/rasi?a=1", "chart", "javascript:alert(1)"]) {
    await refused({ ...book, charts: [chart, { ...chart, link }] }, "link");
  }
  // Over 16 MB is refused before it is read.
  const big = new Blob(["x".repeat(16 * 1024 * 1024 + 1)]);
  big.text = () => assert.fail("read");
  await assert.rejects(imported(big, site), { message: "too-big" });
  const padded = JSON.stringify({ ...book, notes: "x".repeat(16 * 1024 * 1024 - 100) });
  assert.equal((await imported(file(padded), site)).notes.length, 16 * 1024 * 1024 - 100);
});
