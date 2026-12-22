#!/bin/sh
# Brings `production` up to date with `main` and keeps it lean.
#
# `production` holds only what the deployment needs (see commit "Production: only what the
# deployment needs"), so it can't fast-forward to `main`. This merges origin/main, removes the
# development-only files again (also new ones: tests, drizzle snapshots) and commits the merge.
#
# Run on `production` with a clean working tree:  sh scripts/deploy-merge.sh
# The first time, before this script exists on production:
#   git show origin/main:scripts/deploy-merge.sh | sh
# Then push and deploy as usual.
set -eu

if [ "$(git branch --show-current)" != "production" ]; then
  echo "Run this on the production branch (git checkout production)." >&2
  exit 1
fi
if git rev-parse -q --verify MERGE_HEAD >/dev/null; then
  echo "A merge is already in progress – finish it or run 'git merge --abort' first." >&2
  exit 1
fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Working tree has uncommitted changes – commit or stash them first." >&2
  exit 1
fi

git fetch origin
git pull --ff-only origin production

if [ -z "$(git rev-list HEAD..origin/main)" ]; then
  echo "production already has everything from main."
  exit 0
fi

# Merge without committing; conflicts on files we delete anyway are fine.
git merge --no-ff --no-commit origin/main || true

# Development-only files that don't belong on production.
git rm -rqf --ignore-unmatch -- \
  README.md \
  .editorconfig .prettierignore .prettierrc.json eslint.config.js \
  apps/server/drizzle.config.ts \
  apps/server/src/cli/seed.ts \
  scripts/test-env.sh \
  ':(glob)apps/server/drizzle/meta/*_snapshot.json' \
  ':(glob)**/*.test.ts' ':(glob)**/*.test.tsx'
conflicts=$(git diff --name-only --diff-filter=U)
if [ -n "$conflicts" ]; then
  echo "Merge has conflicts to resolve by hand:" >&2
  echo "$conflicts" >&2
  echo "Fix them, 'git add' them, then 'git commit --no-edit' (or 'git merge --abort')." >&2
  exit 1
fi

git commit -q --no-edit
echo "Merged main into production:"
git log --oneline -1
echo "Now push (git push) and deploy."
