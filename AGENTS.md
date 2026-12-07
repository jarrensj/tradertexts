<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# No personal information in the repo

Never commit personal information — email addresses, phone numbers, wallet addresses, or similar PII — anywhere: not in tracked files, commit messages, or PR titles/descriptions.

- When creating or updating `.env.example`, omit any value of a variable whose value is personal information (e.g. `NEXT_PUBLIC_SUPPORT_EMAIL`, `WEBHOOK_SECRET`) entirely — do not include it with a placeholder, and never copy real values from `.env`. Just leave the placeholder value empty in the .env.example. 
- If personal information is needed for the app to run, it belongs only in local/untracked env files (`.env`, `.env.local`) or the deployment platform's environment variables.
- Before committing, scan the diff for anything matching an email, phone number, or wallet address and remove it first.

# Keep Terms of Service & Privacy Policy in sync

When a new feature changes what the app collects, stores, shares, or lets users do — e.g. new
personal data collected, third-party services or analytics added, payments, user-generated content,
cookies/tracking — update the Terms of Service and Privacy Policy to reflect it in the same PR. If
those pages don't exist in the repo yet or live elsewhere, flag the needed update in the PR's
Deployment Notes instead of silently shipping the feature.

# Commit & PR guidelines

- **One feature per PR — no coupling.** Each feature reviews, merges, and reverts independently. A
  change spanning two features is two PRs.
- **Follow-ups live in the code as `TODO` comments.** If a PR description notes a follow-up that is
  required or recommended (but out of scope for this PR), also leave a `TODO:` comment at the relevant
  spot in the code describing it, so it isn't forgotten while the PR stays one feature.
- **Each PR is complete, not half-plumbing** — its migration *and* the code/API/UI that uses it *and* a
  working path. No dead schema.
- **Migrations created incrementally — only what the current PR needs.** Never scaffold a phase's
  migrations up front. Number sequentially (`0002_…`) in PR-merge order.
- **Migrations are append-only** — never edit a merged migration; write a new one.
- **Chain PRs as necessary** - if someone can't review right away, chain off each other instead of waiting otherwise try to make each PR off latest origin main
- **Fill the PR template's Deployment Notes** — migration/env needed? migration run? (`supabase db
  push` as part of merging).
- **Keep PRs reviewable** — small enough to read in one sitting.
- **Plain commit messages — no AI-attribution trailers.** Subject + body only. Never append any AI/assistant attribution) to a commit.
- **Graduate to review, don't merge** — open each PR for review (`gh pr ready`) and stack dependents on
  its branch

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->
