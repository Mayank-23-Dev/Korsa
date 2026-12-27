# Korsa

> **Local-first, cross-platform AI study workspace for Windows and Android.**

Turn any folder of lecture PDFs, PowerPoint decks, Markdown notes, and past papers into an indexed Socratic tutor — complete with syllabus roadmaps, deep-linked PDF/diagram citations, LaTeX notes, and QR-paired offline mobile sync.

[![Latest Release](https://img.shields.io/github/v/release/Mayank-23-Dev/Korsa?style=flat-square)](https://github.com/Mayank-23-Dev/Korsa/releases/latest)
[![CI](https://github.com/Mayank-23-Dev/Korsa/actions/workflows/ci.yml/badge.svg)](https://github.com/Mayank-23-Dev/Korsa/actions/workflows/ci.yml)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20Android-3b82f6?style=flat-square)](#downloads)

---

## Downloads

| Platform / Asset | Link | Size |
|---|---|---|
| **Windows Installer (`.exe`)** | [Korsa.Setup.1.0.0.exe](https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.Setup.1.0.0.exe) | ~107 MB |
| **Android App (`.apk`)** | [Korsa.apk](https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.apk) | ~7.3 MB |
| **Windows Portable (`.rar`)** | [Korsa.1.0.0.rar](https://github.com/Mayank-23-Dev/Korsa/releases/latest/download/Korsa.1.0.0.rar) | ~224 MB |

> **SmartScreen note:** Because v1.0.0 is not yet code-signed, Windows may show *"Windows protected your PC"*. Click **More info → Run anyway** to install. On Android, allow *"Install unknown apps"* for your browser or file manager when opening `Korsa.apk`.

---

## What It Solves

Generic AI chat apps lose context across messy folders of PDFs, slides, and past exam papers — and force constant re-uploads. Korsa indexes your local study directory **on-device**, cites exact files, pages, and diagrams you can open side-by-side, tracks mastery unit-by-unit, and syncs courses to your phone over local Wi-Fi.

## Key Features

- **Local Directory Indexing:** Parses PDFs, DOCX, PPTX, Markdown, code, and images locally via Python (`PyMuPDF`).
- **Deep-Linked Split Reader:** Clickable `[file | page | diagram]` citations open right beside the chat.
- **4 Study & Tutor Modes:**
  - *Strict Socratic* — asks targeted questions before revealing answers
  - *Guided Standard* — structured, exam-ready explanations mapped to your syllabus
  - *PYQ Exam Grader* — grades answers against 2, 5, and 10-mark rubrics
  - *Viva Simulator* — oral-exam questioning across indexed syllabus units
- **Multi-Engine AI Router:** Use local `agy` CLI, Google Gemini (live model discovery), or any OpenAI-compatible provider (Groq, Ollama, OpenRouter). Desktop API keys are encrypted with Electron `safeStorage` (DPAPI).
- **Notes, Flashcards & Scratchpad:** Full Markdown + KaTeX rendering with custom-ordered `.md` export.
- **Desktop-to-Android QR Sync:** Local LAN companion server syncs files, progress, and settings offline to the Capacitor 9 Android app (IndexedDB vault + custom native `DirectoryPickerPlugin`).
- **Voice Input & Read-Aloud:** Whisper dictation, Windows OCR, and Orpheus / Edge TTS.

## Tech Stack

- **Desktop:** Electron 35 + Node.js (`electron-builder`)
- **Mobile:** Capacitor 9 (Android APK, IndexedDB offline vault)
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, PDF.js, KaTeX
- **Indexing & Voice:** Python (PyMuPDF, Whisper), Windows OCR
- **Testing:** Vitest

## Local Development

```bash
git clone https://github.com/Mayank-23-Dev/Korsa.git
cd Korsa
npm install

# Run dev server
npm run dev

# Type-check & build
npm run build

# Run unit tests
npm test

# Package Windows installer
npm run package:win
```

## Privacy

All course indexing runs locally. AI inference uses user-configured local CLI tools or user-supplied API keys (Gemini, Groq, Ollama, OpenRouter); course files are never uploaded to any Korsa-hosted server.

## License

MIT — see [LICENSE](LICENSE).
