(() => {
  'use strict';

  if (window.__scrollGptBridgeInitialized) return;
  window.__scrollGptBridgeInitialized = true;

  const BRIDGE_SOURCE = 'scrollgpt-bridge';

  function extractConversationIdFromUrl(urlStr) {
    try {
      const m = String(urlStr || window.location.pathname).match(/\/c\/([a-zA-Z0-9-]+)/);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  }

  function cleanPreview(raw, maxLen = 220) {
    if (!raw || typeof raw !== 'string') return '';
    const cleaned = raw
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, ' · ')
      .replace(/\n/g, ' ')
      .trim();
    if (!cleaned) return '';
    if (cleaned.length <= maxLen) return cleaned;
    const slice = cleaned.slice(0, maxLen);
    const lastSpace = slice.lastIndexOf(' ');
    const cutoff = lastSpace > Math.floor(maxLen * 0.6) ? lastSpace : maxLen;
    return slice.slice(0, cutoff).trimEnd() + '…';
  }

  function extractMessageText(message) {
    if (!message) return '';
    const content = message.content;
    if (!content) {
      return typeof message.text === 'string' ? message.text : '';
    }
    if (typeof content === 'string') return content;
    if (typeof content.text === 'string' && content.text.trim()) {
      return content.text;
    }
    if (Array.isArray(content.parts)) {
      const chunks = [];
      for (const part of content.parts) {
        if (typeof part === 'string') {
          chunks.push(part);
        } else if (part && typeof part === 'object') {
          if (typeof part.text === 'string') {
            chunks.push(part.text);
          } else if (part.content_type === 'image_asset_pointer' || part.asset_pointer) {
            chunks.push('[Image]');
          }
        }
      }
      return chunks.join(' ').trim();
    }
    return '';
  }

  function parseMappingConversation(data, fallbackConvId) {
    if (!data || typeof data !== 'object' || !data.mapping || typeof data.mapping !== 'object') {
      return null;
    }

    const mapping = data.mapping;
    const convId = data.conversation_id || fallbackConvId || extractConversationIdFromUrl();
    const chain = [];
    let cursorId = data.current_node;
    const visited = new Set();

    // If current_node missing, pick leaf node with latest create_time
    if (!cursorId || !mapping[cursorId]) {
      let bestNode = null;
      let bestTime = -1;
      for (const node of Object.values(mapping)) {
        if (!node || !node.message) continue;
        const t = node.message.create_time || 0;
        if (t >= bestTime) {
          bestTime = t;
          bestNode = node;
        }
      }
      cursorId = bestNode?.id;
    }

    while (cursorId && mapping[cursorId] && !visited.has(cursorId)) {
      visited.add(cursorId);
      chain.push(mapping[cursorId]);
      cursorId = mapping[cursorId].parent;
    }
    chain.reverse();

    const turns = [];
    for (const node of chain) {
      const msg = node.message;
      if (!msg) continue;
      const role = msg.author?.role;
      if (role !== 'user' && role !== 'assistant') continue;
      if (msg.metadata?.is_visually_hidden_from_conversation) continue;
      const cType = msg.content?.content_type;
      if (cType === 'model_editable_context' || cType === 'user_editable_context') continue;

      const fullText = extractMessageText(msg);
      if (!fullText && !msg.metadata?.attachments?.length) continue;

      const rawForPreview = fullText || '[Attachment]';
      const preview = cleanPreview(rawForPreview, 220) || '(Empty message)';
      const words = rawForPreview.trim() ? rawForPreview.trim().split(/\s+/).length : 0;
      const hasCode = rawForPreview.includes('```') || cType === 'code';

      const idx = turns.length;
      turns.push({
        id: `msg-${msg.id || node.id || idx}`,
        msgId: msg.id || node.id || null,
        index: idx,
        number: idx + 1,
        role,
        preview,
        hasCode,
        approxWords: words,
        isStreaming: false
      });
    }

    if (turns.length === 0) return null;
    return { conversationId: convId, turns };
  }

  function postTurns(payload) {
    if (!payload || !Array.isArray(payload.turns) || payload.turns.length === 0) return;
    window.postMessage(
      {
        source: BRIDGE_SOURCE,
        type: 'CONVERSATION_DATA',
        conversationId: payload.conversationId || extractConversationIdFromUrl(),
        turns: payload.turns
      },
      '*'
    );
  }

  // 1. Passive fetch listener for ChatGPT conversation loads
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const promise = origFetch.apply(this, args);
      try {
        const req = args[0];
        const url = typeof req === 'string' ? req : req?.url || '';
        const isConvFetch =
          /\/backend-api\/conversation\/[a-zA-Z0-9-]+(?:\?|$)/.test(url) &&
          !url.includes('/init') &&
          !url.includes('/gen_title') &&
          !url.includes('/stream_status') &&
          !url.includes('/textdocs');

        if (isConvFetch) {
          promise
            .then((res) => {
              if (!res || !res.ok) return;
              const ct = res.headers?.get?.('content-type') || '';
              if (!ct.includes('application/json')) return;
              return res.clone().json().then((json) => {
                const parsed = parseMappingConversation(json, extractConversationIdFromUrl(url));
                if (parsed) {
                  postTurns(parsed);
                }
              });
            })
            .catch(() => {});
        }
      } catch {
        // Never interfere with page fetch
      }
      return promise;
    };
  }

  // 2. React Fiber inspector for conversations already loaded in memory before bridge attached
  function inspectObjectForConversation(obj, depth, seen, budget) {
    if (!obj || typeof obj !== 'object' || depth > 5 || seen.has(obj)) return null;
    if (budget.count >= budget.max) return null;
    if (obj instanceof Node || obj instanceof Window) return null;
    seen.add(obj);
    budget.count += 1;

    if (obj.mapping && typeof obj.mapping === 'object' && obj.current_node) {
      const parsed = parseMappingConversation(obj, extractConversationIdFromUrl());
      if (parsed) return parsed;
    }

    if (Array.isArray(obj) && obj.length >= 2 && obj.length <= 2000) {
      const sample = obj[0];
      if (sample && typeof sample === 'object' && (sample.mapping || (sample.author && sample.content))) {
        const turns = [];
        for (const item of obj) {
          const msg = item?.message || item;
          const role = msg?.author?.role;
          if (role !== 'user' && role !== 'assistant') continue;
          const txt = extractMessageText(msg);
          if (!txt) continue;
          const idx = turns.length;
          turns.push({
            id: `msg-${msg.id || idx}`,
            msgId: msg.id || null,
            index: idx,
            number: idx + 1,
            role,
            preview: cleanPreview(txt, 220),
            hasCode: txt.includes('```'),
            approxWords: txt.trim().split(/\s+/).length,
            isStreaming: false
          });
        }
        if (turns.length >= 2) {
          return { conversationId: extractConversationIdFromUrl(), turns };
        }
      }
      return null;
    }

    const keys = Object.keys(obj);
    for (let i = 0; i < Math.min(keys.length, 30); i += 1) {
      if (budget.count >= budget.max) break;
      const k = keys[i];
      if (k === 'children' || k === '_owner' || k === 'stateNode') continue;
      let val;
      try {
        val = obj[k];
      } catch {
        continue;
      }
      if (val && typeof val === 'object') {
        const res = inspectObjectForConversation(val, depth + 1, seen, budget);
        if (res) return res;
      }
    }
    return null;
  }

  function scanReactState() {
    try {
      const roots = [
        document.querySelector('main article'),
        document.querySelector('main [data-message-id]'),
        document.querySelector('main')
      ].filter(Boolean);

      for (const el of roots) {
        const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        if (!fiberKey) continue;

        let fiber = el[fiberKey];
        let hops = 0;
        const seen = new Set();
        const budget = { count: 0, max: 500 };
        while (fiber && hops < 45 && budget.count < budget.max) {
          const fromProps = inspectObjectForConversation(fiber.memoizedProps, 0, seen, budget);
          if (fromProps) {
            postTurns(fromProps);
            return true;
          }
          let state = fiber.memoizedState;
          let sHops = 0;
          while (state && sHops < 12 && budget.count < budget.max) {
            const fromState = inspectObjectForConversation(state.memoizedState, 0, seen, budget);
            if (fromState) {
              postTurns(fromState);
              return true;
            }
            state = state.next;
            sHops += 1;
          }
          fiber = fiber.return;
          hops += 1;
        }
      }
    } catch {
      // Ignore React traversal errors
    }
    return false;
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === 'scrollgpt-content' && event.data.type === 'SCAN_REACT_STATE') {
      scanReactState();
    }
  });

  // Initial delayed scan in case page already rendered before extension reloaded
  setTimeout(scanReactState, 300);
})();
