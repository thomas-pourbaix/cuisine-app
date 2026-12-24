import { marked } from "../vendor/marked.js";
import DOMPurify from "../vendor/purify.js";
import {
  addItems, articleItems, changedArticles, EMPTY_LIST, formatStock, groupByAisle, hasArticle, hasSource, idOfText, isEnough,
  mealSource, moveShare, parseAisles, parseList, parseQuantity, restoreArticle, setMealItems, setNote, setQuantity, setStock, shareText, stepQuantity, stockOf,
  UNIT_CHOICES, withUnit, writtenUnit,
} from "./courses.js";
import { addNote, AISLES, LIST, listRecipes, MENUS, readOptional, readRecipe, updateList, updateMenus } from "./github.js";
import { mealName, nextDays, readMeal, setMeal, shortDay, SLOTS } from "./menus.js";
import { localDate, recipeTitle, splitFrontMatter } from "./recipe.js";
import { formatNumber, recipeServings, roundedQuantity, scaleLine, scaleQuantity, shoppingLine } from "./scale.js";

const $ = (id) => document.getElementById(id);
const TOKEN = "cuisine:token";
const CHECKABLE = ["Ingrédients", "Déroulé"];
const COURSES = "courses";
const PLAN = "menus";
let currentPath = null;
let currentTitle = "";
let currentFactor = 1;
let ingredients = [];
let aisles = [];
let savedList = "";
// Quantities (target), stock (have) and whole articles (items) changed on screen and not saved yet, in the order they were made. Kept on
// the device: a closed tab or a shop without network loses nothing, they are sent the next time the list is opened.
const PENDING = "cuisine:pending";
// Pairs come from the previous version of the page.
let pending = JSON.parse(localStorage.getItem(PENDING) ?? "[]")
  .map((change) => (Array.isArray(change) ? { id: change[0], ...change[1] } : change));
// The inventory being taken, by article: { name, have }. Applied only once it is finished.
const INVENTORY = "cuisine:inventory";
const inventory = new Map(JSON.parse(localStorage.getItem(INVENTORY) ?? "[]"));
// The aisles last shared, by name: the same ones are offered ticked the next time.
const SHARED = "cuisine:shared";
let takingStock = false;
// What Cmd+Z undoes, latest last: { undo, scope, list }. Kept until the page is closed, for changes to the list only.
let history = [];
let replaying = false;
// Recipes by path, for the plan: { title, servings, ingredients }.
let recipes = new Map();
let savedMenus = "";
// Meals changed on screen and not saved yet, by "2026-12-23 soir". Kept on the device like the list's changes.
const MEALS = "cuisine:menus";
const pendingMeals = new Map(JSON.parse(localStorage.getItem(MEALS) ?? "[]"));
// The page says that a change could not be saved: any other message outlives the save.
let mealsUnsaved = false;
// The meal whose settings are open, and whether a dish is being added to it.
let openMeal = null;
let adding = false;
let saveTimer;
let writes = Promise.resolve();

const token = () => localStorage.getItem(TOKEN);
const checksKey = (path) => `cuisine:checks:${path}`;
const scaleKey = (path) => `cuisine:scale:${path}`;
const draftKey = (path) => `cuisine:draft:${path}`;

function show(section) {
  for (const id of ["setup", "list", "recipe", "courses", "menus"]) $(id).hidden = id !== section;
  setHistory(history);
}

function say(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function explain(error) {
  if (error.status === 401) return "Clé refusée : elle est fausse ou expirée.";
  if (error.status === 403) return "GitHub refuse : la clé n'a pas le droit nécessaire, ou trop de requêtes.";
  if (error.status === 404) return "Introuvable : la clé n'a pas accès au dépôt, ou la recette n'existe plus.";
  if (error.status) return `GitHub a répondu une erreur ${error.status}.`;
  return "GitHub est injoignable : vérifie le réseau.";
}

function makeCheckable(path) {
  const checked = new Set(JSON.parse(localStorage.getItem(checksKey(path)) ?? "[]"));
  for (const heading of $("content").querySelectorAll("h2")) {
    if (!CHECKABLE.includes(heading.textContent.trim())) continue;
    for (let el = heading.nextElementSibling; el && el.tagName !== "H2"; el = el.nextElementSibling) {
      for (const item of el.querySelectorAll("li")) {
        // Identified by its text: positions move when the recipe is edited.
        const key = item.textContent.trim();
        if (heading.textContent.trim() === "Ingrédients") ingredients.push(key);
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = checked.has(key);
        box.addEventListener("change", () => {
          const before = !box.checked;
          record({ undo: () => setTicks([box], before) });
          box.checked ? checked.add(key) : checked.delete(key);
          localStorage.setItem(checksKey(path), JSON.stringify([...checked]));
        });
        const text = document.createElement("span");
        text.append(...item.childNodes);
        const label = document.createElement("label");
        label.append(box, text);
        item.append(label);
        item.classList.add("checkable");
      }
    }
  }
}

// One stepper: in people when the recipe says how many it serves, else a plain multiplier.
// Runs after makeCheckable, so ticks stay tied to the text written in the recipe.
function makeScalable(path, servings) {
  const heading = [...$("content").querySelectorAll("h2")].find((h) => h.textContent.trim() === "Ingrédients");
  if (!heading) return;
  const items = [];
  for (let el = heading.nextElementSibling; el && el.tagName !== "H2"; el = el.nextElementSibling) {
    for (const span of el.querySelectorAll(".checkable span")) {
      const nodes = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      while (nodes.nextNode()) {
        const node = nodes.currentNode;
        if (scaleQuantity(node.data, 2) === node.data) continue;
        // The rounding sits right after the quantity: "33 g (≈ 35 g) de beurre".
        const hint = document.createTextNode("");
        const rest = document.createTextNode("");
        node.after(hint, rest);
        items.push({ node, hint, rest, text: node.data });
        break;
      }
    }
  }
  if (!items.length) return;

  const base = servings ?? 1;
  const step = servings ? 1 : 0.5;
  const stored = Number(localStorage.getItem(scaleKey(path)));
  let value = stored >= step ? stored : base;

  const button = (text, label, change) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = text;
    element.setAttribute("aria-label", label);
    element.addEventListener("click", () => {
      const before = value;
      record({ undo: () => setValue(before) });
      setValue(Math.max(step, value + change));
    });
    return element;
  };
  const setValue = (next) => {
    value = next;
    if (value === base) localStorage.removeItem(scaleKey(path));
    else localStorage.setItem(scaleKey(path), value);
    update();
  };
  const less = button("−", "Diminuer les quantités", -step);
  const more = button("+", "Augmenter les quantités", step);
  const output = document.createElement("output");
  function update() {
    const factor = value / base;
    currentFactor = factor;
    closeShop();
    const multiplier = `× ${formatNumber(factor, 2)}`;
    output.textContent = servings ? `${value} personne${value > 1 ? "s" : ""} (${multiplier})` : multiplier;
    less.disabled = value <= step;
    for (const { node, hint, rest, text } of items) {
      const line = scaleLine(text, factor);
      node.data = line.quantity;
      rest.data = line.rest;
      const rounded = roundedQuantity(text, factor);
      // Non-breaking spaces: the rounding stays on the line of its quantity, "3 ½" in one piece.
      hint.data = rounded ? `\u00a0(${rounded.replaceAll(" ", "\u00a0")})` : "";
    }
  }
  update();
  const control = document.createElement("div");
  control.className = "scale";
  control.setAttribute("role", "group");
  control.setAttribute("aria-label", "Quantités");
  control.append(less, output, more);
  heading.after(control);
}

