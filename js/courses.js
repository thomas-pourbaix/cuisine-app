// The shopping list: one Markdown bullet per article, "- 2 oignons · Recipe". No DOM, no network.
// The file keeps every contribution; sums and aisles are worked out when the list is shown.
import { agree, findQuantity, formatNumber, formatRounded, singular } from "./scale.js";

const SOURCE = " · ";
export const UNSORTED = "À ranger";
export const BY_HAND = "à la main";
export const EMPTY_LIST = "# Courses\n";

const bullets = (markdown) => [...markdown.matchAll(/^[-*] (.+)$/gm)].map((match) => match[1].trim());

export function parseList(markdown) {
  return bullets(markdown).map((line) => {
    const cut = line.lastIndexOf(SOURCE);
    return cut === -1 ? { text: line, source: "" } : { text: line.slice(0, cut), source: line.slice(cut + SOURCE.length) };
  });
}

export function addItems(markdown, items) {
  const clean = (text) => text.replace(/\s+/g, " ").replaceAll("·", "-").trim();
  const lines = items.map(({ text, source }) => `- ${clean(text)}${source ? SOURCE + clean(source) : ""}`);
  const base = (markdown.trim() ? markdown : EMPTY_LIST).trimEnd();
  const gap = /^[-*] /.test(base.split("\n").at(-1)) ? "\n" : "\n\n";
  return `${base}${gap}${lines.join("\n")}\n`;
}

// Same key for "Oignons", "oignon" and "Œufs", "oeuf".
const normalize = (text) => text.toLowerCase().replaceAll("œ", "oe").split(/[^\p{L}\d]+/u).filter(Boolean)
  .map(singular).join(" ").normalize("NFD").replace(/\p{M}/gu, "");

// Weights are summed in g and volumes in cl, so 500 g and 1 kg add up.
const UNITS = { mg: ["g", 0.001], g: ["g", 1], kg: ["g", 1000], ml: ["cl", 0.1], cl: ["cl", 1], dl: ["cl", 10], l: ["cl", 100] };

function formatAmount(amount, unit) {
  if (unit === "g" && amount >= 1000) return `${formatNumber(amount / 1000, 2)} kg`;
  if (unit === "cl" && amount >= 100) return `${formatNumber(amount / 100, 2)} l`;
  if (unit) return `${formatNumber(amount, 2)} ${unit}`;
  return Number.isInteger(amount * 2) ? formatRounded(amount, "") : formatNumber(amount, 2);
}

// The quantity may come first ("2 oignons") or last ("Courgette 1,6 kg", "Oeufs * 24").
// Any other wording is kept whole, without a quantity: better not summed than summed wrong.
function parseArticle(text) {
  const whole = { name: text, amount: null, unit: "" };
  const found = findQuantity(text);
  if (!found) return whole;
  const before = found.before.replace(/^\s*(au moins|environ)\s*$/i, "").replace(/[\s:*x×]+$/, "").trim();
  const after = found.rest.replace(found.unit ? /^\s*(de\s+|d['’]\s*)?/i : /^\s*/, "").trim();
  if (Boolean(before) === Boolean(after) || /^\p{P}/u.test(after)) return whole;
  const [unit, ratio] = UNITS[found.unit.toLowerCase()] ?? ["", 1];
  return { name: before || after, amount: Math.max(...found.numbers) * ratio, unit };
}

export function parseAisles(markdown) {
  return markdown.split(/^## /m).slice(1).map((section) => ({
    name: section.split("\n", 1)[0].trim(),
    words: bullets(section).map(normalize),
  }));
}

// The longest known words win: "pomme de terre" before "pomme".
function findAisle(name, aisles) {
  let best = { name: UNSORTED, length: 0 };
  for (const aisle of aisles) {
    for (const words of aisle.words) {
      if (words.length > best.length && ` ${normalize(name)} `.includes(` ${words} `)) {
        best = { name: aisle.name, length: words.length };
      }
    }
  }
  return best.name;
}

// [{ name: aisle, articles: [{ key, name, total, parts: [{ amount, source }] }] }], in aisle order.
export function groupByAisle(items, aisles) {
  const articles = new Map();
  for (const { text, source } of items) {
    const { name, amount, unit } = parseArticle(text);
    const id = `${normalize(name.replace(/\s*[(,].*$/, "")) || name}|${amount === null ? "-" : unit}`;
    if (!articles.has(id)) articles.set(id, { id, name, unit, sum: null, sources: new Map() });
    const article = articles.get(id);
    if (amount !== null) article.sum = (article.sum ?? 0) + amount;
    const label = source || BY_HAND;
    article.sources.set(label, (article.sources.get(label) ?? 0) + (amount ?? 0));
  }
  const groups = new Map([...aisles.map((aisle) => aisle.name), UNSORTED].map((name) => [name, []]));
  for (const { id, name, unit, sum, sources } of articles.values()) {
    const total = sum === null ? "" : formatAmount(sum, unit);
    groups.get(findAisle(name, aisles)).push({
      // The total is part of the key: a ticked article comes back unticked when more is needed.
      key: `${id}|${total}`,
      name: sum === null || unit ? name : agree(name, sum > 1),
      total,
      parts: [...sources].map(([label, amount]) => ({ amount: sum === null ? "" : formatAmount(amount, unit), source: label })),
    });
  }
  return [...groups].filter(([, list]) => list.length).map(([name, list]) => ({ name, articles: list }));
}
