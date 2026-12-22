// Scaling of ingredient quantities: no DOM, no network.
import { splitFrontMatter } from "./recipe.js";

const GLYPHS = { "¼": 1 / 4, "½": 1 / 2, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3 };
const SPACE = "[ \\u00a0\\u202f]";
const NUMBER = [
  `\\d{1,3}(?:${SPACE}\\d{3})+(?!\\d)`, // 1 000
  `\\d+${SPACE}+\\d+/\\d+`, // 1 1/2
  "\\d+/\\d+",
  "\\d+[.,]\\d+",
  `\\d+${SPACE}+[¼½¾⅓⅔]`, // 1 ½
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

const isLarge = (unit) => /^(kg|l)$/i.test(unit);

// Precise enough to weigh: 33 g, 1,7 carotte, 0,25 cube, 1,67 kg.
const formatQuantity = (value, unit) => formatNumber(value, isLarge(unit) ? 2 : value >= 10 ? 0 : value >= 1 ? 1 : 2);

// The first number of an ingredient line that is a quantity, or both ends of a range.
export function findQuantity(text) {
  for (const match of text.matchAll(QUANTITY)) {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    const inParentheses = before.lastIndexOf("(") > before.lastIndexOf(")");
    if (inParentheses || /^\s*[%°]/.test(after)) continue;
    const [, low, separator, high] = match;
    const numbers = (high ? [low, high] : [low]).map(parseNumber);
    const unitMatch = after.match(/^\s*(kg|g|mg|cl|ml|dl|l)(?![\p{L}\d])/iu);
    const unitText = unitMatch?.[0] ?? "";
    const unit = unitMatch?.[1] ?? "";
    return { before, unitText, rest: after.slice(unitText.length), numbers, separator, unit };
  }
  return null;
}

// French agreement of the words right after a counted quantity: "1 grosse courgette" becomes
// "2 grosses courgettes", up to the first word that is not part of the name ("de", "à", a comma...).
const STOP = new Set(["de", "d", "du", "des", "à", "au", "aux", "en", "et", "ou", "pour", "sans", "avec", "l", "la", "le", "les"]);
const PLURALS = { chou: "choux", bijou: "bijoux", bleu: "bleus", pneu: "pneus" };
const SINGULARS = Object.fromEntries(Object.entries(PLURALS).map(([one, many]) => [many, one]));
// Words ending in s, x or z in the singular too.
const INVARIABLE = new Set(["ananas", "anis", "bas", "brebis", "cassis", "épais", "frais", "gras", "gros", "jus",
  "maïs", "mauvais", "noix", "pois", "radis", "riz", "fois", "épinards"]);

function plural(word) {
  const lower = word.toLowerCase();
  if (PLURALS[lower]) return PLURALS[lower];
  if (/[sxz]$/.test(lower)) return word;
  if (/(au|eu)$/.test(lower)) return `${word}x`;
  if (/al$/.test(lower)) return `${word.slice(0, -2)}aux`;
  return `${word}s`;
}

export function singular(word) {
  const lower = word.toLowerCase();
  if (SINGULARS[lower]) return SINGULARS[lower];
  if (INVARIABLE.has(lower)) return word;
  if (/(eau|eu)x$/.test(lower)) return word.slice(0, -1);
  if (/aux$/.test(lower)) return `${word.slice(0, -3)}al`;
  if (/s$/.test(lower)) return word.slice(0, -1);
  return word;
}

// The words naming the ingredient: "grosse courgette" in "1 grosse courgette, épluchée".
function nameWords(text) {
  const words = [];
  for (const part of text.trim().split(/\s+/)) {
    const match = part.match(/^([\p{L}-]+)(.*)$/u);
    if (!match || STOP.has(match[1].toLowerCase()) || /^['’]/.test(match[2])) break;
    words.push(match[1]);
    if (match[2]) break;
  }
  return words;
}

export function agree(text, many) {
  const parts = text.split(/(\s+)/);
  for (let i = 0; i < parts.length; i++) {
    if (/^\s*$/.test(parts[i])) continue;
    const match = parts[i].match(/^([\p{L}-]+)(.*)$/u);
    if (!match || STOP.has(match[1].toLowerCase()) || /^['’]/.test(match[2])) break;
    parts[i] = (many ? plural : singular)(match[1]) + match[2];
    if (match[2]) break;
  }
  return parts.join("");
}

const displayed = (value, unit) => Number(formatQuantity(value, unit).replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));

// Splits a scaled line after its quantity and unit, where the rounding is shown:
// "33 g" + " de beurre".
export function scaleLine(text, factor) {
  const found = factor === 1 ? null : findQuantity(text);
  if (!found) return { quantity: text, rest: "" };
  const scaled = found.numbers.map((number) => formatQuantity(number * factor, found.unit));
  const largest = Math.max(...found.numbers.map((number) => displayed(number * factor, found.unit)));
  const rest = found.unit ? found.rest : agree(found.rest, largest > 1);
  return { quantity: found.before + scaled.join(found.separator) + found.unitText, rest };
}

export function scaleQuantity(text, factor) {
  const { quantity, rest } = scaleLine(text, factor);
  return quantity + rest;
}

const roundTo = (value, step) => Math.max(step, Math.round(value / step) * step);

// Vegetables big enough to be bought or used by halves; everything else counted is rounded to the unit.
const BIG = new Set(["ananas", "butternut", "céleri-rave", "chou", "chou-fleur", "citrouille", "courge", "melon",
  "pastèque", "potimarron", "potiron"]);

// Compound names agree part by part: "choux-fleurs" is "chou-fleur".
const singularName = (word) => word.split("-").map(singular).join("-").toLowerCase();
const isBig = (text) => nameWords(text).some((word) => BIG.has(singularName(word)));

function roundForKitchen(value, unit, big) {
  if (isLarge(unit)) return roundTo(value, 0.05);
  // To the nearest 5 would distort small weights: 2,5 g of salt is not 5 g.
  if (unit) return roundTo(value, value >= 10 ? 5 : 1);
  return roundTo(value, big ? 0.5 : 1);
}

export function formatRounded(value, unit) {
  if (unit || Number.isInteger(value)) return formatNumber(value, 2);
  return value < 1 ? "½" : `${formatNumber(Math.floor(value), 0)} ½`;
}

// "≈ 1 ½" or "≈ 35 g", or null when the scaled quantity is already round.
export function roundedQuantity(text, factor) {
  const found = factor === 1 ? null : findQuantity(text);
  if (!found) return null;
  const { unit } = found;
  const exact = found.numbers.map((number) => number * factor);
  const big = !unit && isBig(found.rest);
  const rounded = exact.map((value) => roundForKitchen(value, unit, big));
  if (rounded.every((value, i) => formatQuantity(value, unit) === formatQuantity(exact[i], unit))) return null;
  return `≈ ${rounded.map((value) => formatRounded(value, unit)).join(found.separator)}${unit && ` ${unit}`}`;
}

// The line to write on a shopping list: the rounded quantity replaces the exact one.
export function shoppingLine(text, factor) {
  const rounded = roundedQuantity(text, factor)?.slice(2);
  if (!rounded) return scaleQuantity(text, factor);
  const found = findQuantity(text);
  const largest = Math.max(...findQuantity(rounded).numbers);
  return found.before + rounded + (found.unit ? found.rest : agree(found.rest, largest > 1));
}
