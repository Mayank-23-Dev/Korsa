# Korsa — Release v1.0.0

> **Status:** `LIVE` (Initial Public Release `v1.0.0`)
> **Repository:** <https://github.com/Mayank-23-Dev/Korsa>

A local-first, cross-platform AI study workspace for Windows and Android that turns any course directory of PDFs, slides, notes, and past papers into an indexed Socratic tutor with deep-linked diagram citations, syllabus roadmaps, and offline mobile sync.

---

## Site Copy (Ready for Portfolio Page)

### Project Header
- **Project:** Korsa
- **Badge:** `LIVE`
- **Tagline:** A local-first AI study workspace for Windows and Android that turns any course folder into an indexed Socratic tutor — complete with syllabus roadmaps, deep-linked PDF & diagram citations, LaTeX notes, and QR-paired phone sync.

---

### Tech Stack
- **Desktop Shell:** Electron 35 (Node.js + DPAPI `safeStorage` key encryption)
- **Mobile App:** Capacitor 9 (Android APK with IndexedDB offline vault & native folder picker)
- **UI & Rendering:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + KaTeX + PDF.js
- **Indexing & Voice:** Python (PyMuPDF, Whisper dictation) + Windows OCR + Orpheus / Edge TTS
- **AI Backends:** Antigravity (`agy` CLI), Google Gemini API, OpenAI-compatible (Groq, Ollama, OpenRouter)
- **Platforms:** Windows x64 (`.exe`) & Android (`.apk`)

### Study & Tutor Modes
- **Strict Socratic:** Guides you step-by-step with targeted questions instead of spoiling answers
- **Guided Standard:** Structured, exam-ready explanations with automatic syllabus mapping
- **PYQ Exam Grader:** Evaluates answers against 2, 5, and 10-mark university rubrics
- **Viva Simulator:** Interactive oral-exam questioning across your indexed syllabus units

---

### What It Solves
Students usually study from messy local folders full of lecture PDFs, PowerPoint decks, handwritten/Markdown notes, and previous-year question papers — while generic AI chat apps lack folder-wide context, lose citations, and force you to re-upload files repeatedly. Korsa indexes your entire local study directory on-device, lets AI cite exact pages and figures you can open side-by-side, tracks mastery unit-by-unit, and syncs courses to your Android phone over local Wi-Fi via a quick QR scan.

### Core Features
- **Local Directory Indexing:** Scans PDF, DOCX, PPTX, Markdown, code, and images locally
- **Deep-Linked Split Reader:** Clickable `[file | page | diagram]` citations open right beside chat
- **Syllabus Mapper & Roadmap:** Builds hierarchical Unit → Topic trees and tracks mastery status
- **Notes, Flashcards & Scratchpad:** Full Markdown + KaTeX notes with custom-ordered `.md` export
- **Desktop-to-Android QR Sync:** Local LAN companion server syncs files, progress, and keys offline
- **Voice & Multi-Engine AI:** Dictation, Neural Read-Aloud, and BYOK (Gemini/Groq/Ollama) or `agy` CLI

---

### How to Download

#### Windows (`Korsa Setup 1.0.0.exe`)
- **Step 1:** Click the **"Download .exe"** button
- **Step 2:** A Windows SmartScreen warning may appear saying *"Windows protected your PC"*
- **Step 3:** Click **"More info"** on that screen
- **Step 4:** Click **"Run anyway"** to proceed with installation

> **Don't worry!** This warning appears because the app is new and doesn't yet have a paid code-signing certificate, but it is completely safe and open source.

#### Android (`Korsa.apk`)
- **Step 1:** Click the **"Download .apk"** button on your Android phone
- **Step 2:** Open the downloaded `Korsa.apk` file
- **Step 3:** If prompted, allow **"Install unknown apps"** for your browser or file manager
- **Step 4:** Tap **Install** and optionally scan the **Connect Phone** QR code in the Windows app to sync courses offline

---

### Attributions & Licensing
Korsa is built with open-source tooling including Electron, React, Vite, Capacitor, PDF.js, KaTeX, and PyMuPDF. AI inference runs via user-configured local CLI tools or user-supplied API keys (Google Gemini, Groq, OpenAI-compatible endpoints, or local Ollama); no user course files are uploaded to any Korsa-hosted server.

---

## Release v1.0.0 Highlights

- **Windows Desktop Installer:** Packaged NSIS one-click installer (`Korsa Setup 1.0.0.exe`, ~112.2 MB) with `latest.yml` and `.blockmap` update metadata.
- **Android Companion & Standalone App:** Native Capacitor 9 build (`Korsa.apk`, ~7.66 MB) featuring an offline IndexedDB mobile vault (`mobileVault.ts`) and custom `DirectoryPickerPlugin` for importing local study folders directly on Android.
- **Multi-Engine AI Router:** Switch seamlessly between local `agy` CLI, Google Gemini (with live model discovery), and OpenAI-compatible providers (Groq, Ollama, OpenRouter), with desktop credentials encrypted via Electron `safeStorage`.
- **Exam-Focused Study Suite:** Includes the Syllabus Mapper (`socraticMentorPrompt.ts`), Strict Socratic / Guided Standard / PYQ Grader (2, 5, 10 marks) / Viva modes, interactive PDF & diagram split reader, global search, flashcards, and scratchpad.
- **Notes Compilation & Export:** Markdown + LaTeX (`KaTeX`) Notes Drawer supporting custom-ordered multi-note selection and single-file `.md` export.
- **Verified Test Suite:** All `14` Vitest test files (`51` unit tests) pass against this build.

---

## Download Links

> **Note:** Replace or verify asset URLs below once `v1.0.0` is published on GitHub Releases (GitHub automatically converts spaces in uploaded asset filenames to `.`, so `Korsa Setup 1.0.0.exe` resolves as `Korsa.Setup.1.0.0.exe`).

| Platform / Asset | Direct Link | File Size |
| --- | --- | --- |
| **GitHub Latest Release (Page)** | <https://github.com/Mayank-23-Dev/Korsa/releases/latest> | — |
| **Release `v1.0.0` (Page)** | <https://github.com/Mayank-23-Dev/Korsa/releases/tag/v1.0.0> | — |
| **Windows Installer (`.exe`)** | <https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.Setup.1.0.0.exe> | ~112.2 MB (`112,205,653` bytes) |
| **Android APK (`.apk`)** | <https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.apk> | ~7.66 MB (`7,656,684` bytes) |
| **Windows Blockmap (Auto-Update)** | <https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.Setup.1.0.0.exe.blockmap> | ~118 KB (`118,198` bytes) |
| **Electron Updater Manifest** | <https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/latest.yml> | 339 bytes |

### Portfolio Button Mapping
- `Download .exe ->` → `https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.Setup.1.0.0.exe`
- `Download .apk ->` → `https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.apk`
- `GitHub Latest Release ->` → `https://github.com/Mayank-23-Dev/Korsa/releases/latest`