const toHtml = (markdown) => DOMPurify.sanitize(marked.parse(splitFrontMatter(markdown).body));

// The same lines as the ones ticked on the recipe page.
function readIngredients(markdown) {
  const page = document.createElement("template");
  page.innerHTML = toHtml(markdown);
  const heading = [...page.content.querySelectorAll("h2")].find((h) => h.textContent.trim() === "Ingrédients");
  const lines = [];
  for (let el = heading?.nextElementSibling; el && el.tagName !== "H2"; el = el.nextElementSibling) {
    lines.push(...[...el.querySelectorAll("li")].map((item) => item.textContent.trim()));
  }
  return lines;
}

async function loadRecipes() {
  const paths = await listRecipes(token());
  const read = await Promise.all(paths.map(async (path) => {
    const { markdown } = await readRecipe(token(), path);
    return [path, { title: recipeTitle(markdown, path), servings: recipeServings(markdown), ingredients: readIngredients(markdown) }];
  }));
  recipes = new Map(read.sort(([, a], [, b]) => a.title.localeCompare(b.title, "fr")));
}

function render(path, markdown) {
  $("content").innerHTML = toHtml(markdown);
  for (const table of $("content").querySelectorAll("table")) {
    const wrapper = document.createElement("div");
    wrapper.className = "table";
    wrapper.tabIndex = 0;
    table.replaceWith(wrapper);
    wrapper.append(table);
  }
  // The boxes they point to are gone.
  setHistory(history.filter(({ list }) => list));
  ingredients = [];
  currentFactor = 1;
  makeCheckable(path);
  closeShop();
  $("shop").hidden = !ingredients.length;
  makeScalable(path, recipeServings(markdown));
  document.title = currentTitle = recipeTitle(markdown, "Cuisine");
}

async function openList() {
  await loadRecipes();
  if (currentPath !== null) return;
  $("recipes").replaceChildren(...[...recipes].map(([path, { title }]) => {
    const link = document.createElement("a");
    link.href = `#${encodeURIComponent(path)}`;
    link.textContent = title;
    const item = document.createElement("li");
    item.append(link);
    return item;
  }));
  document.title = "Cuisine";
  show("list");
}

function closeShop() {
  $("shop-form").hidden = true;
  $("shop").hidden = false;
}

function checkbox(checked, onChange) {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  if (onChange) box.addEventListener("change", () => onChange(box.checked));
  return box;
}

function element(tag, ...children) {
  const result = document.createElement(tag);
  result.append(...children);
  return result;
}

function applyChange(markdown, change) {
  if (change.dishes) return setMealItems(markdown, change.meal, change.dishes);
  if (change.items) return restoreArticle(markdown, change.id, change.items);
  if (change.from) return moveShare(markdown, change);
  if (change.note !== undefined) return setNote(markdown, change, change.note);
  return change.target ? setQuantity(markdown, change, change.target) : setStock(markdown, change, change.have);
}

const applyPending = (markdown, changes) => changes.reduce(applyChange, markdown);

// What the shopper sees: the saved list with the changes still on their way.
const shownList = () => applyPending(savedList, pending);

const storePending = () => localStorage.setItem(PENDING, JSON.stringify(pending));

const storeInventory = () => localStorage.setItem(INVENTORY, JSON.stringify([...inventory]));

const kindOf = (change) => ["items", "dishes", "from", "note", "target"].find((kind) => change[kind] !== undefined) ?? "have";

// A quantity to buy depends on the stock known at that time: only the article's latest change can be replaced.
function addPending(change) {
  // The whole article is given: whatever was waiting for it no longer counts.
  if (change.items) pending = pending.filter(({ id }) => id !== change.id);
  const last = pending.findLast(({ id }) => id === change.id);
  // Changes to a meal build on each other: all are kept, in order.
  const replaced = last && ["target", "have", "note"].includes(kindOf(change)) && kindOf(last) === kindOf(change);
  pending = replaced ? pending.map((other) => (other === last ? change : other)) : [...pending, change];
  storePending();
}

const scope = () => (takingStock && currentPath === COURSES ? "inventory" : currentPath);

// A change to the list is undone where it shows: on the list, or on the recipe that was just added.
function undoable() {
  const entry = history.at(-1);
  return entry && (entry.scope === scope() || (entry.list && scope() === COURSES)) ? entry : null;
}

function setHistory(entries) {
  history = entries;
  for (const button of document.querySelectorAll(".undo")) button.hidden = !undoable();
}

function record(entry) {
  if (!replaying) setHistory([...history, { scope: scope(), ...entry }]);
}

// To call before the change: remembers these articles as they are in the given list.
function listEntry(articles, markdown = shownList(), label = "") {
  const before = articles.map(({ id, name }) => ({ id, name, items: articleItems(markdown, id) }));
  return {
    list: true,
    undo() {
      before.forEach(addPending);
      saveSoon();
      const names = before.length > 3 ? `${before.length} articles` : before.map(({ name }) => name).join(", ");
      if (currentPath === COURSES) renderCourses();
      const status = { [COURSES]: "courses-status", [PLAN]: "menus-status" }[currentPath] ?? "shop-status";
      say($(status), `Annulé (${label || names}).`);
    },
  };
}

