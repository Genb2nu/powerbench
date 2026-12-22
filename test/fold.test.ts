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

test("open fields and pickers inside a card are never clicked", () => {
  const header = { expanded: false, width: 700, height: 56, role: "button", button: false, excluded: false, depth: 10 };
  const combobox = { ...header, role: "combobox", depth: 14 };
  const tallPanel = { ...header, height: 400, depth: 12 };
  const plainDiv = { ...header, role: null, depth: 13 };
  const realButton = { ...header, role: null, button: true, depth: 11 };
  const picked = toClick([header, combobox, tallPanel, plainDiv, realButton], true);
  assert.deepEqual(picked.map((c) => c.depth), [10, 11, 13]);
});
