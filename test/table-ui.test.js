import { test } from "node:test";
import assert from "node:assert/strict";
import { nextSort, compareValues } from "../src/ui/sorter.js";
import { pageList } from "../src/ui/pager.js";

test("sort cycle asc → desc → original → asc (never stuck on original)", () => {
  let s = { key: null, dir: 0 };
  const seq = [];
  for (let i = 0; i < 7; i++) { s = nextSort(s, "code"); seq.push(s.dir); }
  assert.deepEqual(seq, [1, -1, 0, 1, -1, 0, 1]);
});

test("clicking another column starts ascending", () => {
  assert.deepEqual(nextSort({ key: "code", dir: -1 }, "time"), { key: "time", dir: 1 });
});

test("empty values go last in both directions", () => {
  const vals = [3, "", 1, null, 2];
  const asc = [...vals].sort((a, b) => compareValues(a, b, "number", 1));
  const desc = [...vals].sort((a, b) => compareValues(a, b, "number", -1));
  assert.deepEqual(asc.slice(0, 3), [1, 2, 3]);
  assert.deepEqual(desc.slice(0, 3), [3, 2, 1]);
  assert.ok(asc.slice(3).every((v) => v === "" || v === null));
  assert.ok(desc.slice(3).every((v) => v === "" || v === null));
});

test("text compare is natural (002 < 010)", () => {
  assert.ok(compareValues("AS-002", "AS-010", "text", 1) < 0);
});

test("page list with ellipsis", () => {
  assert.deepEqual(pageList(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageList(5, 12), [1, "…", 4, 5, 6, "…", 12]);
  assert.deepEqual(pageList(1, 12), [1, 2, 3, 4, 5, "…", 12]);
  assert.deepEqual(pageList(12, 12), [1, "…", 8, 9, 10, 11, 12]);
});
