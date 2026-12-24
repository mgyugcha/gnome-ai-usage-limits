# AI Usage Limits

A GNOME Shell extension that shows how much of your AI coding tool limits you have used,
right in the top bar.

![The top bar entries for Claude and OpenCode, and the open menu with each limit's bar and reset time](docs/screenshot.png)

- **Top bar:** one entry per provider: its logo, then one thin bar for each limit you turn on,
  stacked one above another (shortest window on top), then their percentages on one line in the
  same order (for example `44% · 54%`). Each percentage has its own color: a warning at 70 % and
  critical at 90 %. An old or failed reading is dimmed and marked
  with `!`. A provider can show at most three limits in the bar.
- **Menu:** its end lines up with the end of the button. Each provider has its plan and every
  limit with a bar and the time until it resets. A status line appears only while loading, after
  an error or when the reading is old. When usage runs ahead of the time that has passed, the
  limit says so. OpenCode shows its Go limits (if you have them) and its token totals for today
  and the last 7 days. Pi shows token totals too. One line at the end says how long ago the most
  recent reading was.
- **Preferences:** turn providers on or off (a turned-off provider is not read, and disappears
  from the bar and the menu). OpenCode and OpenCode Go are one switch, OpenCode. Choose which
  limits count in the top bar: the 5-hour and weekly limits are on by default, and
  per-model weekly limits are off by default but can be turned on. OpenCode's monthly limit is
  shown in the menu only. Show the reset time of the
  first limit in the bar.

Providers: Claude, Codex, Antigravity, OpenCode (Go limits and token totals), and Pi (token totals).

Each provider is read every 5 minutes, and Antigravity every 15 minutes, because each of its reads
also starts the MCP servers configured in `agy`. A provider that is not installed is checked every
hour. Refresh, and turning a provider back on, read at once. Providers are also read when you log
in and when you unlock the screen, because GNOME turns the extension on again then; for Antigravity
that starts the MCP servers configured in `agy` again.

## Requirements

- GNOME Shell 51.
- `sh`, `awk`, `sed`, `grep`, `curl`, `sqlite3`, and `setsid` (from util-linux).
  - `sqlite3` reads OpenCode's local database: the OpenCode Go key and the OpenCode token totals.
    Without that database, the token totals come from `opencode stats` instead.
- The tools for the providers you use: `claude` (Claude Code), `codex`, `agy` (Antigravity), and
  OpenCode or Pi for their token totals. A provider that is not installed does not appear.
- To build and test: `make`, `glib-compile-schemas`, `msgfmt`, `xgettext`, `gjs`, and
  `gnome-extensions`.
- For development only: [Bun](https://bun.com) 1.5 or newer, to format and lint. `make install` and
  `make pack` do not need it.

## Install

In this order:

1. `make install`: compiles the schema and translations, packs the extension and installs it
   with `gnome-extensions`.
2. Log out and back in, so GNOME Shell loads the new code (required on Wayland).
3. `gnome-extensions enable ai-usage-limits@mgyugcha.com`.

Preferences: `gnome-extensions prefs ai-usage-limits@mgyugcha.com`, or from the extension's menu.

To remove it: `make uninstall`.

## Try it in a nested session

You can test without logging out. This starts a separate GNOME Shell session:

```sh
dbus-run-session gnome-shell --devkit --wayland
```

Run it after `make install`. The nested session shares your settings (dconf) and your installed
extensions with your main session. So enabling, disabling or changing a setting there also changes
it in your main session, and vice versa.

## Development

```sh
make fmt    # format JavaScript, CSS and JSON
make lint   # lint, and check the format without writing
make check  # schema, lint, translations and tests
```

Formatting and linting use `bun fmt` and `bun lint` (Bun 1.5+), configured in `bunfig.toml`; there
are no packages to install. The tests run with `gjs`, because the code imports `gi://` modules.
`make check` compiles the schema, lints, checks the translations and runs the test suite. The tests use fake
`HOME` and `XDG_DATA_HOME` directories and never touch your real credentials.

## Privacy

Most of the work happens on your computer, but the provider CLIs and one helper do contact
their services. Each provider is read only while it is turned on.

| Provider    | What is read, and how                                                                                                                                                                                                                                                                                                                                                                                                                                            | Network                                                                                                                                                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude      | Asks the `claude` CLI for its usage. The extension does not open Claude's credential files; the CLI uses your own login.                                                                                                                                                                                                                                                                                                                                         | The CLI contacts its own service, as it does when you use it.                                                                                                                                                                                                  |
| Codex       | Runs `codex app-server` and asks it for the rate limits. The extension does not open Codex's credential files.                                                                                                                                                                                                                                                                                                                                                   | The CLI contacts its own service.                                                                                                                                                                                                                              |
| Antigravity | Every 15 minutes runs `agy --version`, `agy models` and `agy -p /usage`. It does not list, open or resume your conversations, and shows no plan. `agy` starts the MCP servers you have configured in it.                                                                                                                                                                                                                                                         | `agy` contacts its own service; your MCP servers may contact theirs.                                                                                                                                                                                           |
| OpenCode Go | Looks for a key in this order: OpenCode's local database (`~/.local/share/opencode/opencode.db`), then the `auth.json` files of OpenCode and Pi (`~/.local/share/opencode`, `~/.config/opencode`, `~/.pi/agent`). If it finds none, it uses OpenCode's sign-in data from the database (a session token and an organization id). The key can be OpenCode's general key, not a Go-specific one, so it is used even if you do not have an OpenCode Go subscription. | **The key is sent to `https://opencode.ai/zen/go/v1/usage`** over HTTPS, as `Authorization: Bearer`, with `x-opencode-org-id` when there is an organization id. The headers are passed to `curl` on standard input, so they do not appear in the process list. |
| OpenCode    | Adds up token totals from OpenCode's local database. Without that database, it runs `opencode stats` for today and for the last 7 days and reads their totals.                                                                                                                                                                                                                                                                                                   | None added by the extension.                                                                                                                                                                                                                                   |
| Pi          | Adds up token totals from the session files in `~/.pi/agent/sessions`.                                                                                                                                                                                                                                                                                                                                                                                           | None.                                                                                                                                                                                                                                                          |

What is stored in GNOME's settings (dconf):

- Your switches: turned-off providers, limits that do not count in the top bar, the top-bar and
  reset-time options.
- The names and ids of the limits seen so far, for the preferences list.
- The last good readings of each provider: plan, limit percentages and reset times, token totals,
  and when each was read. The top bar keeps them across a lock or a re-enable. Raw helper output
  and keys or tokens are not stored.

Other facts:

- Turning a provider off in the preferences stops its reads: its helper does not run and its key
  is not looked up. A read that was already running finishes, and its result is not shown.
- Temporary files are created under `TMPDIR` and removed when the helper ends, including when a
  read is cancelled.
- The extension has no telemetry and sends nothing to its author.

## Credits and license

- Based on [herdr-usage-limits](https://github.com/nozikov/herdr-usage-limits) by Anton Nozikov
  (MIT). Each adapted file says so in its header. The files copied without changes have no header;
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists them, with the license text.
- Logos from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0). The brand logos are
  trademarks of their respective owners and only identify the services. Monograms for Antigravity and
  Codex are drawn for this project.
- This project is MIT licensed; see [LICENSE](LICENSE).
