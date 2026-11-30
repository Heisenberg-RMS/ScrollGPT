# ScrollGPT — Lag-Free ChatGPT Navigator

A lightweight Chrome Extension (Manifest V3) for navigating long ChatGPT conversations smoothly without scrolling lag, switching between replies effortlessly, and viewing live auto-refreshing tooltip previews with full dark mode support.

## Features

- **Lag-Free Scrolling (`Balanced` & `Turbo` modes)**: Uses Chromium `content-visibility: auto`, dynamic height caching via `ResizeObserver`, and offscreen paint/animation suppression so huge threads stay responsive while preserving native `Ctrl+F` search and accurate scrollbars.
- **Quick Reply Switcher**:
  - Floating vertical timeline rail on the right edge with color-coded markers for **ChatGPT replies** and **Your prompts**.
  - Filter markers & Prev/Next jumps by **All**, **GPT Replies**, or **Your Prompts**.
  - Expandable **Reply Switcher drawer** (`Alt+G`) with live keyword and `#number` search.
- **Auto-Refreshing Tooltip Previews**: Hovering over any turn marker shows a clean preview tooltip (role, turn number, code badge, word count, and snippet) that updates automatically in real time as ChatGPT streams, edits, or regenerates replies.
- **Dark Mode Support**: Automatically syncs with ChatGPT's active theme (or system preference), with manual `Auto` / `Dark` / `Light` overrides in the extension popup.

## Keyboard Shortcuts

- `Alt + ↑` / `Alt + ↓`: Jump to previous / next turn (respects current filter)
- `Alt + Shift + ↑` / `Alt + Shift + ↓`: Jump to top / latest message
- `Alt + G`: Toggle the Reply Switcher drawer
- `Esc`: Close the Reply Switcher drawer

## Installation (Chrome / Edge / Brave)

1. Open `chrome://extensions` in your browser.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this `scrollgpt` folder.
4. Open or reload [chatgpt.com](https://chatgpt.com) and start scrolling or click the ScrollGPT toolbar icon.
