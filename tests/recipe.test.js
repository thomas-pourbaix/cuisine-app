import test from "node:test";
import assert from "node:assert/strict";
import { appendNote, decodeBase64, encodeBase64 } from "../js/recipe.js";

test("adding a note only adds text: the existing recipe is untouched", () => {
  const recipe = "---\ntitre: Pâte\n---\n\n# Pâte\n\n## Notes\n\n- **2026-12-20** : un\n\n## Historique\n\n| a |\n";
  const result = appendNote(recipe, "2026-12-21", "deux");
  assert.equal(result.replace("- **2026-12-21** : deux\n", ""), recipe);
  assert.ok(result.indexOf("deux") < result.indexOf("## Historique"));
});

test("the Notes section is created once, then reused", () => {
  const twice = appendNote(appendNote("# R\n", "2026-12-21", "un"), "2026-12-22", "deux");
  assert.equal(twice, "# R\n\n## Notes\n\n- **2026-12-21** : un\n- **2026-12-22** : deux\n");
});

test("a multi-line note cannot open a section of the recipe", () => {
  const result = appendNote("# R\n", "2026-12-21", "un\n\n## Notes\nfin");
  assert.equal(result.match(/^## Notes$/gm).length, 1);
});

test("accents survive the round trip to GitHub", () => {
  const text = "Pâte à tartiner, œuf, 40 °C 🍫";
  assert.equal(decodeBase64(encodeBase64(text)), text);
});
