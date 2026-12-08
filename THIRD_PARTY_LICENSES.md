# Third-Party Licenses & Acknowledgements

AI-Mobile-E2E (Public Edition) incorporates or depends on open-source software components listed below.

---

## 1. Bundled Binary Components

### `scrcpy-server.jar` (Genymobile `scrcpy`)
- **Path:** `src-tauri/resources/scrcpy-server.jar`
- **Upstream:** https://github.com/Genymobile/scrcpy
- **Copyright:** Copyright (C) 2018 Genymobile; Copyright (C) 2018-2024 Romain Vimont
- **License:** Apache License, Version 2.0
- **Modifications:** Unmodified upstream `scrcpy-server` binary (v2.7).

```text
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

---

## 2. Core Rust Dependencies (`src-tauri/Cargo.toml` / `Cargo.lock`)
- **Tauri v2 (`tauri`, `tauri-build`)** — Apache-2.0 OR MIT
- **Tokio (`tokio`)** — MIT
- **Serde (`serde`, `serde_json`)** — MIT OR Apache-2.0
- **Calamine (`calamine`)** — MIT
- **Reqwest (`reqwest`)** — MIT OR Apache-2.0
- **roxmltree (`roxmltree`)** — MIT OR Apache-2.0
- **tokio-tungstenite (`tokio-tungstenite`)** — MIT
- **Regex / UUID / Chrono / Base64** — MIT OR Apache-2.0
- **Transitive MPL-2.0 crates** (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`) — MPL-2.0 (file-level weak copyleft, unmodified upstream crates)

---

## 3. Core JavaScript / TypeScript Dependencies (`package.json`)
- **React 18 (`react`, `react-dom`)** — MIT
- **Vite (`vite`, `@vitejs/plugin-react`)** — MIT
- **Tailwind CSS (`tailwindcss`)** — MIT
- **Lucide Icons (`lucide-react`)** — ISC
- **Tauri JS API (`@tauri-apps/api`, `@tauri-apps/cli`)** — Apache-2.0 OR MIT
- **Google GenAI SDK (`@google/genai`)** — Apache-2.0
- **JMuxer (`jmuxer`)** — MIT
- **Zod (`zod`)** — MIT
- **fflate (`fflate`)** — MIT (zero-dependency ZIP/DEFLATE used by the hardened OOXML `.xlsx` codec)
- **TesterArmy E2E (`e2e`, `@e2e-dev/mobile`)** — MIT / Apache-2.0 (dev/test runner integration)