function setTicks(boxes, on) {
  for (const box of boxes) {
    box.checked = on;
    box.dispatchEvent(new Event("change"));
  }
}

function undoEntry(entry) {
  setHistory(history.filter((other) => other !== entry));
  replaying = true;
  try { entry.undo(); } finally { replaying = false; }
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(savePending, 1200);
}

// One write at a time, in the order they were asked for.
function write(change, message) {
  const result = writes.then(async () => { savedList = await updateList(token(), change, message); });
  writes = result.catch(() => {});
  return result;
}

const applyMeals = (markdown, meals) => [...meals].reduce((plan, [key, meal]) => setMeal(plan, key, meal), markdown);

const storeMeals = () => localStorage.setItem(MEALS, JSON.stringify([...pendingMeals]));

async function saveMeals() {
  if (!pendingMeals.size) return;
  const batch = new Map(pendingMeals);
  const result = writes.then(async () => {
    savedMenus = await updateMenus(token(), (markdown) => applyMeals(markdown, batch), [...batch.keys()].map(mealName).join(" ; "));
  });
  writes = result.catch(() => {});
  await result;
  for (const [key, meal] of batch) if (pendingMeals.get(key) === meal) pendingMeals.delete(key);
  storeMeals();
}

async function savePending() {
  clearTimeout(saveTimer);
  if (!token()) return;
  const results = await Promise.allSettled([saveMeals(), saveList()]);
  if (currentPath !== PLAN) return;
  const failed = results.find(({ status }) => status === "rejected");
  if (failed) say($("menus-status"), `Changement gardé sur cet appareil, pas encore enregistré. ${explain(failed.reason)}`);
  else if (mealsUnsaved) say($("menus-status"), "");
  mealsUnsaved = Boolean(failed);
}

async function saveList() {
  if (!pending.length) return;
  const batch = pending;
  const names = (kept) => [...new Set(batch.filter(kept).map(({ name }) => name))].join(", ");
  const [changed, removed, restored] = [names(({ target }) => target), names(({ items }) => items && !items.length),
    names(({ items }) => items?.length)];
  const message = [changed && `quantité modifiée (${changed})`, removed && `retiré (${removed})`,
    restored && `annulation (${restored})`, names(({ from }) => from) && `rattaché (${names(({ from }) => from)})`,
    names(({ note }) => note !== undefined) && `note (${names(({ note }) => note !== undefined)})`,
    batch.some(({ dishes }) => dishes) && "menus", batch.some((change) => kindOf(change) === "have") && "inventaire"];
  try {
    await write((markdown) => applyPending(markdown, batch), message.filter(Boolean).join(", "));
    pending = pending.filter((change) => !batch.includes(change));
    storePending();
    // Never redraw under a field being typed in, nor an inventory being taken.
    if (currentPath === COURSES && !takingStock && !document.activeElement?.matches("#aisles input[type=text], #aisles select")) renderCourses();
    if (currentPath === COURSES) say($("courses-status"), "");
  } catch (error) {
    if (currentPath === COURSES) say($("courses-status"), `Changement gardé sur cet appareil, pas encore enregistré. ${explain(error)}`);
    throw error;
  }
}

// Repeated presses make one save, hence one commit.
function changeQuantity(article, target, delay = 0) {
  record(listEntry([article]));
  addPending({ id: article.id, name: article.name, weight: article.weight, target });
  const redraw = () => { if (currentPath === COURSES && !takingStock) renderCourses(); };
  delay ? setTimeout(redraw, delay) : redraw();
  saveSoon();
}

function iconButton(content, label, onPress) {
  const button = element("button", content);
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.addEventListener("click", onPress);
  return button;
}

function quantityControl(article) {
  const { name, total } = article;
  const current = parseQuantity(total);
  // The unit of a number typed without one: the one shown, until another is pressed.
  let unit = writtenUnit(total) ?? "";
  const field = document.createElement("input");
  const read = () => parseQuantity(field.value, unit && `1 ${unit}`);
  field.type = "text";
  field.value = total;
  field.autocomplete = "off";
  field.enterKeyHint = "done";
  field.setAttribute("aria-label", `Quantité de ${name}`);
  field.addEventListener("focus", () => field.select());
  field.addEventListener("keydown", (event) => { if (event.key === "Enter") field.blur(); });
  field.addEventListener("input", () => markUnit());
  // Not "change", which does not see a unit written by a button.
  // Leaving the field may be a press on another button: redrawing at once would swallow that press.
  field.addEventListener("blur", () => {
    if (field.value === total) return;
    const target = read();
    if (target && target.amount > 0) return changeQuantity(article, target, 200);
    field.value = total;
    say($("courses-status"), "Quantité non comprise. Écris par exemple 3, 160 g ou 1,5 l.");
  });
  const step = (direction) => () => {
    const typed = read() ?? current;
    changeQuantity(article, typed ? stepQuantity(typed, direction) : { amount: 1, unit: "" });
  };
  const less = iconButton("−", `Diminuer ${name}`, step(-1));
  const more = iconButton("+", `Augmenter ${name}`, step(1));
  less.disabled = !current || current.amount <= 1;

  const choices = UNIT_CHOICES.map((choice) => {
    const button = element("button", choice || "pièces");
    button.type = "button";
    // The keyboard types the unit: Tab still goes from the field to the next button.
    button.tabIndex = -1;
    // The field keeps the focus, hence the units stay shown and the phone keyboard open.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      unit = choice;
      const text = withUnit(field.value, unit);
      // Without a number yet, the unit waits for it.
      text ? field.value = text : field.select();
      markUnit();
    });
    return button;
  });
  function markUnit() {
    const shown = writtenUnit(field.value) || unit;
    choices.forEach((button, index) => button.setAttribute("aria-pressed", String(UNIT_CHOICES[index] === shown)));
  }
  markUnit();
  const units = element("div", ...choices);
  units.className = "units";
  units.setAttribute("role", "group");
  units.setAttribute("aria-label", `Unité de ${name}`);

  // "2 + 1,6 kg" has no single number to step: only typing says which one is meant.
  const control = !current && total ? element("div", field, units) : element("div", less, field, more, units);
  control.className = "steps";
  return control;
}

