import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_MEAL, mealName, nextDays, readMeal, setMeal } from "../js/menus.js";
import {
  addItems, changedArticles, groupByAisle, mealSource, moveShare, parseList, setMealItems, setNote, setQuantity, setStock,
} from "../js/courses.js";

const potage = { title: "Potage", path: "recettes/potage.md", factor: 1 };
const spread = { title: "Pâte à tartiner", path: "recettes/pate.md", factor: 1.5 };
const TUESDAY = "2026-12-22 soir";
const MONDAY = "2026-12-28 midi";

test("a meal is read back as it was written", () => {
  const meal = { people: 4, dishes: [potage, spread, { title: "restes" }] };
  const markdown = setMeal("", TUESDAY, meal);
  assert.match(markdown, /^# Menus\n\n## 2026-12-22 soir \(4 personnes\)\n\n- \[Potage\]\(recettes\/potage\.md\)\n/);
  assert.deepEqual(readMeal(markdown, TUESDAY), meal);
  assert.deepEqual(readMeal(markdown, MONDAY), EMPTY_MEAL);
});

test("changing a meal keeps the date order and everything else in the file", () => {
  const file = "# Menus\n\nMon mot.\n\n## 2026-12-22 soir\n\n- resto\n\nRéserver !\n\n## Idées\n\n- curry\n";
  const changed = setMeal(setMeal(file, "2026-12-22 midi", { people: null, dishes: [{ title: "restes" }] }), TUESDAY,
    { people: 2, dishes: [potage] });
  assert.ok(changed.indexOf("2026-12-22 midi") < changed.indexOf("2026-12-22 soir"));
  for (const kept of ["Mon mot.", "Réserver !", "## Idées\n\n- curry"]) assert.ok(changed.includes(kept));
  assert.ok(!changed.includes("resto"));
});

test("an emptied meal leaves no trace", () => {
  const before = setMeal("", MONDAY, { people: 6, dishes: [potage] });
  assert.equal(setMeal(setMeal(before, TUESDAY, { people: 2, dishes: [spread] }), TUESDAY, EMPTY_MEAL), before);
});

test("the plan covers consecutive days, across a year and a clock change", () => {
  assert.deepEqual(nextDays("2026-12-30", 4), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(nextDays("2026-10-24", 3), ["2026-10-24", "2026-10-25", "2026-10-26"]);
  assert.equal(mealName(TUESDAY), "mardi 22 décembre, soir");
});

const dish = (meal, texts, added = false, title = "Potage") => ({ source: mealSource(title, meal), texts, added });
const buy = (markdown) => Object.fromEntries(groupByAisle(parseList(markdown), []).flatMap(({ articles }) =>
  articles.filter(({ inStock }) => !inStock).map(({ id, total }) => [id, total.replace(/[\u00a0\u202f]/g, " ")])));
const start = addItems("", [{ text: "Lessive", source: "" }]);
const planned = setMealItems(start, TUESDAY, [dish(TUESDAY, ["2 oignons", "250 g de lentilles", "sel"], true)]);

test("the list follows a meal: added, resized, then removed", () => {
  assert.deepEqual(buy(planned), { lessive: "", oignon: "2", lentille: "250 g", sel: "" });
  const resized = setMealItems(planned, TUESDAY, [dish(TUESDAY, ["4 oignons", "500 g de lentilles", "sel"])]);
  assert.deepEqual(buy(resized), { lessive: "", oignon: "4", lentille: "500 g", sel: "" });
  assert.equal(setMealItems(resized, TUESDAY, []), start);
});

test("applying the same change twice changes nothing more", () => {
  assert.equal(setMealItems(planned, TUESDAY, [dish(TUESDAY, ["2 oignons", "250 g de lentilles", "sel"], true)]), planned);
});

test("two meals with the same recipe stay independent, and read as one recipe in the list", () => {
  const both = setMealItems(planned, MONDAY, [dish(MONDAY, ["1 oignon"], true)]);
  const onion = groupByAisle(parseList(both), []).flatMap(({ articles }) => articles).find(({ id }) => id === "oignon");
  assert.deepEqual([onion.total, onion.parts], ["3", [{ amount: "3", source: "Potage" }]]);
  assert.equal(setMealItems(both, MONDAY, []), planned);
});

test("what was removed by hand or already bought does not come back when a meal is resized", () => {
  const noSalt = planned.split("\n").filter((line) => !line.startsWith("- sel")).join("\n");
  assert.equal(buy(setMealItems(noSalt, TUESDAY, [dish(TUESDAY, ["4 oignons", "sel"])])).sel, undefined);
  assert.equal(setMealItems(start, TUESDAY, [dish(TUESDAY, ["4 oignons", "sel"])]), start);
});

test("additions by hand and stock outlive a removed meal, a reduction does not", () => {
  const onion = { id: "oignon", name: "oignon" };
  const more = setQuantity(planned, onion, { amount: 3, unit: "" });
  assert.equal(buy(setMealItems(more, TUESDAY, [])).oignon, "1");
  const less = setQuantity(planned, onion, { amount: 1, unit: "" });
  assert.equal(buy(less).oignon, "1");
  assert.equal(setMealItems(less, TUESDAY, []), start);
  const stocked = setStock(planned, onion, { amounts: [["", 2]], unmeasured: 0 });
  const replanned = setMealItems(setMealItems(stocked, TUESDAY, []), MONDAY, [dish(MONDAY, ["3 oignons"], true)]);
  assert.equal(buy(replanned).oignon, "1");
});

test("a recipe that cannot be read leaves its lines alone", () => {
  assert.deepEqual(buy(setMealItems(planned, TUESDAY, [dish(TUESDAY, null)])), buy(planned));
});

test("only the articles a meal touches are reported as changed", () => {
  assert.deepEqual(changedArticles(start, planned).map(({ id }) => id).sort(), ["lentille", "oignon", "sel"]);
  assert.deepEqual(changedArticles(planned, planned), []);
});

test("what is attached to a planned dish follows it", () => {
  const source = mealSource("Potage", TUESDAY);
  const bread = moveShare(addItems(planned, [{ text: "2 pains", source: "" }]), { id: "pain", from: "à la main", to: source });
  assert.equal(buy(setMealItems(bread, TUESDAY, [dish(TUESDAY, ["4 oignons", "sel"])])).pain, "2");
  assert.equal(setMealItems(bread, TUESDAY, []), start);
  // A quantity given to an ingredient the recipe does not measure outlives a resized meal.
  const salted = moveShare(addItems(planned, [{ text: "20 g de sel", source: "" }]), { id: "sel", from: "à la main", to: source });
  assert.equal(buy(setMealItems(salted, TUESDAY, [dish(TUESDAY, ["4 oignons", "sel"])])).sel, "20 g");
});

test("a note outlives a resized meal and leaves with a removed one", () => {
  const noted = setNote(planned, { id: "oignon", name: "oignons" }, "rouges");
  assert.match(setMealItems(noted, TUESDAY, [dish(TUESDAY, ["4 oignons", "sel"])]), /oignons : rouges · note/);
  assert.equal(setMealItems(noted, TUESDAY, []), start);
});
