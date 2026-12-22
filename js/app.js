import { marked } from "../vendor/marked.js";
import DOMPurify from "../vendor/purify.js";
import {
  addItems, articleItems, EMPTY_LIST, formatAmount, groupByAisle, hasArticle, parseAisles, parseList, parseQuantity,
  removeArticle, setQuantity, stepQuantity,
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
// Quantities changed on screen and not saved yet, by article. Kept on the device: a closed tab or a shop
// without network loses nothing, they are sent the next time the list is opened.
const PENDING = "cuisine:pending";
const pending = new Map(JSON.parse(localStorage.getItem(PENDING) ?? "[]"));
const removing = new Set();
let saveTimer;
let writes = Promise.resolve();

const token = () => localStorage.getItem(TOKEN);
const checksKey = (path) => `cuisine:checks:${path}`;
const scaleKey = (path) => `cuisine:scale:${path}`;
const draftKey = (path) => `cuisine:draft:${path}`;

function show(section) {
  for (const id of ["setup", "list", "recipe", "courses"]) $(id).hidden = id !== section;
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
      value = Math.max(step, value + change);
      if (value === base) localStorage.removeItem(scaleKey(path));
      else localStorage.setItem(scaleKey(path), value);
      update();
    });
    return element;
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

const applyPending = (markdown, changes) =>
  [...changes].reduce((list, [id, { name, weight, target }]) => setQuantity(list, { id, name, weight }, target), markdown);

// What the shopper sees: the saved list with the changes still on their way.
const shownList = () => [...removing].reduce(removeArticle, applyPending(savedList, pending));

const storePending = () => localStorage.setItem(PENDING, JSON.stringify([...pending]));

// One write at a time, in the order they were asked for.
function write(change, message) {
  const result = writes.then(async () => { savedList = await updateList(token(), change, message); });
  writes = result.catch(() => {});
  return result;
}

async function savePending() {
  clearTimeout(saveTimer);
  if (!pending.size || !token()) return;
  const batch = new Map(pending);
  const names = [...batch.values()].map(({ name }) => name).join(", ");
  try {
    await write((markdown) => applyPending(markdown, batch), `quantité modifiée (${names})`);
    for (const [id, change] of batch) if (pending.get(id) === change) pending.delete(id);
    storePending();
    // Never redraw under a field being typed in.
    if (currentPath === COURSES && !document.activeElement?.matches("#aisles input[type=text]")) renderCourses();
    if (currentPath === COURSES) say($("courses-status"), "");
  } catch (error) {
    if (currentPath === COURSES) say($("courses-status"), `Quantité gardée sur cet appareil, pas encore enregistrée. ${explain(error)}`);
  }
}

// Repeated presses make one save, hence one commit.
function changeQuantity(article, target, delay = 0) {
  pending.set(article.id, { name: article.name, weight: article.weight, target });
  storePending();
  const redraw = () => { if (currentPath === COURSES) renderCourses(); };
  delay ? setTimeout(redraw, delay) : redraw();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(savePending, 1200);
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

async function removeFromList({ id, name }) {
  const items = articleItems(shownList(), id);
  pending.delete(id);
  storePending();
  removing.add(id);
  renderCourses();
  try {
    await write((markdown) => removeArticle(markdown, id), `${name} retiré`);
    removing.delete(id);
    if (currentPath !== COURSES) return;
    const undo = element("button", "Annuler");
    undo.type = "button";
    undo.addEventListener("click", () => changeList(undo, (markdown) => addItems(markdown, items), `${name} remis`));
    say($("courses-status"), `« ${name} » retiré. `);
    $("courses-status").append(undo);
  } catch (error) {
    removing.delete(id);
    if (currentPath !== COURSES) return;
    renderCourses();
    say($("courses-status"), `« ${name} » n'a pas été retiré. ${explain(error)}`);
  }
}

function renderCourses() {
  const focused = document.activeElement?.closest?.("#aisles") ? document.activeElement.getAttribute("aria-label") : null;
  const groups = groupByAisle(parseList(shownList()), aisles);
  const checked = new Set(JSON.parse(localStorage.getItem(checksKey(LIST)) ?? "[]"));
  $("aisles").replaceChildren(...groups.flatMap(({ name: aisle, articles }, index) => {
    const rows = articles.map((article) => {
      const { key, name, parts } = article;
      const box = checkbox(checked.has(key), (on) => {
        on ? checked.add(key) : checked.delete(key);
        localStorage.setItem(checksKey(LIST), JSON.stringify([...checked]));
      });
      const details = parts.map(({ amount, source }) => element("div", amount ? `${amount} : ${source}` : source));
      const bin = iconButton($("bin").content.cloneNode(true), `Supprimer ${name}`, () => removeFromList(article));
      bin.className = "bin";
      return element("tr", element("td", element("label", box, element("span", name))),
        element("td", quantityControl(article)), element("td", ...details), element("td", bin));
    });
    const header = element("tr", ...["Article", "Quantité", "Pour", ""].map((text) => element("th", text)));
    const table = element("table", element("colgroup", element("col"), element("col"), element("col"), element("col")), element("thead", header), element("tbody", ...rows));
    // Column titles are read once; repeated for every aisle they would only be noise.
    if (index > 0) table.tHead.className = "unseen";
    table.className = "articles";
    return [element("h2", aisle), table];
  }));
  // The button just pressed was redrawn: keyboard and screen reader users stay on it.
  if (focused) [...$("aisles").querySelectorAll("button, input")].find((el) => el.getAttribute("aria-label") === focused)?.focus();
  $("courses-empty").hidden = groups.length > 0;
  $("clear").hidden = groups.length === 0;
}

async function openCourses() {
  const [list, known] = await Promise.all([readOptional(token(), LIST), readOptional(token(), AISLES)]);
  if (currentPath !== COURSES) return;
  aisles = parseAisles(known?.markdown ?? "");
  savedList = list?.markdown ?? "";
  renderCourses();
  say($("courses-status"), "");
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
  localStorage.removeItem(checksKey(currentPath));
  route();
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
    await updateList(token(), (markdown) => addItems(markdown, items), `ajout de ${source}`);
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
  let known = false;
  const add = (markdown) => {
    known = hasArticle(markdown, text);
    return known ? markdown : addItems(markdown, [{ text, source: "" }]);
  };
  changeList(event.target.querySelector("button"), add, "article ajouté", () => {
    $("article").value = "";
    return known ? `« ${text} » est déjà dans la liste. Change sa quantité sur sa ligne.` : "";
  });
});

$("clear").addEventListener("click", () => {
  if (!confirm("Vider toute la liste de courses ?")) return;
  changeList($("clear"), () => EMPTY_LIST, "liste vidée", () => {
    localStorage.removeItem(checksKey(LIST));
    pending.clear();
    storePending();
  });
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
