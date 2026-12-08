# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `v0.1.0` (`main`) | Yes |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues, pull requests, or public discussions.

Instead, report vulnerabilities privately through **GitHub Private Vulnerability Reporting**:

1. Navigate to the repository's **Security** tab on GitHub.
2. Select **Advisories** → **Report a vulnerability**.
3. Include a clear description of the issue, reproduction steps, affected files or components, and potential impact.

If Private Vulnerability Reporting is not yet enabled on a private fork or pre-release repository, contact the repository owner (`@ethemagcaa`) directly via GitHub before disclosing details publicly.

## Security Architecture & Scope Boundaries

- **API Key Isolation:** Gemini API keys are held exclusively in volatile Rust backend memory (`SESSION_MEMORY`) or a local gitignored `.env` file. Keys are never embedded into Vite frontend bundles, never stored in browser `localStorage`, and redacted from backend error strings.
- **External AI Disclosure:** When optional AI features are explicitly triggered, the Rust backend calls Google's external Gemini REST API (`generativelanguage.googleapis.com`). Do not load workbooks containing real production credentials, personal data, or regulated data when using external AI endpoints.
- **Excel Resource Limits:** Both Rust (`calamine`) and frontend/CLI OOXML processing (`safeXlsxCodec.mjs` backed by `fflate`) enforce file-size, decompressed ZIP-size, sheet/row/column/cell limits, XXE/DOCTYPE rejection, and prototype-pollution guards.
- **Known Dev-Only Advisories:** Optional development CLI E2E dependencies (`e2e` / `@e2e-dev/mobile`) currently pull a nested `zod <4.6.6` advisory (`GHSA-mrhx-c7xc-m3w5`) that is not bundled into the production desktop application.
