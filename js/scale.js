// Scaling of ingredient quantities: no DOM, no network.
import { splitFrontMatter } from "./recipe.js";

const GLYPHS = { "¼": 1 / 4, "½": 1 / 2, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3 };
const SPACE = "[ \\u00a0\\u202f]";
const NUMBER = [
  `\\d{1,3}(?:${SPACE}\\d{3})+(?!\\d)`, // 1 000
  `\\d+${SPACE}+\\d+/\\d+`, // 1 1/2
  "\\d+/\\d+",
  "\\d+[.,]\\d+",
  "\\d*[¼½¾⅓⅔]",
  "\\d+",
].join("|");
// Not glued to a letter: the 55 of "farine T55" is not a quantity.
const QUANTITY = new RegExp(`(?<![\\p{L}\\d])(${NUMBER})(?:(\\s*(?:à|ou|-|–)\\s*)(${NUMBER}))?`, "gu");

export function recipeServings(markdown) {
  const match = splitFrontMatter(markdown).header.match(/^personnes:\s*(\d+)\s*$/m);
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

function parseNumber(text) {
  if (new RegExp(`^\\d{1,3}(?:${SPACE}\\d{3})+$`).test(text)) return Number(text.replace(/\s/g, ""));
  const glyph = GLYPHS[text.at(-1)];
  if (glyph) return Number(text.slice(0, -1)) + glyph;
  return text.split(/\s+/).reduce((sum, part) => {
    const [top, bottom = "1"] = part.replace(",", ".").split("/");
    return sum + Number(top) / Number(bottom);
  }, 0);
}

export function formatNumber(value, digits) {
  return value.toLocaleString("fr-FR", { maximumFractionDigits: digits });
}

// Precise enough to weigh: 33 g, 1,7 carotte, 0,25 cube.
const formatQuantity = (value) => formatNumber(value, value >= 10 ? 0 : value >= 1 ? 1 : 2);

// Scales the first quantity of an ingredient line, or both ends of a range.
export function scaleQuantity(text, factor) {
  if (factor === 1) return text;
  for (const match of text.matchAll(QUANTITY)) {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    const inParentheses = before.lastIndexOf("(") > before.lastIndexOf(")");
    if (inParentheses || /^\s*[%°]/.test(after)) continue;
    const [, low, separator, high] = match;
    const scaled = (number) => formatQuantity(parseNumber(number) * factor);
    return before + scaled(low) + (high ? separator + scaled(high) : "") + after;
  }
  return text;
}
