# How a change reaches the live site (from 24 December 2026)

1. The change is made on the working branch and a **pull request** into `main` is opened.
2. GitHub tests it **once** (`.github/workflows/tests.yml`: client and 6 server parts; `mobile.yml` for the phone app folder only).
   Changes that touch only `docs/`, `mobile/` or `*.md` skip the site tests.
3. Merged into `main` only after that run has passed.
4. Render deploys `main` **on commit** (Auto-Deploy = "On Commit"). Render skips the build when only `docs/` or `mobile/` changed (Build Filters).

Why: tests used to run three times for each change (every push to the branch, the branch sync after the merge, and `main`), about 30 minutes each.
A private repository on the free GitHub plan has about 2,000 minutes a month; extra minutes cost $0.008 each.
Render's free build minutes (500 a month) are shared by every service in the workspace.