// What an article can be for: names shared by several articles, then the meals of the week, then the recipes.
// A name used once is a remark about that article: it is offered there only.
function fillChoices(select) {
  const current = select.value || select.dataset.source;
  const seen = new Set([""]);
  const group = (choices) => {
    const options = choices.filter(([source]) => !seen.has(source) && seen.add(source)).map(([source, text]) => new Option(text, source));
    return options.length ? [document.createElement("hr"), ...options] : [];
  };
  const withMeal = (title, key) => `${title} (${shortDay(key.split(" ")[0])} ${key.split(" ")[1]})`;
  const origins = listArticles().flatMap(({ articles }) => articles).flatMap((article) => article.origins).filter(Boolean);
  const listed = origins.filter(({ source }) => source === current || origins.filter((other) => other.source === source).length > 1)
    .map(({ label, source }) => [source, source === label ? label : withMeal(label, source.slice(label.length + 2, -1))]);
  const planned = nextDays(localDate(), 7).flatMap((day) => SLOTS.map((slot) => `${day} ${slot}`))
    .flatMap((key) => shownMeal(key).dishes.map(({ title }) => [mealSource(title, key), withMeal(title, key)]));
  select.replaceChildren(new Option("À la main", ""), ...group(listed), ...group(planned),
    ...group([...recipes.values()].map(({ title }) => [title, title])));
  select.value = current;
}

// Read after the list is shown: the shop may have a poor network, and the list does not need them.
async function loadChoices() {
  try {
    const [plan] = await Promise.all([readOptional(token(), MENUS), loadRecipes()]);
    if (currentPath !== COURSES) return;
    savedMenus = plan?.markdown ?? "";
    for (const select of $("aisles").querySelectorAll("select")) if (select !== document.activeElement) fillChoices(select);
  } catch { /* What the list already names can still be chosen. */ }
}

// The text wraps and is read in full; the native list of choices lies over it, transparent.
function shareLine(article, index) {
  const { name, parts, origins } = article;
  const { amount, source } = parts[index];
  const line = element("div", element("span", source));
  line.className = "share";
  // Quantities are shown when they explain the total: 5 + 1, a reduction, some in stock. One packet for two dishes
  // has nothing to explain. Without one among others, the room is kept: names stay aligned.
  if (parts.filter((part, other) => part.amount || !origins[other]).length > 1) {
    const pill = element("strong", amount);
    pill.className = "pill";
    line.prepend(pill);
  }
  const origin = origins[index];
  if (!origin) return line;
  line.classList.add("choice");
  const select = document.createElement("select");
  select.dataset.source = origin.source;
  select.setAttribute("aria-label", `Pour quel plat : ${name}${index ? ` (${index + 1})` : ""}`);
  fillChoices(select);
  select.addEventListener("change", () => attach(article, origin.label, select.value));
  line.append(select);
  return line;
}

function changeNote({ id, name }, note) {
  record(listEntry([{ id, name }]));
  addPending({ id, name, note });
  // Leaving the field may be a press on another button: redrawing at once would swallow that press.
  setTimeout(() => { if (currentPath === COURSES && !takingStock) renderCourses(); }, 200);
  saveSoon();
}

// The note under an article, and the button that opens it. The button stays: pressing it again changes the note.
function noteControls(article) {
  const { name, note } = article;
  const text = element("p", note);
  text.className = "remark";
  text.hidden = !note;
  const field = document.createElement("input");
  field.type = "text";
  field.className = "remark-field";
  field.hidden = true;
  field.autocomplete = "off";
  field.enterKeyHint = "done";
  field.placeholder = "Marque, magasin, à vérifier…";
  field.setAttribute("aria-label", `Note sur ${name}`);
  const close = () => {
    field.hidden = true;
    text.hidden = !text.textContent;
  };
  field.addEventListener("keydown", (event) => {
    if (event.key === "Escape") field.value = note;
    if (event.key === "Enter" || event.key === "Escape") field.blur();
  });
  field.addEventListener("blur", () => {
    const typed = field.value.replace(/\s+/g, " ").trim();
    text.textContent = typed;
    close();
    if (typed !== note) changeNote(article, typed);
  });
  const button = iconButton($("pencil").content.cloneNode(true), `${note ? "Modifier" : "Ajouter"} la note : ${name}`, () => {
    field.value = note;
    text.hidden = true;
    field.hidden = false;
    field.focus();
  });
  button.className = "bin";
  return { button, lines: [text, field] };
}

function attach({ id, name, key }, from, to) {
  record(listEntry([{ id, name }]));
  addPending({ id, name, from, to });
  // Still the same thing to buy: ticked, it stays ticked.
  const ticks = JSON.parse(localStorage.getItem(checksKey(LIST)) ?? "[]");
  const moved = listArticles().flatMap(({ articles }) => articles).find((article) => article.id === id);
  if (moved && ticks.includes(key)) {
    localStorage.setItem(checksKey(LIST), JSON.stringify([...new Set([...ticks, moved.key])]));
  }
  renderCourses();
  // Merged into another share, the list of choices just used is gone: its article keeps the focus.
  if (document.activeElement === document.body) {
    [...$("aisles").querySelectorAll("select")].find((el) => el.getAttribute("aria-label") === `Pour quel plat : ${moved?.name}`)?.focus();
  }
  saveSoon();
}

function removeFromList(article) {
  const { id, name } = article;
  record(listEntry([article]));
  addPending({ id, name, items: [] });
  inventory.delete(id);
  storeInventory();
  renderCourses();
  saveSoon();
  say($("courses-status"), `« ${name} » retiré.`);
}

const listArticles = () => groupByAisle(parseList(shownList()), aisles);

// Also clears what was said about it: it is asked for again in full.
function putBack({ id, name }) {
  record(listEntry([{ id, name }]));
  addPending({ id, name, have: null });
  renderCourses();
  savePending();
}

// Ticked, rather than a quantity typed: what is held is just what is needed.
const isTicked = (need, have) => JSON.stringify(need.amounts) === JSON.stringify(have.amounts);

