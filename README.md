# ScrollGPT — Lag-Free ChatGPT Navigator

A zero-dependency, **Manifest V3 Chrome Extension** built for navigating massive ChatGPT conversations smoothly without scrolling lag, switching instantly between prompts and replies, previewing messages with live auto-refreshing tooltips, and matching ChatGPT's dark/light theme automatically.

![ScrollGPT Demo](assets/demo/scrollgpt-demo.png)

---

## Why ScrollGPT?

Long ChatGPT conversations (code-heavy threads, tables, math, and multi-turn research sessions) suffer from two common pain points:

1. **Scroll & Layout Lag**: Rendering dozens or hundreds of large markdown/code blocks in one viewport bogs down Chromium layout, paint, and compositing.
2. **Disappearing Virtualized Turns**: Modern `chatgpt.com` unmounts off-screen turns from the DOM as you scroll, making native scrollbar navigation and turn counting unreliable.

**ScrollGPT solves both**:
- It applies Chromium `content-visibility: auto` with `ResizeObserver`-measured intrinsic heights (`--sgpt-intrinsic-h`) and off-screen paint/animation suppression (`Turbo` mode) while keeping `Ctrl+F` search intact.
- It maintains a complete, virtualization-aware conversation index via a passive `MAIN`-world bridge and per-conversation DOM cache so **every prompt and reply stays visible and jumpable**—even when unmounted from ChatGPT's DOM.

---

## Detailed Features

### 1. Floating Timeline Rail (Right Edge)
- **Color-Coded Markers**: Visually separates **ChatGPT replies** (emerald bars) from **Your prompts** (slate/indigo bars), with a pulsing animation on actively streaming responses.
- **Active Turn Sync**: Highlights the currently viewed turn and tracks your reading position via `IntersectionObserver` and passive `requestAnimationFrame`-throttled scroll capture—without scroll-handler lag.
- **Quick Controls**:
  - `⇄` / `◧` — Collapse or expand the floating rail to a compact counter pill.
  - `☰` — Open or close the **Reply Switcher** drawer (`Alt + G`).
  - `ALL` / `GPT` / `YOU` — Cycle marker & `↑` / `↓` jump filtering across all turns, ChatGPT replies only, or your prompts only.
  - `⤒` / `⤓` — Jump directly to the very top or bottom of the conversation (with multi-step settlement for expanding virtualized content).
  - `↑` / `↓` — Step to the previous or next turn under the active filter.

### 2. Live Auto-Refreshing Preview Tooltips
- Hovering any marker on the rail displays a viewport-clamped floating tooltip containing:
  - **Role badge** (`ChatGPT` or `You`) and **Turn index** (e.g., `#16 of 48`)
  - **`CODE` badge** when the turn contains `<pre>` code blocks
  - **Word count** (or `Live…` while streaming)
  - **Cleaned text snippet** (up to 220 characters, stripped of UI button/toolbar noise)
- **Auto-Refresh Engine**: While a tooltip is open, it automatically refreshes in place (both on DOM mutations and via a 400 ms live check on the hovered turn) whenever ChatGPT streams tokens, edits a prompt, or regenerates a reply—pulsing the live indicator dot when new text arrives.

### 3. Searchable Reply Switcher Drawer (`Alt + G`)
- Expandable side panel anchored next to the rail displaying turn counts (`N turns · M replies`).
- **Instant Search**: Filter turns in real time by keyword or jump straight to a turn number (e.g., `#14` or `14`).
- **Role Tabs**: Switch cleanly between **All**, **Replies**, and **Prompts** with live counts.
- **One-Click Jump & Highlight**: Clicking any card scrolls directly to that turn and flashes a subtle highlight ring around the message.

### 4. Virtualization-Aware Thread Index & Homing Jumps
- `page-bridge.js` (`MAIN` world, `document_start`) passively observes ChatGPT's conversation payload (`mapping` + `current_node`) and scans React fiber state for already-open chats.
- `main.js` merges API/React turn data with a per-conversation DOM cache (`domTurnCacheByConv`), storing each mounted turn's last measured `approxScrollTop`.
- Clicking or stepping to a turn that ChatGPT unmounted (`scrollToVirtualizedTurn`) jumps to its cached or interpolated offset and homes in over short steps until ChatGPT mounts the target element.

### 5. Adaptive Dark Mode & Toolbar Popup
- **Theme Detection**: Automatically detects ChatGPT's theme (`html.dark`, `data-theme`, `color-scheme`, computed background luminance, or OS `prefers-color-scheme`) and updates both the on-page UI and popup live.
- **Manual Overrides**: Choose **Auto**, **Dark**, or **Light** in the extension popup; all preferences sync via `chrome.storage`.

---

## Lag-Free Scroll Engine Modes

