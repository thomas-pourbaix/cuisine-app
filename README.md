# cuisine-app

A phone page to read personal recipes, tick ingredients and steps, and add dated notes.

- This repository is public and holds no recipe, no note and no key.
- Recipes are Markdown files in a private repository, read and written through the GitHub API.
- A note is added to the `## Notes` section of the recipe file, as one commit. No server, no copy, no sync.
- Ticks and unsaved drafts stay on the device.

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
