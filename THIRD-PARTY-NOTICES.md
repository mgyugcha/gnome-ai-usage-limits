Third-party notices
===================

Portions of this extension are copied from herdr-usage-limits, which is distributed under the MIT License.

- Upstream: https://github.com/nozikov/herdr-usage-limits
- Commit: cfa25837e5aeaf50169b63b241cadac886e7de96
- Paths on the left are the ones in this extension; paths after "from" are under `mods/usage-limits/` upstream.
- Copied without changes: io/sql/current-spend.sql, io/sql/go-key.sql, io/sql/legacy-spend.sql, io/sql/sign-in.sql, io/sql/spend.sql (from helpers/opencode/).
- Adapted (each file says so and lists its changes in its header): lib/format.js, lib/report.js, lib/fetch-state.js (which also holds upstream's lib/state.js), providers/*.js, io/readers.js (from helpers/claude-usage.sh, codex-limits.sh, agy-limits.sh and opencode-spend.sh), io/opencode-db.js (from helpers/opencode-db.sh), io/opencode-go.js (from helpers/opencode-go.sh), io/pi-scan.js (from helpers/pi-spend.sh and helpers/awk/pi-replies.awk).

The license text at the end of this file is the upstream LICENSE file at that commit, byte for byte.

Logos and icons (icons/)
------------------------

- Simple Icons 16.41.0 (https://github.com/simple-icons/simple-icons), icons published under CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Copied without changes, renamed to "-symbolic.svg": icons/claude-symbolic.svg (Claude), icons/opencode-symbolic.svg (OpenCode and OpenCode Go), icons/pi-symbolic.svg (Pi). The Claude, OpenCode and Pi names and logos are trademarks of their respective owners: the CC0 waiver does not cover trademarks, they only identify the services, and their owners do not endorse this project.
- Lobe Icons 1.107.0 (`@lobehub/icons-static-svg`, https://github.com/lobehub/lobe-icons), MIT License, text below. icons/codex-symbolic.svg (from codex.svg) and icons/agy-symbolic.svg (Antigravity, from antigravity.svg). The path data is unchanged. Only the markup around it was adapted for a symbolic icon: the width, height, style and fill="currentColor" attributes of <svg> were removed, and fill-rule="evenodd" moved from <svg> to the path. The Codex and OpenAI names and logos are trademarks of OpenAI, and the Antigravity name and logo are trademarks of Google: the MIT License does not cover trademarks, they only identify the services, and their owners do not endorse this project.

```
MIT License

Copyright (c) 2023 LobeHub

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
```

The rest of this file is the license of herdr-usage-limits.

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
