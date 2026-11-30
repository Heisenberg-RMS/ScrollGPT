(() => {
  'use strict';

  const ScrollGPT = (window.ScrollGPT = window.ScrollGPT || {});

  const DEFAULT_SETTINGS = Object.freeze({
    scrollMode: 'balanced', // 'balanced' | 'turbo' | 'off'
    theme: 'auto',          // 'auto' | 'dark' | 'light'
    showRail: true,
    autoRefreshTooltip: true,
    tooltipRefreshMs: 400,
    defaultFilter: 'all',   // 'all' | 'assistant' | 'user'
    railCollapsed: false
  });

  /**
   * Debounces a function call until `waitMs` has elapsed since the last call.
   * Exposes a `.cancel()` method for cleanup.
   */
  function debounce(fn, waitMs) {
    let timerId = null;
    function debounced(...args) {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
      timerId = setTimeout(() => {
        timerId = null;
        fn.apply(this, args);
      }, waitMs);
    }
    debounced.cancel = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };
    return debounced;
  }

  /**
   * Throttles a function to run at most once every `waitMs`, guaranteeing a trailing
   * call with the latest arguments so continuous streams never starve updates.
   */
  function throttle(fn, waitMs) {
    let lastRun = 0;
    let timerId = null;
    let lastArgs = null;

    function throttled(...args) {
      lastArgs = args;
      const now = Date.now();
      const remaining = waitMs - (now - lastRun);

      if (remaining <= 0) {
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        lastRun = now;
        const argsToUse = lastArgs;
        lastArgs = null;
        fn.apply(this, argsToUse);
      } else if (timerId === null) {
        timerId = setTimeout(() => {
          timerId = null;
          lastRun = Date.now();
          const argsToUse = lastArgs;
          lastArgs = null;
          fn.apply(this, argsToUse);
        }, remaining);
      }
    }

    throttled.cancel = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      lastArgs = null;
    };

    return throttled;
  }

  /**
   * Throttles a function to run at most once per animation frame.
   */
  function rafThrottle(fn) {
    let rafId = null;
    let lastArgs = null;
    function throttled(...args) {
      lastArgs = args;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const argsToUse = lastArgs;
        lastArgs = null;
        fn.apply(this, argsToUse);
      });
    }
    throttled.cancel = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastArgs = null;
    };
    return throttled;
  }

  /**
   * Normalizes raw message text into a clean, readable preview snippet.
   */
  function extractPreviewText(rawText, maxLength = 220) {
    if (!rawText || typeof rawText !== 'string') {
      return '';
    }

    const cleaned = rawText
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, ' · ')
      .replace(/\n/g, ' ')
      .trim();

    if (!cleaned) {
      return '';
    }

    if (cleaned.length <= maxLength) {
      return cleaned;
    }

    const slice = cleaned.slice(0, maxLength);
    const lastSpace = slice.lastIndexOf(' ');
    const cutoff = lastSpace > Math.floor(maxLength * 0.6) ? lastSpace : maxLength;
    return slice.slice(0, cutoff).trimEnd() + '…';
  }

  /**
   * Counts approximate words in a message string.
   */
  function countWords(text) {
    if (!text || typeof text !== 'string') return 0;
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }

  /**
   * Fast FNV-1a 32-bit hash to cheaply detect preview/content changes.
   */
  function hashString(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }

  /**
   * Parses an `rgb(...)` or `rgba(...)` CSS color string and checks if it is dark.
   */
  function isDarkRgbColor(colorStr) {
    if (!colorStr || colorStr === 'transparent') return null;
    const match = colorStr.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/i);
    if (!match) return null;
    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    // Relative luminance approximation
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return luminance < 0.45;
  }

  /**
   * Detects whether ChatGPT is currently rendering in dark or light mode.
   */
  function detectChatGPTTheme() {
    const html = document.documentElement;
    if (html) {
      if (html.classList.contains('dark')) return 'dark';
      if (html.classList.contains('light')) return 'light';

      const dataTheme = html.getAttribute('data-theme');
      if (dataTheme === 'dark' || dataTheme === 'light') {
        return dataTheme;
      }

      const colorScheme = getComputedStyle(html).colorScheme;
      if (colorScheme === 'dark' || colorScheme === 'light') {
        return colorScheme;
      }
    }

    const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : '';
    const bodyDark = isDarkRgbColor(bodyBg);
    if (bodyDark !== null) {
      return bodyDark ? 'dark' : 'light';
    }

    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }

  /**
   * Resolves the effective UI theme given the user's preference.
   */
  function resolveTheme(themeSetting) {
    if (themeSetting === 'dark' || themeSetting === 'light') {
      return themeSetting;
    }
    return detectChatGPTTheme();
  }

  /**
   * Loads settings from chrome.storage.sync with fallback to chrome.storage.local.
   */
  async function loadSettings() {
    const storageArea = chrome?.storage?.sync || chrome?.storage?.local;
    if (!storageArea) {
      return { ...DEFAULT_SETTINGS };
    }
    try {
      const stored = await storageArea.get(DEFAULT_SETTINGS);
      return { ...DEFAULT_SETTINGS, ...stored };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  /**
   * Saves partial settings updates to chrome.storage.
   */
  async function saveSettings(partial) {
    const storageArea = chrome?.storage?.sync || chrome?.storage?.local;
    if (!storageArea) return;
    try {
      await storageArea.set(partial);
    } catch {
      // Ignore storage quota or context invalidated errors
    }
  }

  ScrollGPT.Utils = {
    DEFAULT_SETTINGS,
    debounce,
    throttle,
    rafThrottle,
    extractPreviewText,
    countWords,
    hashString,
    detectChatGPTTheme,
    resolveTheme,
    loadSettings,
    saveSettings
  };
})();
