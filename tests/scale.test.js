import test from "node:test";
import assert from "node:assert/strict";
import { recipeServings, scaleQuantity } from "../js/scale.js";

const plain = (text) => text.replace(/[\u00a0\u202f]/g, " ");

test("the quantity of an ingredient follows the multiplier, however it is written", () => {
  const cases = [
    ["20 g de beurre", 10 / 6, "33 g de beurre"],
    ["1 carotte", 10 / 6, "1,7 carotte"],
    ["Au moins 5 g de sel", 2, "Au moins 10 g de sel"],
    ["120 à 150 g de sucre", 0.5, "60 à 75 g de sucre"],
    ["1,5 l d'eau", 2, "3 l d'eau"],
    ["1/2 citron", 3, "1,5 citron"],
    ["1 1/2 citron", 2, "3 citron"],
    ["1½ citron", 2, "3 citron"],
    ["1 000 g de farine", 2, "2 000 g de farine"],
    ["farine T55 : 200 g", 2, "farine T55 : 400 g"],
  ];
  for (const [text, factor, expected] of cases) assert.equal(plain(scaleQuantity(text, factor)), expected);
});

test("a number that is not the quantity is never scaled", () => {
  assert.equal(scaleQuantity("150 g de chocolat noir (65 % minimum)", 2), "300 g de chocolat noir (65 % minimum)");
  assert.equal(scaleQuantity("1 boîte de 400 g", 2), "2 boîte de 400 g");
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
