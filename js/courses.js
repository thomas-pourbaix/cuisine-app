// The shopping list: one Markdown bullet per article, "- 2 oignons · Recipe". No DOM, no network.
// The file keeps every contribution; sums and aisles are worked out when the list is shown.
import { agree, findQuantity, formatNumber, formatRounded, singular } from "./scale.js";

const SOURCE = " · ";
export const UNSORTED = "À ranger";
export const BY_HAND = "à la main";
const IN_STOCK = "en stock";
export const EMPTY_LIST = "# Courses\n";

const bullets = (markdown) => [...markdown.matchAll(/^[-*] (.+)$/gm)].map((match) => match[1].trim());

export function parseList(markdown) {
  return bullets(markdown).map((line) => {
    const cut = line.lastIndexOf(SOURCE);
    return cut === -1 ? { text: line, source: "" } : { text: line.slice(0, cut), source: line.slice(cut + SOURCE.length) };
  });
}

const clean = (text) => text.replace(/\s+/g, " ").replaceAll("·", "-").trim();
const toLine = ({ text, source }) => `- ${clean(text)}${source ? SOURCE + clean(source) : ""}`;

export function addItems(markdown, items) {
  const lines = items.map(toLine);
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

// "- moins 2 oignons · en stock": what the shopper already has. "moins" tells it from a recipe of that name.
const TAKEN_OFF = /^moins\s+/i;
// "- Gâteaux apéro : sans sésame · note": a remark on an article, which asks for nothing.
const NOTE = "note";
const NOTE_TEXT = /^(.+?) : (.+)$/;
function readItem({ text, source }) {
  const remark = source === NOTE && text.match(NOTE_TEXT);
  if (remark) return { name: remark[1], amount: null, unit: "", stock: false, note: remark[2] };
  const stock = source === IN_STOCK && TAKEN_OFF.test(text);
  return { ...parseArticle(stock ? text.replace(TAKEN_OFF, "") : text), stock };
}

// "- 2 oignons · Potage (2026-12-23 soir)": put there by a planned meal, so it can follow that meal.
const MEAL = / \(\d{4}-\d{2}-\d{2} (midi|soir)\)$/;
const labelOf = (source) => source.replace(MEAL, "") || BY_HAND;
export const mealSource = (title, meal) => clean(`${title} (${meal})`);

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

const sumsOf = ({ amounts }) => new Map(amounts);
export const formatStock = (have) => formatSums(sumsOf(have));

function subtract(need, have) {
  const left = sumsOf(need);
  for (const [unit, amount] of have.amounts) addTo(left, unit, -amount);
  return left;
}

// need and have: { amounts: [[unit, amount]], unmeasured }, unmeasured being the lines without a quantity.
export function isEnough(need, have, weight) {
  const left = subtract(need, have);
  if (weight) {
    left.set("g", (left.get("g") ?? 0) + (left.get("") ?? 0) * weight);
    left.delete("");
  }
  return have.unmeasured >= need.unmeasured && [...left.values()].every((amount) => amount < 0.001);
}

// What a typed quantity covers, or null when it cannot be compared with what is needed.
export function stockOf({ need, weight }, { amount, unit }) {
  const units = need.amounts.map(([known]) => known);
  const comparable = weight && units.some((known) => known === "" || known === "g") ? ["", "g", ...units] : units;
  if (!comparable.includes(unit)) return null;
  const have = { amounts: [[unit, amount]], unmeasured: 0 };
  return isEnough({ ...need, unmeasured: 0 }, have, weight) ? { ...have, unmeasured: need.unmeasured } : have;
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

// The units offered next to the quantity field, "" being a count. Others can still be typed.
export const UNIT_CHOICES = ["", "g", "kg", "cl", "l"];

// The unit as written, "kg" where parseQuantity gives g. Null when the text is not one quantity.
export const writtenUnit = (text) => (parseQuantity(text) ? findQuantity(text).unit.toLowerCase() : null);

// "500" in g is "500 g", "500 g" in kg is "500 kg": the unit is corrected, not converted. Null without one quantity.
export function withUnit(text, unit) {
  if (!parseQuantity(text)) return null;
  return `${formatNumber(findQuantity(text).numbers[0], 2)} ${unit}`.trim();
}

// One press on − or +: 1 for a count, a step that suits the amount for a weight or a volume.
export function stepQuantity({ amount, unit }, direction) {
  const reference = direction < 0 ? amount - 0.001 : amount;
  const step = !unit || reference < 20 ? 1 : reference < 100 ? 5 : reference < 1000 ? 50 : 100;
  return { amount: Math.max(1, amount + direction * step), unit };
}

// [{ name: aisle, articles: [{ key, name, total, parts: [{ amount, source }], ... }] }], in aisle order.
// One ingredient is one article, however it was added and with or without a quantity.
// The total is what is left to buy; an article fully in stock says so and gives the quantity needed.
export function groupByAisle(items, aisles) {
  const articles = new Map();
  for (const item of items) {
    const { name, amount, unit, stock, note } = readItem(item);
    const id = articleId(name);
    if (!articles.has(id)) {
      articles.set(id, { id, name, sources: new Map(), written: new Map(), needed: new Map(), had: new Map(), need: 0, have: 0, note: "" });
    }
    const article = articles.get(id);
    if (note) {
      article.note = note;
      continue;
    }
    if (amount === null) article[stock ? "have" : "need"] += 1;
    else addTo(stock ? article.had : article.needed, unit, amount);
    if (stock) continue;
    const label = labelOf(item.source);
    if (!article.sources.has(label)) {
      article.sources.set(label, new Map());
      article.written.set(label, item.source);
    }
    if (amount !== null) addTo(article.sources.get(label), unit, amount);
  }
  const groups = new Map([...aisles.map((aisle) => aisle.name), UNSORTED].map((name) => [name, []]));
  for (const { id, name, sources, written, needed, had, note, ...unmeasured } of articles.values()) {
    if (!sources.size) continue;
    const { aisle, weight } = findKnown(name, aisles);
    const need = { amounts: [...needed], unmeasured: unmeasured.need };
    const have = { amounts: [...had], unmeasured: unmeasured.have };
    const stocked = had.size > 0 || have.unmeasured > 0;
    const inStock = stocked && isEnough(need, have, weight);
    let left = inStock ? needed : subtract(need, have);
    // More than enough of one unit does not reduce another, unless the weight of a piece links them.
    if (stocked && !weight) left = new Map([...left].filter(([, amount]) => amount > 0));
    const total = formatTotal(left, weight);
    const parts = [...sources].map(([label, amounts]) => describeShare(label, amounts));
    // One per part, in the same order: what it is for, as written in the file. Null for a reduction, which is for nothing.
    const origins = [...sources].map(([label, amounts]) =>
      ([...amounts.values()].some((amount) => amount < -0.001) ? null : { label, source: written.get(label) }));
    if (stocked) parts.push({ amount: "", source: `${formatStock(have)} ${IN_STOCK}`.trim() });
    groups.get(aisle).push({
      // What was asked for is part of the key: a ticked article comes back unticked when more is needed.
      key: `${id}|${total}|${Math.max(0, need.unmeasured - have.unmeasured)}`,
      id,
      weight,
      name: needed.has("") ? agree(name, (left.get("") ?? 0) > 1) : name,
      total,
      parts,
      origins,
      note,
      need,
      needTotal: formatTotal(needed, weight),
      have,
      haveTotal: formatStock(have),
      inStock,
    });
  }
  return [...groups].filter(([, list]) => list.length).map(([name, list]) => ({ name, articles: list }));
}

const idOf = (line) => {
  const [item] = parseList(line);
  return item ? articleId(readItem(item).name) : null;
};

export const idOfText = (text) => idOf(`- ${text}`);

const isNote = (line) => parseList(line).some((item) => readItem(item).note);

export const hasArticle = (markdown, text) =>
  markdown.split("\n").some((line) => idOf(line) === idOfText(text) && !isNote(line));

export const articleItems = (markdown, id) =>
  parseList(markdown.split("\n").filter((line) => idOf(line) === id).join("\n"));

export const removeArticle = (markdown, id) => markdown.split("\n").filter((line) => idOf(line) !== id).join("\n");

// Gives an article back the exact lines it had, none meaning that it was not there. Others are untouched.
export function restoreArticle(markdown, id, items) {
  const lines = markdown.split("\n");
  const index = lines.findIndex((line) => idOf(line) === id);
  if (index === -1) return items.length ? addItems(markdown, items) : markdown;
  const others = (part) => part.filter((line) => idOf(line) !== id);
  return [...lines.slice(0, index), ...items.map(toLine), ...others(lines.slice(index))].join("\n");
}

// Says what a share of an article is for. from: its label as shown; to: a source, "" being by hand.
// Next to a quantity for the same source, a line without one says nothing more: it goes.
export function moveShare(markdown, { id, from, to }) {
  const read = (line) => {
    const [item] = idOf(line) === id ? parseList(line) : [];
    return item && !readItem(item).stock && !readItem(item).note ? { ...item, measured: readItem(item).amount !== null } : null;
  };
  const lines = markdown.split("\n").map((line) => {
    const item = read(line);
    return item && labelOf(item.source) === from ? toLine({ text: item.text, source: to }) : line;
  });
  const there = lines.filter((line) => read(line)?.source === clean(to));
  const kept = there.find((line) => read(line).measured) ? null : there[0];
  const stays = (line, index) => !there.includes(line) || read(line).measured || (line === kept && lines.indexOf(line) === index);
  // Written where the article was first named: it does not move on the screen.
  const first = lines.findIndex((line) => idOf(line) === id);
  const own = lines.filter((line, index) => idOf(line) === id && stays(line, index));
  return lines.flatMap((line, index) => (index === first ? own : idOf(line) === id ? [] : [line])).join("\n");
}

export const hasSource = (markdown, source) => parseList(markdown).some((item) => item.source === source);

// The articles whose lines differ between two lists: [{ id, name }].
export function changedArticles(before, after) {
  const names = new Map();
  for (const item of [...parseList(after), ...parseList(before)]) {
    const { name } = readItem(item);
    names.set(articleId(name), name);
  }
  const lines = (markdown, id) => articleItems(markdown, id).map(toLine).join("\n");
  return [...names].filter(([id]) => lines(before, id) !== lines(after, id)).map(([id, name]) => ({ id, name }));
}

// Makes the list follow one planned meal. dishes: [{ source, texts, added }], texts being null when the recipe
// cannot be read. A dish just added brings all its ingredients. For the others only the lines still there are
// adjusted: what was removed by hand, or bought and cleared, does not come back.
export function setMealItems(markdown, meal, dishes) {
  const lines = markdown.split("\n");
  const sourceOf = (line) => parseList(line)[0]?.source ?? "";
  const mine = lines.filter((line) => sourceOf(line).endsWith(` (${meal})`));
  if (!mine.length && !dishes.some(({ added }) => added)) return markdown;
  const items = dishes.flatMap(({ source, texts, added }) => {
    const present = mine.filter((line) => sourceOf(line) === source);
    if (!present.length && !added) return [];
    // A quantity given by hand to an ingredient the recipe does not measure is kept.
    const measured = new Set(present.filter((line) => readItem(parseList(line)[0]).amount !== null).map(idOf));
    const asked = (texts ?? []).filter((text) => readItem({ text, source }).amount !== null || !measured.has(idOfText(text)))
      .map((text) => ({ text, source }));
    if (!present.length) return asked;
    const kept = new Set(present.map(idOf));
    const known = new Set(asked.map(({ text }) => idOfText(text)));
    return [...present.filter((line) => !known.has(idOf(line))).flatMap(parseList),
      ...asked.filter(({ text }) => kept.has(idOfText(text)))];
  });
  const rest = lines.filter((line) => !mine.includes(line)).join("\n");
  const updated = items.length ? addItems(rest, items) : rest;
  return [...new Set(mine.map(idOf))].reduce(dropVoidReduction, updated);
}

// "moins 1 oignon" means nothing once no recipe asks for onions any more, and neither does a note about them.
function dropVoidReduction(markdown, id) {
  const sums = new Map();
  let unmeasured = false;
  for (const item of articleItems(markdown, id)) {
    const { amount, unit, stock, note } = readItem(item);
    if (stock || note) continue;
    if (amount === null) unmeasured = true;
    else addTo(sums, unit, amount);
  }
  if (unmeasured || [...sums.values()].some((amount) => amount > 0.001)) return markdown;
  const isReduction = ({ text, source }) => !source && TAKEN_OFF.test(text);
  return markdown.split("\n").filter((line) => !(idOf(line) === id && (isNote(line) || parseList(line).some(isReduction)))).join("\n");
}

// "2 oignons", "250 g de lentilles", "160 g d'huile".
function withQuantity(name, amount, unit, written) {
  if (!unit) return `${written} ${agree(name, amount > 1)}`;
  return `${written} ${/^[aeiouyàâéèêëîïôœù]/i.test(name) ? `d'${name}` : `de ${name}`}`;
}

// "500 g de chicons", or "courgettes : 2 + 1,6 kg" when there is more than one quantity.
function describeArticle({ name, total, note }) {
  const quantity = parseQuantity(total);
  // "Concombre" opens a line, not "1 concombre". "Saint Môret" is a proper name.
  const inner = /\p{Lu}/u.test(name.slice(1)) ? name : name.charAt(0).toLowerCase() + name.slice(1);
  const text = quantity ? withQuantity(inner, quantity.amount, quantity.unit, total) : total ? `${name} : ${total}` : name;
  return `- ${text}${note && ` (${note})`}`;
}

// The message sent to someone else: plain text, readable in any app. groups: as groupByAisle gives them.
export const shareText = (groups) =>
  ["Courses", ...groups.map(({ name, articles }) => [name, ...articles.map(describeArticle)].join("\n"))].join("\n\n");

// Says what the shopper has of an article: { amounts, unmeasured }, or null for nothing. It replaces what was
// said before. Only what is covered is written, so whatever is added later still shows up.
export function setStock(markdown, { id, name }, have) {
  const isStock = (line) => parseList(line).some((item) => readItem(item).stock);
  const lines = markdown.split("\n").filter((line) => !(idOf(line) === id && isStock(line)));
  const rest = lines.join("\n");
  // Removed meanwhile, from another device: its stock is of no use.
  if (!have || !lines.some((line) => idOf(line) === id)) return rest;
  // Written in full, never as "1,58 kg": a rounded stock would leave a few grams to buy.
  const exact = (amount, unit) => `${String(Number(amount.toFixed(4))).replace(".", ",")}${unit && ` ${unit}`}`;
  const texts = [
    ...have.amounts.filter(([, amount]) => amount > 0)
      .map(([unit, amount]) => withQuantity(name, amount, unit, exact(amount, unit))),
    ...Array(have.unmeasured).fill(name),
  ];
  return texts.length ? addItems(rest, texts.map((text) => ({ text: `moins ${text}`, source: IN_STOCK }))) : rest;
}

// Replaces the note of an article, an empty text removing it. Written after its other lines.
export function setNote(markdown, { id, name }, text) {
  const lines = markdown.split("\n").filter((line) => !(idOf(line) === id && isNote(line)));
  const last = lines.findLastIndex((line) => idOf(line) === id);
  // Removed meanwhile, from another device: its note is of no use.
  if (last !== -1 && clean(text)) lines.splice(last + 1, 0, toLine({ text: `${name.replace(/\s*:\s*/g, " ")} : ${text}`, source: NOTE }));
  return lines.join("\n");
}

// The one thing an article is for, when it can carry the whole quantity. A planned dish keeps the share its recipe
// measures, so the list can still follow the meal.
function soleSource(items) {
  const asked = items.filter((item) => item.source && !readItem(item).stock && !readItem(item).note);
  const [source, ...others] = new Set(asked.map((item) => item.source));
  if (!source || others.length) return null;
  return MEAL.test(source) && asked.some((item) => readItem(item).amount !== null) ? null : source;
}

// Makes the total of an article the given quantity. For a single thing, that thing carries it all. Otherwise the
// difference goes to a line without a source, so each recipe's share stays visible. Stock lines are kept.
export function setQuantity(markdown, { id, name, weight }, target) {
  const lines = markdown.split("\n");
  // Removed meanwhile, from another device: a late change does not bring it back.
  const first = lines.findIndex((line) => idOf(line) === id);
  if (first === -1) return markdown;
  const sole = soleSource(articleItems(markdown, id));
  const difference = new Map([[target.unit, target.amount]]);
  const replaced = new Set();
  lines.forEach((line, index) => {
    if (idOf(line) !== id) return;
    const [item] = parseList(line);
    if (!item.source || item.source === sole) return replaced.add(index);
    const { amount: read, unit, stock } = readItem(item);
    if (read === null) return;
    const amount = stock ? -read : read;
    // A weight asked for, over a recipe counted in pieces: the pieces count for what they weigh.
    if (target.unit === "g" && unit === "" && weight) addTo(difference, "g", -amount * weight);
    else addTo(difference, unit, -amount);
  });
  const written = [...difference].filter(([, amount]) => !isZero(amount)).map(([unit, amount]) => {
    const size = Math.abs(amount);
    const text = `${amount < 0 ? "moins " : ""}${withQuantity(name, size, unit, formatAmount(size, unit))}`;
    return toLine({ text, source: sole ?? "" });
  });
  // Written where the article was, after the shares that are kept: it does not move on the screen.
  const kept = lines.filter((line, index) => idOf(line) === id && !replaced.has(index));
  return lines.flatMap((line, index) => (index === first ? [...kept, ...written] : idOf(line) === id ? [] : [line])).join("\n");
}
