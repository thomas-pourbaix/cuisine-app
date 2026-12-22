import { marked } from "../vendor/marked.js";
import DOMPurify from "../vendor/purify.js";
import {
  addItems, articleItems, EMPTY_LIST, formatStock, groupByAisle, hasArticle, idOfText, isEnough, parseAisles, parseList,
  parseQuantity, restoreArticle, setQuantity, setStock, stepQuantity, stockOf,
} from "./courses.js";
import { addNote, AISLES, LIST, listRecipes, readOptional, readRecipe, updateList } from "./github.js";
import { localDate, recipeTitle, splitFrontMatter } from "./recipe.js";
import { formatNumber, recipeServings, roundedQuantity, scaleLine, scaleQuantity, shoppingLine } from "./scale.js";

const $ = (id) => document.getElementById(id);
const TOKEN = "cuisine:token";
const CHECKABLE = ["Ingrédients", "Déroulé"];
const COURSES = "courses";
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
let takingStock = false;
// What Cmd+Z undoes, latest last: { undo, scope, list }. Kept until the page is closed, for changes to the list only.
let history = [];
let replaying = false;
let saveTimer;
let writes = Promise.resolve();

const token = () => localStorage.getItem(TOKEN);
const checksKey = (path) => `cuisine:checks:${path}`;
const scaleKey = (path) => `cuisine:scale:${path}`;
const draftKey = (path) => `cuisine:draft:${path}`;

function show(section) {
  for (const id of ["setup", "list", "recipe", "courses"]) $(id).hidden = id !== section;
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

function render(path, markdown) {
  $("content").innerHTML = DOMPurify.sanitize(marked.parse(splitFrontMatter(markdown).body));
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
  const paths = await listRecipes(token());
  const recipes = await Promise.all(paths.map(async (path) => {
    const { markdown } = await readRecipe(token(), path);
    return { path, title: recipeTitle(markdown, path) };
  }));
  if (currentPath !== null) return;
  recipes.sort((a, b) => a.title.localeCompare(b.title, "fr"));
  $("recipes").replaceChildren(...recipes.map(({ path, title }) => {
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
  if (change.items) return restoreArticle(markdown, change.id, change.items);
  return change.target ? setQuantity(markdown, change, change.target) : setStock(markdown, change, change.have);
}

const applyPending = (markdown, changes) => changes.reduce(applyChange, markdown);

// What the shopper sees: the saved list with the changes still on their way.
const shownList = () => applyPending(savedList, pending);

const storePending = () => localStorage.setItem(PENDING, JSON.stringify(pending));

const storeInventory = () => localStorage.setItem(INVENTORY, JSON.stringify([...inventory]));

// A quantity to buy depends on the stock known at that time: only the article's latest change can be replaced.
function addPending(change) {
  // The whole article is given: whatever was waiting for it no longer counts.
  if (change.items) pending = pending.filter(({ id }) => id !== change.id);
  const last = pending.findLast(({ id }) => id === change.id);
  const replaced = last && !last.items && Boolean(last.target) === Boolean(change.target);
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
function listEntry(articles, markdown = shownList()) {
  const before = articles.map(({ id, name }) => ({ id, name, items: articleItems(markdown, id) }));
  return {
    list: true,
    undo() {
      before.forEach(addPending);
      saveSoon();
      const names = before.length > 3 ? `${before.length} articles` : before.map(({ name }) => name).join(", ");
      if (currentPath === COURSES) renderCourses();
      say($(currentPath === COURSES ? "courses-status" : "shop-status"), `Annulé (${names}).`);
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

async function savePending() {
  clearTimeout(saveTimer);
  if (!pending.length || !token()) return;
  const batch = pending;
  const names = (kept) => [...new Set(batch.filter(kept).map(({ name }) => name))].join(", ");
  const [changed, removed, restored] = [names(({ target }) => target), names(({ items }) => items && !items.length),
    names(({ items }) => items?.length)];
  const message = [changed && `quantité modifiée (${changed})`, removed && `retiré (${removed})`,
    restored && `annulation (${restored})`, batch.some(({ target, items }) => !target && !items) && "inventaire"];
  try {
    await write((markdown) => applyPending(markdown, batch), message.filter(Boolean).join(", "));
    pending = pending.filter((change) => !batch.includes(change));
    storePending();
    // Never redraw under a field being typed in, nor an inventory being taken.
    if (currentPath === COURSES && !takingStock && !document.activeElement?.matches("#aisles input[type=text]")) renderCourses();
    if (currentPath === COURSES) say($("courses-status"), "");
  } catch (error) {
    if (currentPath === COURSES) say($("courses-status"), `Changement gardé sur cet appareil, pas encore enregistré. ${explain(error)}`);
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
  const field = document.createElement("input");
  field.type = "text";
  field.value = total;
  field.autocomplete = "off";
  field.enterKeyHint = "done";
  field.setAttribute("aria-label", `Quantité de ${name}`);
  field.addEventListener("focus", () => field.select());
  field.addEventListener("keydown", (event) => { if (event.key === "Enter") field.blur(); });
  // Leaving the field may be a press on another button: redrawing at once would swallow that press.
  field.addEventListener("change", () => {
    const target = parseQuantity(field.value, total);
    if (target && target.amount > 0) return changeQuantity(article, target, 200);
    field.value = total;
    say($("courses-status"), "Quantité non comprise. Écris par exemple 3, 160 g ou 1,5 l.");
  });
  const step = (direction) => () => {
    const typed = parseQuantity(field.value, total) ?? current;
    changeQuantity(article, typed ? stepQuantity(typed, direction) : { amount: 1, unit: "" });
  };
  const less = iconButton("−", `Diminuer ${name}`, step(-1));
  const more = iconButton("+", `Augmenter ${name}`, step(1));
  less.disabled = !current || current.amount <= 1;
  // "2 + 1,6 kg" has no single number to step: only typing says which one is meant.
  const control = !current && total ? element("div", field) : element("div", less, field, more);
  control.className = "steps";
  return control;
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
    return [element("h2", name), list];
  }));
}

function showInventory(on) {
  takingStock = on;
  setHistory(history.filter((entry) => entry.scope !== "inventory"));
  $("inventory").hidden = !on;
  $("shopping").hidden = on;
  say($("courses-status"), "");
  on ? renderInventory() : renderCourses();
  scrollTo(0, 0);
}

function closeInventory() {
  inventory.clear();
  storeInventory();
  showInventory(false);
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
      // Shares are shown only when they explain a sum: for a single source they would repeat the quantity.
      if (parts.length > 1) {
        const shares = element("div", ...parts.map(({ amount, source }) => element("div", amount ? `${amount} : ${source}` : source)));
        shares.className = "shares";
        line.append(shares);
      }
      return line;
    });
    const list = element("ul", ...lines);
    list.className = "articles";
    return [element("h2", aisle), list];
  }));
  // The button just pressed was redrawn: keyboard and screen reader users stay on it.
  if (focused) [...$("aisles").querySelectorAll("button, input")].find((el) => el.getAttribute("aria-label") === focused)?.focus();
  $("courses-empty").hidden = groups.length > 0;
  $("courses-empty").textContent = all.length ? "Plus rien à acheter : tout est en stock." : "La liste est vide.";
  $("clear").hidden = $("inventory-start").hidden = all.length === 0;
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
    await (path === COURSES ? openCourses() : path ? openRecipe(path) : openList());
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
