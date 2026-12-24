import test from "node:test";
import assert from "node:assert/strict";
import {
  addItems, articleItems, groupByAisle, hasArticle, moveShare, parseAisles, parseList, parseQuantity, removeArticle, restoreArticle, setNote, setQuantity,
  setStock, shareText, stepQuantity, stockOf, withUnit, writtenUnit,
} from "../js/courses.js";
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

test("one ingredient is one line, with or without a quantity, whatever the order", () => {
  assert.deepEqual(show([["2 oignons", "Potage"], ["oignons"]]), [["Légumes", "oignons", "2", "2 Potage + à la main"]]);
  assert.deepEqual(show([["Oignon"], ["2 oignons", "Potage"]]), [["Légumes", "Oignons", "2", "à la main + 2 Potage"]]);
  assert.deepEqual(show([["Parmesan"], ["parmesan"]]), [["Fromage", "Parmesan", "", "à la main"]]);
  assert.deepEqual(show([["2 grosses courgettes", "A"], ["Courgette 1,6 kg"]]), [
    ["Légumes", "grosses courgettes", "2 + 1,6 kg", "2 A + 1,6 kg à la main"],
  ]);
  assert.equal(show([["3 belles pommes de terre", "A"], ["pommes de terre"]]).length, 1);
});

test("different products are not merged", () => {
  for (const [one, other] of [["gros sel", "sel"], ["petits pois", "pois"], ["petit beurre", "beurre"], ["pomme", "pomme de terre"]]) {
    assert.equal(show([[one], [other]]).length, 2);
  }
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
  assert.notEqual(key(one), key([...one, { text: "oignon", source: "" }]));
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

const LISTED = "# Courses\n\n- 2 oignons · Potage\n- 3 oignons · Quiche\n- Parmesan\n- 20 g de beurre · Potage\n";
const rows = (markdown) => show(parseList(markdown).map(({ text, source }) => [text, source]));
const row = (markdown, name) => rows(markdown).find((r) => r[1].toLowerCase().startsWith(name));

test("the total becomes the quantity asked for, and recipe lines are untouched", () => {
  const onion = { id: "oignon", name: "oignons" };
  const cases = [["7", "7", "2 Potage + 3 Quiche + 2 à la main"], ["4", "4", "2 Potage + 3 Quiche + 1 de moins que prévu"],
    ["5", "5", "2 Potage + 3 Quiche"], ["1,5 kg", "1,5 kg", "2 Potage + 3 Quiche + 1,5 kg − 5 à la main"]];
  let markdown = LISTED;
  for (const [typed, total, shares] of cases) {
    // Each change starts from the previous one: adjustments replace each other, they do not pile up.
    markdown = setQuantity(markdown, onion, parseQuantity(typed));
    assert.deepEqual(row(markdown, "oignon").slice(2), [total, shares]);
    assert.ok(markdown.includes("- 2 oignons · Potage\n- 3 oignons · Quiche\n"));
  }
});

test("an article without a quantity gets one, and stays a single line", () => {
  const markdown = setQuantity(LISTED, { id: "parmesan", name: "Parmesan" }, parseQuantity("160 g"));
  assert.deepEqual(row(markdown, "parmesan"), ["Fromage", "Parmesan", "160 g", "160 g à la main"]);
  assert.equal(rows(markdown).length, 3);
  const odd = setQuantity("- Chèvres 2 buchettes\n", { id: "chevre 2 buchette", name: "Chèvres 2 buchettes" }, { amount: 3, unit: "" });
  assert.deepEqual(rows(odd).map((r) => r[2]), ["3"]);
});

test("a typed quantity is read or refused, never guessed", () => {
  assert.deepEqual(parseQuantity("200", "160 g"), { amount: 200, unit: "g" });
  assert.deepEqual(parseQuantity("2", "1,25 kg"), { amount: 2000, unit: "g" });
  assert.deepEqual(parseQuantity("1 ½"), { amount: 1.5, unit: "" });
  for (const text of ["", "beaucoup", "3 gros", "2 à 3", "-1"]) assert.equal(parseQuantity(text), null);
});

test("minus and plus never reach zero, and minus undoes plus", () => {
  assert.equal(stepQuantity({ amount: 1, unit: "" }, -1).amount, 1);
  for (const amount of [2, 20, 35, 100, 150, 1000]) {
    const up = stepQuantity({ amount, unit: "g" }, 1);
    assert.equal(stepQuantity(up, -1).amount, amount);
  }
});

test("an article already listed is recognised however it is written, and removing it leaves the others", () => {
  for (const text of ["oignon", "Oignons", "3 oignons", "gros oignons"]) assert.ok(hasArticle(LISTED, text), text);
  assert.ok(!hasArticle(LISTED, "échalote"));
  assert.equal(removeArticle(LISTED, "oignon"), "# Courses\n\n- Parmesan\n- 20 g de beurre · Potage\n");
});

test("a late change does not bring back a removed article, and undoing a removal restores every share", () => {
  const removed = removeArticle(LISTED, "oignon");
  assert.equal(setQuantity(removed, { id: "oignon", name: "oignons" }, { amount: 7, unit: "" }), removed);
  assert.deepEqual(row(addItems(removed, articleItems(LISTED, "oignon")), "oignon"), row(LISTED, "oignon"));
});

const weighed = parseAisles("## Légumes\n- courgette : 300 g\n- tomate : 120 g\n- oignon\n");
const weigh = (markdown) => groupByAisle(parseList(markdown), weighed)[0].articles;
const MIXED = "- 2 grosses courgettes · Potage\n- 1,6 kg de courgettes · Gratin\n";

test("pieces and grams become one estimated weight, and each recipe keeps its own wording", () => {
  const [article, ...others] = weigh(MIXED);
  assert.equal(others.length, 0);
  assert.equal(plain(article.total), "≈ 2,2 kg");
  assert.deepEqual(article.parts.map((p) => plain(p.amount)), ["2", "1,6 kg"]);
});

test("the weight of a piece is used only for a mix, and only for the piece itself", () => {
  assert.equal(weigh("- 2 courgettes · A\n- 1 courgette · B\n")[0].total, "3");
  assert.equal(plain(weigh("- 2 oignons · A\n- 500 g d'oignons · B\n")[0].total), "2 + 500 g");
  assert.equal(plain(weigh("- 2 boîtes de tomates · A\n- 500 g de boîtes de tomates · B\n")[0].total), "2 + 500 g");
});

test("an estimated total can be stepped and typed over like any other", () => {
  let [article] = weigh(MIXED);
  const up = stepQuantity(parseQuantity(article.total), 1);
  const markdown = setQuantity(MIXED, article, up);
  assert.ok(markdown.startsWith(MIXED.trimEnd()));
  [article] = weigh(markdown);
  assert.equal(plain(article.total), "≈ 2,3 kg");
  assert.deepEqual(article.parts.map((p) => plain(p.amount)), ["2", "1,6 kg", "100 g"]);
  assert.deepEqual(parseQuantity("3", article.total), { amount: 3000, unit: "g" });
  assert.equal(plain(weigh(setQuantity(MIXED, article, { amount: 1000, unit: "g" }))[0].total), "≈ 1 kg");
});

const all = (markdown, known = aisles) => groupByAisle(parseList(markdown), known).flatMap(({ articles }) => articles);
const find = (markdown, id, known) => all(markdown, known).find((article) => article.id === id);
const have = (markdown, id, typed, known) => {
  const article = find(markdown, id, known);
  return setStock(markdown, article, typed ? stockOf(article, parseQuantity(typed, article.needTotal)) : article.need);
};
const left = (markdown, id, known) => { const a = find(markdown, id, known); return a.inStock ? "en stock" : plain(a.total); };

test("an article held in sufficient quantity is in stock, whatever its wording", () => {
  for (const text of ["2 oignons", "Lessive", "1583 g de farine", "1 ½ chou", "0,75 l d'huile", "Chèvres 2 buchettes",
    "150 g de chocolat noir (65 % minimum)", "2 poignées de feuilles de céleri", "Oeufs * 24", "0,333 kg de riz"]) {
    const markdown = `- ${text} · Potage\n`;
    const [{ id }] = all(markdown);
    const stocked = have(markdown, id);
    assert.equal(all(stocked).length, 1, text);
    assert.equal(left(stocked, id), "en stock", text);
    assert.equal(setStock(stocked, { id }, null).trim(), markdown.trim(), text);
  }
});

test("a part in stock leaves the rest to buy, and says so", () => {
  const markdown = have("- 250 g de lentilles · Potage\n", "lentille", "100");
  const article = find(markdown, "lentille");
  assert.equal(plain(article.total), "150 g");
  assert.deepEqual(article.parts.map((p) => plain(`${p.amount} ${p.source}`).trim()), ["250 g Potage", "100 g en stock"]);
  assert.equal(left(have(markdown, "lentille", "200 g"), "lentille"), "50 g");
  assert.equal(left(have(markdown, "lentille", "1 kg"), "lentille"), "en stock");
});

test("a recipe added after the inventory shows only what it adds", () => {
  const add = (markdown, text) => addItems(markdown, [{ text, source: "Quiche" }]);
  assert.equal(left(add(have("- 2 oignons · Potage\n", "oignon"), "3 oignons"), "oignon"), "3");
  assert.equal(left(add(have("- sel · Potage\n", "sel"), "5 g de sel"), "sel"), "5 g");
  assert.equal(left(add(have("- sel · Potage\n", "sel"), "sel"), "sel"), "");
  assert.equal(left(add(have("- 2 oignons · Potage\n", "oignon", "6"), "3 oignons"), "oignon"), "en stock");
});

test("a quantity to buy changed after the inventory keeps the stock", () => {
  const markdown = have(LISTED, "oignon", "2");
  const changed = setQuantity(markdown, find(markdown, "oignon"), { amount: 4, unit: "" });
  assert.deepEqual([left(markdown, "oignon"), left(changed, "oignon"), find(changed, "oignon").haveTotal], ["3", "4", "2"]);
});

test("pieces and grams in stock are compared only when the weight of a piece is known", () => {
  assert.equal(left(have(MIXED, "courgette", "500 g", weighed), "courgette", weighed), "≈ 1,7 kg");
  assert.equal(left(have(MIXED, "courgette", "2,2 kg", weighed), "courgette", weighed), "en stock");
  assert.equal(left(have("- 2 courgettes · A\n", "courgette", "300 g", weighed), "courgette", weighed), "≈ 300 g");
  const mixed = "- 2 oignons · A\n- 500 g d'oignons · B\n";
  assert.equal(left(have(mixed, "oignon", "3"), "oignon"), "500 g");
  assert.equal(stockOf(find("- 2 oignons · A\n", "oignon"), { amount: 100, unit: "g" }), null);
});

test("a recipe named like the stock is still a recipe, and a removed article takes its stock along", () => {
  assert.equal(left("- 2 oignons · en stock\n", "oignon"), "2");
  const stocked = have(LISTED, "oignon");
  assert.equal(removeArticle(stocked, "oignon"), removeArticle(LISTED, "oignon"));
  assert.equal(setStock(removeArticle(LISTED, "oignon"), { id: "oignon", name: "oignons" }, { amounts: [["", 2]], unmeasured: 0 }),
    removeArticle(LISTED, "oignon"));
});

test("undoing gives an article back exactly what it had, in its place, and leaves the others alone", () => {
  const before = have(LISTED, "oignon", "1");
  const items = articleItems(before, "oignon");
  const changes = [setQuantity(before, find(before, "oignon"), { amount: 9, unit: "" }), have(before, "oignon"), removeArticle(before, "oignon")];
  for (const changed of changes) {
    const undone = restoreArticle(addItems(changed, [{ text: "2 pommes", source: "Tarte" }]), "oignon", items);
    assert.deepEqual(articleItems(undone, "oignon"), items);
    assert.equal(removeArticle(undone, "oignon"), addItems(removeArticle(before, "oignon"), [{ text: "2 pommes", source: "Tarte" }]));
  }
  assert.equal(restoreArticle(changes[0], "oignon", items).split("\n")[2], "- 2 oignons · Potage");
  assert.equal(restoreArticle(addItems(LISTED, [{ text: "Lessive" }]), "lessive", []), LISTED);
});

test("a unit button corrects the unit and keeps the number", () => {
  const cases = [["500", "g", "500 g"], ["500 g", "kg", "500 kg"], ["1,5 kg", "", "1,5"], ["≈ 2,2 kg", "g", "2,2 g"], ["½", "l", "0,5 l"]];
  for (const [text, unit, expected] of cases) assert.equal(plain(withUnit(text, unit)), expected, text);
  for (const text of ["", "beaucoup", "2 + 1,6 kg"]) assert.equal(withUnit(text, "g"), null, text);
});

test("the unit shown is the written one", () => {
  for (const [text, unit] of [["1,5 kg", "kg"], ["500", ""], ["10 cl", "cl"], ["", null], ["2 + 1,6 kg", null]]) assert.equal(writtenUnit(text), unit, text);
});

test("a share can be attached to a dish, and the total does not change", () => {
  const move = (markdown, id, from, to) => rows(moveShare(markdown, { id, from, to }));
  const cucumber = "- Concombres · Crudités\n- 1 Concombre\n- Parmesan\n";
  // The line without a quantity is absorbed: one share, not "Crudités" next to "1 by hand".
  assert.deepEqual(move(cucumber, "concombre", "à la main", "Crudités").at(-1), ["À ranger", "Concombre", "1", "1 Crudités"]);
  assert.equal(moveShare(cucumber, { id: "concombre", from: "à la main", to: "Crudités" }), "- 1 Concombre · Crudités\n- Parmesan\n");
  assert.deepEqual(move("- 2 oignons · Potage\n- 1 oignon\n", "oignon", "à la main", "Potage")[0].slice(2), ["3", "3 Potage"]);
  assert.deepEqual(move("- 2 oignons · Potage\n- 1 oignon\n", "oignon", "Potage", "Quiche")[0].slice(2), ["3", "2 Quiche + 1 à la main"]);
  assert.equal(moveShare("- Kiwis · Noël\n", { id: "kiwi", from: "Noël", to: "" }), "- Kiwis\n");
  // The article keeps its place in the list.
  assert.equal(moveShare("- Radis · A\n- Navets\n- 2 radis\n", { id: "radis", from: "à la main", to: "A" }), "- 2 radis · A\n- Navets\n");
  const stocked = "- 3 oignons\n- moins 1 oignon · en stock\n";
  assert.equal(moveShare(stocked, { id: "oignon", from: "à la main", to: "Potage" }), "- 3 oignons · Potage\n- moins 1 oignon · en stock\n");
});

test("a reduction cannot be attached", () => {
  const [{ articles: [onion] }] = groupByAisle(parseList("- 2 oignons · Potage\n- moins 1 oignon\n"), aisles);
  assert.deepEqual(onion.origins, [{ label: "Potage", source: "Potage" }, null]);
});

test("an article for a single thing keeps a single share when its quantity changes", () => {
  const set = (markdown, text) => setQuantity(markdown, { id: "mozzarella", name: "mozzarella" }, parseQuantity(text));
  const once = set("- Mozzarella · Noël\n- Pain\n", "200 g");
  assert.equal(once, "- 200 g de mozzarella · Noël\n- Pain\n");
  assert.equal(set(once, "150 g"), "- 150 g de mozzarella · Noël\n- Pain\n");
  // What was written apart by an earlier version is absorbed.
  assert.equal(set("- Mozzarella · Noël\n- 200 g de mozzarella\n", "250 g"), "- 250 g de mozzarella · Noël\n");
  // The quantity is what is left to buy: the stock comes on top of it.
  const stocked = set("- 200 g de mozzarella · Noël\n- moins 50 g de mozzarella · en stock\n", "100 g");
  assert.deepEqual(rows(stocked)[0].slice(2), ["100 g", "150 g Noël + 50 g en stock"]);
  // Two things: nobody can tell which one it is for.
  assert.equal(rows(set("- Mozzarella · Noël\n- Mozzarella · Pizza\n", "200 g"))[0][3], "Noël + Pizza + 200 g à la main");
});

test("a note stays with its article and asks for nothing", () => {
  const cake = { id: "gateau apero", name: "Gâteaux apéro" };
  const article = (markdown) => groupByAisle(parseList(markdown), aisles).flatMap(({ articles }) => articles)[0];
  const noted = setNote("- 2 Gâteaux apéro · Noël\n- Pain\n", cake, " sans sésame : vérifier · bio ");
  assert.equal(noted, "- 2 Gâteaux apéro · Noël\n- Gâteaux apéro : sans sésame : vérifier - bio · note\n- Pain\n");
  const { note, total, parts, key } = article(noted);
  assert.deepEqual([note, total, parts.length], ["sans sésame : vérifier - bio", "2", 1]);
  // A ticked article stays ticked when a note is added.
  assert.equal(key, article("- 2 Gâteaux apéro · Noël\n").key);
  const more = moveShare(setQuantity(noted, cake, parseQuantity("3")), { id: cake.id, from: "Noël", to: "Apéro" });
  assert.deepEqual([article(more).note, article(more).total, article(more).parts], [note, "3", [{ amount: "3", source: "Apéro" }]]);
  assert.equal(setNote(noted, cake, ""), "- 2 Gâteaux apéro · Noël\n- Pain\n");
  assert.equal(removeArticle(noted, cake.id), "- Pain\n");
  assert.equal(setNote("- Pain\n", cake, "trop tard"), "- Pain\n");
});

test("the shared text gives each article with what is left to buy and its note, never what it is for", () => {
  const list = "- 2 Oignons · Potage\n- 3 oignons · Quiche\n- moins 1 oignon · en stock\n- Oignons : rouges · note\n- 1 Courgette · A\n"
    + "- 1,6 kg de courgettes · B\n- 500 g de Pommes · A\n- Parmesan\n- 600 g de Saint Môret\n";
  assert.equal(plain(shareText(groupByAisle(parseList(list), aisles))), [
    "Courses", "", "Fromage", "- Parmesan", "", "Légumes", "- 4 oignons (rouges)", "- Courgette : 1 + 1,6 kg",
    "", "Fruits", "- 500 g de pommes", "", "À ranger", "- 600 g de Saint Môret",
  ].join("\n"));
});
