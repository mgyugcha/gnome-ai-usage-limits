<img src="docs/logo.png" alt="" width="96">

# AI Usage Limits

A GNOME Shell extension that shows how much of your AI coding tool limits you have used,
right in the top bar.

![The top bar entries for Claude and OpenCode, and the open menu with each limit's bar and reset time](docs/screenshot.png)

- **Top bar:** one entry per provider: its icon, then one thin bar for each limit you turn on,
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
- **Refresh:** reads at once and leaves the menu open. It stays off, saying «Refreshing…», until
  those reads end, and in any case for 30 seconds.
- **Preferences:** turn providers on or off (a turned-off provider is not read, and disappears
  from the bar and the menu). OpenCode and OpenCode Go are one switch, OpenCode. Choose which
  limits count in the top bar: the 5-hour and weekly limits are on by default, and
  per-model weekly limits are off by default but can be turned on. OpenCode's monthly limit is
  shown in the menu only. Show the reset time of the
  first limit in the bar.

Providers: Claude, Codex, Antigravity, OpenCode (Go limits and token totals), and Pi (token totals).

Each provider is read every 5 minutes, and Antigravity every 15 minutes, because each of its reads
also starts the MCP servers configured in `agy`. A provider that is not installed is checked every
hour. Refresh, and turning a provider back on, read at once.

When you log in or unlock the screen, GNOME turns the extension on again. It then shows the saved
readings and reads only the providers whose last good reading is older than their interval. A
provider with no saved reading, or whose last read failed, is read at once.

## Requirements

- GNOME Shell 48, 49, 50 or 51, which bring `gjs` and libsoup 3.
- `timeout` (GNU coreutils) and `kill`, present on every desktop distribution: they give each
  command a deadline and stop what it leaves running.
- `sqlite3`, only for OpenCode: it reads OpenCode's local database (token totals and the OpenCode
  Go key or sign-in). Without it the token totals of an existing database cannot be read, and the
  key is looked for in the variables and `auth.json` files only.
- The tools for the providers you use: `claude` (Claude Code), `codex`, `agy` (Antigravity), and
  OpenCode or Pi for their token totals. They are looked for on `PATH` and then in `~/.local/bin`.
  A provider that is not installed does not appear.
- To build and test: `make`, `glib-compile-schemas`, `msgfmt`, `xgettext`, `gjs`, `sqlite3`, and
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
dbus-run-session gnome-shell --devkit --wayland   # GNOME 49 and newer
dbus-run-session gnome-shell --nested --wayland   # GNOME 48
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
`make check` compiles the schema, lints, checks the translations and runs the test suite. The tests
use fake CLIs, made-up databases and keys and a server on localhost; they never touch your real
credentials.

## Privacy

Most of the work happens on your computer, but the provider CLIs and the OpenCode Go read do
contact their services. Each provider is read only while it is turned on.

| Provider    | What is read, and how                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Network                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude      | Runs the `claude` CLI and asks it for its usage. The extension does not open Claude's credential files; the CLI uses your own login.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The CLI contacts its own service, as it does when you use it.                                                                                                                                                |
| Codex       | Runs `codex app-server` and asks it for the rate limits. The extension does not open Codex's credential files.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | The CLI contacts its own service.                                                                                                                                                                            |
| Antigravity | Every 15 minutes runs `agy --version`, `agy models` and `agy -p /usage` in an empty temporary directory. It does not list, open or resume your conversations, and shows no plan. `agy` starts the MCP servers you have configured in it.                                                                                                                                                                                                                                                                                                                                                                                                                  | `agy` contacts its own service; your MCP servers may contact theirs.                                                                                                                                         |
| OpenCode Go | Looks for a key in this order: the variables `AI_USAGE_LIMITS_OPENCODE_GO_KEY` and `AI_USAGE_LIMITS_OPENCODE_GO_AUTH` (a file), if set (`AI_USAGE_LIMITS_OPENCODE_GO_ORG`, if set, is the organization id sent with the key); the OpenCode Go key in OpenCode's database (`~/.local/share/opencode/opencode.db`); the `auth.json` files of OpenCode and Pi (`~/.local/share/opencode`, `~/.config/opencode`, `~/.pi/agent`); and, if none has one, OpenCode's sign-in in the database (a session token and an organization id). The key can be OpenCode's general key, not a Go-specific one, so it is sent even if you have no OpenCode Go subscription. | **The key or session token is sent to `https://opencode.ai/zen/go/v1/usage`** over HTTPS, as `Authorization: Bearer`, with `x-opencode-org-id` when there is an organization id. Redirects are not followed. |
| OpenCode    | Adds up token totals from OpenCode's local database, opened read-only. Without that database, it runs `opencode stats` for today and for the last 7 days and reads their totals.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | None added by the extension.                                                                                                                                                                                 |
| Pi          | A separate `gjs` process adds up the token totals of the session files in `~/.pi/agent/sessions`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | None.                                                                                                                                                                                                        |

What is stored in GNOME's settings (dconf):

- Your switches: turned-off providers, limits that do not count in the top bar, the top-bar and
  reset-time options.
- The names and ids of the limits seen so far, for the preferences list.
- The last good readings of each provider: plan, limit percentages and reset times, token totals,
  when each was read, and whether the last read failed. The top bar keeps them across a lock or a re-enable. Raw output of the
  commands and keys or tokens are not stored.

Other facts:

- Turning a provider off in the preferences stops its reads: nothing is run and its key is not
  looked up. A read that was already running finishes, and its result is not shown.
- Commands run under `timeout`, each in its own process group. At the deadline, or when the
  extension is turned off (screen lock), the group gets TERM. Once the command has left, or 2
  seconds later, whatever remains of the group gets KILL. A process that started a group or session
  of its own is not reached. A command that ends by itself is left alone, with anything it started.
- Without OpenCode's database, `opencode stats` may leave a background service of OpenCode's own
  (`opencode serve --service`) running in a separate session. The extension does not control it.
- The only temporary file kept by the extension is the empty directory `agy` runs in, removed after
  each read. `agy` writes its log to `/dev/null`.
- The extension has no telemetry and sends nothing to its author.

## Credits and license

- Based on [herdr-usage-limits](https://github.com/nozikov/herdr-usage-limits) by Anton Nozikov
  (MIT). Each adapted file says so in its header. The files copied without changes have no header;
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists them, with the license text.
- Logos of Claude, OpenCode and Pi from [Simple Icons](https://github.com/simple-icons/simple-icons)
  (CC0); logos of Codex and Antigravity from [Lobe Icons](https://github.com/lobehub/lobe-icons)
  (MIT). The brand logos are trademarks of their respective owners and only identify the services.
- The extension's own logo (`docs/logo.svg`) is drawn for this project. This project is not
  affiliated with or endorsed by Anthropic, OpenAI, Google, OpenCode or Pi.
- This project is MIT licensed; see [LICENSE](LICENSE).
