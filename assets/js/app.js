/**
 * KOMIX AI — Command Palette App
 *
 * Sidebar multi-chat with persistent memory, history restoration,
 * REST API communication, real-time SSE log rendering, Action Card
 * approve/reject, and localStorage persistence for UI state.
 */
(function () {
    'use strict';

    /* ------------------------------------------------------------------ */
    /* State                                                               */
    /* ------------------------------------------------------------------ */
    const STORAGE_PREFIX   = 'komix_';
    const KEY_ACTIVE_CHAT  = STORAGE_PREFIX + 'active_chat';
    const KEY_DRAFT_INPUT  = STORAGE_PREFIX + 'draft_input';
    const KEY_CHAT_CACHE   = STORAGE_PREFIX + 'chat_cache';

    let chats          = [];          // Array of chat metadata objects
    let activeChatId   = null;         // Currently selected chat id
    let sessionId      = null;         // Active session (same as activeChatId in practice)
    let isProcessing   = false;
    let memoryEntries  = [];

    /* ------------------------------------------------------------------ */
    /* DOM References                                                      */
    /* ------------------------------------------------------------------ */
    const $ = (id) => document.getElementById(id);
    const palette       = () => $('komix-command-palette');
    const input         = () => $('komix-input');
    const sendBtn       = () => $('komix-send');
    const logEl         = () => $('komix-log');
    const actionsEl     = () => $('komix-actions');
    const statusEl      = () => $('komix-status');
    const chatListEl    = () => $('komix-chat-list');
    const chatTitleEl   = () => $('komix-chat-title');
    const memoryListEl  = () => $('komix-memory-list');
    const memoryPanel   = () => $('komix-memory-panel');
    const memoryCountEl = () => $('komix-memory-count');
    const welcomeEl    = () => $('komix-welcome');
    const scrollBtn    = () => $('komix-scroll-bottom');

    /* ------------------------------------------------------------------ */
    /* API Helpers                                                         */
    /* ------------------------------------------------------------------ */
    async function apiGet(path) {
        const res = await fetch(komixData.restUrl + path, {
            method: 'GET',
            headers: { 'X-WP-Nonce': komixData.nonce },
        });
        return res.json();
    }

    async function apiPost(path, body) {
        const res = await fetch(komixData.restUrl + path, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-WP-Nonce': komixData.nonce,
            },
            body: JSON.stringify(body || {}),
        });
        return res.json();
    }

    async function apiDelete(path) {
        const res = await fetch(komixData.restUrl + path, {
            method: 'DELETE',
            headers: { 'X-WP-Nonce': komixData.nonce },
        });
        return res.json();
    }

    async function apiPatch(path, body) {
        const res = await fetch(komixData.restUrl + path, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                'X-WP-Nonce': komixData.nonce,
            },
            body: JSON.stringify(body || {}),
        });
        return res.json();
    }

    /* ------------------------------------------------------------------ */
    /* localStorage Helpers                                               */
    /* ------------------------------------------------------------------ */
    function saveDraft() {
        try {
            const inp = input();
            if (inp) localStorage.setItem(KEY_DRAFT_INPUT, inp.value);
        } catch (e) { /* silent */ }
    }

    function restoreDraft() {
        try {
            const saved = localStorage.getItem(KEY_DRAFT_INPUT);
            const inp = input();
            if (saved && inp) {
                inp.value = saved;
                autoResize(inp);
            }
        } catch (e) { /* silent */ }
    }

    function saveActiveChat() {
        try {
            if (activeChatId) localStorage.setItem(KEY_ACTIVE_CHAT, activeChatId);
        } catch (e) { /* silent */ }
    }

    function getSavedActiveChat() {
        try { return localStorage.getItem(KEY_ACTIVE_CHAT); } catch (e) { return null; }
    }

    /* ------------------------------------------------------------------ */
    /* Toggle                                                              */
    /* ------------------------------------------------------------------ */
    function openPalette() {
        const el = palette();
        if (!el) return;
        el.style.display = 'flex';
        setTimeout(() => input()?.focus(), 100);
    }

    function closePalette() {
        const el = palette();
        if (!el) return;
        el.style.display = 'none';
    }

    function togglePalette() {
        const el = palette();
        if (!el) return;
        el.style.display === 'none' ? openPalette() : closePalette();
    }

    /* ------------------------------------------------------------------ */
    /* Keyboard shortcuts                                                 */
    /* ------------------------------------------------------------------ */
    document.addEventListener('keydown', function (e) {
        // Close memory panel on Escape first.
        if (e.key === 'Escape') {
            if (memoryPanel() && memoryPanel().style.display !== 'none') {
                closeMemoryPanel();
                return;
            }
            closePalette();
            return;
        }

        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
        const modifier = isMac ? e.metaKey : e.ctrlKey;

        const isToggleKey =
            (modifier && e.key.toLowerCase() === 'g' && !e.shiftKey && !e.altKey) ||
            (modifier && e.key.toLowerCase() === 'i' && !e.shiftKey && !e.altKey) ||
            (modifier && e.shiftKey && e.key.toLowerCase() === 'k' && !e.altKey);

        if (isToggleKey) {
            e.preventDefault();
            togglePalette();
        }
    });

    /* ------------------------------------------------------------------ */
    /* Chat list (sidebar)                                                */
    /* ------------------------------------------------------------------ */
    async function loadChats() {
        const data = await apiGet('chats');
        if (data.success) {
            chats = data.chats || [];
            // Determine active chat: saved local → server active → first.
            if (!activeChatId || !chats.find(c => c.id === activeChatId)) {
                const saved = getSavedActiveChat();
                activeChatId = (saved && chats.find(c => c.id === saved))
                    ? saved
                    : (data.active_id || (chats[0] && chats[0].id) || null);
            }
            renderChatList();
        }
    }

    function renderChatList() {
        const list = chatListEl();
        if (!list) return;

        if (chats.length === 0) {
            list.innerHTML = '<div class="komix-chat-empty">No chats yet</div>';
            return;
        }

        list.innerHTML = chats.map(chat => {
            const active = chat.id === activeChatId ? ' active' : '';
            const time = timeAgo(chat.updated_at);
            return `
                <div class="komix-chat-item${active}" data-chat-id="${escapeAttr(chat.id)}">
                    <div class="komix-chat-item-title">${escapeHtml(chat.title || 'New Chat')}</div>
                    <div class="komix-chat-item-preview">${escapeHtml(chat.preview || '')}</div>
                    <div class="komix-chat-item-time">${escapeHtml(time)}</div>
                    <button class="komix-chat-item-delete" data-delete-id="${escapeAttr(chat.id)}" title="Delete">&times;</button>
                </div>
            `;
        }).join('');

        // Bind item clicks.
        list.querySelectorAll('.komix-chat-item').forEach(item => {
            item.addEventListener('click', function (e) {
                if (e.target.closest('.komix-chat-item-delete')) return;
                const id = this.getAttribute('data-chat-id');
                selectChat(id);
            });
        });

        // Bind delete buttons.
        list.querySelectorAll('.komix-chat-item-delete').forEach(btn => {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                const id = this.getAttribute('data-delete-id');
                deleteChat(id);
            });
        });
    }

    async function selectChat(chatId) {
        if (isProcessing) return;
        activeChatId = chatId;
        sessionId = chatId;
        saveActiveChat();
        renderChatList();

        const data = await apiGet('chats/' + encodeURIComponent(chatId));
        if (data.success && data.chat) {
            chatTitleEl().textContent = data.chat.title || 'New Chat';
            renderHistory(data.chat.messages || []);
            // Scroll to bottom.
            const log = logEl();
            if (log) log.scrollTop = log.scrollHeight;
        } else {
            chatTitleEl().textContent = 'New Chat';
            clearLog();
        }
        restoreDraft();
    }

    async function createChat() {
        if (isProcessing) return;
        const data = await apiPost('chats');
        if (data.success && data.chat) {
            chats.unshift({
                id: data.chat.id,
                title: data.chat.title,
                preview: '',
                message_count: 0,
                updated_at: Date.now() / 1000,
            });
            activeChatId = data.chat.id;
            sessionId = data.chat.id;
            saveActiveChat();
            chatTitleEl().textContent = 'New Chat';
            clearLog();
            renderChatList();
            input()?.focus();
        }
    }

    async function deleteChat(chatId) {
        const data = await apiDelete('chats/' + encodeURIComponent(chatId));
        if (data.success) {
            chats = chats.filter(c => c.id !== chatId);
            if (activeChatId === chatId) {
                activeChatId = null;
                sessionId = null;
                clearLog();
                chatTitleEl().textContent = 'New Chat';
                // Select first remaining chat.
                if (chats.length > 0) {
                    selectChat(chats[0].id);
                }
            }
            renderChatList();
        }
    }

    /* ------------------------------------------------------------------ */
    /* History rendering (from stored kernel messages)                    */
    /* ------------------------------------------------------------------ */
    function renderHistory(messages) {
        const log = logEl();
        if (!log) return;
        log.innerHTML = '';

        messages.forEach(msg => {
            const role = msg.role || '';

            // Skip system messages — they're prompts, not shown.
            if (role === 'system') return;

            if (role === 'user') {
                const content = isString(msg.content) ? msg.content : '';
                if (content) {
                    addLogEntryUI('response', 'You: ' + content, true);
                }
            } else if (role === 'assistant') {
                // Render tool calls first (if any), then content.
                if (msg.tool_calls && msg.tool_calls.length > 0) {
                    msg.tool_calls.forEach(tc => {
                        addLogEntryUI('tool_call', {
                            name: tc.name,
                            arguments: tc.arguments,
                        });
                    });
                }
                const content = isString(msg.content) ? msg.content : '';
                if (content) {
                    addLogEntryUI('response', content, false);
                }
            } else if (role === 'tool') {
                const name = msg.tool_name || 'tool';
                let result = msg.content;
                if (!isString(result)) result = JSON.stringify(result, null, 2);
                addLogEntryUI('observation', { message: name + ' result', data: result });
            }
        });
        updateWelcome();
    }

    function clearLog() {
        const log = logEl();
        if (log) log.innerHTML = '';
        const actions = actionsEl();
        if (actions) actions.innerHTML = '';
        updateWelcome();
    }

    function updateWelcome() {
        const welcome = welcomeEl();
        const log = logEl();
        if (!welcome || !log) return;
        // Show welcome only when the log has no rendered entries.
        const hasEntries = log.querySelector('.komix-log-entry, .komix-action-card');
        welcome.style.display = hasEntries ? 'none' : 'flex';
    }

    /* ------------------------------------------------------------------ */
    /* Log Rendering                                                      */
    /* ------------------------------------------------------------------ */
    function addLogEntryUI(type, content) {
        const log = logEl();
        if (!log) return;

        if (type === 'thinking') {
            const entry = document.createElement('div');
            entry.className = 'komix-log-entry komix-log-step';
            const summary = typeof content === 'string' ? content : 'Analyzing...';
            const truncated = summary.length > 120 ? summary.substring(0, 120) + '...' : summary;
            entry.innerHTML = `
                <details class="komix-step-details">
                    <summary><span class="komix-step-icon">💭</span> ${escapeHtml(truncated)}</summary>
                    <div class="komix-step-body">${escapeHtml(summary)}</div>
                </details>
            `;
            log.appendChild(entry);
            log.scrollTop = log.scrollHeight;
            return;
        }

        if (type === 'tool_call') {
            const entry = document.createElement('div');
            entry.className = 'komix-log-entry komix-log-step';
            const toolName = typeof content === 'object' ? content.name : String(content);
            entry.innerHTML = `
                <details class="komix-step-details">
                    <summary><span class="komix-step-icon">🔧</span> ${escapeHtml(toolName)}</summary>
                    <pre class="komix-step-body">${escapeHtml(typeof content === 'object' ? JSON.stringify(content.arguments, null, 2) : '')}</pre>
                </details>
            `;
            log.appendChild(entry);
            log.scrollTop = log.scrollHeight;
            return;
        }

        if (type === 'observation') {
            const entry = document.createElement('div');
            entry.className = 'komix-log-entry komix-log-step';
            const icon = (typeof content === 'object' && content.success) ? '✅' : '❌';
            const msg = typeof content === 'object' ? (content.message || '') : String(content);
            entry.innerHTML = `
                <details class="komix-step-details">
                    <summary><span class="komix-step-icon">${icon}</span> ${escapeHtml(msg)}</summary>
                    <pre class="komix-step-body">${escapeHtml(typeof content === 'object' && content.data ? JSON.stringify(content.data, null, 2) : '')}</pre>
                </details>
            `;
            log.appendChild(entry);
            log.scrollTop = log.scrollHeight;
            return;
        }

        if (type === 'error') {
            const entry = document.createElement('div');
            entry.className = 'komix-log-entry komix-log-error';
            const msg = typeof content === 'string' ? content : JSON.stringify(content);
            const needsSettings = /API Key|Settings|exceeded.*quota|quota|invalid/i.test(msg);
            entry.innerHTML = `
                <span class="komix-log-icon">❌</span>
                <div class="komix-log-content">
                    ${escapeHtml(msg)}
                    ${needsSettings ? '<br><a href="' + komixData.settingsUrl + '" class="komix-settings-link">⚙️ ' + escapeHtml('Settings') + '</a>' : ''}
                </div>
            `;
            log.appendChild(entry);
            log.scrollTop = log.scrollHeight;
            return;
        }

        // response / user
        const isUser = typeof content === 'string' && content.startsWith('You: ');
        const entry = document.createElement('div');
        entry.className = `komix-log-entry ${isUser ? 'komix-log-user' : 'komix-log-response'}`;
        const msg = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
        const displayMsg = isUser ? msg.substring(5) : msg;
        const contentHtml = isUser
            ? escapeHtml(displayMsg)
            : renderContentWithCode(displayMsg);
        entry.innerHTML = `
            <span class="komix-log-icon">${isUser ? '💬' : '🤖'}</span>
            <div class="komix-log-content">${contentHtml}</div>
        `;
        entry.querySelectorAll('.komix-code-block-copy').forEach(btn => {
            btn.addEventListener('click', function () {
                const pre = this.closest('.komix-code-block').querySelector('pre');
                if (pre && navigator.clipboard) {
                    navigator.clipboard.writeText(pre.textContent);
                    const orig = this.textContent;
                    this.textContent = '✓ Copied';
                    setTimeout(() => { this.textContent = orig; }, 1500);
                }
            });
        });
        log.appendChild(entry);
        log.scrollTop = log.scrollHeight;
        updateWelcome();
    }

    /**
     * Render text that may contain code blocks into safe HTML.
     * All text is escaped; only known tags are added.
     */
    function renderContentWithCode(text) {
        const parts = String(text).split(/```/);
        let html = '';
        for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            if (i % 2 === 1) {
                let code = part;
                const newlineIdx = code.indexOf('\n');
                let lang = '';
                if (newlineIdx > 0 && /^[a-zA-Z0-9_+-]+$/.test(code.substring(0, newlineIdx).trim())) {
                    lang = code.substring(0, newlineIdx).trim();
                    code = code.substring(newlineIdx + 1);
                }
                code = code.replace(/\n$/, '');
                html += '<div class="komix-code-block"><div class="komix-code-block-header"><span>' + escapeHtml(lang || 'code') + '</span><button type="button" class="komix-code-block-copy">Copy</button></div><pre>' + escapeHtml(code) + '</pre></div>';
            } else {
                html += escapeHtml(part).replace(/\n/g, '<br>');
            }
        }
        return html;
    }

    /* ------------------------------------------------------------------ */
    /* Action Cards                                                       */
    /* ------------------------------------------------------------------ */
    function renderActionCard(confirmation) {
        const container = actionsEl();
        if (!container) return;

        const card = document.createElement('div');
        card.className = 'komix-action-card';
        card.id = `komix-action-${confirmation.action_id}`;

        const params = confirmation.params || {};
        let preview = '';
        if (params.post_title) {
            preview += `<strong>Title:</strong> ${escapeHtml(params.post_title)}<br>`;
        }
        if (params.name) {
            preview += `<strong>Name:</strong> ${escapeHtml(params.name)}<br>`;
        }
        if (params.post_content) {
            const truncated = params.post_content.length > 300
                ? params.post_content.substring(0, 300) + '...'
                : params.post_content;
            preview += `<strong>Content:</strong><br><pre>${escapeHtml(truncated)}</pre>`;
        }
        if (params.description) {
            const truncated = params.description.length > 300
                ? params.description.substring(0, 300) + '...'
                : params.description;
            preview += `<strong>Description:</strong><br><pre>${escapeHtml(truncated)}</pre>`;
        }
        if (params.post_status) {
            preview += `<strong>Status:</strong> ${escapeHtml(params.post_status)}<br>`;
        }
        if (params.status) {
            preview += `<strong>Status:</strong> ${escapeHtml(params.status)}<br>`;
        }
        if (params.action) {
            preview += `<strong>Action:</strong> ${escapeHtml(params.action)}<br>`;
        }

        const cardTitle = document.createElement('div');
        cardTitle.className = 'komix-action-card-title';
        cardTitle.textContent = '🔐 ' + (confirmation.message || '');

        const cardBody = document.createElement('div');
        cardBody.className = 'komix-action-card-body';
        cardBody.innerHTML = preview;

        const actionIdAttr = escapeAttr(confirmation.action_id);
        const buttonsDiv = document.createElement('div');
        buttonsDiv.className = 'komix-action-buttons';
        buttonsDiv.innerHTML = `
            <button class="komix-btn komix-btn-approve" data-action-id="${actionIdAttr}">✅ Approve</button>
            <button class="komix-btn komix-btn-reject" data-action-id="${actionIdAttr}">❌ Reject</button>
        `;

        card.appendChild(cardTitle);
        card.appendChild(cardBody);
        card.appendChild(buttonsDiv);

        card.querySelector('.komix-btn-approve').addEventListener('click', () => {
            handleConfirmation(confirmation.action_id, true);
        });
        card.querySelector('.komix-btn-reject').addEventListener('click', () => {
            handleConfirmation(confirmation.action_id, false);
        });

        container.appendChild(card);
    }

    /* ------------------------------------------------------------------ */
    /* Send message (SSE streaming)                                       */
    /* ------------------------------------------------------------------ */
    async function sendMessage(message) {
        if (isProcessing || !message.trim()) return;

        isProcessing = true;
        setStatus('Processing...', true);
        if (sendBtn()) sendBtn().disabled = true;

        try { localStorage.removeItem(KEY_DRAFT_INPUT); } catch (e) {}

        // Ensure we have a session/chat id.
        let sid = sessionId;
        if (!sid) {
            const data = await apiPost('chats');
            if (data.success && data.chat) {
                sid = data.chat.id;
                sessionId = sid;
                activeChatId = sid;
                chats.unshift({ id: sid, title: data.chat.title, preview: message, message_count: 1, updated_at: Date.now() / 1000 });
                renderChatList();
                chatTitleEl().textContent = 'New Chat';
                saveActiveChat();
            }
        }

        addLogEntryUI('response', `You: ${message}`);

        try {
            const formData = new FormData();
            formData.append('action', 'komix_stream_chat');
            formData.append('_nonce', komixData.streamNonce);
            formData.append('message', message);
            if (sid && sid !== 'null') {
                formData.append('session_id', sid);
            }

            const res = await fetch(komixData.streamUrl, {
                method: 'POST',
                body: formData,
            });

            const contentType = res.headers.get('content-type') || '';

            if (contentType.includes('text/event-stream')) {
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';

                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';

                    for (const line of lines) {
                        const trimmed = line.trim();
                        if (!trimmed || !trimmed.startsWith('data: ')) continue;
                        try {
                            const step = JSON.parse(trimmed.substring(6));
                            processStreamStep(step);
                        } catch (e) {}
                    }
                }

                if (buffer.trim().startsWith('data: ')) {
                    try {
                        const step = JSON.parse(buffer.trim().substring(6));
                        processStreamStep(step);
                    } catch (e) {}
                }
            } else {
                const data = await res.json();
                if (data.success === false) {
                    addLogEntryUI('error', data.data || 'Request failed.');
                }
            }
        } catch (err) {
            addLogEntryUI('error', `Network error: ${err.message}`);
        } finally {
            isProcessing = false;
            setStatus('Ready', false);
            if (sendBtn()) sendBtn().disabled = false;
            // Refresh sidebar (title may have been auto-set).
            loadChats();
        }
    }

    function processStreamStep(step) {
        if (step.type === 'session') {
            sessionId = step.session_id;
            activeChatId = step.session_id;
            return;
        }
        if (step.type === 'done') {
            sessionId = step.session_id || sessionId;
            return;
        }

        const statusMap = {
            thinking:     '🧠 Thinking...',
            tool_call:    '🔧 Calling tool...',
            observation:  '👁️ Observing...',
            response:     '✅ Done',
            confirmation: '⏳ Waiting for approval...',
            error:        '❌ Error',
        };
        setStatus(statusMap[step.type] || 'Processing...', step.type !== 'response' && step.type !== 'error');

        if (step.type === 'confirmation') {
            renderActionCard(step.content);
        } else {
            addLogEntryUI(step.type, step.content);
        }
    }

    async function handleConfirmation(actionId, approved) {
        setStatus(approved ? 'Executing action...' : 'Rejecting...', true);

        const card = document.getElementById(`komix-action-${actionId}`);
        if (card) card.remove();

        try {
            const res = await fetch(komixData.restUrl + 'agent/confirm', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-WP-Nonce': komixData.nonce,
                },
                body: JSON.stringify({
                    action_id:  actionId,
                    approved:   approved,
                    session_id: sessionId,
                }),
            });

            const data = await res.json();

            if (data.steps) {
                for (const step of data.steps) {
                    if (step.type === 'confirmation') {
                        renderActionCard(step.content);
                    } else {
                        addLogEntryUI(step.type, step.content);
                    }
                }
            }
        } catch (err) {
            addLogEntryUI('error', `Confirmation error: ${err.message}`);
        } finally {
            setStatus('Ready', false);
            loadChats();
        }
    }

    /* ------------------------------------------------------------------ */
    /* Memory                                                             */
    /* ------------------------------------------------------------------ */
    async function loadMemory() {
        const data = await apiGet('memory');
        if (data.success) {
            memoryEntries = data.memory || [];
            if (memoryCountEl()) memoryCountEl().textContent = memoryEntries.length;
            renderMemory();
        }
    }

    function renderMemory() {
        const list = memoryListEl();
        if (!list) return;

        if (memoryEntries.length === 0) {
            list.innerHTML = '<div class="komix-memory-empty">No memories yet</div>';
            return;
        }

        list.innerHTML = memoryEntries.map(entry => `
            <div class="komix-memory-item">
                <div class="komix-memory-item-text">${escapeHtml(entry.text || '')}</div>
                <button class="komix-memory-item-delete" data-mem-id="${escapeAttr(entry.id)}" title="Remove">&times;</button>
            </div>
        `).join('');

        list.querySelectorAll('.komix-memory-item-delete').forEach(btn => {
            btn.addEventListener('click', function () {
                const id = this.getAttribute('data-mem-id');
                deleteMemory(id);
            });
        });
    }

    function openMemoryPanel() {
        const panel = memoryPanel();
        if (!panel) return;
        panel.style.display = 'flex';
        loadMemory();
    }

    function closeMemoryPanel() {
        const panel = memoryPanel();
        if (panel) panel.style.display = 'none';
    }

    async function addMemory() {
        const inp = $('komix-memory-input');
        if (!inp) return;
        const text = inp.value.trim();
        if (!text) return;

        const data = await apiPost('memory', { text });
        if (data.success) {
            inp.value = '';
            loadMemory();
        }
    }

    async function deleteMemory(entryId) {
        // Remove locally then re-fetch.
        memoryEntries = memoryEntries.filter(e => e.id !== entryId);
        renderMemory();
        if (memoryCountEl()) memoryCountEl().textContent = memoryEntries.length;
        // Refresh from server to stay consistent.
        loadMemory();
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                            */
    /* ------------------------------------------------------------------ */
    function setStatus(text, loading) {
        const el = statusEl();
        if (!el) return;
        el.innerHTML = loading
            ? `<span class="komix-spinner"></span> ${escapeHtml(text)}`
            : escapeHtml(text);
    }

    function escapeHtml(str) {
        if (typeof str !== 'string') return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function escapeAttr(str) {
        return escapeHtml(str);
    }

    function isString(v) {
        return typeof v === 'string';
    }

    function autoResize(el) {
        el.style.height = 'auto';
        el.style.height = el.scrollHeight + 'px';
    }

    function timeAgo(timestamp) {
        if (!timestamp) return '';
        const seconds = Math.floor((Date.now() / 1000) - timestamp);
        if (seconds < 60) return 'just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return minutes + 'm ago';
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return hours + 'h ago';
        const days = Math.floor(hours / 24);
        if (days < 7) return days + 'd ago';
        const d = new Date(timestamp * 1000);
        return (d.getMonth() + 1) + '/' + d.getDate();
    }

    /* ------------------------------------------------------------------ */
    /* Event Bindings (DOM Ready)                                         */
    /* ------------------------------------------------------------------ */
    document.addEventListener('DOMContentLoaded', function () {
        restoreDraft();

        // New Chat button.
        const newChatBtn = $('komix-new-chat');
        if (newChatBtn) {
            newChatBtn.addEventListener('click', createChat);
        }

        // Close button.
        const closeBtn = document.querySelector('.komix-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', closePalette);
        }

        // Backdrop click.
        const backdrop = document.querySelector('.komix-backdrop');
        if (backdrop) {
            backdrop.addEventListener('click', closePalette);
        }

        // Send button.
        const btn = sendBtn();
        if (btn) {
            btn.addEventListener('click', function () {
                const inp = input();
                if (inp && inp.value.trim()) {
                    sendMessage(inp.value.trim());
                    inp.value = '';
                    autoResize(inp);
                }
            });
        }

        // Textarea: Enter sends, Shift+Enter adds newline.
        const inp = input();
        if (inp) {
            inp.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const val = inp.value.trim();
                    if (val) {
                        sendMessage(val);
                        inp.value = '';
                        autoResize(inp);
                    }
                }
            });

            inp.addEventListener('input', function () {
                autoResize(inp);
                saveDraft();
            });
        }

        // Memory panel.
        const memoryBtn = $('komix-memory-btn');
        if (memoryBtn) {
            memoryBtn.addEventListener('click', openMemoryPanel);
        }
        const memoryClose = $('komix-memory-close');
        if (memoryClose) {
            memoryClose.addEventListener('click', closeMemoryPanel);
        }
        const memoryAdd = $('komix-memory-add');
        if (memoryAdd) {
            memoryAdd.addEventListener('click', addMemory);
        }
        const memoryInput = $('komix-memory-input');
        if (memoryInput) {
            memoryInput.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    addMemory();
                }
            });
        }

        // Welcome prompt chips — click to fill input and send.
        document.querySelectorAll('.komix-prompt-chip').forEach(chip => {
            chip.addEventListener('click', function () {
                const prompt = this.getAttribute('data-prompt');
                if (!prompt) return;
                const inp = input();
                if (inp) {
                    inp.value = prompt;
                    autoResize(inp);
                    sendMessage(prompt);
                    inp.value = '';
                    autoResize(inp);
                }
            });
        });

        // Scroll-to-bottom button.
        const scrollBtnEl = scrollBtn();
        const logElRef = logEl();
        if (scrollBtnEl && logElRef) {
            const onScroll = function () {
                const nearBottom = (logElRef.scrollHeight - logElRef.scrollTop - logElRef.clientHeight) < 120;
                scrollBtnEl.classList.toggle('visible', !nearBottom);
            };
            logElRef.addEventListener('scroll', onScroll);
            scrollBtnEl.addEventListener('click', function () {
                logElRef.scrollTo({ top: logElRef.scrollHeight, behavior: 'smooth' });
            });
            onScroll();
        }

        // Initial load: chats, memory, restore last active chat.
        loadChats().then(function () {
            loadMemory();
            if (activeChatId) {
                selectChat(activeChatId);
            }
        });
    });

})();
