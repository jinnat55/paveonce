import test from "node:test";
import assert from "node:assert/strict";
import { percent, describeCuts, nearest, toCsv, projector } from "../docs/logic.js";

test("percent and wording", () => {
  assert.equal(percent(0.204), "20%");
  assert.match(describeCuts([]), /^No /);
  assert.match(describeCuts([[9, 0], [80, 1]]), /2 non-emergency utility permits.*after 9 days/);
});
test("nearest picks the closest block within the limit", () => {
  const items = [{ id: 1, pts: [[0, 0], [10, 0]] }, { id: 2, pts: [[0, 50], [10, 50]] }];
  assert.equal(nearest(items, [5, 4], 10).id, 1);
  assert.equal(nearest(items, [5, 25], 10), null);
});
test("csv escapes commas and formulas", () => {
  const csv = toCsv([{ street: "=1+1", contacts: "A, B" }]);
  assert.ok(csv.includes("'=1+1"));
  assert.ok(csv.includes('"A, B"'));
});
test("projector puts north toward negative z", () => {
  const xy = projector([[[-73.9, 40.7]]]);
  assert.ok(xy([-73.9, 40.71])[1] < 0);
});
