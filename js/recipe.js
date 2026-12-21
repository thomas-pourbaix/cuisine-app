// Pure text handling for recipe files: no DOM, no network.

export function splitFrontMatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  return match
    ? { header: match[1], body: markdown.slice(match[0].length) }
    : { header: "", body: markdown };
}

export function recipeTitle(markdown, fallback) {
  const { header, body } = splitFrontMatter(markdown);
  const match = header.match(/^titre:\s*(.+)$/m) ?? body.match(/^# (.+)$/m);
  return match ? match[1].trim() : fallback;
}

export function localDate(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Adds a dated bullet at the end of the "## Notes" section, created at the end if missing.
// Everything else in the file is left as it is.
export function appendNote(markdown, date, text) {
  const lines = text.trim().split(/\r?\n/).map((l) => l.trimEnd());
  // Continuation lines are indented so they stay inside the bullet.
  const entry = `- **${date}** : ${lines.join("\n  ").replace(/\n +(?=\n)/g, "\n")}`;
  const heading = markdown.match(/^## Notes[ \t]*$/m);
  if (!heading) return `${markdown.trimEnd()}\n\n## Notes\n\n${entry}\n`;
  const start = heading.index + heading[0].length;
  const next = markdown.slice(start).search(/^#{1,2} /m);
  const end = next === -1 ? markdown.length : start + next;
  const section = markdown.slice(start, end).trimEnd();
  const tail = markdown.slice(end);
  return `${markdown.slice(0, start)}${section || "\n"}\n${entry}\n${tail && `\n${tail}`}`;
}

export function decodeBase64(base64) {
  const bytes = Uint8Array.from(atob(base64.replace(/\s/g, "")), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeBase64(text) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
