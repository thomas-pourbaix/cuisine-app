import { marked } from "../vendor/marked.js";
import DOMPurify from "../vendor/purify.js";
import { addNote, listRecipes, readRecipe } from "./github.js";
import { localDate, recipeTitle, splitFrontMatter } from "./recipe.js";
import { formatNumber, recipeServings, roundedQuantity, scaleLine, scaleQuantity } from "./scale.js";

const $ = (id) => document.getElementById(id);
const TOKEN = "cuisine:token";
const CHECKABLE = ["Ingrédients", "Déroulé"];
let currentPath = null;

const token = () => localStorage.getItem(TOKEN);
const checksKey = (path) => `cuisine:checks:${path}`;
const scaleKey = (path) => `cuisine:scale:${path}`;
const draftKey = (path) => `cuisine:draft:${path}`;

function show(section) {
  for (const id of ["setup", "list", "recipe"]) $(id).hidden = id !== section;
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
  makeCheckable(path);
  makeScalable(path, recipeServings(markdown));
  document.title = recipeTitle(markdown, "Cuisine");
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

async function openRecipe(path) {
  const { markdown } = await readRecipe(token(), path);
  if (currentPath !== path) return;
  render(path, markdown);
  $("note").value = localStorage.getItem(draftKey(path)) ?? "";
  say($("note-status"), "");
  show("recipe");
  scrollTo(0, 0);
}

async function route() {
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
    await (path ? openRecipe(path) : openList());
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