function renderStock(articles) {
  $("stock").hidden = !articles.length;
  $("stock-title").textContent = `Déjà en stock (${articles.length})`;
  $("stock-items").replaceChildren(...articles.map((article) => {
    const { name, need, have } = article;
    const held = isTicked(need, have) ? article.needTotal : article.haveTotal;
    const back = iconButton("Remettre", `Remettre ${name} dans la liste`, () => putBack(article));
    return element("li", element("span", held ? `${name} : ${held}` : name), back);
  }));
}

function inventoryLine({ id, name, weight, need, needTotal, have }) {
  const measured = need.amounts.length > 0;
  let current = inventory.has(id) ? inventory.get(id).have : have;
  const field = document.createElement("input");
  const box = checkbox(false, (on) => keep(on ? need : null));
  const draw = () => {
    box.checked = Boolean(current) && isEnough(need, current, weight);
    // More than needed stays visible: the surplus counts for recipes added later.
    const plain = box.checked && isTicked(need, current);
    field.hidden = !measured || plain;
    field.value = current && !plain ? formatStock(current) : "";
    field.removeAttribute("aria-invalid");
  };
  const keep = (next) => {
    const before = inventory.get(id);
    record({ undo() {
      before ? inventory.set(id, before) : inventory.delete(id);
      storeInventory();
      say($("courses-status"), "");
      renderInventory();
    } });
    current = next;
    inventory.set(id, { name, have: next });
    storeInventory();
    say($("courses-status"), "");
    draw();
  };
  field.type = "text";
  field.autocomplete = "off";
  field.enterKeyHint = "done";
  field.placeholder = "j'en ai…";
  field.setAttribute("aria-label", `Quantité de ${name} en stock`);
  field.addEventListener("keydown", (event) => { if (event.key === "Enter") field.blur(); });
  field.addEventListener("change", () => {
    const typed = parseQuantity(field.value, needTotal);
    if (!field.value.trim() || typed?.amount === 0) return keep(null);
    const next = typed && stockOf({ need, weight }, typed);
    if (next) return keep(next);
    // Left as typed, and "Terminé" waits for it: nothing is dropped silently.
    field.setAttribute("aria-invalid", "true");
    say($("courses-status"), `« ${field.value} » : écris une quantité comparable à ${needTotal}, ou coche.`);
  });
  draw();
  const label = element("span", element("strong", name));
  if (needTotal) label.append(element("small", `il en faut ${needTotal}`));
  return element("li", element("label", box, label), field);
}

function renderInventory() {
  $("inventory-aisles").replaceChildren(...listArticles().flatMap(({ name, articles }) => {
    const list = element("ul", ...articles.map(inventoryLine));
    list.className = "articles";
    const heading = element("h2", element("span", name));
    // Names the column of fields; each field already says it to screen readers.
    if (articles.some(({ need }) => need.amounts.length)) {
      const column = element("small", "En stock");
      column.setAttribute("aria-hidden", "true");
      heading.append(column);
    }
    return [heading, list];
  }));
}

function showInventory(on) {
  takingStock = on;
  setHistory(history.filter((entry) => entry.scope !== "inventory"));
  $("inventory").hidden = !on;
  $("shopping").hidden = on;
  $("sharing").hidden = true;
  say($("courses-status"), "");
  on ? renderInventory() : renderCourses();
  scrollTo(0, 0);
}

function closeInventory() {
  inventory.clear();
  storeInventory();
  showInventory(false);
}

// What is still to buy: neither in stock nor ticked.
function articlesLeft() {
  const checked = new Set(JSON.parse(localStorage.getItem(checksKey(LIST)) ?? "[]"));
  return listArticles().map(({ name, articles }) => ({ name, articles: articles.filter(({ inStock, key }) => !inStock && !checked.has(key)) }))
    .filter(({ articles }) => articles.length);
}

const sharedAisles = () => JSON.parse(localStorage.getItem(SHARED) ?? "[]");
const sharedText = () => {
  const groups = articlesLeft().filter(({ name }) => sharedAisles().includes(name));
  return groups.length ? shareText(groups) : "";
};

// The message as written by the page: anything else in the field was retouched by hand, and is not replaced silently.
let writtenMessage = "";
const isRetouched = () => $("share-text").value !== writtenMessage;

function sizeMessage() {
  $("share-text").rows = $("share-text").value.split("\n").length + 1;
  $("share-send").disabled = !$("share-text").value.trim();
}

function writeMessage() {
  // Read back: the field may normalize what it is given.
  $("share-text").value = sharedText();
  writtenMessage = $("share-text").value;
  sizeMessage();
}

function renderSharing() {
  const chosen = sharedAisles();
  $("share-aisles").replaceChildren(...articlesLeft().map(({ name, articles }) => {
    const box = checkbox(chosen.includes(name), (on) => {
      if (isRetouched() && !confirm("Refaire le message avec ce choix de rayons ? Tes retouches seront perdues.")) {
        box.checked = !on;
        return;
      }
      const others = sharedAisles().filter((aisle) => aisle !== name);
      localStorage.setItem(SHARED, JSON.stringify(on ? [...others, name] : others));
      writeMessage();
    });
    const line = element("li", element("label", box, element("span", `${name} (${articles.length})`)));
    line.className = "checkable";
    return line;
  }));
  $("share-send").textContent = navigator.share ? "Partager" : "Copier la liste";
  if (!isRetouched()) writeMessage();
}