| Mode | Technical Behavior | Recommended For |
| :--- | :--- | :--- |
| **Balanced** *(default)* | Applies `content-visibility: auto`, `contain: layout style`, and `ResizeObserver`-cached `--sgpt-intrinsic-h` heights. Keeps visible, hovered, focused, streaming, and the last 2 tail turns at `content-visibility: visible`. | Everyday conversations with zero scroll-thumb jump and full `Ctrl+F` support. |
| **Turbo** | Adds `contain: layout style paint` and disables CSS animations, transitions, and box-shadows inside distant off-screen turns (`.sgpt-turn-far`). | Very long 100+ turn chats packed with code blocks, tables, and KaTeX math. |
| **Off** | Removes scroll-virtualization CSS classes while keeping the floating rail, Reply Switcher, and tooltips active. | Comparing native ChatGPT performance or debugging layout edge cases. |

---

## Toolbar Popup Controls

Clicking the **ScrollGPT** icon in Chrome's toolbar opens a compact dashboard showing:
- **Live Status Badge**: `Active` (with automatic on-demand injection if the tab was open before installing) or `Open ChatGPT`.
- **Conversation Metrics**: **Total Turns**, **GPT Replies**, and **Current** turn index (`#N`).
- **Settings**:
  - **Lag-Free Scroll Engine** (`Balanced` / `Turbo (Huge Chats)` / `Off`)
  - **Appearance** (`Auto` / `Dark` / `Light`)
  - **Reply Filter** (`All Turns` / `GPT Replies Only` / `Your Prompts Only`)
  - **Show Floating Navigator Rail** (On / Off)
  - **Auto-Refresh Tooltip Preview** (On / Off)
- **Quick Actions**: `Open Reply Switcher`, `Jump to Top`, and `Jump to Latest`.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt + ↑` / `Alt + ↓` | Jump to previous / next turn *(respects active filter)* |
| `Alt + Shift + ↑` / `Alt + Shift + ↓` | Jump to top / latest message |
| `Alt + G` | Toggle the Reply Switcher drawer |
| `Esc` | Close the Reply Switcher drawer |

---

## Architecture & Project Structure

```mermaid
flowchart LR
  A["page-bridge.js (MAIN world)"] -->|"Conversation tree & React state"| B["main.js (Orchestrator)"]
  C["dom-adapter.js"] -->|"Mounted turns & scroll containers"| B
  B --> D["scroll-optimizer.js"]
  B --> E["navigator-ui.js"]
  D -->|"content-visibility + height cache"| F["ChatGPT Viewport"]
  E -->|"Rail, Switcher Drawer & Live Tooltip"| F
```

```text
ScrollGPT/
├── manifest.json                 # Manifest V3 config, permissions, and content script injection
├── assets/
│   ├── demo/scrollgpt-demo.png   # README showcase preview
│   └── icons/                    # Extension icons (16px, 48px, 128px)
└── src/
    ├── background.js             # Auto-injects into already-open ChatGPT tabs on install/reload
    ├── content/
    │   ├── page-bridge.js        # MAIN-world passive conversation fetch & React state reader
    │   ├── utils.js              # Settings persistence, theme detection, throttle/debounce, text helpers
    │   ├── dom-adapter.js        # Multi-tier turn/role extraction and scrollable container probing
    │   ├── scroll-optimizer.js   # content-visibility virtualization, height cache, & homing jumps
    │   ├── navigator-ui.js       # Floating rail, searchable switcher drawer, & live tooltip
    │   ├── main.js               # Orchestrator merging API, cached, and live DOM turns
    │   └── styles.css            # Scoped dark/light theme variables and virtualization CSS
    └── popup/
        ├── popup.html            # Toolbar popup markup
        ├── popup.css             # Adaptive dark/light popup styling
        └── popup.js              # Popup state sync, storage updates, and tab messaging
```

---

## Permissions & Privacy

- **Zero external servers or tracking**: Everything runs 100% locally in your browser.
- **`storage`**: Saves your scroll mode, theme, filter, and UI toggles locally/synced via `chrome.storage`.
- **`scripting`** + **`host_permissions` (`https://chatgpt.com/*`, `https://chat.openai.com/*`)**: Injects the navigator into ChatGPT tabs (including tabs already open when you install or reload the extension).
- **Safe DOM rendering**: All message previews are rendered via `textContent` rather than `innerHTML`.

---

## Installation (Chrome / Edge / Brave)

1. Clone this repository or download it as a ZIP:
   ```bash
   git clone https://github.com/Heisenberg-RMS/ScrollGPT.git
   ```
2. Open `chrome://extensions` in your browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `ScrollGPT` folder.
5. Open or reload [chatgpt.com](https://chatgpt.com) (or [chat.openai.com](https://chat.openai.com)).

### Updating After Pulls
After pulling new changes, click **Reload (`↻`)** on the **ScrollGPT** card in `chrome://extensions` and refresh your active ChatGPT tab (`Ctrl+R`) once so the `document_start` bridge reloads cleanly.
