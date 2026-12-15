# ScrollGPT — Lag-Free ChatGPT Navigator

A lightweight **Manifest V3 Chrome Extension** for scrolling long ChatGPT conversations without lag, jumping directly between replies and prompts, and viewing live auto-refreshing preview tooltips with full dark mode support.

![ScrollGPT Demo](assets/demo/scrollgpt-demo.png)

---

## Demo Walkthrough

1. **Floating Timeline Rail (Right Edge)**
   - Color-coded vertical markers distinguish **ChatGPT replies** (emerald bars) from **Your prompts** (slate/indigo bars).
   - Click any marker to jump straight to that turn, or step with `⤒` (Top), `↑` (Previous), `↓` (Next), and `⤓` (Latest).
   - Click the `ALL` / `GPT` / `YOU` pill to filter markers and `↑` / `↓` navigation.

2. **Auto-Refreshing Tooltip Previews**
   - Hover any marker on the rail to preview the turn's role, number (`#16 of 48`), `CODE` badge, approximate word count, and snippet.
   - When ChatGPT is streaming, editing, or regenerating a reply, the hovered tooltip updates live in place without re-hovering.

3. **Searchable Reply Switcher Drawer (`Alt + G`)**
   - Filter across **All**, **Replies**, and **Prompts** tabs.
   - Search turns by keyword or jump directly by turn number (e.g., `#14`).

4. **Virtualization-Aware Full Thread Index**
   - Reads the full conversation tree and caches discovered turns per conversation so every prompt and reply remains listed and jumpable even when ChatGPT unmounts off-screen turns from the DOM.

5. **Dark Mode & Popup Controls**
   - Automatically syncs with ChatGPT's active theme (`Auto`), or force `Dark` / `Light` in the toolbar popup.

---

## Lag-Free Scroll Engine Modes

| Mode | Behavior | Best For |
| :--- | :--- | :--- |
| **Balanced** *(default)* | Applies `content-visibility: auto`, `contain: layout style`, and `ResizeObserver`-cached intrinsic heights (`--sgpt-intrinsic-h`) while keeping visible, hovered, focused, streaming, and tail turns rendered. | Everyday chats with zero scroll jump and full `Ctrl+F` support. |
| **Turbo** | Adds `contain: layout style paint` and disables animations, transitions, and box-shadows on distant off-screen turns. | Huge 100+ turn threads with heavy code blocks, tables, or math. |
| **Off** | Disables scroll virtualization CSS while keeping the navigator rail, drawer, and tooltips active. | Troubleshooting or comparing native ChatGPT scroll behavior. |

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt + ↑` / `Alt + ↓` | Jump to previous / next turn *(respects active filter)* |
| `Alt + Shift + ↑` / `Alt + Shift + ↓` | Jump to top / latest message |
| `Alt + G` | Toggle the Reply Switcher drawer |
| `Esc` | Close the Reply Switcher drawer |

---

## How It Works

```mermaid
flowchart LR
  A["page-bridge.js (MAIN world)"] -->|"Conversation tree & React state"| B["main.js (Orchestrator)"]
  C["dom-adapter.js"] -->|"Mounted turns & scroll containers"| B
  B --> D["scroll-optimizer.js"]
  B --> E["navigator-ui.js"]
  D -->|"content-visibility + height cache"| F["ChatGPT Viewport"]
  E -->|"Rail, Switcher Drawer & Live Tooltip"| F
```

---

## Installation (Chrome / Edge / Brave)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/Heisenberg-RMS/ScrollGPT.git
   ```
2. Open `chrome://extensions` in your browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the cloned `ScrollGPT` folder.
5. Open or reload [chatgpt.com](https://chatgpt.com) (or [chat.openai.com](https://chat.openai.com)) and click the **ScrollGPT** toolbar icon or use the right-edge navigator rail.
