// The recipe repository is the only store: every read and write goes through here.
import { appendNote, decodeBase64, encodeBase64 } from "./recipe.js";

const CONTENTS = "https://api.github.com/repos/thomas-pourbaix/cuisine/contents/";

export class GitHubError extends Error {
  constructor(status) {
    super(`GitHub ${status}`);
    this.status = status;
  }
}

async function request(token, path, options = {}) {
  const response = await fetch(CONTENTS + path.split("/").map(encodeURIComponent).join("/"), {
    ...options,
    cache: "no-store",
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new GitHubError(response.status);
  return response.json();
}

export async function listRecipes(token) {
  const files = await request(token, "recettes");
  return files.filter((f) => f.type === "file" && f.name.endsWith(".md")).map((f) => f.path);
}

export async function readRecipe(token, path) {
  const file = await request(token, path);
  return { sha: file.sha, markdown: decodeBase64(file.content) };
}

// null when the file does not exist yet.
export async function readOptional(token, path) {
  try {
    return await readRecipe(token, path);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

// Re-reads the file just before writing; GitHub refuses the write (409, or 422 for a file created
// meanwhile) if it changed in between.
async function updateFile(token, path, change, message, read = readRecipe) {
  for (let attempt = 1; ; attempt++) {
    const file = await read(token, path);
    const updated = change(file?.markdown ?? "");
    if (updated === (file?.markdown ?? "")) return updated;
    try {
      await request(token, path, {
        method: "PUT",
        body: JSON.stringify({ message, content: encodeBase64(updated), sha: file?.sha }),
      });
      return updated;
    } catch (error) {
      if (![409, 422].includes(error.status) || attempt === 3) throw error;
    }
  }
}

export function addNote(token, path, date, text) {
  const name = path.split("/").pop().replace(/\.md$/, "");
  return updateFile(token, path, (markdown) => appendNote(markdown, date, text), `${name} : note du ${date}`);
}

export const LIST = "courses.md";
export const AISLES = "rayons.md";
export const MENUS = "menus.md";

export function updateList(token, change, message) {
  return updateFile(token, LIST, change, `courses : ${message}`, readOptional);
}

export function updateMenus(token, change, message) {
  return updateFile(token, MENUS, change, `menus : ${message}`, readOptional);
}
