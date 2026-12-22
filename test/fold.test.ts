import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAction, toClick } from "../src/content/fold-logic";

const card = (expanded: boolean, depth: number, width = 700, excluded = false) => ({ expanded, depth, width, excluded });

test("only wide cards outside toolbars and menus count", () => {
  const items = [card(true, 10), card(true, 12, 40), card(true, 10, 700, true)];
  assert.equal(toClick(items, false).length, 1);
});

test("collapse goes innermost first, expand outermost first", () => {
  const items = [card(true, 10), card(true, 20), card(false, 15)];
  assert.deepEqual(toClick(items, false).map((c) => c.depth), [20, 10]);
  const shut = [card(false, 20), card(false, 10), card(true, 15)];
  assert.deepEqual(toClick(shut, true).map((c) => c.depth), [10, 20]);
});

test("the button offers collapse while any card is open, and nothing without cards", () => {
  assert.equal(nextAction([card(false, 1), card(true, 2)]), "collapse");
  assert.equal(nextAction([card(false, 1)]), "expand");
  assert.equal(nextAction([card(true, 1, 50)]), null);
});
