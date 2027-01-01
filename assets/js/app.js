/**
 * KOMIX AI — Chat UI
 *
 * Grey-brown / white-text Claude-inspired chat.
 * Sidebar multi-chat, model selector, SSE streaming, action cards,
 * code blocks, and last-active-chat restoration.
 */
(function () {
    'use strict';

    /* ------------------------------------------------------------------ */
    /* State                                                               */
    /* ------------------------------------------------------------------ */
    const STORAGE_PREFIX  = 'komix_';
    const KEY_ACTIVE_CHAT = STORAGE_PREFIX + 'active_chat';
    const KEY_DRAFT_INPUT = STORAGE_PREFIX + 'draft_input';
    const KEY_MODEL       = STORAGE_PREFIX + 'model';

    let chats         = [];
    let activeChatId  = null;
    let sessionId     = null;
    let isProcessing  = false;
    let currentModel  = null; // { provider, label, model }

    /* ------------------------------------------------------------------ */
    /* DOM References                                                      */
    /* ------------------------------------------------------------------ */
    const $ = (id) => document.getElementById(id);
    const palette    = () => $('komix-command-palette');
    const input      = () => $('komix-input');
    const sendBtn    = () => $('komix-send');
    const logEl      = () => $('komix-log');
    const actionsEl  = () => $('komix-actions');
    const chatListEl = () => $('komix-chat-list');
    const welcomeEl  = () => $('komix-welcome');
    const scrollBtn  = () => $('komix-scroll-bottom');
    const modelSel    = () => $('komix-model-selector');
    const modelBtn    = () => $('komix-model-btn');
    const modelMenu   = () => $('komix-model-menu');
    const modelNameEl = () => $('komix-model-name');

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
            headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': komixData.nonce },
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
            headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': komixData.nonce },
            body: JSON.stringify(body || {}),
        });
        return res.json();
    }

    /* ------------------------------------------------------------------ */
    /* localStorage                                                        */
    /* ------------------------------------------------------------------ */
    function saveDraft() {
        try {
            const inp = input();
            if (inp) localStorage.setItem(KEY_DRAFT_INPUT, inp.value);
        } catch (e) {}
    }
    function restoreDraft() {
        try {
            const saved = localStorage.getItem(KEY_DRAFT_INPUT);
            const inp = input();
            if (saved && inp) { inp.value = saved; autoResize(inp); }
        } catch (e) {}
    }
    function saveActiveChat() {
        try { if (activeChatId) localStorage.setItem(KEY_ACTIVE_CHAT, activeChatId); } catch (e) {}
    }
    function getSavedActiveChat() {
        try { return localStorage.getItem(KEY_ACTIVE_CHAT); } catch (e) { return null; }
    }

    /* ------------------------------------------------------------------ */
    /* Toggle / shortcuts                                                  */
    /* ------------------------------------------------------------------ */
    function openPalette() {
        const el = palette();
        if (!el) return;
        el.style.display = 'flex';
        setTimeout(() => input()?.focus(), 100);
    }
    function closePalette() {
        const el = palette();
        if (el) el.style.display = 'none';
    }
    function togglePalette() {
        const el = palette();
        if (!el) return;
        el.style.display === 'none' ? openPalette() : closePalette();
    }
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { closePalette(); return; }
        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
        const modifier = isMac ? e.metaKey : e.ctrlKey;
        const isToggleKey =
            (modifier && e.key.toLowerCase() === 'g' && !e.shiftKey && !e.altKey) ||
            (modifier && e.key.toLowerCase() === 'i' && !e.shiftKey && !e.altKey) ||
            (modifier && e.shiftKey && e.key.toLowerCase() === 'k' && !e.altKey);
        if (isToggleKey) { e.preventDefault(); togglePalette(); }
    });

    /* ------------------------------------------------------------------ */
    /* Model selector                                                       */
    /* ------------------------------------------------------------------ */
    function buildModelMenu() {
        const menu = modelMenu();
        const sel = modelSel();
        if (!menu || !sel) return;

        const models = (komixData && komixData.models) ? komixData.models : [];
        if (models.length === 0) {
            if (modelNameEl()) modelNameEl().textContent = 'No model';
            return;
        }

        // Restore saved selection or use the active model from settings.
        let saved = null;
        try {
            const raw = localStorage.getItem(KEY_MODEL);
            if (raw) saved = JSON.parse(raw);
        } catch (e) {}

        currentModel = saved && models.find(m => m.provider === saved.provider && m.model === saved.model)
            ? saved
            : (komixData.activeModel && models.find(m => m.provider === komixData.activeModel.provider))
                ? komixData.activeModel
                : models[0];

        if (modelNameEl()) modelNameEl().textContent = currentModel.label;

        menu.innerHTML = '';
        models.forEach(m => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'komix-model-opt' + (m.provider === currentModel.provider && m.model === currentModel.model ? ' selected' : '');
            btn.innerHTML = '<span>' + escapeHtml(m.label) + '</span><span class="check">✓</span>';
            btn.addEventListener('click', () => selectModel(m));
            menu.appendChild(btn);
        });
    }

    function selectModel(m) {
        currentModel = m;
        if (modelNameEl()) modelNameEl().textContent = m.label;
        try { localStorage.setItem(KEY_MODEL, JSON.stringify(m)); } catch (e) {}
        [...modelMenu().children].forEach(c => {
            c.classList.toggle('selected', c.querySelector('span').textContent === m.label);
        });
        modelSel().classList.remove('open');
    }

    /* ------------------------------------------------------------------ */
    /* Chat list                                                           */
    /* ------------------------------------------------------------------ */
    async function loadChats() {
        const data = await apiGet('chats').catch(() => ({}));
        if (!data.success) return addError(data.message || 'Could not load the chat list.');
        if (data.success) {
            chats = data.chats || [];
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
            list.innerHTML = '<div class="komix-chat-list-label">Recent</div><div class="komix-chat-empty">No chats yet</div>';
            return;
        }

        list.innerHTML = '<div class="komix-chat-list-label">Recent</div>' +
            chats.map(chat => {
                const active = chat.id === activeChatId ? ' active' : '';
                return `
                    <div class="komix-chat-item${active}" data-chat-id="${escapeAttr(chat.id)}">
                        <div class="komix-chat-item-title">${escapeHtml(chat.title || 'New Chat')}</div>
                        <div class="komix-chat-item-preview">${escapeHtml(chat.preview || '')}</div>
                        <div class="komix-chat-item-time">${escapeHtml(timeAgo(chat.updated_at))}</div>
                        <button class="komix-chat-item-delete" data-delete-id="${escapeAttr(chat.id)}" title="Delete">&times;</button>
                    </div>
                `;
            }).join('');

        list.querySelectorAll('.komix-chat-item').forEach(item => {
            item.addEventListener('click', function (e) {
                if (e.target.closest('.komix-chat-item-delete')) return;
                selectChat(this.getAttribute('data-chat-id'));
            });
        });
        list.querySelectorAll('.komix-chat-item-delete').forEach(btn => {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                deleteChat(this.getAttribute('data-delete-id'));
            });
        });
    }

    let selectionVersion = 0;
    let loadingChat = false;
    async function selectChat(chatId) {
        if (isProcessing) return;
        loadingChat = true;
        const selection = ++selectionVersion;
        const previous = activeChatId;
        const data = await apiGet('chats/' + encodeURIComponent(chatId)).catch(() => ({}));
        if (selection !== selectionVersion) return;
        loadingChat = false;
        if (previous !== activeChatId || isProcessing) return;
        if (data.success && data.chat) {
            activeChatId = chatId;
            sessionId = chatId;
            saveActiveChat();
            renderChatList();
            renderHistory(data.chat.messages || []);
            for (const [id, action] of Object.entries(data.chat.pending_actions || {})) {
                if (action.expires_at && action.expires_at * 1000 <= Date.now()) continue;
                renderActionCard({ ...action, action_id: id, message: action.message || action.tool_name });
            }
            scrollToBottom();
        } else {
            return addError(data.message || 'Could not load this chat. Please try again.');
        }
        restoreDraft();
    }

    async function createChat() {
        if (isProcessing) return;
        const data = await apiPost('chats');
        if (!data.success) return addError(data.message || 'Could not create chat.');
        if (data.success && data.chat) {
            chats.unshift({
                id: data.chat.id, title: data.chat.title, preview: '',
                message_count: 0, updated_at: Date.now() / 1000,
            });
            activeChatId = data.chat.id;
            sessionId = data.chat.id;
            saveActiveChat();
            clearLog();
            renderChatList();
            input()?.focus();
        }
    }

    async function deleteChat(chatId) {
        if (isProcessing) return;
        const data = await apiDelete('chats/' + encodeURIComponent(chatId));
        if (!data.success) return addError(data.message || 'Could not delete chat.');
        if (data.success) {
            chats = chats.filter(c => c.id !== chatId);
            if (activeChatId === chatId) {
                activeChatId = null;
                sessionId = null;
                clearLog();
                if (chats.length > 0) selectChat(chats[0].id);
            }
            renderChatList();
        }
    }

    /* ------------------------------------------------------------------ */
    /* History rendering                                                   */
    /* ------------------------------------------------------------------ */
    function renderHistory(messages) {
        if (actionsEl()) actionsEl().replaceChildren();
        const inner = logInner();
        if (!inner) return;
        inner.innerHTML = '';

        messages.forEach(msg => {
            const role = msg.role || '';
            if (role === 'system') return;

            if (role === 'user') {
                const content = isString(msg.content) ? msg.content : '';
                if (content) addMessage('user', content);
            } else if (role === 'assistant') {
                if (msg.tool_calls && msg.tool_calls.length > 0) {
                    msg.tool_calls.forEach(tc => {
                        const call = tc.function || tc;
                        addStep('🔧', call.name || 'tool_call',
                            typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments, null, 2));
                    });
                }
                const content = isString(msg.content) ? msg.content : '';
                if (content) addMessage('ai', content);
            } else if (role === 'tool') {
                const name = msg.tool_name || 'tool';
                let result = msg.content;
                if (!isString(result)) result = JSON.stringify(result, null, 2);
                addStep(msg.success === false ? '❌' : '✅', name + ' result', result);
            }
        });
        updateWelcome();
    }

    function logInner() {
        const log = logEl();
        if (!log) return null;
        let inner = log.querySelector('.komix-messages-inner');
        if (!inner) {
            inner = document.createElement('div');
            inner.className = 'komix-messages-inner';
            log.appendChild(inner);
        }
        return inner;
    }

    function clearLog() {
        const log = logEl();
        if (log) {
            const welcome = welcomeEl();
            if (welcome) log.prepend(welcome);
            log.querySelectorAll('.komix-messages-inner').forEach(n => n.remove());
        }
        const actions = actionsEl();
        if (actions) actions.innerHTML = '';
        // Re-add welcome element (it was removed from the container).
        reattachWelcome();
        updateWelcome();
    }

    function reattachWelcome() {
        const log = logEl();
        if (!log || !welcomeEl()) return;
        if (log.contains(welcomeEl())) return;
        const welcome = welcomeEl();
        const inner = logInner();
        if (inner) inner.appendChild(welcome);
        else log.appendChild(welcome);
    }

    function updateWelcome() {
        const welcome = welcomeEl();
        const log = logEl();
        if (!welcome || !log) return;
        const hasEntries = log.querySelector('.komix-msg, .komix-action-card');
        welcome.style.display = hasEntries ? 'none' : 'flex';
    }

    /* ------------------------------------------------------------------ */
    /* Message rendering                                                    */
    /* ------------------------------------------------------------------ */
    function addMessage(kind, text) {
        const inner = logInner();
        if (!inner) return;
        const el = document.createElement('div');
        el.className = 'komix-msg ' + (kind === 'user' ? 'user' : 'ai');
        const avatar = kind === 'user' ? 'Y' : '✦';
        const role = kind === 'user' ? '' : '<div class="komix-msg-role">KOMIX AI</div>';
        const body = kind === 'user' ? escapeHtml(text) : renderMarkdown(text);

        el.innerHTML =
            '<div class="komix-msg-avatar ' + kind + '">' + avatar + '</div>' +
            '<div class="komix-msg-body">' + role +
            '<div class="komix-msg-content">' + body + '</div>' +
            (kind === 'ai' ? messageActions() : '') +
            '</div>';

        bindCodeCopy(el);
        if (kind === 'ai') bindMessageActions(el, text);
        inner.appendChild(el);
        scrollToBottom();
        updateWelcome();
    }

    function messageActions() {
        return '<div class="komix-msg-actions">' +
            '<button type="button" class="komix-msg-action-btn" title="Copy">⧉ Copy</button>' +
            '<button type="button" class="komix-msg-action-btn" title="Regenerate">↻ Regenerate</button>' +
        '</div>';
    }

    function bindMessageActions(el, text) {
        const actions = el.querySelector('.komix-msg-actions');
        if (!actions) return;
        actions.querySelector('[title="Copy"]').addEventListener('click', () => {
            if (navigator.clipboard) {
                navigator.clipboard.writeText(text);
                const btn = actions.querySelector('[title="Copy"]');
                const o = btn.textContent; btn.textContent = '✓ Copied';
                setTimeout(() => { btn.textContent = o; }, 1500);
            }
        });
        actions.querySelector('[title="Regenerate"]').addEventListener('click', () => {
            // Regenerate: drop the last AI message and re-run the last user message.
            el.remove();
            updateWelcome();
            if (lastUserMessage) regenerate(lastUserMessage);
        });
    }

    function addStep(icon, summary, body) {
        const inner = logInner();
        if (!inner) return;
        const el = document.createElement('div');
        el.className = 'komix-msg ai';
        el.innerHTML =
            '<div class="komix-msg-avatar ai">⚙</div>' +
            '<div class="komix-msg-body">' +
            '<div class="komix-step"><details><summary><span class="komix-step-icon">' + icon + '</span> ' +
            escapeHtml(summary) + '</summary><div class="komix-step-body">' + escapeHtml(body) + '</div></details></div>' +
            '</div>';
        inner.appendChild(el);
        scrollToBottom();
        updateWelcome();
    }

    /* ------------------------------------------------------------------ */
    /* Markdown rendering                                                   */
    /* ------------------------------------------------------------------ */

    /**
     * Render markdown (bold, italic, headers, lists, tables, links, code
     * blocks, etc.) into safe HTML. All text is escaped first; only known
     * safe tags are emitted. Code-block contents are never markdown-processed.
     */
    function renderMarkdown(text) {
        const parts = String(text).split(/```/);
        let html = '';
        for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            if (i % 2 === 1) {
                let code = part, lang = '';
                const nl = code.indexOf('\n');
                if (nl > 0 && /^[a-zA-Z0-9_+-]+$/.test(code.substring(0, nl).trim())) {
                    lang = code.substring(0, nl).trim();
                    code = code.substring(nl + 1);
                }
                code = code.replace(/\n$/, '');
                html += '<div class="komix-code-block"><div class="komix-code-head"><span>' + escapeHtml(lang || 'code') +
                        '</span><button type="button" class="komix-code-copy">Copy</button></div><pre>' + escapeHtml(code) + '</pre></div>';
            } else {
                html += renderMarkdownBlock(part);
            }
        }
        return html;
    }

    function renderMarkdownBlock(text) {
        const lines = String(text).split('\n');
        let html = '';
        let i = 0;
        let inUl = false, inOl = false, inQuote = false;

        function closeBlocks() {
            if (inUl) { html += '</ul>'; inUl = false; }
            if (inOl) { html += '</ol>'; inOl = false; }
            if (inQuote) { html += '</blockquote>'; inQuote = false; }
        }

        function isPlainLine(line) {
            return !/^\s*$/.test(line)
                && !/^\s*([-*_])\1{2,}\s*$/.test(line)
                && !/^#{1,6}\s+/.test(line)
                && !/^\s*\|.*\|\s*$/.test(line)
                && !/^\s*>\s?/.test(line)
                && !/^\s*[-*+]\s+/.test(line)
                && !/^\s*\d+[.)]\s+/.test(line);
        }

        while (i < lines.length) {
            const line = lines[i];
            const next = lines[i + 1];

            // Blank line — close open blocks.
            if (/^\s*$/.test(line)) { closeBlocks(); i++; continue; }

            // Horizontal rule.
            if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { closeBlocks(); html += '<hr />'; i++; continue; }

            // Header.
            const h = line.match(/^(#{1,6})\s+(.*)$/);
            if (h) {
                closeBlocks();
                const level = h[1].length;
                html += '<h' + level + '>' + renderInline(h[2]) + '</h' + level + '>';
                i++; continue;
            }

            // Table (header row + separator row).
            if (/^\s*\|.*\|\s*$/.test(line) && next && /^\s*\|?[\s:|-]+\|?\s*$/.test(next) && /-/.test(next)) {
                closeBlocks();
                const tbl = renderTable(lines, i);
                html += tbl.html;
                i = tbl.next;
                continue;
            }

            // Blockquote.
            if (/^\s*>\s?/.test(line)) {
                if (!inQuote) { closeBlocks(); html += '<blockquote>'; inQuote = true; }
                html += '<p>' + renderInline(line.replace(/^\s*>\s?/, '')) + '</p>';
                i++; continue;
            }

            // Unordered list.
            const ul = line.match(/^\s*[-*+]\s+(.*)$/);
            if (ul) {
                if (!inUl) { closeBlocks(); html += '<ul>'; inUl = true; }
                html += '<li>' + renderInline(ul[1]) + '</li>';
                i++; continue;
            }

            // Ordered list.
            const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
            if (ol) {
                if (!inOl) { closeBlocks(); html += '<ol>'; inOl = true; }
                html += '<li>' + renderInline(ol[1]) + '</li>';
                i++; continue;
            }

            // Paragraph — collect consecutive plain lines.
            closeBlocks();
            let para = '';
            while (i < lines.length && isPlainLine(lines[i])) {
                para += (para ? '<br>' : '') + renderInline(lines[i]);
                i++;
            }
            html += '<p>' + para + '</p>';
        }
        closeBlocks();
        return html;
    }

    function renderTable(lines, start) {
        const header = splitTableRow(lines[start]);
        const rows = [];
        let i = start + 2;
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]) && !/^\s*$/.test(lines[i])) {
            rows.push(splitTableRow(lines[i]));
            i++;
        }
        let html = '<div class="komix-table-wrap"><table><thead><tr>';
        header.forEach(function (c) { html += '<th>' + renderInline(c) + '</th>'; });
        html += '</tr></thead><tbody>';
        rows.forEach(function (r) {
            html += '<tr>';
            r.forEach(function (c) { html += '<td>' + renderInline(c) + '</td>'; });
            html += '</tr>';
        });
        html += '</tbody></table></div>';
        return { html: html, next: i };
    }

    function splitTableRow(line) {
        return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(function (c) { return c.trim(); });
    }

    function renderInline(text) {
        // Escape HTML first (content is untrusted LLM output).
        let t = escapeHtml(text);

        // Protect inline code, images, and links as placeholders BEFORE running
        // bold/italic/strikethrough. Generated HTML (e.g. target="_blank") and
        // the placeholder tokens themselves contain underscores/asterisks that
        // would otherwise be mangled by the italic/bold regexes.
        const codes = [];
        const images = [];
        const links = [];

        // Inline code: `code`
        t = t.replace(/`([^`]+)`/g, function (m, code) {
            codes.push(code);
            return '@@KOMIXCODE' + (codes.length - 1) + '@@';
        });

        // Images: ![alt](url)
        t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, src) {
            const s = safeUrl(src);
            images.push(s ? '<img src="' + s + '" alt="' + alt + '" />' : alt);
            return '@@KOMIXIMG' + (images.length - 1) + '@@';
        });

        // Links: [text](url)
        t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, href) {
            const s = safeUrl(href);
            links.push(s ? '<a href="' + s + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label);
            return '@@KOMIXLNK' + (links.length - 1) + '@@';
        });

        // Bold.
        t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        t = t.replace(/__([^_]+)__/g, '<strong>$1</strong>');

        // Italic (avoid matching ** / __).
        t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
        t = t.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');

        // Strikethrough.
        t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');

        // Restore protected tokens (placeholders contain no markdown chars,
        // so the regexes above left them untouched).
        links.forEach(function (html, idx) {
            t = t.replace('@@KOMIXLNK' + idx + '@@', html);
        });
        images.forEach(function (html, idx) {
            t = t.replace('@@KOMIXIMG' + idx + '@@', html);
        });
        codes.forEach(function (code, idx) {
            t = t.replace('@@KOMIXCODE' + idx + '@@', '<code>' + code + '</code>');
        });

        return t;
    }

    function safeUrl(url) {
        const u = String(url).trim();
        if (/^(https?:|mailto:)/i.test(u)) return u;
        if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) return u; // relative, no protocol
        return '#'; // reject javascript:, data:, etc.
    }

    function bindCodeCopy(el) {
        el.querySelectorAll('.komix-code-copy').forEach(btn => {
            btn.addEventListener('click', function () {
                const pre = this.closest('.komix-code-block').querySelector('pre');
                if (pre && navigator.clipboard) {
                    navigator.clipboard.writeText(pre.textContent);
                    const o = this.textContent; this.textContent = '✓ Copied';
                    setTimeout(() => { this.textContent = o; }, 1500);
                }
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* Action cards                                                        */
    /* ------------------------------------------------------------------ */
    function renderActionCard(confirmation) {
        const container = actionsEl();
        if (!container) return;
        const card = document.createElement('div');
        card.className = 'komix-action-card';
        card.id = 'komix-action-' + confirmation.action_id;

        const params = confirmation.params || {};
        let preview = '';
        const map = [
            ['post_title', 'Title'], ['name', 'Name'], ['post_status', 'Status'], ['status', 'Status'],
        ];
        map.forEach(([key, label]) => {
            if (params[key]) preview += '<strong>' + label + ':</strong> ' + escapeHtml(params[key]) + '<br>';
        });
        if (params.post_content) {
            const t = params.post_content.length > 300 ? params.post_content.substring(0, 300) + '...' : params.post_content;
            preview += '<strong>Content:</strong><br><pre>' + escapeHtml(t) + '</pre>';
        }
        if (params.description) {
            const t = params.description.length > 300 ? params.description.substring(0, 300) + '...' : params.description;
            preview += '<strong>Description:</strong><br><pre>' + escapeHtml(t) + '</pre>';
        }
        if (params.action) preview += '<strong>Action:</strong> ' + escapeHtml(params.action) + '<br>';

        const aid = escapeAttr(confirmation.action_id);
        card.innerHTML =
            '<div class="komix-action-title">🔐 ' + escapeHtml(confirmation.message || '') + '</div>' +
            '<div class="komix-action-body">' + preview + '</div>' +
            '<div class="komix-action-buttons">' +
            '<button type="button" class="komix-btn komix-btn-approve" data-action-id="' + aid + '">✅ Approve</button>' +
            '<button type="button" class="komix-btn komix-btn-reject" data-action-id="' + aid + '">❌ Reject</button>' +
            '</div>';

        card.querySelector('.komix-btn-approve').addEventListener('click', () => handleConfirmation(confirmation.action_id, true));
        card.querySelector('.komix-btn-reject').addEventListener('click', () => handleConfirmation(confirmation.action_id, false));
        container.appendChild(card);
        scrollToBottom();
    }

    /* ------------------------------------------------------------------ */
    /* Typing indicator                                                    */
    /* ------------------------------------------------------------------ */
    let typingEl = null;
    function showTyping() {
        const inner = logInner();
        if (!inner) return;
        removeTyping();
        typingEl = document.createElement('div');
        typingEl.className = 'komix-msg ai';
        typingEl.id = 'komix-typing';
        typingEl.innerHTML =
            '<div class="komix-msg-avatar ai">✦</div>' +
            '<div class="komix-msg-body"><div class="komix-msg-role">KOMIX AI</div>' +
            '<div class="komix-typing-line">Writing<span class="komix-dots"><span></span><span></span><span></span></span></div></div>';
        inner.appendChild(typingEl);
        scrollToBottom();
    }
    function removeTyping() {
        if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);
        typingEl = null;
    }

    /* ------------------------------------------------------------------ */
    /* Send (SSE) + regenerate                                             */
    /* ------------------------------------------------------------------ */
    let lastUserMessage = null;

    async function readChatStream(formData) {
        const res = await fetch(komixData.streamUrl, { method: 'POST', body: formData });
        if (!res.ok || !(res.headers.get('content-type') || '').includes('text/event-stream')) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.data || data.message || 'Request failed.');
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let complete = false;
        while (true) {
            const { done, value } = await reader.read();
            buffer += decoder.decode(value, { stream: !done });
            const lines = buffer.split('\n');
            buffer = done ? '' : lines.pop();
            for (const line of lines) {
                if (!line.startsWith('data: ')) continue;
                const step = JSON.parse(line.slice(6));
                processStreamStep(step);
                if (step.type === 'done') complete = true;
            }
            if (done) break;
        }
        if (!complete) throw new Error('Stream interrupted. Reload the chat before retrying.');
    }

    async function sendMessage(message) {
        if (loadingChat || isProcessing || !message.trim()) return;
        isProcessing = true;
        if (sendBtn()) sendBtn().disabled = true;
        try { localStorage.removeItem(KEY_DRAFT_INPUT); } catch (e) {}

        lastUserMessage = message;
        addMessage('user', message);

        showTyping();
        try {
            const sid = sessionId;
            const formData = new FormData();
            formData.append('action', 'komix_stream_chat');
            formData.append('_nonce', komixData.streamNonce);
            formData.append('message', message);
            if (sid && sid !== 'null') formData.append('session_id', sid);
            if (currentModel) {
                formData.append('provider', currentModel.provider);
                formData.append('model', currentModel.model);
            }

            await readChatStream(formData);
        } catch (err) {
            addError(err.message);
        } finally {
            isProcessing = false;
            removeTyping();
            if (sendBtn()) sendBtn().disabled = false;
            loadChats();
        }
    }

    async function regenerate(message) {
        if (isProcessing) return;
        isProcessing = true;
        if (sendBtn()) sendBtn().disabled = true;
        lastUserMessage = message;
        showTyping();
        // Reuse the same session; the server restores history minus the removed AI reply.
        try {
            const formData = new FormData();
            formData.append('action', 'komix_stream_chat');
            formData.append('_nonce', komixData.streamNonce);
            formData.append('message', message);
            if (sessionId && sessionId !== 'null') formData.append('session_id', sessionId);
            if (currentModel) {
                formData.append('provider', currentModel.provider);
                formData.append('model', currentModel.model);
            }
            await readChatStream(formData);
        } catch (err) {
            addError(err.message);
        } finally {
            isProcessing = false;
            removeTyping();
            if (sendBtn()) sendBtn().disabled = false;
        }
    }

    function processStreamStep(step) {
        if (step.type === 'session') {
            sessionId = step.session_id;
            activeChatId = step.session_id;
            saveActiveChat();
            return;
        }
        if (step.type === 'done') {
            sessionId = step.session_id || sessionId;
            return;
        }
        if (step.type === 'confirmation') {
            removeTyping();
            renderActionCard(step.content);
        } else if (step.type === 'error') {
            removeTyping();
            addError(typeof step.content === 'string' ? step.content : JSON.stringify(step.content));
        } else if (step.type === 'thinking') {
            removeTyping();
            addStep('💭', step.content || 'Thinking…', step.content || '');
        } else if (step.type === 'tool_call') {
            removeTyping();
            const c = step.content || {};
            addStep('🔧', c.name || 'tool_call', typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments, null, 2));
        } else if (step.type === 'observation') {
            removeTyping();
            const c = step.content || {};
            addStep(c.success === false ? '❌' : '✅', c.message || 'Result', typeof c.data === 'string' ? c.data : JSON.stringify(c.data, null, 2));
        } else if (step.type === 'response') {
            removeTyping();
            addMessage('ai', typeof step.content === 'string' ? step.content : JSON.stringify(step.content, null, 2));
        }
    }

    function addError(msg) {
        const inner = logInner();
        if (!inner) return;
        const needsSettings = /API Key|Settings|exceeded.*quota|quota|invalid/i.test(msg);
        const el = document.createElement('div');
        el.className = 'komix-msg ai';
        el.innerHTML =
            '<div class="komix-msg-avatar ai">⚠</div>' +
            '<div class="komix-msg-body">' +
            '<div class="komix-error-msg"><div class="komix-msg-content">' + escapeHtml(msg) +
            (needsSettings ? '<br><a href="' + komixData.settingsUrl + '" class="komix-settings-link">⚙️ Settings</a>' : '') +
            '</div></div></div>';
        inner.appendChild(el);
        scrollToBottom();
        updateWelcome();
    }

    async function handleConfirmation(actionId, approved) {
        const card = document.getElementById('komix-action-' + actionId);
        if (loadingChat || isProcessing || !card) return;
        isProcessing = true;
        card.querySelectorAll('button').forEach(button => button.disabled = true);
        try {
            const res = await fetch(komixData.restUrl + 'agent/confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': komixData.nonce },
                body: JSON.stringify({
                    action_id: actionId, approved: approved, session_id: sessionId,
                }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || 'Request failed.');
            card.remove();
            if (data.steps) {
                for (const step of data.steps) {
                    if (step.type === 'confirmation') renderActionCard(step.content);
                    else if (step.type === 'response') addMessage('ai', typeof step.content === 'string' ? step.content : JSON.stringify(step.content, null, 2));
                    else if (step.type === 'error') addError(typeof step.content === 'string' ? step.content : JSON.stringify(step.content));
                    else if (step.type === 'observation') {
                        const c = step.content || {};
                        addStep(c.success === false ? '❌' : '✅', c.message || 'Result', typeof c.data === 'string' ? c.data : JSON.stringify(c.data, null, 2));
                    }
                }
            }
        } catch (err) {
            addError('Confirmation error: ' + err.message);
        } finally {
            isProcessing = false;
            card.querySelectorAll('button').forEach(button => button.disabled = false);
            loadChats();
        }
    }

    /* ------------------------------------------------------------------ */
    /* Scroll + helpers                                                    */
    /* ------------------------------------------------------------------ */
    function scrollToBottom() {
        const log = logEl();
        if (log) log.scrollTop = log.scrollHeight;
    }

    function setStatus() { /* no top bar in the new design */ }

    function escapeHtml(str) {
        if (typeof str !== 'string') return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }
    function escapeAttr(str) { return escapeHtml(str); }
    function isString(v) { return typeof v === 'string'; }
    function autoResize(el) {
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 160) + 'px';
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
    /* Event Bindings                                                       */
    /* ------------------------------------------------------------------ */
    document.addEventListener('DOMContentLoaded', function () {
        restoreDraft();
        buildModelMenu();

        const newChatBtn = $('komix-new-chat');
        if (newChatBtn) newChatBtn.addEventListener('click', createChat);

        const closeBtn = document.querySelector('.komix-close');
        if (closeBtn) closeBtn.addEventListener('click', closePalette);

        const backdrop = document.querySelector('.komix-backdrop');
        if (backdrop) backdrop.addEventListener('click', closePalette);

        // Model selector toggle.
        const msel = modelSel();
        const mbtn = modelBtn();
        if (msel && mbtn) {
            mbtn.addEventListener('click', (e) => { e.stopPropagation(); msel.classList.toggle('open'); });
            document.addEventListener('click', () => msel.classList.remove('open'));
        }

        // Send.
        const btn = sendBtn();
        if (btn) btn.addEventListener('click', function () {
            const inp = input();
            if (!loadingChat && !isProcessing && inp && inp.value.trim()) {
                sendMessage(inp.value.trim());
                inp.value = '';
                autoResize(inp);
            }
        });

        const inp = input();
        if (inp) {
            inp.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const val = inp.value.trim();
                    if (!loadingChat && !isProcessing && val) { sendMessage(val); inp.value = ''; autoResize(inp); }
                }
            });
            inp.addEventListener('input', function () { autoResize(inp); saveDraft(); });
        }

        // Prompt chips.
        document.querySelectorAll('.komix-prompt-chip').forEach(chip => {
            chip.addEventListener('click', function () {
                const prompt = this.getAttribute('data-prompt');
                if (!prompt) return;
                sendMessage(prompt);
            });
        });

        // Scroll button.
        const sbtn = scrollBtn();
        const logRef = logEl();
        if (sbtn && logRef) {
            const onScroll = function () {
                const near = (logRef.scrollHeight - logRef.scrollTop - logRef.clientHeight) < 120;
                sbtn.classList.toggle('visible', !near);
            };
            logRef.addEventListener('scroll', onScroll);
            sbtn.addEventListener('click', () => logRef.scrollTo({ top: logRef.scrollHeight, behavior: 'smooth' }));
            onScroll();
        }

        // Initial load.
        loadChats().then(function () {
            if (activeChatId) selectChat(activeChatId);
        });
    });

})();
