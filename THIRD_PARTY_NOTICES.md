# Third-party notices

Assets and libraries that are **bundled into the built web client** (`dist/client`). The build copies each licence text into
`dist/client/licenses/` (see `scripts/copy-notices.mjs`). Server dependencies are installed from npm and are not redistributed in the
build output.

| Component | Version | Licence | Copyright | Use |
| --- | --- | --- | --- | --- |
| React, React DOM, scheduler | 19.3.1 / 0.28.0 | MIT | Meta Platforms, Inc. and affiliates | UI runtime |
| Zod | 4.6.7 | MIT | Colin McDonnell | Shared input validation |
| Poppins (via @fontsource/poppins) | 5.3.1 | SIL OFL 1.1 | The Poppins Project Authors (Indian Type Foundry) | UI typeface: 400 body, 500 controls, 600 workspace headings |
| Cormorant Garamond (via @fontsource/cormorant-garamond) | 5.3.1 | SIL OFL 1.1 | The Cormorant Project Authors | Wordmark and display typeface |
| IBM Plex Mono (via @fontsource/ibm-plex-mono) | 5.3.2 | SIL OFL 1.1 | IBM Corp. | Metrics and code |
| Material Symbols Rounded (via @material-symbols/svg-400) | 0.51.0 | Apache-2.0 | Google LLC | Interface icons (inlined SVG paths) |

Parallax itself is licensed under the MIT License (see `LICENSE`). Font files are redistributed unmodified; their names and embedded metadata are unchanged.

## Not included

**Google Sans** is not bundled. Its font files state that it is not offered under open terms ("Google offers many fonts on open source
terms. Google Sans is not one of them."), and no redistribution licence was available. It is not referenced by the font stack; Poppins,
which is OFL-licensed and bundled, is the UI typeface. See `docs/DESIGN.md`.
