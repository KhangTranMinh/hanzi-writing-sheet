# Project rules

1. Before every commit, run `python3 scripts/web/version.py --bump` and include all resulting changes in the same commit. The version in `web/version.json` uses `YY.MM.DD.xx` and the current date in the `Asia/Ho_Chi_Minh` timezone: increment the build number if the date matches, or start at `01` on a new date. Ensure versioned URLs match across `web/index.html` (stylesheet and links to all four pages), `web/worksheet/index.html` (stylesheet and script), `web/lessons/index.html` (stylesheet and script), `web/practice/index.html` (stylesheet and script), and `web/translation-exercises/index.html` (stylesheet and script). Run `python3 scripts/web/version.py --check` to verify them; add a `v` query when a required URL does not have one, because the script only synchronizes existing queries.

2. Commit straight to `main`; this repository has no pull request or merge flow. Git commits are local and do not need a token. For authenticated Git operations and GitHub CLI commands, run `python3 scripts/github/github.py git <arguments>` or `python3 scripts/github/github.py gh <arguments>`; for example, push with `python3 scripts/github/github.py git push origin main`. The wrapper reads `GITHUB_TOKEN` from the ignored root `.env`, provides it to Git through `GIT_ASKPASS` and to GitHub CLI through `GH_TOKEN`, and does not require a local credential helper. Keep the token out of command output, commit history, Git config, remote URLs, and tracked files.

3. Commit, push, publish, or deploy only when the user asks, never solely because something was changed. Pushing to `main` publishes `web/` to GitHub Pages automatically through `.github/workflows/deploy-pages.yml`, so a push is also a Pages deployment. The user deploys the VPS version with `deploy/deploy.sh` (rule 7).

4. After completing changes to the web app, run or restart the local web server and open the relevant page in the system's default browser, using both a desktop window and a separate mobile-sized window for review. Use a mobile viewport or device emulation when available, and report if the mobile view could not be opened. The requirement to run the React Native app locally after changes is temporarily suspended.

5. Treat `shared/data/` as the source of truth for web and React Native lessons, practice cards, and worksheet stroke data. Each sync replaces `web/data/` and `react-native/data/` entirely with `shared/data/`. Update the shared files, then run `python3 scripts/shared_data/publish_shared_data.py` or use the documented startup commands before testing or committing generated copies. The `0000-0000.json` lesson is a template and must not appear in the lesson catalog. For mobile releases, bundle the updated data in a new app build; it is not fetched automatically.

6. The web app is deployed in two places. **GitHub Pages** is public, static only, and served under `/hanzi-writing-sheet/`. The **VPS version** at <https://hanzi-khang.duckdns.org> serves the same `web/` plus the Go API in `server/`, which stores "translation exercise done" marks in SQLite. The VPS site has no login (basic auth was removed on 2026-12-08 at the user's request). Any feature that needs the API must call absolute `/api/...` paths and hide itself when the request fails or does not return JSON, so the Pages version keeps working unchanged. Before committing changes to `server/`, run `cd server && go vet ./... && go test -race -cover ./...` and keep coverage at or above 80%. Before committing changes to `deploy/*.sh`, run `shellcheck deploy/*.sh`. Before committing changes to `deploy/hanzi.caddy`, check it with Caddy v2.11.9 using `caddy fmt --diff` and `caddy validate` on a temporary copy, and never add Caddy or the toolchain to the repository.

7. The VPS (`221.121.0.96`, SSH alias `pokepoke`, user `deploy`) is shared with the pokepoke backend. The repository `KhangTranMinh/pokepoke-backend` owns the root `/etc/caddy/Caddyfile`, which only contains `import sites/*.caddy`, and defines the multi-app convention in its `docs/deploy.md` §7.1. This app owns only these resources:
   - system user `hanzi`;
   - `/opt/hanzi` (API releases, with `current` and `previous` links) and `/srv/hanzi/site` (site releases);
   - `/etc/hanzi/hanzi.env` and `/var/lib/hanzi/hanzi.db`;
   - the `hanzi-api.service` unit with `MemoryMax=64M`;
   - port `127.0.0.1:8091` (ports 8091–8099 are reserved for this app);
   - `/etc/caddy/sites/hanzi.caddy` and `/var/log/caddy/hanzi.access.log`.

   Never touch pokepoke resources. The VPS has about 1 GB of RAM, so keep the API small. Never commit secrets, env files with real values, or `*.db` files. Setup and daily commands are in `deploy/install.md`.

   Agents never change the VPS themselves. `sudo` on the VPS needs the user's password, so an agent cannot run `deploy/deploy.sh` or any `sudo` command; the user runs them. Agents may run read-only checks without `sudo`, such as `ssh -o BatchMode=yes pokepoke 'systemctl is-active hanzi-api; readlink /opt/hanzi/current'` or `curl https://hanzi-khang.duckdns.org/api/health`.

   When the user must run commands, keep in mind that the user cannot copy text from the terminal:
   - Write the commands in order to a temporary text file in the scratchpad and open it with `open -e <file>`.
   - Label every step **[MAC]** or **[VPS]**; a command typed on the Mac that connects over SSH counts as [MAC].
   - Say where to stop on errors, and end with "nhắn 'xong'".
   - Afterwards, verify the result yourself with the read-only checks instead of asking the user to paste output.

   The usual commands are:
   - Deploy: [MAC] `deploy/deploy.sh` from a clean `main`.
   - Roll back: [MAC] `deploy/deploy.sh --rollback`.
   - After changing `deploy/hanzi.caddy`, the user also runs the "Cập nhật cấu hình Caddy" steps in `deploy/install.md`.

8. Use simplified Chinese characters and standard Mainland Mandarin readings in lessons and translation exercises. In `pinyin` fields, separate syllables with one space, including within a word, to make them easier to read while learning. Apply tone marks and record contextual tone changes where appropriate. Leave neutral-tone syllables unmarked and keep an erhua suffix `-r` attached to the preceding syllable, as in `nǚ háir`. Capitalize the first letter of each sentence and of proper names. Place punctuation next to the preceding syllable. Write `Nǐ zěn me le? Nǐ fā shāo le ma?` for `你怎么了？你发烧了吗？`.

9. Use the [UI UX Pro Max skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) when designing, implementing, or reviewing UI changes. If the skill is not installed locally, read the upstream `SKILL.md` and use its relevant references. Follow the existing colors, typography, spacing, and components for the platform you are changing, including the web app's soft clay style.
