# Third-Party Notices

Studio for OpenCode is built on top of open-source components. This file lists
the third-party software distributed with or used by the project, along with
their licenses and upstream links. We are grateful to all of these projects and
their maintainers.

The versions listed below reflect the versions referenced by the project at the
time of the `0.1.0-beta.1` release.

## Bundled / runtime components

| Component | Version | License | Project |
| --- | --- | --- | --- |
| Electron | 35.2.0 | MIT (Chromium under BSD) | <https://www.electronjs.org/> |
| Chromium (via Electron) | bundled with Electron | BSD | <https://www.chromium.org/> |
| Node.js (via Electron) | bundled with Electron | MIT | <https://nodejs.org/> |
| OpenCode engine | 1.19.6 | MIT | <https://github.com/anomalyco/opencode> |
| React | 19.1.0 | MIT | <https://react.dev/> |
| react-dom | 19.1.0 | MIT | <https://react.dev/> |
| @xterm/xterm | 6.0.0 | MIT | <https://xtermjs.org/> |
| @xterm/addon-fit | 0.11.0 | MIT | <https://xtermjs.org/> |
| highlight.js | 11.11.1 | BSD-3-Clause | <https://highlightjs.org/> |
| lucide-react | 0.511.0 | ISC | <https://lucide.dev/> |
| marked | 15.0.12 | MIT | <https://marked.js.org/> |

## Build-time / development-only components

| Component | Version | License | Project |
| --- | --- | --- | --- |
| Tailwind CSS | 4.1.6 | MIT | <https://tailwindcss.com/> |
| Vite | 6.3.5 | MIT | <https://vitejs.dev/> |
| TypeScript | 5.8.3 | Apache-2.0 | <https://www.typescriptlang.org/> |
| electron-builder | 26.0.12 | MIT | <https://www.electron.build/> |

These build-time dependencies are not shipped inside the portable bundle; they
are used only to compile and package the application.

## OpenCode engine

The bundled OpenCode engine (`resources\studio\engine\opencode.exe` in the
portable bundle) is the upstream
[OpenCode](https://github.com/anomalyco/opencode) project, version
`1.19.6`, distributed under the MIT License.

- The engine binary is **not** stored in this repository's git history. It is
  downloaded into the build by `scripts\fetch-engine.ps1` and is then shipped
  inside the release ZIP.
- The upstream engine license text ships with the portable bundle as
  `licenses\opencode-LICENSE.txt`.
- OpenCode is an independent project; we are not affiliated with its authors.
  See <https://github.com/anomalyco/opencode> for its source, license, and
  contributors.

## Attribution

The following notices are required by the licenses of the respective
components.

- **MIT-licensed projects** (Electron, Node.js, React, react-dom, xterm,
  marked, and others) require that the copyright notice and permission notice
  be included in all copies or substantial portions of the software. The full
  license texts are included in the release bundle.
- **highlight.js** is distributed under the BSD-3-Clause License, which
  requires that redistributions retain the copyright notice, the list of
  conditions, and the disclaimer. The full license text is included in the
  release bundle.
- **Electron** additionally bundles Chromium (BSD license) and Node.js. The
  files `LICENSE` and `LICENSES.chromium.html` from Electron ship inside the
  release bundle and contain the complete license texts and third-party
  attributions for Electron and Chromium.

All trademarks, product names, and logos belong to their respective owners and
are used here only for identification.
