Third-party notices
===================

Portions of this extension are copied from herdr-usage-limits, which is distributed under the MIT License.

- Upstream: https://github.com/nozikov/herdr-usage-limits
- Commit: cfa25837e5aeaf50169b63b241cadac886e7de96
- Paths are the ones in this extension. Upstream, the same paths are under `mods/usage-limits/`.
- Copied without changes: helpers/awk/pi-replies.awk, helpers/opencode/*.sql.
- Adapted (each file lists its changes in its header): lib/format.js, lib/report.js, lib/fetch-state.js (which also holds upstream's lib/state.js), providers/*.js, helpers/awk/json-field.awk, helpers/claude-usage.sh, helpers/codex-limits.sh, helpers/agy-limits.sh, helpers/opencode-go.sh, helpers/opencode-spend.sh, helpers/opencode-db.sh, helpers/pi-spend.sh.

The license text below is the upstream LICENSE file at that commit, byte for byte.

Logos and icons (icons/)
------------------------

- Simple Icons 16.41.0 (https://github.com/simple-icons/simple-icons), icons published under CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Copied without changes, renamed to "-symbolic.svg": icons/claude-symbolic.svg (Claude), icons/opencode-symbolic.svg (OpenCode and OpenCode Go), icons/pi-symbolic.svg (Pi). The Claude, OpenCode and Pi names and logos are trademarks of their respective owners: the CC0 waiver does not cover trademarks, they only identify the services, and their owners do not endorse this project.
- icons/agy-symbolic.svg and icons/codex-symbolic.svg are monograms drawn for this project, under the project license (LICENSE). They are used because no logo with a clear license was available for Antigravity and Codex (the OpenAI logo is not in Simple Icons 16.41.0).

----

MIT License

Copyright (c) 2026 Anton Nozikov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
