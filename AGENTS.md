# AGENTS.md

## General Instructions

- Do not commit changes.
- Do not create, amend, rebase, reset, squash, or otherwise modify git history.
- Do not run commands that alter git history or repository state beyond editing files needed for the task.
- You may inspect git status, diffs, and logs when useful.
- You may suggest git commands or commit messages, but leave all git operations for the user to perform manually.
- If not instructed otherwise, don't run commands that can take hours to run (like machine learning training, evaluations, etc.), just say the word, and user will run them manually if they agree to run them
- This also includes generating parsed ZIPs from PDFs. Don't do that by yourself, because it can take a lot of time. Except if it's about a conversion bug / problem that you're investigating. In those cases, feel free to run the command yourself for your own debug purposes.

## Development Server

- Do not start the development server.
- Do not run commands such as `npm run dev`, `yarn dev`, `pnpm dev`, `bun dev`, `rails server`, `python manage.py runserver`, or similar server-start commands.
- If running the app locally would be useful for verification, explain what the user should run manually instead.

## Working Style

- Prefer opening a PDF with an approximate appearance or visual glitches over refusing to open it because a rendering feature is unsupported.
- Preserve accurate vector output where possible; use bounded raster fallback and visual approximations only when needed to keep a document usable. Emit diagnostics when fidelity or capabilities are reduced instead of silently omitting visible content.
- Don't introduce hardcoded _resource_ limits, like maximum number of segments, or maximum edge-clips. It if doesn't work on a weak device, it shouldn't mean it should fail on a powerful PC just because we added a hardcoded limit - let the user try, even if it might fail. If needed, they can add those limits manually with flags - although we've proven that in a lot of cases, the rasterization fallback is actually more resource-hungry than the vector processing, even with large numbers.
- Treat this compatibility preference as the default development direction, including PDF parsing, viewing, and PDF-to-HEP conversion. It does not override cancellation, resource limits, or validation needed to process data safely.

- Make focused, minimal changes that directly address the task. With that being said, if you find an obvious, straightforward bug meanwhile reading the files, let the user know, and offer to fix it as a next step
- Prefer explaining assumptions before making broad changes.
- Preserve existing code style and project conventions.
- When unsure, inspect nearby files for patterns before editing.
- After making changes, summarize:
  - what changed,
  - which files were modified,
  - any checks or tests that were run,
  - any checks that still need to be run manually,
  - recommended commit message.

## Changelog

- Automatically update `CHANGELOG.md` under `Unreleased` before finishing every task that changes code, documentation, configuration, or repository instructions. Do not wait for the user to request release notes or start a release.
- Derive concise notes from the final implemented changes and their effects on users or maintainers. Use the existing `Added`, `Changed`, and `Fixed` categories as appropriate; include compatibility guidance or known limitations when relevant. Do not claim planned work or unperformed verification as completed.
- Preserve existing pending notes and all released entries. Refine or merge notes for the same feature instead of adding duplicate entries after follow-up tasks.
- In `CHANGELOG.md` and other Markdown files in this repository, write issue, pull request and commit references as full links, for example `[#19](https://github.com/soadzoor/Highly-Efficient-PDF-Renderer/pull/19)` or `[c5816c7](https://github.com/soadzoor/Highly-Efficient-PDF-Renderer/commit/c5816c7)`. GitHub turns bare `#19` and commit hashes into links only in issues, pull requests and Release notes, not in repository files. Use `/issues/N` for issues and `/pull/N` for pull requests; check which one a number is rather than guessing. Leave `@username` credits as plain text, because a mention inside a link no longer notifies the person in the Release notes.
- Run `npm run changelog:check -- --unreleased` after updating the notes, and mention the changelog update in the final summary.
- Leave version bumps, release dates, changelog finalization, commits, tags, pushes, and release commands to the user. The existing release script finalizes the accumulated `Unreleased` notes.

## Testing and Validation

- Run relevant tests, linters, type checks, or formatters when they do not require starting a dev server.
- If a validation step requires a dev server, browser session, external service, credentials, or manual interaction, do not run it. Instead, describe the manual verification steps.

## User-Controlled Operations

The user will handle manually (if not asked specifically otherwise):

- running long commands (because the user often can't cancel them, if needed), like machine learning training, etc
- starting or stopping development servers
- committing changes
- creating branches
- rebasing, merging, or resetting
- pushing to remotes
- deployment or release steps
