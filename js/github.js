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

// Re-reads the file just before writing; GitHub refuses the write (409) if it changed meanwhile.
export async function addNote(token, path, date, text) {
  for (let attempt = 1; ; attempt++) {
    const { sha, markdown } = await readRecipe(token, path);
    const updated = appendNote(markdown, date, text);
    const name = path.split("/").pop().replace(/\.md$/, "");
    try {
      await request(token, path, {
        method: "PUT",
        body: JSON.stringify({
          message: `${name} : note du ${date}`,
          content: encodeBase64(updated),
          sha,
        }),
      });
      return updated;
    } catch (error) {
      if (error.status !== 409 || attempt === 3) throw error;
    }
  }
}
