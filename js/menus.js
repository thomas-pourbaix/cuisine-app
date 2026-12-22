// The meal plan: one "## 2026-12-23 soir (4 personnes)" section per meal, one bullet per dish. No DOM, no network.
import { localDate } from "./recipe.js";

export const SLOTS = ["midi", "soir"];
export const EMPTY_MEAL = { people: null, dishes: [] };

const HEADING = /^## (\d{4}-\d{2}-\d{2}) (midi|soir)(?: \((\d+) personnes?\))?[ \t]*$/m;
const RECIPE = /^\[(.+)\]\((recettes\/.+\.md)\)(?: × (\d+(?:,\d+)?))?$/;

const sections = (markdown) => markdown.split(/^(?=## )/m);
const keyOf = (section) => {
  const match = section.split("\n", 1)[0].match(HEADING);
  return match && `${match[1]} ${match[2]}`;
};
const oneLine = (text) => text.replace(/\s+/g, " ").trim();

function readDish(line) {
  const match = line.match(RECIPE);
  if (!match) return { title: line };
  return { title: match[1], path: match[2], factor: Number((match[3] ?? "1").replace(",", ".")) || 1 };
}

function writeDish({ title, path, factor = 1 }) {
  if (!path) return `- ${oneLine(title)}`;
  return `- [${oneLine(title)}](${path})${factor === 1 ? "" : ` × ${String(factor).replace(".", ",")}`}`;
}

export function readMeal(markdown, key) {
  const section = sections(markdown).find((part) => keyOf(part) === key);
  if (!section) return EMPTY_MEAL;
  const people = Number(section.match(HEADING)[3]) || null;
  return { people, dishes: [...section.matchAll(/^[-*] (.+)$/gm)].map((match) => readDish(match[1].trim())) };
}

// Replaces one meal, kept in date order. Anything else written in the file is left as it is.
export function setMeal(markdown, key, { people, dishes }) {
  const all = sections(markdown.trim() ? markdown : "# Menus\n");
  const old = all.filter((part) => keyOf(part) === key);
  const rest = all.filter((part) => keyOf(part) !== key);
  const remarks = old.flatMap((part) => part.split("\n").slice(1)).filter((line) => line.trim() && !/^[-*] /.test(line));
  if (dishes.length || remarks.length) {
    const count = people ? ` (${people} personne${people > 1 ? "s" : ""})` : "";
    const lines = [...dishes.map(writeDish), ...(remarks.length ? ["", ...remarks] : [])];
    const later = rest.findIndex((part) => keyOf(part) > key);
    rest.splice(later === -1 ? rest.length : later, 0, `## ${key}${count}\n\n${lines.join("\n").trim()}\n`);
  }
  return `${rest.map((part) => part.trimEnd()).join("\n\n")}\n`;
}

const toDate = (day) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
};

export function nextDays(today, count) {
  const start = toDate(today);
  return Array.from({ length: count }, (_, index) =>
    localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)));
}

const dayName = (day) => toDate(day).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

// "mar. 23"
export const shortDay = (day) => toDate(day).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" });

// "mardi 23 décembre, soir"
export function mealName(key) {
  const [day, slot] = key.split(" ");
  return `${dayName(day)}, ${slot}`;
}
