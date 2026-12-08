# AI-Mobile-E2E (Public Edition)

> Desktop mobile test automation and inspection studio for Android devices and emulators, combining **React 18**, **TypeScript**, **Tauri 2**, **Rust**, **ADB / UIAutomator**, and optional **Google Gemini** test-step compilation.

[![Platform: Windows](https://img.shields.io/badge/Platform-Windows-blue?logo=windows)](https://microsoft.com/windows)
[![Tauri: v2](https://img.shields.io/badge/Tauri-v2-FFC131?logo=tauri&logoColor=black)](https://tauri.app)
[![React: 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Rust: 2021](https://img.shields.io/badge/Rust-2021-DEA584?logo=rust&logoColor=black)](https://www.rust-lang.org)
[![Android: ADB](https://img.shields.io/badge/Android-ADB%20%2F%20UIAutomator-3DDC84?logo=android&logoColor=white)](https://developer.android.com)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

---

## Table of Contents

1. [Project Overview](#project-overview)
2. [Motivation](#motivation)
3. [Key Features](#key-features)
4. [Tech Stack](#tech-stack)
5. [Architecture](#architecture)
6. [Screenshots](#screenshots)
7. [Installation](#installation)
8. [Android Setup](#android-setup)
9. [AI Configuration](#ai-configuration)
10. [Excel Automation](#excel-automation)
11. [Deep Link & App Link Testing](#deep-link--app-link-testing)
12. [Security & Privacy](#security--privacy)
13. [Verification Status & Limitations](#verification-status--limitations)
14. [Roadmap](#roadmap)
15. [License & Third-Party Acknowledgements](#license--third-party-acknowledgements)

---

## Project Overview

**AI-Mobile-E2E** is a local desktop testing studio designed to convert spreadsheet-based test plans and deep-link matrices into repeatable Android test executions without requiring a separate Appium server cluster.

It connects directly to physical Android devices and local Android Virtual Devices (AVDs) through a **Tauri 2 + Rust** desktop runtime using native ADB commands, UIAutomator accessibility dumps, and an integrated `scrcpy` H.264 video pipeline with automatic ADB screencap fallback.

---

## Motivation

Mobile QA teams frequently maintain functional regression plans and deep-link routing matrices in Excel spreadsheets, while automation scripts live in separate codebases that drift out of sync as screens evolve.

AI-Mobile-E2E explores a hybrid desktop workflow where:
- Spreadsheet test plans are parsed directly in Rust (`calamine`) and mapped into a typed execution DSL.
- UI targets are resolved dynamically from live UIAutomator XML trees using multi-attribute scoring rather than hardcoded screen coordinates.
- Application-specific selectors, URI schemes, and authentication flows are decoupled into configurable `AppProfile` objects rather than hardcoded into the engine.

---

## Key Features

- **Studio Dashboard & Live Device Studio:** Manage connected physical devices and emulators, inspect live UI trees, execute actions, and review run history in a dark desktop workspace.
- **Live Screen Streaming (`scrcpy` H.264 + ADB Fallback):** Streams H.264 video from the device via bundled `scrcpy-server.jar` over a local WebSocket into a `JMuxer` MSE canvas player, falling back to ADB `screencap` when hardware video streaming is unavailable.
- **Interactive UI Inspector & Smart Element Resolver:** Parses UIAutomator XML hierarchies into normalized roles, containers, and modal layers. Resolves targets by exact/normalized text, resource IDs, content descriptions, container context, and clickable ancestors, computing tap points from live element bounds.
- **Action Engine:** Dispatches ADB taps, swipes, text input, navigation keys, and soft-keyboard checks (`dumpsys input_method`).
- **Excel Test Import & Result Export:** Reads `.xlsx` test suites and test data tables via Rust `calamine`, compiles steps into deterministic DSL plans (`_dsl`), validates plans with linter rules (L1–L7), and exports execution results.
- **Optional AI-Assisted Test Planning:** Uses Google Gemini (proxied strictly through the Rust backend) to translate natural-language test steps into structured DSL proposals and assist with opaque visual fallback when accessibility nodes are missing.
- **Deep Link & App Link Testing Center:** Tests universal HTTPS App Links and custom URI schemes (`demoshop://...`) with optional cold-start isolation (`am force-stop`), focused activity inspection (`dumpsys window`), and destination content checks.
- **Configurable Generic Authentication & Session Recovery:** Profile-driven `AppProfile`, `SelectorConfig`, and `GenericAuthAdapter` handle session inspection, account switching, and credential entry using configured keywords rather than vendor-specific code.
- **Android Emulator Lab & APK Lab:** Discover and launch local AVDs (standard, cold boot, headless, wipe data), inspect APK metadata, and install/launch packages via ADB.
- **Evidence Collection & Reports:** Captures per-step XML snapshots, screenshots, execution traces, and summary reports in local run folders.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend UI** | React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons, JMuxer (MSE H.264) |
| **Desktop Runtime** | Tauri v2, Rust (Edition 2021) |
| **Rust Core & IPC** | Tokio, `calamine` (Excel), `roxmltree` (XML), `reqwest` (Gemini backend proxy), `tokio-tungstenite` (WebSocket stream), Serde |
| **Android Bridge** | Android Debug Bridge (`adb`), UIAutomator, `dumpsys`, `scrcpy-server` v2.7 |
| **AI Integration (Optional)** | Google Gemini REST API (dynamic model discovery, `gemini-flash-latest` default) via Rust backend |
| **E2E Runner Bridge** | Node.js, `e2e` / `@e2e-dev/mobile`, `zod` |

---

## Architecture

```mermaid
graph TD
    subgraph Frontend ["Desktop UI (React 18 + TypeScript)"]
        Studio[Studio Dashboard]
        Live[Live Device Studio & UI Inspector]
        DeepLink[Deep Link Test Center]
        ExcelUI[Excel Import & Test Runner]
        EmuLab[Android Emulator Lab]
        Settings[Settings & Session AI Key]
    end

    subgraph IPC ["Tauri v2 IPC Layer (Strict CSP)"]
        DevCmd[device_commands]
        AiCmd[ai_commands - Rust Secret Vault]
        ExcelCmd[excel_commands]
        LinkCmd[link_commands]
        EmuCmd[emulator_commands]
    end

    subgraph Backend ["Rust Core Engine (src-tauri)"]
        Driver[AndroidDriver & ADB Client]
        Stream[ScreenStreamManager - scrcpy WS]
        Parser[ExcelParser - Calamine]
        Inspector[ScreenInspector - roxmltree]
        GeminiProxy[Gemini HTTPS Proxy - reqwest]
    end

    subgraph Targets ["Local Devices & Optional Cloud AI"]
        Device[Physical Android Device / AVD]
        Gemini[Google Gemini API]
    end

    Live --> DevCmd
    DeepLink --> LinkCmd
    ExcelUI --> ExcelCmd
    EmuLab --> EmuCmd
    Settings --> AiCmd

    DevCmd --> Driver
    DevCmd --> Stream
    DevCmd --> Inspector
    ExcelCmd --> Parser
    LinkCmd --> Driver
    AiCmd --> GeminiProxy

    Driver -->|ADB Shell & UIAutomator| Device
    Stream -->|H.264 over Local WS| Device
    GeminiProxy -->|HTTPS x-goog-api-key| Gemini
```

---

## Screenshots

<p align="center">
  <img src="assets/app-logo.png" alt="AI-Mobile-E2E Logo" width="84" />
</p>

### Studio Dashboard
Real-time run overview, active Android device status, test plan summary, and Universal Android Driver inspection pipeline.

![Studio Dashboard](docs/screenshots/dashboard.png)

### Live Device Studio & Action Console
Connected Android Emulator (`pixel_8_api_30`, Android 11) with live screen rendering (automatic ADB Screencap fallback when x86 AVD H.264 streaming is unavailable), structured actions, natural-language command parser, and real-time execution logs.

![Live Device Studio](docs/screenshots/live-device-studio.png)

### Screen Intelligence & Interactive UI Inspector
Live UIAutomator XML hierarchy inspection with interactive bounding-box overlays, element filtering, role badges, and deterministic target resolution.

![Interactive UI Inspector](docs/screenshots/inspector.png)

---

## Installation

### Prerequisites

- **OS:** Windows 10 / 11 (64-bit)
- **Node.js:** v22+ recommended (required by `e2e` / `@e2e-dev/mobile`; v20+ works for frontend builds)
- **Rust Toolchain:** Stable `rustc` and `cargo` (Edition 2021+)
- **Android Platform Tools:** `adb` available on system `PATH`
- **Android Emulator (Optional):** Android SDK `emulator` CLI for Emulator Lab features

### Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/ethemagcaa/AI-Mobile-E2E-Public.git
   cd AI-Mobile-E2E-Public
   ```

2. Install Node dependencies:
   ```bash
   npm ci
   ```

3. *(Optional)* Configure backend environment variables for AI features:
   ```powershell
   copy .env.example .env
   ```
   Edit `.env` and set `GEMINI_API_KEY` (see [AI Configuration](#ai-configuration)).

4. Launch the desktop application in development mode:
   ```bash
   npm run tauri dev
   ```

5. Build a production desktop binary:
   ```bash
   npm run tauri build
   ```

---

## Android Setup

1. On your Android device, enable **Developer Options** and turn on **USB Debugging** (and optionally **Stay Awake**).
2. Connect via USB (or start an AVD in Emulator Lab) and approve the RSA debugging prompt.
3. Confirm ADB connectivity:
   ```bash
   adb devices
   ```
   Example output:
   ```text
   List of devices attached
   emulator-5554    device
   ```

---

## AI Configuration

AI features are **optional**. Pre-compiled DSL plans, deterministic UI resolution, Excel parsing, and Deep Link execution run locally via ADB without requiring an API key.

### Backend-Only Credential Handling

- **No Frontend Secrets:** This project does **not** use `VITE_GEMINI_API_KEY` and never embeds API keys into Vite frontend bundles.
- **No Plaintext Browser Storage:** API keys are never written to `window.localStorage` or `sessionStorage`.
- **Two Ways to Configure Your Own Key:**
  1. Set `GEMINI_API_KEY=<your-key>` in a local `.env` file (ignored by `.gitignore`) or OS environment variable before launching. The Rust backend loads it directly.
  2. Open **Settings** in the desktop app and apply a personal API key for the current session only. It is stored solely in volatile Rust backend memory (`Mutex<Option<String>>`) and cleared when the app exits or when you click **Clear Key**.

### What Data Is Sent to Google Gemini?

When you explicitly invoke AI test compilation, AI agent planning, or visual verification fallback, the Rust backend sends only:
- Natural-language test step descriptions and expected result text from the loaded workbook; and/or
- The active screen's UI summary or cropped/base64 screenshot when visual fallback is triggered.

Do not load workbooks containing real production passwords, personal phone numbers, or regulated data when using external AI endpoints.

---

## Excel Automation

Three synthetic sample workbooks are included in `sample_workbooks/` (regenerable via `node scripts/generate_synthetic_workbooks.js`):

- `sample_workbooks/DemoRegression.xlsx` — Functional regression steps with synthetic `GUEST_USER` / `STANDARD_USER` / `PREMIUM_USER` profiles (`05550000001`–`05550000003`).
- `sample_workbooks/CustomFormat.xlsx` — Custom-column checkout suite demonstrating flexible header mapping.
- `sample_workbooks/Sample_DeepLink_Suite.xlsx` — Synthetic `DemoShop` (`com.example.demoshop`) App Link (`https://demo.app.link/*`) and Deep Link (`demoshop://*`) test matrix.

---

## Deep Link & App Link Testing

Configure your target application in `AppProfile` (`src/types/appProfile.ts`) or in the Deep Link Test Center UI:
- **Package Name:** e.g. `com.example.demoshop`
- **Custom Scheme:** e.g. `demoshop://`
- **Universal Link Domains:** e.g. `demo.app.link`, `demoshop.example.com`
- **Isolation Modes:** `COLD_START` (`am force-stop` before each link) or `PRESERVE_SESSION`

Each link is dispatched via `adb shell am start -a android.intent.action.VIEW -d "<URI>"` and verified against the focused window/package and visible UI text.

---

## Security & Privacy

- **Rust Backend Proxy for External AI:** Optional AI features call Google's external Gemini REST API (`generativelanguage.googleapis.com`) exclusively from the Rust backend (`src-tauri/src/commands/ai_commands.rs`) using the `x-goog-api-key` header, strict model-name validation, controlled retry/backoff, and API-key redaction in error strings. Keys are held strictly in volatile Rust memory (`SESSION_MEMORY`) or backend `.env` and are never written to `localStorage` or embedded into frontend bundles.
- **Allowlisted Environment IPC:** `get_env_config` exposes only non-secret configuration keys (`GEMINI_MODEL`, `AUT_PACKAGE_NAME`) to the WebView.
- **Content Security Policy:** `src-tauri/tauri.conf.json` enforces an explicit CSP restricting script and network origins to local IPC and loopback streaming ports.
- **Credential Redaction & Checkpoint Hygiene:** `SessionStorageManager` strips passwords, OTPs, PINs, tokens, and API keys from persisted session checkpoints; log redaction masks phone-number patterns and secret key/value pairs.
- **Hardened Excel Handling:** Desktop Excel parsing uses Rust `calamine` (`0.40+`) and frontend/CLI `.xlsx` import/export uses an audited zero-dependency `fflate`-backed OOXML codec (`src/services/excel/safeXlsxCodec.mjs`) with explicit limits on compressed size (`25 MB`), decompressed ZIP size (`50 MB`), sheet count (`50`), rows (`50,000`/sheet), columns (`200`/sheet), total cells (`500,000`), XXE/DOCTYPE rejection, and prototype-pollution guards.
- **Vulnerability Reporting:** See [SECURITY.md](SECURITY.md) for private vulnerability disclosure via GitHub Security Advisories.
- **Dependency Security Transparency:**
  - **Rust (`cargo audit --file src-tauri/Cargo.lock`):** `0` security vulnerabilities. Three allowed upstream warnings remain: `chrono` (`RUSTSEC-2026-0543`, unmaintained), `proc-macro-error` (`RUSTSEC-2024-0370`, unmaintained transitive), and `glib` (`RUSTSEC-2024-0429`, Linux-only transitive Tauri crate, unused on Windows).
  - **Node / npm (`npm audit`):** `0` production runtime vulnerabilities and `0` moderate advisories. Three dev-only high advisory entries remain strictly inside the optional CLI E2E runner (`e2e` / `@e2e-dev/mobile` nested `zod <4.6.6`, `GHSA-mrhx-c7xc-m3w5`), which require a breaking major E2E framework upgrade and are not bundled into the desktop production binary.

---

## Verification Status & Limitations

### Verified Live & Automated Functionality
- **Live Gemini Backend Proxy & Dynamic Model Discovery:** Verified live in the Windows Tauri desktop app (`Apply to Session` → `SESSION_MEMORY`, masked key display, dynamic discovery of 30 `generateContent` models via Rust `list_gemini_models`, automatic recommended Flash selection, live `generateContent` health connection, and `Clear Key` returning `NOT_CONFIGURED` / `NONE`).
- **Android Emulator Automation (`pixel_8_api_30`, Android 11 / API 30):** Verified ADB device connection, opening Android Settings, **ADB Screencap fallback**, live UIAutomator XML inspection, live `TargetResolver` element resolution, live tap, text input, swipe gestures, generic Deep Link / Android Intent dispatch, and synthetic Excel import & result export (`Koşum Özeti` summary workbook).
- **Automated Regression & Security Suites:** TypeScript typecheck (`npm run typecheck`), Vite 6 production bundle (`npm run build`), Element Resolver & Plan Linter (`npm run test:resolver`), JS/TS unit suites (`npm run test:unit` covering E2E serialization, `GenericAuthAdapter`, screen observation circuit breaker, Excel security/compatibility, UI/export, and privacy safeguards), Rust check & test suites (`cargo check --locked`, `cargo test --locked`), Gitleaks secret scan (`0` leaks), and `cargo audit` (`0` vulnerabilities).

### Known Failures & Unverified Hardware Scope
- **`scrcpy` H.264 Streaming on x86 Emulator (`FAIL` on tested AVD):** Pushing `scrcpy-server.jar` succeeded, but `app_process` (`com.genymobile.scrcpy.Server 2.7`) aborted (`Aborted`) on the tested `pixel_8_api_30` (x86 API 30) emulator due to emulator codec constraints. **ADB Screencap fallback succeeded** and remains the reliable fallback path on x86 AVDs.
- **Physical Android Hardware (`NOT VERIFIED` in Public Edition):** Live `scrcpy` H.264 streaming, OEM-specific screencap/keyboard behavior, and `GenericAuthAdapter` end-to-end login/logout against a real installed app have **not** yet been verified on physical Android devices (unit-tested via simulation only).
- **Clean-Machine Installer Installation (`NOT VERIFIED`):** Windows release artifacts (`npm run tauri build` producing MSI and NSIS installers) compile and package cleanly on the development workstation, but installing and launching the generated installers on a clean separate Windows machine has **not** yet been tested.

### Known Limitations
- **Desktop OS:** Primarily developed and tested on Windows 10/11; macOS and Linux Tauri packaging is not actively tested in CI.
- **Mobile Platform:** Android only; iOS automation is not implemented.
- **AI Output Reliability:** LLM-generated DSL plans and visual fallback predictions are probabilistic and should be reviewed in the plan preview before execution.
- **Opaque WebViews:** WebViews without Android accessibility nodes enabled rely on visual fallback or future Chrome DevTools Protocol integration (see `docs/WEBVIEW_DOM.md`).

---

## Roadmap

- [ ] Upgrade optional dev E2E framework (`e2e` / `@e2e-dev/mobile`) to latest major release after compatibility testing
- [ ] Chrome DevTools Protocol (CDP) WebView DOM inspection
- [ ] Standalone code export (Playwright / Appium scripts) from compiled DSL plans
- [ ] Multi-device parallel test execution
- [ ] Cross-platform CI packaging (macOS & Linux)

---

## License & Third-Party Acknowledgements

The original source code authored for **AI-Mobile-E2E (Public Edition)** is licensed under the **Apache License, Version 2.0** (Copyright 2026 Ethem Ağca). See [LICENSE](LICENSE) for the full license text.

This repository bundles an unmodified copy of `scrcpy-server.jar` from [Genymobile/scrcpy](https://github.com/Genymobile/scrcpy), licensed under the **Apache License, Version 2.0**.

See [NOTICE](NOTICE) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for complete copyright notices and third-party dependency license details.