function renderCourses() {
  const focused = document.activeElement?.closest?.("#aisles") ? document.activeElement.getAttribute("aria-label") : null;
  const all = listArticles();
  const groups = all.map(({ name, articles }) => ({ name, articles: articles.filter(({ inStock }) => !inStock) }))
    .filter(({ articles }) => articles.length);
  renderStock(all.flatMap(({ articles }) => articles.filter(({ inStock }) => inStock)));
  const checked = new Set(JSON.parse(localStorage.getItem(checksKey(LIST)) ?? "[]"));
  $("aisles").replaceChildren(...groups.flatMap(({ name: aisle, articles }) => {
    const lines = articles.map((article) => {
      const { key, name, parts } = article;
      const box = checkbox(checked.has(key), (on) => {
        const store = (ticked) => {
          ticked ? checked.add(key) : checked.delete(key);
          localStorage.setItem(checksKey(LIST), JSON.stringify([...checked]));
        };
        store(on);
        record({ undo() { store(!on); renderCourses(); } });
      });
      const bin = iconButton($("bin").content.cloneNode(true), `Supprimer ${name}`, () => removeFromList(article));
      bin.className = "bin";
      const line = element("li", element("label", box, element("span", name)), quantityControl(article), bin);
      const shares = element("div", ...parts.map((_, index) => shareLine(article, index)));
      const { button, lines: remark } = noteControls(article);
      shares.append(...remark);
      shares.className = "shares";
      line.append(shares, button);
      return line;
    });
    const list = element("ul", ...lines);
    list.className = "articles";
    return [element("h2", aisle), list];
  }));
  // The button just pressed was redrawn: keyboard and screen reader users stay on it.
  if (focused) [...$("aisles").querySelectorAll("button, input, select")].find((el) => el.getAttribute("aria-label") === focused)?.focus();
  $("courses-empty").hidden = groups.length > 0;
  $("courses-empty").textContent = all.length ? "Plus rien à acheter : tout est en stock." : "La liste est vide.";
  $("clear").hidden = $("inventory-start").hidden = all.length === 0;
  $("share-start").hidden = groups.length === 0;
  if (!$("sharing").hidden) renderSharing();
  $("inventory-start").textContent = inventory.size ? "Reprendre l'inventaire" : "Faire l'inventaire";
}

async function openCourses() {
  // A change being saved must be in the list that is read.
  await writes;
  const [list, known] = await Promise.all([readOptional(token(), LIST), readOptional(token(), AISLES)]);
  if (currentPath !== COURSES) return;
  aisles = parseAisles(known?.markdown ?? "");
  savedList = list?.markdown ?? "";
  showInventory(false);
  savePending();
  document.title = "Liste de courses";
  show("courses");
  loadChoices();
  scrollTo(0, 0);
}

const shownMeal = (key) => pendingMeals.get(key) ?? readMeal(savedMenus, key);

// What a meal asks to buy. People drive every recipe that says how many it serves; the others keep their multiplier.
function mealDishes(key, { people, dishes }, before) {
  // A dish without a recipe asks for nothing, but keeps what was attached to it by hand.
  const titles = new Set(dishes.filter(({ path }) => path).map(({ title }) => title));
  return dishes.filter(({ title, path }) => path || !titles.has(title)).map(({ title, path, factor }) => {
    if (!path) return { source: mealSource(title, key), texts: [], added: false };
    const recipe = recipes.get(path);
    const scale = recipe?.servings && people ? people / recipe.servings : factor;
    return {
      source: mealSource(title, key),
      texts: recipe ? recipe.ingredients.map((text) => shoppingLine(text, scale)) : null,
      added: !before.dishes.some((dish) => dish.path === path),
    };
  });
}

function storeMeal(key, meal) {
  pendingMeals.set(key, meal);
  storeMeals();
}

// The plan and the shopping list change together, and are undone together.
function changeMeal(key, next) {
  const before = shownMeal(key);
  const list = shownList();
  const change = { id: `menus ${key}`, name: mealName(key), meal: key, dishes: mealDishes(key, next, before) };
  const entry = listEntry(changedArticles(list, applyChange(list, change)), list, mealName(key));
  addPending(change);
  storeMeal(key, next);
  const undoList = entry.undo;
  entry.undo = () => {
    storeMeal(key, before);
    undoList();
    if (currentPath === PLAN) renderMenus();
  };
  record(entry);
  say($("menus-status"), "");
  // Resizing a meal whose ingredients were bought or removed adds nothing: better said than guessed.
  const resized = change.dishes.length > 0 && change.dishes.every(({ added }) => !added) && next.dishes.length === before.dishes.length;
  if (resized && !change.dishes.some(({ source }) => hasSource(list, source))) {
    say($("menus-status"), "Les ingrédients de ce repas ne sont plus dans la liste de courses : elle n'a pas changé.");
  }
  renderMenus();
  saveSoon();
}

// A meal is read again from the file each time: dishes are told apart by what they are, not by reference.
const sameDish = (one, other) => one.title === other.title && one.path === other.path;

function addDish(key, dish) {
  const meal = shownMeal(key);
  adding = false;
  if (meal.dishes.some((other) => sameDish(other, dish))) return renderMenus();
  const people = meal.people ?? recipes.get(dish.path)?.servings ?? null;
  changeMeal(key, { people, dishes: [...meal.dishes, dish] });
}

function removeDish(key, dish) {
  const meal = shownMeal(key);
  changeMeal(key, { ...meal, dishes: meal.dishes.filter((other) => !sameDish(other, dish)) });
  say($("menus-status"), `« ${dish.title} » retiré.`);
}

function stepper(text, value, step, labels, onChange) {
  const less = iconButton("−", labels[0], () => onChange(value - step));
  const more = iconButton("+", labels[1], () => onChange(value + step));
  less.disabled = value <= step;
  const control = element("div", less, element("output", text), more);
  control.className = "steps";
  return control;
}

function dishLine(key, dish) {
  const { title, path, factor } = dish;
  const recipe = recipes.get(path);
  const name = element(path ? "a" : "span", title);
  if (path) {
    name.href = `#${encodeURIComponent(path)}`;
    // The recipe opens at the quantities of this meal.
    name.addEventListener("click", () => {
      const value = recipe?.servings ? shownMeal(key).people : factor;
      if (value) localStorage.setItem(scaleKey(path), value);
    });
  }
  const bin = iconButton($("bin").content.cloneNode(true), `Retirer ${title}, ${mealName(key)}`, () => removeDish(key, dish));
  bin.className = "bin";
  const line = element("li", name);
  if (recipe && !recipe.servings) {
    const meal = shownMeal(key);
    line.append(stepper(`× ${formatNumber(factor, 1)}`, factor, 0.5, [`Diminuer ${title}, ${mealName(key)}`, `Augmenter ${title}, ${mealName(key)}`],
      (next) => changeMeal(key, { ...meal, dishes: meal.dishes.map((other) => (sameDish(other, dish) ? { ...dish, factor: next } : other)) })));
  }
  line.append(bin);
  return line;
}

