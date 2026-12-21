import test from "node:test";
import assert from "node:assert/strict";
import { recipeServings, roundedQuantity, scaleLine, scaleQuantity } from "../js/scale.js";

const plain = (text) => text.replace(/[\u00a0\u202f]/g, " ");

test("the quantity of an ingredient follows the multiplier, however it is written", () => {
  const cases = [
    ["20 g de beurre", 10 / 6, "33 g de beurre"],
    ["1 carotte", 10 / 6, "1,7 carottes"],
    ["Au moins 5 g de sel", 2, "Au moins 10 g de sel"],
    ["120 à 150 g de sucre", 0.5, "60 à 75 g de sucre"],
    ["1,5 l d'eau", 2, "3 l d'eau"],
    ["1 kg de farine", 10 / 6, "1,67 kg de farine"],
    ["1/2 citron", 3, "1,5 citrons"],
    ["1 1/2 citron", 2, "3 citrons"],
    ["1½ citron", 2, "3 citrons"],
    ["1 000 g de farine", 2, "2 000 g de farine"],
    ["farine T55 : 200 g", 2, "farine T55 : 400 g"],
  ];
  for (const [text, factor, expected] of cases) assert.equal(plain(scaleQuantity(text, factor)), expected);
});

test("a number that is not the quantity is never scaled", () => {
  assert.equal(scaleQuantity("150 g de chocolat noir (65 % minimum)", 2), "300 g de chocolat noir (65 % minimum)");
  assert.equal(scaleQuantity("1 boîte de 400 g", 2), "2 boîtes de 400 g");
  for (const text of ["Quelques éclats de noisettes", "Chocolat 65 %", "Farine T55", "Beurre (20 g environ)"]) {
    assert.equal(scaleQuantity(text, 2), text);
  }
});

test("at the recipe's own quantities the text is exactly the one written", () => {
  assert.equal(scaleQuantity("1/2 citron, 12.50 g", 1), "1/2 citron, 12.50 g");
});

test("servings come from the header only, and are absent when not given", () => {
  assert.equal(recipeServings("---\npersonnes: 6\n---\n# R\n"), 6);
  assert.equal(recipeServings("---\ntitre: R\n---\npersonnes: 6\n"), null);
  assert.equal(recipeServings("---\npersonnes: 0\n---\n"), null);
});

test("the rounding suits the kitchen: units for what is counted, 5 by 5 for weights and volumes", () => {
  const people = 10 / 6;
  const cases = [
    ["1 oignon", people, "≈ 2"],
    ["2 belles pommes de terre", people, "≈ 3"],
    ["1 grosse courgette", people, "≈ 2"],
    ["1 courge butternut", people, "≈ 1 ½"],
    ["2 choux-fleurs", 0.7, "≈ 1 ½"],
    ["2 carottes", 0.7, "≈ 1"],
    ["1 potimarron", people, "≈ 1 ½"],
    ["20 g de beurre", people, "≈ 35 g"],
    ["10 cl de crème", people, "≈ 15 cl"],
    ["5 g de sel", 0.5, "≈ 3 g"],
    ["1 kg de farine", people, "≈ 1,65 kg"],
    ["2 à 3 carottes", people, "≈ 3 à 5"],
  ];
  for (const [text, factor, expected] of cases) assert.equal(plain(roundedQuantity(text, factor)), expected);
});

test("the rounding never drops an ingredient to zero", () => {
  assert.equal(roundedQuantity("1 oignon", 1 / 6), "≈ 1");
  assert.equal(roundedQuantity("1 courge", 1 / 6), "≈ ½");
  assert.equal(roundedQuantity("1 g de safran", 0.1), "≈ 1 g");
});

test("no rounding is shown when it would say nothing new", () => {
  assert.equal(roundedQuantity("150 g de lentilles", 10 / 6), null);
  assert.equal(roundedQuantity("2 oignons", 1.5), null);
  assert.equal(roundedQuantity("1 courge", 1.5), null);
  assert.equal(roundedQuantity("33 g de beurre", 1), null);
  assert.equal(roundedQuantity("Quelques noisettes", 2), null);
});

test("the line is split right after the quantity and its unit, where the rounding goes", () => {
  const people = 10 / 6;
  assert.deepEqual(scaleLine("20 g de beurre", people), { quantity: "33 g", rest: " de beurre" });
  assert.deepEqual(scaleLine("1 oignon", people), { quantity: "1,7", rest: " oignons" });
  assert.deepEqual(scaleLine("Au moins 5 g de sel", 2), { quantity: "Au moins 10 g", rest: " de sel" });
  assert.deepEqual(scaleLine("1 grosse courgette", 1), { quantity: "1 grosse courgette", rest: "" });
});

test("the name of a counted ingredient agrees with the scaled quantity, plural above 1", () => {
  const cases = [
    ["1 oignon", 10 / 6, "1,7 oignons"],
    ["1 grosse courgette", 2, "2 grosses courgettes"],
    ["1 navet nouveau", 2, "2 navets nouveaux"],
    ["1 poignée de feuilles de céleri", 2, "2 poignées de feuilles de céleri"],
    ["1 gousse d'ail", 2, "2 gousses d'ail"],
    ["1 oignon émincé, sans la peau", 2, "2 oignons émincés, sans la peau"],
    ["1 chou", 2, "2 choux"],
    ["2 belles pommes de terre", 0.5, "1 belle pomme de terre"],
    ["2 œufs frais", 0.5, "1 œuf frais"],
    ["3 blancs de poireaux", 1 / 3, "1 blanc de poireaux"],
    ["4 noix", 0.25, "1 noix"],
    ["2 navets nouveaux", 0.25, "0,5 navet nouveau"],
    ["2 à 3 carottes", 0.5, "1 à 1,5 carottes"],
  ];
  for (const [text, factor, expected] of cases) assert.equal(plain(scaleQuantity(text, factor)), expected);
});

test("a weight or a volume leaves the name of the ingredient as written", () => {
  assert.equal(scaleQuantity("20 g de beurre", 2), "40 g de beurre");
  assert.equal(scaleQuantity("2 kg de pommes", 0.25), "0,5 kg de pommes");
});
