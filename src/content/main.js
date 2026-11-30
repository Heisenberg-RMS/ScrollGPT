(() => {
  'use strict';

  const ScrollGPT = (window.ScrollGPT = window.ScrollGPT || {});

  if (window.__scrollGptInitialized) {
    return;
  }
  window.__scrollGptInitialized = true;

  const { Utils, DomAdapter, ScrollOptimizer, NavigatorUI } = ScrollGPT;

  let settings = { ...Utils.DEFAULT_SETTINGS };
  let currentTurns = [];
  let lastDomTurnCount = 0;
  let lastUrl = window.location.href;
  let wasStreaming = false;
  let themeMediaQuery = null;

  // Per-conversation caches so ChatGPT's DOM virtualization never makes turns vanish
  const apiTurnsByConv = new Map();
  const domTurnCacheByConv = new Map();
  const domMetadataByEl = new WeakMap();

  function getConversationKey(urlStr = window.location.href) {
    const m = String(urlStr).match(/\/c\/([a-zA-Z0-9-]+)/);
    return m ? m[1] : `path:${window.location.pathname}`;
  }

  function getDomCache(convKey) {
    let cache = domTurnCacheByConv.get(convKey);
    if (!cache) {
      cache = new Map();
      domTurnCacheByConv.set(convKey, cache);
    }
    return cache;
  }

  function computeApproxScrollTop(turnEl, container) {
    if (!turnEl || !turnEl.isConnected) return undefined;
    const isRoot =
      !container ||
      container === document.documentElement ||
      container === document.body ||
      container === document.scrollingElement;
    const curTop = isRoot ? window.scrollY : container.scrollTop;
    const containerTop = isRoot ? 0 : container.getBoundingClientRect().top;
    const rect = turnEl.getBoundingClientRect();
    return Math.max(0, Math.round(curTop + (rect.top - containerTop) - 24));
  }

  function resolveElementForTurn(targetTurn) {
    const turnEls = DomAdapter.getTurnElements();
    if (turnEls.length === 0) return null;

    if (targetTurn.msgId) {
      for (const el of turnEls) {
        if (
          el.matches(`[data-message-id="${targetTurn.msgId}"]`) ||
          el.querySelector(`[data-message-id="${targetTurn.msgId}"]`)
        ) {
          return el;
        }
      }
    }

    if (targetTurn.domTurnNumber !== null && targetTurn.domTurnNumber !== undefined) {
      for (const el of turnEls) {
        const testId = el.getAttribute('data-testid') || '';
        const m = testId.match(/conversation-turn-(\d+)/);
        if (m && Number(m[1]) === targetTurn.domTurnNumber) {
          return el;
        }
      }
    }

    // Fallback: match by first 60 chars of preview
    const needle = (targetTurn.preview || '').slice(0, 60);
    if (needle && needle !== '(Empty message)') {
      for (let i = 0; i < turnEls.length; i += 1) {
        const meta = DomAdapter.getTurnMetadata(turnEls[i], i, turnEls.length, false);
        if (meta.preview.slice(0, 60) === needle) {
          return turnEls[i];
        }
      }
    }
    return null;
  }

  const optimizer = new ScrollOptimizer({
    onActiveTurnChange: (idx) => {
      ui.setActiveTurnIndex(idx);
    }
  });

  const ui = new NavigatorUI({
    onJumpToTurn: (turn) => {
      if (!turn) return;
      ui.setActiveTurnIndex(turn.index);
      optimizer.scrollToVirtualizedTurn(turn, currentTurns, resolveElementForTurn);
    },
    onJumpBoundary: (edge) => {
      optimizer.scrollToBoundary(edge);
    },
    onSettingChange: (partial) => {
      settings = { ...settings, ...partial };
      Utils.saveSettings(partial);
    }
  });

  function applyTheme() {
    const effective = Utils.resolveTheme(settings.theme);
    ui.setTheme(effective);
  }

  function applySettings(nextSettings) {
    settings = { ...Utils.DEFAULT_SETTINGS, ...nextSettings };
    optimizer.setMode(settings.scrollMode);
    ui.setVisible(settings.showRail);
    ui.setCollapsed(settings.railCollapsed);
    ui.setFilterMode(settings.defaultFilter);
    ui.setAutoRefreshTooltip(settings.autoRefreshTooltip, settings.tooltipRefreshMs);
    applyTheme();
  }

  function requestBridgeScan() {
    window.postMessage({ source: 'scrollgpt-content', type: 'SCAN_REACT_STATE' }, '*');
  }

  /**
   * Scans DOM turns + merges with full API/React & cached turns so virtualized turns stay visible.
   */
  function refreshConversation() {
    const urlChanged = window.location.href !== lastUrl;
    if (urlChanged) {
      lastUrl = window.location.href;
      currentTurns = [];
      ui.setActiveTurnIndex(-1);
      setTimeout(requestBridgeScan, 250);
      setTimeout(requestBridgeScan, 800);
    }

    const convKey = getConversationKey();
    const domCache = getDomCache(convKey);
    const turnEls = DomAdapter.getTurnElements();
    const scrollContainer = DomAdapter.findScrollContainer(turnEls);
    optimizer.setScrollContainer(scrollContainer);

    const streamingActive = DomAdapter.isAppStreaming();
    wasStreaming = streamingActive;
    const totalDom = turnEls.length;
    lastDomTurnCount = totalDom;

    // 1. Extract/refresh currently mounted DOM turns and store in domCache
    const liveList = [];
    const liveByMsgId = new Map();
    const liveByTurnNum = new Map();
    const liveById = new Map();

    for (let i = 0; i < totalDom; i += 1) {
      const el = turnEls[i];
      const prevMeta = domMetadataByEl.get(el);
      const isLast = i === totalDom - 1;
      let meta;

      if (
        prevMeta &&
        !isLast &&
        !prevMeta.isStreaming &&
        prevMeta.preview !== '(Empty message)' &&
        prevMeta.role !== 'other' &&
        !el.dataset.sgptDirty
      ) {
        meta = prevMeta;
      } else {
        delete el.dataset.sgptDirty;
        meta = DomAdapter.getTurnMetadata(el, i, totalDom, streamingActive);
        domMetadataByEl.set(el, meta);
      }

      const approxScrollTop = computeApproxScrollTop(el, scrollContainer);
      const enriched = {
        ...meta,
        approxScrollTop
      };

      // Cache using stable key (prefer msgId or domTurnNumber over positional index)
      const cacheKey = enriched.msgId
        ? `msg-${enriched.msgId}`
        : enriched.domTurnNumber !== null
          ? `turn-${enriched.domTurnNumber}`
          : enriched.id;

      domCache.set(cacheKey, enriched);
      liveList.push(enriched);
      if (enriched.msgId) liveByMsgId.set(enriched.msgId, enriched);
      if (enriched.domTurnNumber !== null) liveByTurnNum.set(enriched.domTurnNumber, enriched);
      liveById.set(cacheKey, enriched);
    }

    const apiTurns = apiTurnsByConv.get(convKey);
    let mergedTurns = [];

    if (apiTurns && apiTurns.length > 0) {
      const usedLive = new Set();

      mergedTurns = apiTurns.map((apiTurn, idx) => {
        const live =
          (apiTurn.msgId && liveByMsgId.get(apiTurn.msgId)) ||
          liveById.get(apiTurn.id) ||
          liveByTurnNum.get(idx + 1) ||
          null;

        const cached = domCache.get(apiTurn.id) || (apiTurn.msgId ? domCache.get(`msg-${apiTurn.msgId}`) : null);

        if (live) {
          usedLive.add(live);
          return {
            ...apiTurn,
            index: idx,
            number: idx + 1,
            element: live.element,
            preview: live.preview !== '(Empty message)' ? live.preview : apiTurn.preview,
            hasCode: live.hasCode || apiTurn.hasCode,
            isStreaming: live.isStreaming,
            approxWords: Math.max(apiTurn.approxWords || 0, live.approxWords || 0),
            approxScrollTop: live.approxScrollTop,
            domTurnNumber: live.domTurnNumber,
            hash: live.hash || Utils.hashString(`${apiTurn.role}|${apiTurn.preview}|0`)
          };
        }

        return {
          ...apiTurn,
          index: idx,
          number: idx + 1,
          element: null,
          approxScrollTop: cached?.approxScrollTop,
          domTurnNumber: cached?.domTurnNumber ?? idx + 1,
          hash: Utils.hashString(`${apiTurn.role}|${apiTurn.preview}|0`)
        };
      });

      // Append any newly sent/streaming turns that aren't in apiTurns yet
      for (const live of liveList) {
        if (usedLive.has(live)) continue;
        const alreadyInApi =
          (live.msgId && mergedTurns.some((t) => t.msgId === live.msgId)) ||
          mergedTurns.some((t) => t.id === live.id);
        if (!alreadyInApi) {
          const idx = mergedTurns.length;
          mergedTurns.push({
            ...live,
            index: idx,
            number: idx + 1
          });
        }
      }
    } else if (domCache.size > 0) {
      // No API data yet: merge all cached + live DOM turns so virtualized turns are never lost
      const cachedArr = Array.from(domCache.values()).map((entry) => {
        const isConnected = Boolean(entry.element && entry.element.isConnected);
        return {
          ...entry,
          element: isConnected ? entry.element : null,
          isStreaming: isConnected ? entry.isStreaming : false
        };
      });

      cachedArr.sort((a, b) => {
        if (a.domTurnNumber !== null && b.domTurnNumber !== null) {
          return a.domTurnNumber - b.domTurnNumber;
        }
        return a.index - b.index;
      });

      mergedTurns = cachedArr.map((t, idx) => ({
        ...t,
        index: idx,
        number: idx + 1,
        hash: t.hash || Utils.hashString(`${t.role}|${t.preview}|${t.isStreaming ? 1 : 0}`)
      }));
    }

    if (mergedTurns.length === 0 && currentTurns.length === 0) {
      return;
    }

    currentTurns = mergedTurns;
    optimizer.syncTurns(currentTurns);
    ui.setTurns(currentTurns);
  }

  const scheduleRefresh = Utils.throttle(refreshConversation, 180);

  function markMutatedTurn(target) {
    if (!target || !(target instanceof Node)) return;
    const el = target instanceof Element ? target : target.parentElement;
    if (!el) return;
    if (el.closest('#sgpt-root')) return;

    const turnEl = el.closest(
      'article[data-testid^="conversation-turn-"], [data-testid^="conversation-turn-"], article[data-turn], [data-turn-id], main article, [data-message-id], [data-message-author-role]'
    );
    if (turnEl) {
      turnEl.dataset.sgptDirty = '1';
      const outer = turnEl.closest('article, [data-testid^="conversation-turn-"], [data-turn-id]');
      if (outer) outer.dataset.sgptDirty = '1';
    }
  }

  function setupObservers() {
    // Receive full conversation trees from MAIN-world page-bridge.js
    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data) return;
      if (event.data.source === 'scrollgpt-bridge' && event.data.type === 'CONVERSATION_DATA') {
        const convKey = event.data.conversationId || getConversationKey();
        const incoming = Array.isArray(event.data.turns) ? event.data.turns : [];
        if (incoming.length > 0) {
          apiTurnsByConv.set(convKey, incoming);
          refreshConversation();
        }
      }
    });

    const domObserver = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        if (m.target instanceof Element && m.target.closest('#sgpt-root')) {
          continue;
        }
        relevant = true;
        markMutatedTurn(m.target);
      }
      if (relevant) {
        scheduleRefresh();
      }
    });

    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });

    const themeObserver = new MutationObserver(() => {
      if (settings.theme === 'auto') {
        applyTheme();
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style']
    });

    if (window.matchMedia) {
      themeMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      themeMediaQuery.addEventListener('change', () => {
        if (settings.theme === 'auto') {
          applyTheme();
        }
      });
    }

    window.addEventListener('popstate', () => {
      scheduleRefresh();
    });

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
          const target = e.target;
          if (target instanceof Element && target.closest('form, #prompt-textarea, [contenteditable="true"]')) {
            setTimeout(refreshConversation, 120);
            setTimeout(refreshConversation, 450);
          }
        }
      },
      true
    );

    document.addEventListener(
      'click',
      (e) => {
        const target = e.target;
        if (
          target instanceof Element &&
          target.closest('[data-testid="send-button"], button[type="submit"]')
        ) {
          setTimeout(refreshConversation, 120);
          setTimeout(refreshConversation, 450);
        }
      },
      true
    );

    // Periodic check for SPA route switches, streaming updates, or bridge catch-up
    setInterval(() => {
      const convKey = getConversationKey();
      if (window.location.href !== lastUrl) {
        refreshConversation();
        return;
      }
      if (!apiTurnsByConv.has(convKey) && DomAdapter.getTurnElements().length > 0) {
        requestBridgeScan();
      }
      const domTurnCount = DomAdapter.getTurnElements().length;
      const streamingNow = DomAdapter.isAppStreaming();
      if (domTurnCount !== lastDomTurnCount || streamingNow || wasStreaming) {
        wasStreaming = streamingNow;
        refreshConversation();
      }
    }, 550);
  }

  function setupStorageAndMessaging() {
    if (chrome?.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes) => {
        const updated = {};
        for (const [key, change] of Object.entries(changes)) {
          updated[key] = change.newValue;
        }
        applySettings({ ...settings, ...updated });
      });
    }

    if (chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || !message.type) return false;

        if (message.type === 'GET_STATUS') {
          const assistantTurns = currentTurns.filter((t) => t.role === 'assistant').length;
          const userTurns = currentTurns.filter((t) => t.role === 'user').length;
          sendResponse({
            ok: true,
            totalTurns: currentTurns.length,
            assistantTurns,
            userTurns,
            activeTurnIndex: ui.activeTurnIndex,
            scrollMode: settings.scrollMode,
            resolvedTheme: Utils.resolveTheme(settings.theme)
          });
          return true;
        }

        if (message.type === 'TOGGLE_DRAWER') {
          ui.toggleDrawer();
          sendResponse({ ok: true, drawerOpen: ui.drawerOpen });
          return true;
        }

        if (message.type === 'JUMP_BOUNDARY') {
          optimizer.scrollToBoundary(message.edge === 'top' ? 'top' : 'bottom');
          sendResponse({ ok: true });
          return true;
        }

        if (message.type === 'REFRESH_INDEX') {
          requestBridgeScan();
          refreshConversation();
          sendResponse({ ok: true, totalTurns: currentTurns.length });
          return true;
        }

        return false;
      });
    }
  }

  async function init() {
    const loaded = await Utils.loadSettings();
    applySettings(loaded);
    setupObservers();
    setupStorageAndMessaging();
    requestBridgeScan();
    refreshConversation();
  }

  init();
})();
