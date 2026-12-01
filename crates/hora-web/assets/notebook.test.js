// Run by `cargo test` (the_notebook_script_passes_its_own_tests); not served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { added, chartLink, keep } from "./notebook.js";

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
