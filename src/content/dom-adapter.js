(() => {
  'use strict';

  const ScrollGPT = (window.ScrollGPT = window.ScrollGPT || {});

  const TURN_SELECTORS = [
    'article[data-testid^="conversation-turn-"]',
    '[data-testid^="conversation-turn-"]',
    'main article[data-turn]',
    'main [data-turn-id]',
    'main article'
  ];

  const MESSAGE_CONTENT_SELECTORS = [
    '[data-message-id] .markdown',
    '[data-message-id] .whitespace-pre-wrap',
    '.markdown',
    '.whitespace-pre-wrap',
    '[data-message-id]'
  ];

  const NOISE_SELECTOR = [
    '.sr-only',
    'button',
    '[role="toolbar"]',
    'nav',
    'style',
    'script',
    'svg',
    '[data-testid*="copy"]',
    '[data-testid*="edit"]',
    '[data-testid*="action"]'
  ].join(',');

  function isValidTurnNode(el) {
    if (!el || !(el instanceof Element)) return false;
    if (el.closest('#sgpt-root, form, nav, aside, header')) return false;
    return true;
  }

  function dedupeOutermost(nodes) {
    const valid = nodes.filter(isValidTurnNode);
    const set = new Set(valid);
    return valid.filter((el) => {
      let parent = el.parentElement;
      while (parent) {
        if (set.has(parent)) return false;
        parent = parent.parentElement;
      }
      return true;
    });
  }

  /**
   * Returns an ordered array of conversation turn elements currently in the DOM.
   */
  function getTurnElements() {
    const combinedSelector = TURN_SELECTORS.join(', ');
    const primaryNodes = dedupeOutermost(Array.from(document.querySelectorAll(combinedSelector)));
    if (primaryNodes.length > 0) {
      // Also merge any message-role/id nodes that are outside the primary nodes (e.g., newly streamed turns)
      const extraMsgNodes = Array.from(
        document.querySelectorAll('[data-message-author-role], [data-message-id]')
      ).filter(isValidTurnNode);
      if (extraMsgNodes.length > 0) {
        const merged = [...primaryNodes];
        for (const msg of extraMsgNodes) {
          const alreadyCovered = primaryNodes.some((p) => p === msg || p.contains(msg));
          if (!alreadyCovered) {
            const container =
              msg.closest('article, [data-testid^="conversation-turn-"], [data-turn-id]') || msg;
            if (isValidTurnNode(container) && !merged.includes(container)) {
              merged.push(container);
            }
          }
        }
        if (merged.length > primaryNodes.length) {
          merged.sort((a, b) =>
            a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
          );
          return dedupeOutermost(merged);
        }
      }
      return primaryNodes;
    }

    // Fallback 1: locate elements with data-message-author-role or data-message-id
    const msgNodes = Array.from(
      document.querySelectorAll('[data-message-author-role], [data-message-id]')
    ).filter(isValidTurnNode);

    if (msgNodes.length > 0) {
      const seen = new Set();
      const turns = [];
      for (const node of msgNodes) {
        const container =
          node.closest('article, [data-testid^="conversation-turn-"], [data-turn-id]') || node;
        if (!seen.has(container) && isValidTurnNode(container)) {
          seen.add(container);
          turns.push(container);
        }
      }
      if (turns.length > 0) return turns;
    }

    // Fallback 2: locate rendered markdown/prompt blocks inside <main> and group by thread row
    const main = document.querySelector('main');
    if (main) {
      const contentBlocks = Array.from(
        main.querySelectorAll('.markdown, .whitespace-pre-wrap')
      ).filter(isValidTurnNode);

      if (contentBlocks.length > 0) {
        const seen = new Set();
        const turns = [];
        for (const block of contentBlocks) {
          // Walk up to direct child of the thread flex-col list (or reasonable turn container)
          let curr = block;
          while (curr.parentElement && curr.parentElement !== main) {
            const parent = curr.parentElement;
            const style = getComputedStyle(parent);
            if (
              style.display === 'flex' &&
              style.flexDirection === 'column' &&
              parent.children.length >= 2 &&
              parent.querySelectorAll('.markdown, .whitespace-pre-wrap').length >= 2
            ) {
              break;
            }
            curr = parent;
          }
          if (!seen.has(curr) && isValidTurnNode(curr)) {
            seen.add(curr);
            turns.push(curr);
          }
        }
        if (turns.length > 0) return turns;
      }
    }

    return [];
  }

  /**
   * Returns the root container holding the conversation thread.
   */
  function getThreadRoot() {
    const turns = getTurnElements();
    if (turns.length > 0 && turns[0].parentElement) {
      return turns[0].parentElement;
    }
    return document.querySelector('main') || document.body;
  }

  /**
   * Tests whether an element is genuinely scrollable vertically.
   */
  function isScrollableElement(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = getComputedStyle(el);
    const overflowY = style.overflowY;
    const isScrollingEl = el === document.scrollingElement;

    if (overflowY === 'hidden' || overflowY === 'clip') {
      return false;
    }
    if (!isScrollingEl && overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'overlay') {
      return false;
    }
    if (isScrollingEl && overflowY === 'visible') {
      // On root scrollingElement, also require body not to lock overflow-y: hidden
      const bodyOv = document.body ? getComputedStyle(document.body).overflowY : '';
      if (bodyOv === 'hidden' || bodyOv === 'clip') {
        return el.scrollHeight > el.clientHeight + 8 && canProbeScroll(el);
      }
    }

    const minClientHeight = Math.min(140, window.innerHeight * 0.25);
    if (!isScrollingEl && el.clientHeight < minClientHeight) {
      return false;
    }

    return el.scrollHeight > el.clientHeight + 8;
  }

  function canProbeScroll(el) {
    try {
      const prevTop = el.scrollTop;
      const prevScrollBehavior = el.style.scrollBehavior;
      el.style.scrollBehavior = 'auto';
      const probeTop = prevTop > 4 ? prevTop - 4 : 4;
      el.scrollTop = probeTop;
      const moved = Math.abs(el.scrollTop - prevTop) > 0.2;
      el.scrollTop = prevTop;
      el.style.scrollBehavior = prevScrollBehavior;
      return moved;
    } catch {
      return false;
    }
  }

  /**
   * Returns all vertically scrollable containers for the chat viewport, ranked best-first.
   */
  function findScrollContainers(knownTurns) {
    const turns = knownTurns && knownTurns.length ? knownTurns : getTurnElements();
    const main = document.querySelector('main');
    const anchor = turns[0] || main || document.body;

    const candidates = [];
    const seen = new Set();
    const addCandidate = (node) => {
      if (!node || seen.has(node)) return;
      if (node instanceof Element && node.closest('#sgpt-root, nav, aside')) return;
      seen.add(node);
      if (isScrollableElement(node)) {
        candidates.push(node);
      }
    };

    let el = anchor;
    while (el) {
      addCandidate(el);
      el = el.parentElement;
    }

    if (main) {
      addCandidate(main);
      for (const div of main.querySelectorAll('div, section')) {
        addCandidate(div);
      }
    }

    // Broad fallback for outer flex/layout shells in body
    if (document.body) {
      for (const node of document.body.children) {
        if (node.id === 'sgpt-root') continue;
        addCandidate(node);
        for (const inner of node.querySelectorAll(':scope > div, :scope > main, :scope > section')) {
          addCandidate(inner);
        }
      }
    }

    addCandidate(document.scrollingElement);

    // Prefer containers that wrap turns[0], pass the live scrollTop probe, and have the largest scroll range
    candidates.sort((a, b) => {
      const aWraps = turns[0] && a.contains(turns[0]) ? 1 : 0;
      const bWraps = turns[0] && b.contains(turns[0]) ? 1 : 0;
      if (aWraps !== bWraps) return bWraps - aWraps;

      const aProbed = canProbeScroll(a) ? 1 : 0;
      const bProbed = canProbeScroll(b) ? 1 : 0;
      if (aProbed !== bProbed) return bProbed - aProbed;

      return (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight);
    });

    return candidates;
  }

  /**
   * Finds the actual scrollable ancestor element containing ChatGPT's conversation thread.
   */
  function findScrollContainer(knownTurns) {
    const candidates = findScrollContainers(knownTurns);
    if (candidates.length > 0) {
      return candidates[0];
    }
    return document.scrollingElement || document.documentElement;
  }

  /**
   * Extracts raw message UUID and optional turn number from a turn element.
   */
  function getTurnIdentity(turnEl, index) {
    const testId = turnEl.getAttribute('data-testid') || '';
    const numMatch = testId.match(/conversation-turn-(\d+)/);
    const domTurnNumber = numMatch ? Number(numMatch[1]) : null;

    const msgEl = turnEl.matches('[data-message-id]')
      ? turnEl
      : turnEl.querySelector('[data-message-id]');
    const msgId = msgEl?.getAttribute('data-message-id') || null;
    const turnIdAttr = turnEl.getAttribute('data-turn-id') || null;

    let id;
    if (msgId) {
      id = `msg-${msgId}`;
    } else if (testId) {
      id = testId;
    } else if (turnIdAttr) {
      id = turnIdAttr;
    } else {
      id = `turn-idx-${index}`;
    }

    return { id, msgId, domTurnNumber };
  }

  /**
   * Resolves a stable identifier for a turn element.
   */
  function getTurnId(turnEl, index) {
    return getTurnIdentity(turnEl, index).id;
  }

  /**
   * Determines whether a turn belongs to 'user', 'assistant', or 'other'.
   */
  function getTurnRole(turnEl) {
    const attrTurn = turnEl.getAttribute('data-turn');
    if (attrTurn === 'user' || attrTurn === 'assistant') {
      return attrTurn;
    }

    const roleEl = turnEl.matches('[data-message-author-role]')
      ? turnEl
      : turnEl.querySelector('[data-message-author-role]');
    const attrRole = roleEl?.getAttribute('data-message-author-role');
    if (attrRole === 'user' || attrRole === 'assistant') {
      return attrRole;
    }

    const srHeading = turnEl.querySelector('.sr-only');
    const srText = srHeading?.textContent?.toLowerCase() || '';
    if (srText.includes('you said')) return 'user';
    if (srText.includes('chatgpt said')) return 'assistant';

    // Structural heuristics if attributes/sr-only change
    if (
      turnEl.querySelector(
        '.markdown, [data-testid*="good-response"], [data-testid*="bad-response"], button[aria-label*="Read aloud"], button[aria-label*="Good response"]'
      )
    ) {
      return 'assistant';
    }
    if (
      turnEl.querySelector('.user-message-bubble-color, .whitespace-pre-wrap') &&
      !turnEl.querySelector('.markdown')
    ) {
      return 'user';
    }

    return 'other';
  }

  /**
   * Checks whether ChatGPT is currently generating / streaming a response.
   */
  function isAppStreaming() {
    return Boolean(
      document.querySelector(
        '[data-testid="stop-button"], button[aria-label*="Stop streaming"], button[aria-label*="Stop generating"], .result-streaming'
      )
    );
  }

  /**
   * Extracts clean visible text from a turn element, excluding SR-only headings and UI toolbars.
   */
  function extractTurnRawText(turnEl) {
    const parts = [];
    let contentRoot = null;

    for (const selector of MESSAGE_CONTENT_SELECTORS) {
      const found = turnEl.querySelector(selector);
      if (found) {
        contentRoot = found;
        break;
      }
    }

    const target = contentRoot || turnEl;

    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (parent && parent.closest(NOISE_SELECTOR)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let current;
    let charBudget = 1200;
    while ((current = walker.nextNode())) {
      parts.push(current.nodeValue);
      charBudget -= current.nodeValue.length;
      if (charBudget <= 0) break;
    }

    let combined = parts.join(' ').trim();
    if (!combined) {
      if (turnEl.querySelector('pre, code')) {
        combined = '[Code snippet]';
      } else if (turnEl.querySelector('img, canvas')) {
        combined = '[Image / Attachment]';
      } else {
        combined = '(Empty message)';
      }
    }

    return combined;
  }

  /**
   * Builds metadata for a turn element.
   */
  function getTurnMetadata(turnEl, index, totalTurns, streamingActive) {
    const { extractPreviewText, countWords, hashString } = ScrollGPT.Utils;
    const role = getTurnRole(turnEl);
    const { id, msgId, domTurnNumber } = getTurnIdentity(turnEl, index);
    const rawText = extractTurnRawText(turnEl);
    const preview = extractPreviewText(rawText, 220);
    const hasCode = Boolean(turnEl.querySelector('pre'));
    const isLastTurn = index === totalTurns - 1;
    const isStreaming =
      Boolean(turnEl.querySelector('.result-streaming, [data-is-streaming="true"]')) ||
      (streamingActive && isLastTurn && role === 'assistant');

    const fullTextLen = (turnEl.textContent || '').length;
    const approxWords = Math.max(countWords(rawText), Math.round(fullTextLen / 5.5));
    const hash = hashString(`${role}|${preview}|${isStreaming ? 1 : 0}|${hasCode ? 1 : 0}`);

    return {
      id,
      msgId,
      domTurnNumber,
      index,
      number: index + 1,
      role,
      element: turnEl,
      preview,
      hasCode,
      isStreaming,
      approxWords,
      hash
    };
  }

  ScrollGPT.DomAdapter = {
    getTurnElements,
    getThreadRoot,
    isScrollableElement,
    findScrollContainers,
    findScrollContainer,
    getTurnId,
    getTurnRole,
    isAppStreaming,
    extractTurnRawText,
    getTurnMetadata
  };
})();
