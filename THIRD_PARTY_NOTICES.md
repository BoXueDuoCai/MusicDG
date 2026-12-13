# Third-party notices

MusicDG includes or depends on the following third-party software. Their
licenses apply to those components; the MusicDG license does not override them.

## musicdl

- Project: https://github.com/CharlesPikachu/musicdl
- Version used/tested: 2.14.2
- Copyright: Copyright (c) 2018–2026 CharlesPikachu (Zhenchao Jin)
- License: PolyForm Noncommercial License 1.0.0
- License text: [licenses/musicdl-LICENSE.txt](licenses/musicdl-LICENSE.txt)
- License URL: https://polyformproject.org/licenses/noncommercial/1.0.0

MusicDG uses musicdl as a Python dependency and calls its public/internal
clients at runtime. MusicDG does not relicense musicdl.

## Direct runtime dependencies

| Package | License | Project |
| --- | --- | --- |
| FastAPI | MIT | https://github.com/fastapi/fastapi |
| Uvicorn | BSD-3-Clause | https://github.com/encode/uvicorn |
| Requests | Apache-2.0 | https://github.com/psf/requests |
| musicdl | PolyForm Noncommercial 1.0.0 | https://github.com/CharlesPikachu/musicdl |

## musicdl's dependencies (installed transitively)

musicdl pulls its own dependency tree, including (non-exhaustive) mutagen,
rich, prompt_toolkit, fake-useragent, pathvalidate, cryptography, prettytable,
tabulate, wcwidth, filetype, puremagic and others. Each package keeps its own
license; see the installed distribution metadata (`pip show <package>`) or the
package's repository. Mutagen, for example, is GPL-2.0-or-later.

## Build-time-only tools

Pillow was used once to generate the PWA PNG icons. It is not a runtime
requirement of MusicDG; Pillow is distributed under the HPND license.

## Fonts, icons and artwork

- UI icons are inline SVG drawn for MusicDG.
- The application icon is original artwork for MusicDG.
- No third-party icon fonts or stock artwork are bundled.

If you redistribute MusicDG, keep this file, `LICENSE`, `NOTICE`, and
`licenses/musicdl-LICENSE.txt` together with the software.
