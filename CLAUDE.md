# Conventions

- When editing any file under `templates/`, run `npm run bootstrap` in the same change so this repo's own copies of those files (`.editorconfig`, `.gitignore`, `.prettierignore`, `.github/dependabot.yml` and the callers in `.github/workflows/`) stay in sync with the templates. The repo bootstraps itself; a template edit that leaves the local copy stale is incomplete.
