# PR, merge and the serving check

## PR

- Push the branch and open the PR: `gh pr create --base main --title "<subject>" --body-file <file>`.
- The body says:
  - `Closes #<n>.` for each issue it closes;
  - what changed, in a few lines;
  - the gate verdict lines, one per gate, as the runners printed them (pytest, Playwright,
    tsc, lint, ruff, alembic heads), and the `MUTATE: OK` line of each planted defect;
  - gates not run, with the reason; review findings left open or judged wrong, with the reason.
- No company or customer data in the title, body or commits.

## Merge

- Wait for CI on the PR; a red check is fixed, never bypassed or rerun until it passes.
- Merge with a merge commit, never squash or rebase: `gh pr merge <pr> --merge`.

**Back to `main` after every merge**, docs-only included. `gh pr merge` moves the local
checkout off the merged branch only when it runs inside that checkout with
`--delete-branch`; otherwise the session stays on a branch that is merged. Run
this in the checkout the work was done in; it also works when `gh` already
moved it:

```sh
N=<pr>
B=$(gh pr view "$N" --json headRefName -q .headRefName)
H=$(gh pr view "$N" --json headRefOid -q .headRefOid)
{ git fetch origin && git fetch origin "refs/pull/$N/head"; } || { echo '== fetch failed: stop'; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo '== uncommitted changes: stop'; exit 1; }
L=$(git rev-parse -q --verify "refs/heads/$B")
[ -z "$L" ] || git merge-base --is-ancestor "$L" "$H" || { echo "== $B has commits the PR did not merge: stop"; exit 1; }
if [ "$(git rev-parse --path-format=absolute --git-dir)" = "$(git rev-parse --path-format=absolute --git-common-dir)" ]; then
  git switch main && git pull --ff-only
else
  git switch --detach origin/main   # a linked worktree: main stays free for the primary checkout
fi
[ -z "$L" ] || git branch -D "$B"
git log --oneline -1   # main's tip: the merge commit, or a commit after it
```

The check that nothing is lost: the local branch's tip is the PR's head
(`headRefOid`, what the merge took) or behind it, never the merge commit, which
also holds whatever reached `main` meanwhile. `-D` because git does not always see
the branch as merged (a squash never is). A linked worktree detaches at
`origin/main`: a branch can be checked out in one place only.

## The serving check

- The work is done when the merge commit is serving, not when it is merged. Find the merge
  commit (`gh pr view <pr> --json mergeCommit`), and confirm the running app was built from
  it or a later commit of main: on a local stack, `git pull` main and `make up` (it stamps both
  images with the commit), then
  `node web/scripts/deploy-serves.ts <merge-commit> http://localhost:8000/v1/version http://localhost:3000/version`
  (exit 0: both serve it or a later commit); elsewhere, the deploy job's containment check.
- Then test the change through the UI as a person would (root `CLAUDE.md`, Feature loop).
- Report the merge commit, how you saw it serving, and anything left.
