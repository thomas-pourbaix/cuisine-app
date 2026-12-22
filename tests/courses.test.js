import test from "node:test";
import assert from "node:assert/strict";
import { addItems, groupByAisle, parseAisles, parseList } from "../js/courses.js";
import { shoppingLine } from "../js/scale.js";

const plain = (text) => text.replace(/[\u00a0\u202f]/g, " ");
const aisles = parseAisles("# Rayons\n\n## Fromage\n- parmesan\n\n## Légumes\n- oignon\n- pomme de terre\n- courgette\n\n## Fruits\n- pomme\n\n## Œufs et lait\n- œuf\n- beurre\n");
const show = (items) => groupByAisle(items.map(([text, source = ""]) => ({ text, source })), aisles)
  .flatMap(({ name, articles }) => articles.map((a) => [name, a.name, plain(a.total), a.parts.map((p) => plain(`${p.amount} ${p.source}`).trim()).join(" + ")]));

test("the same ingredient is summed, and each recipe's share stays visible", () => {
  assert.deepEqual(show([["2 oignons", "Potage"], ["1 oignon", "Quiche"], ["Oignons 3"]]), [
    ["Légumes", "oignons", "6", "2 Potage + 1 Quiche + 3 à la main"],
  ]);
  assert.deepEqual(show([["500 g de beurre", "A"], ["0,75 kg de beurre", "B"]]), [
    ["Œufs et lait", "beurre", "1,25 kg", "500 g A + 750 g B"],
  ]);
  assert.deepEqual(show([["2 oignons", "Potage"], ["2 oignons", "Potage"]]), [["Légumes", "oignons", "4", "4 Potage"]]);
});

test("quantities that cannot be added stay on separate lines", () => {
  assert.deepEqual(show([["2 courgettes", "A"], ["Courgette 1,6 kg"]]).map((row) => row[2]), ["2", "1,6 kg"]);
  assert.deepEqual(show([["Parmesan", "A"], ["Parmesan 160 g"]]).map((row) => row[2]), ["", "160 g"]);
});

test("a wording that is not understood is kept as written, never lost nor summed", () => {
  for (const text of ["Nestlé dessert 2*200g", "Chèvres 2 buchettes", "Deo vert ?", "Posca blanc et noir"]) {
    assert.deepEqual(show([[text]]), [["À ranger", text, "", "à la main"]]);
  }
});

test("an article goes to the aisle of its longest known words, else to À ranger", () => {
  assert.equal(show([["2 belles pommes de terre"]])[0][0], "Légumes");
  assert.equal(show([["2 pommes"]])[0][0], "Fruits");
  assert.equal(show([["Oeufs * 24"]])[0][0], "Œufs et lait");
  assert.equal(show([["1 pommeau"]])[0][0], "À ranger");
});

test("a ticked article is no longer the same one once more of it is needed", () => {
  const key = (items) => groupByAisle(items, aisles)[0].articles[0].key;
  const one = [{ text: "1 oignon", source: "A" }];
  assert.notEqual(key(one), key([...one, { text: "1 oignon", source: "B" }]));
});

test("adding to the list only adds lines, and what is written is read back", () => {
  const first = addItems("", [{ text: "2 oignons", source: "Potage" }]);
  const second = addItems(first, [{ text: "Lessive · savon\n# x", source: "" }]);
  assert.ok(second.startsWith(first));
  assert.deepEqual(parseList(second), [{ text: "2 oignons", source: "Potage" }, { text: "Lessive - savon # x", source: "" }]);
});

test("the shopping line carries the rounded quantity, agreed with it", () => {
  const people = 10 / 6;
  const cases = [["1 oignon", people, "2 oignons"], ["20 g de beurre", people, "35 g de beurre"],
    ["2 cubes de bouillon", 0.6, "1 cube de bouillon"], ["1 oignon", 1, "1 oignon"], ["150 g de lentilles", people, "250 g de lentilles"],
    ["1 potimarron", people, "1 ½ potimarrons"], ["Quelques noisettes", people, "Quelques noisettes"]];
  for (const [text, factor, expected] of cases) assert.equal(plain(shoppingLine(text, factor)), expected);
  assert.equal(show([["1 ½ potimarrons", "A"], ["1 potimarron", "B"]])[0][2], "2 ½");
});
