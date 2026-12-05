# Third-Party Notices

This project's own source code is licensed under the **MIT License** (see `LICENSE`).
The pre-built cross-platform release bundle additionally includes third-party open-source runtimes, tools, and fonts, each subject to its own license terms:

## Bundled Runtime & CLI Tools (`.runtime/`)

| Component | Purpose | License | Source / Upstream |
| :--- | :--- | :--- | :--- |
| **Node.js** (`v24.x` macOS arm64 & Windows x64) | Local HTTP & SSR runtime | MIT License | https://nodejs.org/ |
| **FFmpeg** (`6.0`, static binaries via `ffmpeg-static`) | Local video/image transcoding & trimming ("素材调整") | GNU GPL v3 (with libx264/libx265) / LGPL v2.1+ | https://ffmpeg.org/ & https://github.com/eugeneware/ffmpeg-static |
| **7-Zip** (`7zz` macOS / `7za.exe` Windows) | Cross-platform archive packaging ("自测打包") | GNU LGPL v2.1 + unRAR restriction / BSD 3-Clause | https://www.7-zip.org/ (see `.runtime/7zip/7zip-License.txt`) |
| **Chunker CLI** (`chunker-cli-1.21.0.jar`) | Minecraft Java ↔ Bedrock world conversion ("存档转换") | MIT License | https://github.com/HiveGamesOSS/Chunker |

> **Note on FFmpeg**: `ffmpeg` / `ffmpeg.exe` is executed strictly as an independent external subprocess (`child_process.spawn`) and is not linked into the JavaScript/TypeScript codebase. Users may replace or remove `.runtime/ffmpeg/` at any time and rely on their own system-installed `ffmpeg`.

## Bundled Open-Source Fonts (`public/fonts/` & `public/cube3d/font/`)

- **GNU Unifont** — GNU GPL v2+ with Font Embedding Exception / SIL OFL 1.1 (https://unifoundry.com/unifont/)
- **Fusion Pixel Font** — SIL Open Font License 1.1 (https://github.com/TakWolf/fusion-pixel-font)
- **Smiley Sans (得意黑)** — SIL Open Font License 1.1 (https://github.com/atelier-anchor/smiley-sans)
- Other bundled typeface JSON meshes used in Cube 3D Text Studio remain subject to their respective upstream font licenses.

## Major JavaScript / TypeScript Dependencies

- **React** / **React DOM** — MIT License
- **Next.js** — MIT License
- **Vite** / **vinext** — MIT License
- **Three.js** — MIT License
- **jsPDF** — MIT License
- **lucide-react** — ISC License
- **opentype.js** — MIT License
- **clipper-lib** — Boost Software License 1.0
- **Tailwind CSS** — MIT License
