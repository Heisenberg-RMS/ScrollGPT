(() => {
  'use strict';

  const CHATGPT_URL_PATTERNS = ['https://chatgpt.com/*', 'https://chat.openai.com/*'];
  const CONTENT_CSS = ['src/content/styles.css'];
  const CONTENT_JS = [
    'src/content/utils.js',
    'src/content/dom-adapter.js',
    'src/content/scroll-optimizer.js',
    'src/content/navigator-ui.js',
    'src/content/main.js'
  ];

  async function injectIntoTab(tabId) {
    try {
      await chrome.scripting.insertCSS({
        target: { tabId },
        files: CONTENT_CSS
      });
    } catch {
      // Ignore if tab cannot be styled or CSS already injected
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['src/content/page-bridge.js']
      });
    } catch {
      // Ignore MAIN world injection failures
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: CONTENT_JS
      });
      return true;
    } catch {
      return false;
    }
  }

  async function injectIntoExistingChatGptTabs() {
    try {
      const tabs = await chrome.tabs.query({ url: CHATGPT_URL_PATTERNS });
      for (const tab of tabs) {
        if (typeof tab.id === 'number') {
          await injectIntoTab(tab.id);
        }
      }
    } catch {
      // Ignore query errors
    }
  }

  chrome.runtime.onInstalled.addListener(() => {
    injectIntoExistingChatGptTabs();
  });

  chrome.runtime.onStartup.addListener(() => {
    injectIntoExistingChatGptTabs();
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'INJECT_TAB' && typeof message.tabId === 'number') {
      injectIntoTab(message.tabId).then((ok) => sendResponse({ ok }));
      return true;
    }
    return false;
  });
})();