function dishForm(key) {
  const choice = document.createElement("select");
  choice.setAttribute("aria-label", "Choisir une recette");
  choice.append(new Option("Choisir une recette…", ""), ...[...recipes].map(([path, { title }]) => new Option(title, path)));
  choice.addEventListener("change", () => addDish(key, { title: recipes.get(choice.value).title, path: choice.value, factor: 1 }));
  const other = document.createElement("input");
  other.type = "text";
  other.autocomplete = "off";
  other.placeholder = "ou écrire : restes, resto…";
  other.setAttribute("aria-label", "Autre repas");
  const form = element("form", choice, other, element("button", "Ajouter"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = other.value.replace(/\s+/g, " ").trim();
    if (title) addDish(key, { title });
  });
  return form;
}

// One meal of the week at a glance; pressing it opens its settings under the line of its day.
function mealCell(key) {
  const { people, dishes } = shownMeal(key);
  const scaled = people && dishes.some(({ path }) => recipes.get(path)?.servings);
  const names = element("span", ...dishes.map(({ title }) => element("span", title)));
  names.className = "names";
  const label = [mealName(key), dishes.map(({ title }) => title).join(", ") || "rien de prévu", scaled && `${people} personnes`];
  const cell = iconButton(dishes.length ? names : "+", label.filter(Boolean).join(" : "), () => {
    openMeal = openMeal === key ? null : key;
    adding = false;
    if (!mealsUnsaved) say($("menus-status"), "");
    renderMenus();
    $("days").querySelector(".meal")?.scrollIntoView({ block: "nearest" });
  });
  if (scaled) cell.append(element("span", `(${people})`));
  cell.className = `cell ${key.split(" ")[1]}${dishes.length ? "" : " empty"}`;
  cell.setAttribute("aria-expanded", String(openMeal === key));
  return cell;
}

function mealBlock(key) {
  const meal = shownMeal(key);
  const name = mealName(key);
  const { people } = meal;
  const head = element("div", element("strong", name[0].toUpperCase() + name.slice(1)));
  head.className = "meal-head";
  const servings = meal.dishes.map(({ path }) => recipes.get(path)?.servings).find(Boolean);
  if (servings) {
    head.append(stepper(`${people ?? servings} pers.`, people ?? servings, 1, [`Moins de personnes, ${name}`, `Plus de personnes, ${name}`],
      (next) => changeMeal(key, { ...meal, people: next })));
  }
  const block = element("div", head);
  block.className = "meal";
  if (meal.dishes.length) block.append(element("ul", ...meal.dishes.map((dish) => dishLine(key, dish))));
  if (adding || !meal.dishes.length) {
    block.append(dishForm(key));
  } else {
    const add = iconButton("+ un plat", `Ajouter un plat, ${name}`, () => {
      adding = true;
      renderMenus();
      $("days").querySelector("select").focus();
    });
    add.className = "add";
    block.append(add);
  }
  return block;
}

function renderMenus() {
  const focused = document.activeElement?.closest?.("#days") ? document.activeElement.getAttribute("aria-label") : null;
  // The class gives the line of the grid on a wide screen, where days are columns.
  const title = (text, line) => {
    const result = element("strong", text);
    result.className = line;
    return result;
  };
  const titles = [title("", "day"), title("Midi", "midi"), title("Soir", "soir")];
  $("days").replaceChildren(...titles, ...nextDays(localDate(), 7).flatMap((day) => {
    const keys = SLOTS.map((slot) => `${day} ${slot}`);
    return [title(shortDay(day), "day"), ...keys.map(mealCell), ...keys.filter((key) => key === openMeal).map(mealBlock)];
  }));
  if (focused) [...$("days").querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === focused)?.focus();
}

async function openMenus() {
  // A change being saved must be in the files that are read.
  await writes;
  const [plan, list] = await Promise.all([readOptional(token(), MENUS), readOptional(token(), LIST), loadRecipes()]);
  if (currentPath !== PLAN) return;
  savedMenus = plan?.markdown ?? "";
  savedList = list?.markdown ?? "";
  openMeal = null;
  say($("menus-status"), "");
  renderMenus();
  savePending();
  document.title = "Menus";
  show("menus");
  scrollTo(0, 0);
}

async function openRecipe(path) {
  const { markdown } = await readRecipe(token(), path);
  if (currentPath !== path) return;
  render(path, markdown);
  $("note").value = localStorage.getItem(draftKey(path)) ?? "";
  say($("note-status"), "");
  say($("shop-status"), "");
  show("recipe");
  scrollTo(0, 0);
}

async function route() {
  savePending();
  setHistory(history.filter(({ list }) => list));
  currentPath = decodeURIComponent(location.hash.slice(1)) || null;
  show(null);
  if (!token()) {
    say($("status"), "");
    show("setup");
    return;
  }
  say($("status"), "Chargement…");
  const path = currentPath;
  try {
    await (path === COURSES ? openCourses() : path === PLAN ? openMenus() : path ? openRecipe(path) : openList());
    if (currentPath === path) say($("status"), "");
  } catch (error) {
    if (currentPath !== path) return;
    say($("status"), explain(error));
    if (error.status) show("setup");
  }
}

$("token-form").addEventListener("submit", (event) => {
  event.preventDefault();
  localStorage.setItem(TOKEN, $("token").value.trim());
  $("token").value = "";
  route();
});

$("forget").addEventListener("click", () => {
  localStorage.removeItem(TOKEN);
  route();
});

$("reset").addEventListener("click", () => {
  const boxes = [...$("content").querySelectorAll(".checkable input:checked")];
  if (!boxes.length) return;
  record({ undo: () => setTicks(boxes, true) });
  replaying = true;
  setTicks(boxes, false);
  replaying = false;
  scrollTo(0, 0);
});

$("shop").addEventListener("click", () => {
  const factor = currentFactor;
  $("shop-items").replaceChildren(...ingredients.map((text) => {
    const line = shoppingLine(text, factor);
    const item = element("li", element("label", checkbox(true), element("span", line)));
    item.className = "checkable";
    item.dataset.line = line;
    return item;
  }));
  say($("shop-status"), "");
  $("shop").hidden = true;
  $("shop-form").hidden = false;
});

$("shop-cancel").addEventListener("click", closeShop);

