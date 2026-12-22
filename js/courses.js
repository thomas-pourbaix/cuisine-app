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

export function formatAmount(amount, unit) {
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
  // "moins 1 oignon": what the shopper took off a recipe's share.
  const sign = /^\s*moins\s*$/i.test(found.before) ? -1 : 1;
  const before = found.before.replace(/^\s*(au moins|moins|environ)\s*$/i, "").replace(/[\s:*x×]+$/, "").trim();
  const after = found.rest.replace(found.unit ? /^\s*(de\s+|d['’]\s*)?/i : /^\s*/, "").trim();
  if (Boolean(before) === Boolean(after) || /^\p{P}/u.test(after)) return whole;
  const [unit, ratio] = UNITS[found.unit.toLowerCase()] ?? ["", 1];
  return { name: before || after, amount: sign * Math.max(...found.numbers) * ratio, unit };
}

// "- courgette : 300 g" also gives the average weight of one piece.
export function parseAisles(markdown) {
  return markdown.split(/^## /m).slice(1).map((section) => ({
    name: section.split("\n", 1)[0].trim(),
    words: bullets(section).map((line) => {
      const [name, weight = ""] = line.split(/\s*:\s*/);
      const { amount, unit } = parseQuantity(weight) ?? {};
      return { name: normalize(name), weight: unit === "g" ? amount : null };
    }),
  }));
}

// The longest known words win: "pomme de terre" before "pomme".
function findKnown(name, aisles) {
  const text = normalize(name);
  let best = { aisle: UNSORTED, name: "", weight: null };
  for (const aisle of aisles) {
    for (const words of aisle.words) {
      if (words.name.length > best.name.length && ` ${text} `.includes(` ${words.name} `)) {
        best = { aisle: aisle.name, ...words };
      }
    }
  }
  // "boîte de tomates" is sorted with tomatoes but does not weigh one tomato.
  const isPiece = `${articleId(name)} `.startsWith(`${best.name} `);
  return { aisle: best.aisle, weight: isPiece ? best.weight : null };
}

// Pieces and grams of the same article become one estimated weight, when the weight of a piece is known.
function formatTotal(sums, weight) {
  const pieces = sums.get("") ?? 0;
  const grams = sums.get("g") ?? 0;
  if (!weight || isZero(pieces) || isZero(grams)) return formatSums(sums);
  const others = [...sums].filter(([unit]) => unit !== "" && unit !== "g");
  return `≈ ${formatSums(new Map([["g", grams + pieces * weight], ...others]))}`;
}

// "2 grosses courgettes" and "courgettes" are the same thing to buy; "gros sel" and "petits pois" are not
// "sel" and "pois".
const SIZES = /^(?:(?:gros|grosse|grand|grande|petit|petite|moyen|moyenne|beau|bel|belle) )+(?=\p{L})/u;
const NAMED_BY_SIZE = /^(gros sel|petit (pois|beurre|suisse|pain|sale|four|lait))\b/;

function articleId(name) {
  const id = normalize(name.replace(/\s*[(,].*$/, "")) || name;
  return NAMED_BY_SIZE.test(id) ? id : id.replace(SIZES, "");
}

// Sums per unit: a count and a weight cannot be added, they are shown side by side ("2 + 1,6 kg").
const addTo = (sums, unit, amount) => sums.set(unit, (sums.get(unit) ?? 0) + amount);
const isZero = (amount) => Math.abs(amount) < 0.001;
function formatSums(sums) {
  return [...sums].filter(([, amount]) => !isZero(amount)).map(([unit, amount], index) => {
    const sign = amount < 0 ? "− " : index > 0 ? "+ " : "";
    return sign + formatAmount(Math.abs(amount), unit);
  }).join(" ");
}

// Taking less than the recipes ask for reads as a decision, not as a subtraction.
function describeShare(source, sums) {
  const amounts = [...sums].filter(([, amount]) => !isZero(amount));
  if (!amounts.length || amounts.some(([, amount]) => amount > 0)) return { amount: formatSums(sums), source };
  const less = formatSums(new Map(amounts.map(([unit, amount]) => [unit, -amount])));
  return { amount: "", source: `${less} de moins que prévu` };
}

// What is typed in the quantity field: "3", "160 g", "1,5 l". Null when it is anything else.
// A bare number keeps the unit already shown: "200" typed over "160 g" is 200 g.
export function parseQuantity(text, shown = "") {
  const read = (value) => {
    const found = findQuantity(value);
    if (!found || found.before.trim() || found.rest.trim() || found.numbers.length > 1) return null;
    const [unit, ratio] = UNITS[found.unit.toLowerCase()] ?? ["", 1];
    return { amount: found.numbers[0] * ratio, unit, written: found.unit };
  };
  const exact = (value) => value.replace(/^\s*≈\s*/, "");
  const typed = read(exact(text));
  const unit = read(exact(shown))?.written;
  const quantity = typed && !typed.written && unit ? read(`${text} ${unit}`) : typed;
  return quantity && { amount: quantity.amount, unit: quantity.unit };
}

// One press on − or +: 1 for a count, a step that suits the amount for a weight or a volume.
export function stepQuantity({ amount, unit }, direction) {
  const reference = direction < 0 ? amount - 0.001 : amount;
  const step = !unit || reference < 20 ? 1 : reference < 100 ? 5 : reference < 1000 ? 50 : 100;
  return { amount: Math.max(1, amount + direction * step), unit };
}

// [{ name: aisle, articles: [{ key, name, total, parts: [{ amount, source }] }] }], in aisle order.
// One ingredient is one article, however it was added and with or without a quantity.
export function groupByAisle(items, aisles) {
  const articles = new Map();
  for (const { text, source } of items) {
    const { name, amount, unit } = parseArticle(text);
    const id = articleId(name);
    if (!articles.has(id)) articles.set(id, { id, name, sums: new Map(), unmeasured: 0, sources: new Map() });
    const article = articles.get(id);
    const label = source || BY_HAND;
    if (!article.sources.has(label)) article.sources.set(label, new Map());
    if (amount === null) {
      article.unmeasured += 1;
    } else {
      addTo(article.sums, unit, amount);
      addTo(article.sources.get(label), unit, amount);
    }
  }
  const groups = new Map([...aisles.map((aisle) => aisle.name), UNSORTED].map((name) => [name, []]));
  for (const { id, name, sums, unmeasured, sources } of articles.values()) {
    const { aisle, weight } = findKnown(name, aisles);
    const total = formatTotal(sums, weight);
    groups.get(aisle).push({
      // What was asked for is part of the key: a ticked article comes back unticked when more is needed.
      key: `${id}|${total}|${unmeasured}`,
      id,
      weight,
      name: sums.has("") ? agree(name, sums.get("") > 1) : name,
      total,
      parts: [...sources].map(([label, amounts]) => describeShare(label, amounts)),
    });
  }
  return [...groups].filter(([, list]) => list.length).map(([name, list]) => ({ name, articles: list }));
}

const idOf = (line) => {
  const [item] = parseList(line);
  return item ? articleId(parseArticle(item.text).name) : null;
};

export const hasArticle = (markdown, text) => markdown.split("\n").some((line) => idOf(line) === idOf(`- ${text}`));

export const articleItems = (markdown, id) =>
  parseList(markdown.split("\n").filter((line) => idOf(line) === id).join("\n"));

export const removeArticle = (markdown, id) => markdown.split("\n").filter((line) => idOf(line) !== id).join("\n");

// Makes the total of an article the given quantity. Recipe lines are kept: the difference goes to the
// lines without a source, so each recipe's share stays visible.
export function setQuantity(markdown, { id, name, weight }, target) {
  const lines = markdown.split("\n");
  // Removed meanwhile, from another device: a late change does not bring it back.
  if (!lines.some((line) => idOf(line) === id)) return markdown;
  const difference = new Map([[target.unit, target.amount]]);
  const byHand = [];
  lines.forEach((line, index) => {
    if (idOf(line) !== id) return;
    const [{ text, source }] = parseList(line);
    if (!source) return byHand.push(index);
    const { amount, unit } = parseArticle(text);
    if (amount === null) return;
    // A weight asked for, over a recipe counted in pieces: the pieces count for what they weigh.
    if (target.unit === "g" && unit === "" && weight) addTo(difference, "g", -amount * weight);
    else addTo(difference, unit, -amount);
  });
  const items = [...difference].filter(([, amount]) => !isZero(amount)).map(([unit, amount]) => {
    const size = Math.abs(amount);
    const what = unit ? (/^[aeiouyàâéèêëîïôœù]/i.test(name) ? `d'${name}` : `de ${name}`) : agree(name, size > 1);
    return { text: `${amount < 0 ? "moins " : ""}${formatAmount(size, unit)} ${what}`, source: "" };
  });
  const rest = lines.filter((_, index) => !byHand.includes(index)).join("\n");
  return items.length ? addItems(rest, items) : rest;
}
