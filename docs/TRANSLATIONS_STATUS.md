# WGTools localization status (v0.40.4)

WGTools supports seven interface languages, now with full **key parity**:

| Language | Present keys | Total source keys | Missing keys |
| --- | ---: | ---: | ---: |
| English (en) | 1098 | 1098 | 0 |
| Русский (ru) | 1098 | 1098 | 0 |
| Deutsch (de) | 1098 | 1098 | 0 |
| Français (fr) | 1098 | 1098 | 0 |
| Italiano (it) | 1098 | 1098 | 0 |
| Español (es) | 1098 | 1098 | 0 |
| Polski (pl) | 1098 | 1098 | 0 |

Each key has a non-empty translation, and `{variables}` are validated against English.
The three distributed copies of each locale JSON file must remain byte-for-byte identical.
Fallback to English remains active for any new key added in future versions.

**Important:** machine-assisted translations need in-app layout checks and ideally
review by native speakers before declaring linguistic QA complete. Key parity is
not a substitute for human proofreading. Confirm widths, wrapping and safety prompts
in Settings (HTTPS, backup/restore, MFA, Telegram), Server, Clients, Nodes and VPS.

## Help articles

Help articles are **not part of the 1098 interface-string keys**. They use
`app/core/help_content.py` (reference RU/EN texts) and additional dedicated
`app/core/help_locales/{de,fr,it,es,pl}.json` files.

All seven languages have the same four Help sections and 40 topics. The
five new language editions use locally written, concise explanations of the
same features and retain technical examples and security warnings.
`tests/test_help_localization.py` verifies every language is loaded and
matches the reference section/topic structure, so missing files cannot
silently ship as English Help again.

Linguistic QA and line-breaking on actual mobile/desktop browsers remain
recommended before publishing as stable.