$("shop-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const path = currentPath;
  const source = currentTitle;
  const items = [...$("shop-items").children].filter((item) => item.querySelector("input").checked)
    .map((item) => ({ text: item.dataset.line, source }));
  if (!items.length) return closeShop();
  const button = event.target.querySelector("button");
  button.disabled = true;
  say($("shop-status"), "Enregistrement…");
  try {
    let entry;
    const added = [...new Map(items.map(({ text }) => [idOfText(text), { id: idOfText(text), name: text }])).values()];
    await updateList(token(), (markdown) => {
      entry = listEntry(added, applyPending(markdown, pending));
      return addItems(markdown, items);
    }, `ajout de ${source}`);
    setHistory([...history, { scope: path, ...entry }]);
    if (currentPath !== path) return;
    closeShop();
    const link = element("a", "Voir la liste");
    link.href = `#${COURSES}`;
    say($("shop-status"), `${items.length} ingrédient${items.length > 1 ? "s ajoutés" : " ajouté"} aux courses. `);
    $("shop-status").append(link);
  } catch (error) {
    if (currentPath === path) say($("shop-status"), `Rien n'a été ajouté. ${explain(error)}`);
  } finally {
    button.disabled = false;
  }
});

async function changeList(button, change, message, onSaved = () => "") {
  button.disabled = true;
  say($("courses-status"), "Enregistrement…");
  try {
    await write(change, message);
    const note = onSaved() ?? "";
    if (currentPath === COURSES) renderCourses();
    say($("courses-status"), note);
  } catch (error) {
    say($("courses-status"), `La liste n'a pas changé. ${explain(error)}`);
  } finally {
    button.disabled = false;
  }
}

$("article-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("article").value.trim();
  if (!text) return;
  // Adds a kind of article, never a second line: quantities are changed on the line itself.
  const stocked = listArticles().flatMap(({ articles }) => articles).find(({ id, inStock }) => inStock && id === idOfText(text));
  if (stocked) {
    $("article").value = "";
    putBack(stocked);
    return;
  }
  let known = false;
  const entry = listEntry([{ id: idOfText(text), name: text }]);
  const add = (markdown) => {
    known = hasArticle(markdown, text);
    return known ? markdown : addItems(markdown, [{ text, source: "" }]);
  };
  changeList(event.target.querySelector("button"), add, "article ajouté", () => {
    $("article").value = "";
    if (!known) record(entry);
    return known ? `« ${text} » est déjà dans la liste. Change sa quantité sur sa ligne.` : "";
  });
});

$("clear").addEventListener("click", () => {
  if (!confirm("Vider toute la liste de courses ?")) return;
  const entry = listEntry(listArticles().flatMap(({ articles }) => articles));
  const ticks = localStorage.getItem(checksKey(LIST));
  changeList($("clear"), () => EMPTY_LIST, "liste vidée", () => {
    record({ ...entry, undo() {
      if (ticks) localStorage.setItem(checksKey(LIST), ticks);
      entry.undo();
    } });
    localStorage.removeItem(checksKey(LIST));
    pending = [];
    storePending();
    inventory.clear();
    storeInventory();
  });
});

$("share-start").addEventListener("click", () => {
  $("shopping").hidden = true;
  $("sharing").hidden = false;
  say($("courses-status"), "");
  writeMessage();
  renderSharing();
  scrollTo(0, 0);
});

$("share-text").addEventListener("input", sizeMessage);

$("share-cancel").addEventListener("click", () => showInventory(false));

$("sharing").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("share-text").value.trim();
  if (!text) return;
  try {
    // Without a share menu, as in some computer browsers, the text is copied.
    if (navigator.share) await navigator.share({ text });
    else await navigator.clipboard.writeText(text);
    if ($("sharing").hidden) return;
    showInventory(false);
    if (!navigator.share) say($("courses-status"), "Liste copiée : colle-la dans ton message.");
  } catch (error) {
    // The share menu was closed without choosing anyone.
    if (error.name !== "AbortError") say($("courses-status"), "Le partage n'a pas marché sur cet appareil.");
  }
});

$("inventory-start").addEventListener("click", () => showInventory(true));

$("inventory-done").addEventListener("click", () => {
  const unread = $("inventory").querySelector("[aria-invalid]");
  if (unread) return unread.focus();
  const entry = listEntry([...inventory].map(([id, { name }]) => ({ id, name })));
  const changed = inventory.size > 0;
  for (const [id, { name, have }] of inventory) addPending({ id, name, have });
  closeInventory();
  if (changed) record(entry);
  savePending();
});

$("inventory-cancel").addEventListener("click", () => {
  const draft = [...inventory];
  closeInventory();
  if (draft.length) record({ undo() {
    draft.forEach(([id, line]) => inventory.set(id, line));
    storeInventory();
    showInventory(true);
  } });
});

for (const button of document.querySelectorAll(".undo")) {
  button.addEventListener("click", () => { if (undoable()) undoEntry(undoable()); });
}

// In a field, Cmd+Z first undoes the typing, as anywhere else.
let atFocus = "";
document.addEventListener("focusin", ({ target }) => { atFocus = target.value; });
const isTyping = (el) => el.matches("textarea") || (el.matches("input:not([type=checkbox])") && el.value !== atFocus);

document.addEventListener("keydown", (event) => {
  if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
  if (isTyping(document.activeElement)) return;
  const entry = undoable();
  if (!entry) return;
  event.preventDefault();
  undoEntry(entry);
});

// The draft survives a closed tab or a failed save.
$("note").addEventListener("input", () => localStorage.setItem(draftKey(currentPath), $("note").value));

$("note-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const path = currentPath;
  const text = $("note").value;
  if (!text.trim()) return;
  const button = event.target.querySelector("button");
  button.disabled = $("note").readOnly = true;
  say($("note-status"), "Enregistrement…");
  try {
    const markdown = await addNote(token(), path, localDate(), text);
    localStorage.removeItem(draftKey(path));
    if (currentPath === path) {
      render(path, markdown);
      $("note").value = "";
      say($("note-status"), "Note enregistrée dans la fiche.");
    }
  } catch (error) {
    if (currentPath === path) say($("note-status"), `Note non enregistrée. ${explain(error)} Ton texte est gardé.`);
  } finally {
    button.disabled = $("note").readOnly = false;
  }
});

addEventListener("hashchange", route);
route();
