# cuisine-app

A phone page to read personal recipes, tick ingredients and steps, and add dated notes.

- This repository is public and holds no recipe, no note and no key.
- Recipes are Markdown files in a private repository, read and written through the GitHub API.
- A note is added to the `## Notes` section of the recipe file, as one commit. No server, no copy, no sync.
- Ingredient quantities can be scaled. With `personnes: 6` in the recipe header the control counts people,
  otherwise it is a plain multiplier. Only the first quantity of each ingredient line is scaled, never text in
  parentheses, percentages or quantities quoted in the steps. The recipe file is not changed.
- Without a unit, the words naming the ingredient agree with the scaled quantity, plural above 1:
  "1 grosse courgette" becomes "1,7 grosses courgettes". Agreement stops at the first "de", "à", "en" or punctuation.
- A scaled quantity, unit included, is directly followed by a kitchen-friendly rounding: to the unit for what is counted (to the half for big vegetables such as a squash or a cabbage), to the
  nearest 5 for g, cl and ml (nearest 1 below 10), to the nearest 0.05 for kg and l.
- A shopping list lives in `courses.md`, one bullet per article: `- 2 oignons · Recipe`. A recipe adds its ingredients
  there, at the chosen quantity, rounded. The page sums the same ingredient and shows what each share is for.
  Pressing a share attaches it to something else: a name shared by several articles, a dish planned this week, a recipe, or nothing
  (by hand). Attached to a planned dish, it leaves the list with that dish.
  One ingredient is one line, with or without a quantity; a count and a weight are shown side by side.
  The pencil adds a note to an article, written as `- Gâteaux apéro : sans sésame · note`. It leaves the list with the article.
  Adding an article by hand never repeats one already listed. Its quantity is changed on its line. For a single
  thing, that thing carries the whole quantity: `- 200 g de mozzarella · Noël`. For several, or a planned dish whose recipe
  gives a quantity, the difference is written without a source: `- 1 oignon`, or `- moins 1 oignon`.
  While it is typed, buttons under the field show the units (pieces, g, kg, cl, l). They correct the unit, without converting.
- A meal plan lives in `menus.md`: seven days from today, lunch and dinner, one `## 2026-12-23 soir (4 personnes)` section
  per meal and one bullet per dish, a recipe or free text. The shopping list follows it: ingredients carry their meal,
  `- 2 oignons · Recipe (2026-12-23 soir)`. Resizing a meal only adjusts the lines still listed, so what was removed or
  already bought does not come back.
- Before leaving, an inventory asks what is already at home: ticked for enough, or the quantity held, less or
  more than needed. It is
  written as `- moins 2 oignons · en stock`, in one commit. The list then shows what is left to buy; articles fully in
  stock are folded at the bottom. Only the quantity declared is covered, so a recipe added later shows what it adds.
  Emptying the list also forgets the inventory: there is no permanent stock.
- "Partager la liste" sends the chosen aisles as plain text through the phone's share menu (WhatsApp, SMS, mail), or copies it
  where there is none. Only what is left to buy is sent: neither ticked nor in stock. Notes are included, dishes are not.
  The message can be retouched before it is sent; the list itself is not changed. Changing the aisles writes it again, after asking.
  The text is a snapshot: nothing comes back to the list. The aisles chosen are remembered on the device.
- `rayons.md` sorts articles into aisles: a `##` heading per aisle, in shop order, then one bullet per known word.
  `- courgette : 300 g` also gives the weight of one piece, used only when recipes mix pieces and grams: the total is
  then an estimate, "≈ 2,2 kg". Without it both are shown, "2 + 1,6 kg".
  The longest match wins; anything unknown goes to "À ranger".
- The "Annuler" button at the top, or Cmd+Z (Ctrl+Z), undoes the last actions one by one: ticks, quantities, and any change to the shopping list,
  emptying included. In a field it undoes the typing first. Saved notes are not undone.
- Ticks, chosen quantities and unsaved drafts stay on the device.

## Access key

Each device needs a GitHub fine-grained personal access token, pasted once into the page:

- Repository access: only the recipe repository.
- Permissions: Contents, read and write. Nothing else.

It is kept in the browser's `localStorage`. Lost phone: revoke it at https://github.com/settings/personal-access-tokens.
Every page of the same `github.io` address shares that storage, so only publish trusted pages there.

## Develop

    python3 -m http.server 8743
    open http://cuisine-app.localhost:8743
    npm test

No build step. `vendor/` holds marked 18.4.2 (MIT) and DOMPurify 3.5.2 (MPL-2.0 or Apache-2.0), unmodified.
GitHub Pages serves the `main` branch.
