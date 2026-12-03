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

**Back to `main` after every merge**, code or docs-only.
`gh pr merge --delete-branch` moves the local checkout to `main` only when it
runs inside that checkout on that branch, and then it deletes the local branch
without checking it for commits the PR lacks. Run elsewhere, it leaves the
session on a branch that is merged. So, in the checkout the work was done in,
run the first block right before `gh pr merge` and the second right after it,
with nothing in between:

```sh
# before gh pr merge: the local branch holds nothing the PR lacks
N=<pr>
B=$(gh pr view "$N" --json headRefName -q .headRefName) && [ -n "$B" ] || { echo '== no PR branch name: stop'; exit 1; }
H=$(gh pr view "$N" --json headRefOid -q .headRefOid) && [ -n "$H" ] || { echo '== no PR head: stop'; exit 1; }
{ git fetch origin && git fetch origin "refs/pull/$N/head"; } || { echo '== fetch failed: stop'; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo '== uncommitted changes: stop'; exit 1; }
L=$(git rev-parse -q --verify "refs/heads/$B")
[ -z "$L" ] || git merge-base --is-ancestor "$L" "$H" || { echo "== $B has commits the PR lacks: stop"; exit 1; }
echo "== checked head: $H"   # merge exactly this: gh pr merge … --match-head-commit <it>
```

```sh
# after gh pr merge: onto the latest main, then drop the local branch
N=<pr>
B=$(gh pr view "$N" --json headRefName -q .headRefName) && [ -n "$B" ] || { echo '== no PR branch name: stop'; exit 1; }
git fetch origin || { echo '== fetch failed: stop'; exit 1; }
if [ "$(git rev-parse --path-format=absolute --git-dir)" = "$(git rev-parse --path-format=absolute --git-common-dir)" ]; then
  { git switch main && git merge --ff-only origin/main; } || { echo '== main did not fast-forward: stop'; exit 1; }
  [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo '== local main holds commits origin lacks: stop'; exit 1; }
else
  git switch --detach origin/main || { echo '== detach failed: stop'; exit 1; }
fi
if git rev-parse -q --verify "refs/heads/$B" >/dev/null; then git branch -D "$B" || { echo "== $B not deleted: stop"; exit 1; }; fi
git log --oneline -1   # main's tip: the merge commit, or a commit after it
```

The first block compares the local branch's tip with the PR's head
(`headRefOid`, what the merge takes): the same commit or behind it, never the
merge commit, which also holds whatever reached `main` meanwhile. Pass the head
it printed to the merge, `gh pr merge <pr> … --match-head-commit <head>`: a
commit pushed after the check then fails the merge instead of landing
unchecked, and the checks start again. `-D` because
git does not always see the branch as merged (a squash never is). A linked
worktree detaches at `origin/main`: a branch can be checked out in one place
only, and the primary checkout must stay free to switch to `main`.

## The serving check

- The work is done when the merge commit is serving, not when it is merged. Find the merge
  commit (`gh pr view <pr> --json mergeCommit`), and confirm the running app was built from
  it or a later commit of main: on a local stack, `git pull` main and `make up` (it stamps both
  images with the commit), then
  `node web/scripts/deploy-serves.ts <merge-commit> http://localhost:8000/v1/version http://localhost:3000/version`
  (exit 0: both serve it or a later commit); elsewhere, the deploy job's containment check.
- Then test the change through the UI as a person would (root `CLAUDE.md`, Feature loop).
- Report the merge commit, how you saw it serving, and anything left.
