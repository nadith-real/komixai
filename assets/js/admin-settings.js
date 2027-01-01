(function() {
    // Tab switching.
    document.querySelectorAll('.komix-tabs .nav-tab').forEach(function(tab) {
        tab.addEventListener('click', function(e) {
            e.preventDefault();
            document.querySelectorAll('.komix-tabs .nav-tab').forEach(function(t) { t.classList.remove('nav-tab-active'); });
            document.querySelectorAll('.komix-tab-content').forEach(function(c) { c.style.display = 'none'; });
            this.classList.add('nav-tab-active');
            var targetId = this.getAttribute('data-tab');
            var targetEl = document.getElementById(targetId);
            if (targetEl) targetEl.style.display = '';
        });
    });

    // Provider field toggle (LLM tab).
    var providerSelect = document.getElementById('llm_provider');
    if (providerSelect) {
        var providers = ['openai', 'anthropic', 'gemini', 'cloudflare', 'openrouter', 'coarena'];
        providers.forEach(function(p) {
            document.querySelectorAll('.komix-provider-' + p).forEach(function(el) {
                var tr = el.closest('tr');
                if (tr) tr.setAttribute('data-provider', p);
            });
        });

        function toggleProviderFields() {
            var selected = providerSelect.value;
            document.querySelectorAll('tr[data-provider]').forEach(function(row) {
                row.style.display = row.getAttribute('data-provider') === selected ? '' : 'none';
            });
        }

        providerSelect.addEventListener('change', toggleProviderFields);
        toggleProviderFields();
    }

    // Provider field toggle (Image tab).
    var imageProviderSelect = document.getElementById('image_gen_provider');
    if (imageProviderSelect) {
        var imageProviders = ['gemini', 'openai_dalle'];
        imageProviders.forEach(function(p) {
            document.querySelectorAll('.komix-image-provider-' + p).forEach(function(el) {
                var tr = el.closest('tr');
                if (tr) tr.setAttribute('data-image-provider', p);
            });
        });

        function toggleImageProviderFields() {
            var selected = imageProviderSelect.value;
            document.querySelectorAll('tr[data-image-provider]').forEach(function(row) {
                row.style.display = row.getAttribute('data-image-provider') === selected ? '' : 'none';
            });
        }

        imageProviderSelect.addEventListener('change', toggleImageProviderFields);
        toggleImageProviderFields();
    }
})();

// Telegram logic
(function() {
    function telegramApi(action) {
        var botToken = '';
        var tokenInput = document.getElementById('telegram_bot_token');
        if (tokenInput) {
            botToken = tokenInput.value;
        }

        return fetch(wpApiSettings.root + 'komix-ai/v1/telegram/setup', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-WP-Nonce': wpApiSettings.nonce
            },
            body: JSON.stringify({ action: action, bot_token: botToken })
        }).then(function(r) { return r.json(); });
    }

    function telegramSetup(action) {
        var status = document.getElementById('komix-telegram-status');
        if (!status) return;
        status.textContent = 'Processing...';
        status.style.color = '#666';
        telegramApi(action).then(function(data) {
            status.textContent = data.message || (data.success ? 'Done!' : 'Failed.');
            status.style.color = data.success ? 'green' : 'red';
            setTimeout(loadStatus, 1000);
        }).catch(function() {
            status.textContent = 'Request failed.';
            status.style.color = 'red';
        });
    }

    function loadStatus() {
        var infoBox  = document.getElementById('komix-telegram-info');
        var badge    = document.getElementById('komix-tg-badge');
        var botName  = document.getElementById('komix-tg-bot');
        var details  = document.getElementById('komix-tg-details');
        var errorDiv = document.getElementById('komix-tg-error');

        if (!infoBox) return; // Only process if we're on a page with telegram settings

        telegramApi('status').then(function(data) {
            infoBox.style.display = 'block';

            if (!data.success) {
                badge.textContent = '❌ Error';
                badge.style.background = '#d63638';
                details.textContent = data.message || 'Cannot reach Telegram API.';
                return;
            }

            if (data.bot_username) {
                botName.textContent = '@' + data.bot_username;
            }

            if (data.status === 'connected') {
                badge.textContent = '✅ Connected';
                badge.style.background = '#00a32a';
                details.innerHTML = 'Webhook: <code style="font-size:11px;">' + data.webhook_url + '</code>';
                if (data.pending_count > 0) {
                    details.innerHTML += ' (' + data.pending_count + ' pending)';
                }
                errorDiv.style.display = 'none';
            } else if (data.status === 'error') {
                badge.textContent = '⚠️ Error';
                badge.style.background = '#dba617';
                details.innerHTML = 'Webhook: <code style="font-size:11px;">' + data.webhook_url + '</code>';
                errorDiv.style.display = 'block';
                errorDiv.textContent = '⚠ Last error: ' + data.last_error;
            } else {
                badge.textContent = '🔌 Disconnected';
                badge.style.background = '#787c82';
                details.textContent = 'No webhook registered. Click "Register Webhook" to connect.';
                errorDiv.style.display = 'none';
            }
        }).catch(function() {
            infoBox.style.display = 'block';
            badge.textContent = '❓ Unknown';
            badge.style.background = '#787c82';
            details.textContent = 'Could not check status.';
        });
    }

    var regBtn = document.getElementById('komix-telegram-register');
    var rmBtn  = document.getElementById('komix-telegram-remove');
    if (regBtn) regBtn.addEventListener('click', function() { telegramSetup('register'); });
    if (rmBtn)  rmBtn.addEventListener('click', function() { telegramSetup('remove'); });

    if (typeof wpApiSettings !== 'undefined') {
        if (document.getElementById('komix-telegram-info')) {
            loadStatus();
        }
    } else {
        document.addEventListener('DOMContentLoaded', function() {
            if (typeof wpApiSettings !== 'undefined' && document.getElementById('komix-telegram-info')) {
                loadStatus();
            }
        });
    }
})();

// Memory manager (settings > Memory tab)
(function () {
    function memoryRoot() {
        return (typeof wpApiSettings !== 'undefined') ? wpApiSettings.root + 'komix-ai/v1/' : '';
    }
    function memoryNonce() {
        return (typeof wpApiSettings !== 'undefined') ? wpApiSettings.nonce : '';
    }
    function escapeHtml(s) {
        var d = document.createElement('div'); d.textContent = s || ''; return d.innerHTML;
    }
    function escapeAttr(s) { return escapeHtml(s); }

    function listMemory() {
        var list = document.getElementById('komix-memory-list');
        if (!list) return;
        fetch(memoryRoot() + 'memory', { headers: { 'X-WP-Nonce': memoryNonce() } })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!data.success) {
                    list.innerHTML = '<div class="komix-memory-empty">' + (data.message || 'Could not load memory.') + '</div>';
                    return;
                }
                var entries = data.memory || [];
                if (entries.length === 0) {
                    list.innerHTML = '<div class="komix-memory-empty">No memories yet. Add a fact above.</div>';
                    return;
                }
                list.innerHTML = entries.map(function (e) {
                    return '<div class="komix-memory-item">' +
                        '<div class="komix-memory-item-text">' + escapeHtml(e.text || '') + '</div>' +
                        '<button type="button" class="komix-memory-item-delete" data-id="' + escapeAttr(e.id || '') + '" title="Remove">&times;</button>' +
                    '</div>';
                }).join('');
                list.querySelectorAll('.komix-memory-item-delete').forEach(function (btn) {
                    btn.addEventListener('click', function () { deleteMemory(this.getAttribute('data-id')); });
                });
            }).catch(function () {
                list.innerHTML = '<div class="komix-memory-empty">Could not load memory.</div>';
            });
    }

    function addMemory() {
        var input = document.getElementById('komix-memory-input');
        if (!input) return;
        var text = input.value.trim();
        if (!text) return;
        fetch(memoryRoot() + 'memory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': memoryNonce() },
            body: JSON.stringify({ text: text })
        }).then(function (r) { return r.json(); }).then(function (data) {
            if (data.success) { input.value = ''; listMemory(); }
        }).catch(function () {});
    }

    function deleteMemory(id) {
        fetch(memoryRoot() + 'memory/' + encodeURIComponent(id), {
            method: 'DELETE',
            headers: { 'X-WP-Nonce': memoryNonce() }
        }).then(function (r) { return r.json(); }).then(function (data) {
            if (data.success) listMemory();
        }).catch(function () {});
    }

    function clearMemory() {
        if (!confirm('Clear all memory entries? This cannot be undone.')) return;
        fetch(memoryRoot() + 'memory', {
            method: 'DELETE',
            headers: { 'X-WP-Nonce': memoryNonce() }
        }).then(function (r) { return r.json(); }).then(function (data) {
            if (data.success) listMemory();
        }).catch(function () {});
    }

    function initMemory() {
        if (!document.getElementById('komix-memory-list')) return;
        var addBtn = document.getElementById('komix-memory-add-btn');
        var clearBtn = document.getElementById('komix-memory-clear');
        var input = document.getElementById('komix-memory-input');
        if (addBtn) addBtn.addEventListener('click', addMemory);
        if (clearBtn) clearBtn.addEventListener('click', clearMemory);
        if (input) input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); addMemory(); }
        });
        listMemory();
    }

    if (typeof wpApiSettings !== 'undefined') {
        initMemory();
    } else {
        document.addEventListener('DOMContentLoaded', function () {
            if (typeof wpApiSettings !== 'undefined') initMemory();
        });
    }
})();

// Discord logic
(function() {
    function discordApi(action) {
        return fetch(wpApiSettings.root + 'komix-ai/v1/discord/setup', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-WP-Nonce': wpApiSettings.nonce
            },
            body: JSON.stringify({ action: action })
        }).then(function(r) { return r.json(); });
    }

    function discordSetup(action) {
        var status = document.getElementById('komix-discord-status');
        if (!status) return;
        status.textContent = 'Processing...';
        status.style.color = '#666';
        discordApi(action).then(function(data) {
            status.textContent = data.message || (data.success ? 'Done!' : 'Failed.');
            status.style.color = data.success ? 'green' : 'red';
            setTimeout(loadStatus, 1000);
        }).catch(function() {
            status.textContent = 'Request failed.';
            status.style.color = 'red';
        });
    }

    function loadStatus() {
        var infoBox = document.getElementById('komix-discord-info');
        var badge   = document.getElementById('komix-dc-badge');
        var botName = document.getElementById('komix-dc-bot');
        var details = document.getElementById('komix-dc-details');

        if (!infoBox) return; // Only process if we're on a page with discord settings

        discordApi('status').then(function(data) {
            infoBox.style.display = 'block';

            if (!data.success) {
                badge.textContent = 'ERROR';
                badge.style.background = '#d63638';
                details.textContent = data.message || 'Cannot read Discord status.';
                return;
            }

            if (data.status === 'connected') {
                badge.textContent = 'CONNECTED';
                badge.style.background = '#00a32a';
            } else {
                badge.textContent = 'DISCONNECTED';
                badge.style.background = '#787c82';
            }

            botName.textContent = data.bot_name ? ('@' + data.bot_name) : 'Bot not detected';
            var commandText = data.command_registered ? 'registered' : 'not registered';
            var scope = data.command_scope === 'guild' ? 'guild' : 'global';

            // Clear previous content
            while (details.firstChild) {
                details.removeChild(details.firstChild);
            }

            // "Slash command is ..." line
            var mainText = 'Slash command is ' + commandText + ' (' + scope + ' scope).';
            details.appendChild(document.createTextNode(mainText));

            // Interaction endpoint line (if present)
            if (data.interaction_url) {
                details.appendChild(document.createElement('br'));
                details.appendChild(document.createTextNode('Interaction endpoint: '));
                var endpointCode = document.createElement('code');
                endpointCode.style.fontSize = '11px';
                endpointCode.textContent = data.interaction_url;
                details.appendChild(endpointCode);
            }

            // Guild ID line (if present)
            if (data.guild_id) {
                details.appendChild(document.createElement('br'));
                details.appendChild(document.createTextNode('Guild ID: '));
                var guildCode = document.createElement('code');
                guildCode.style.fontSize = '11px';
                guildCode.textContent = data.guild_id;
                details.appendChild(guildCode);
            }
        }).catch(function() {
            infoBox.style.display = 'block';
            badge.textContent = 'UNKNOWN';
            badge.style.background = '#787c82';
            details.textContent = 'Could not check status.';
        });
    }

    var regBtn = document.getElementById('komix-discord-register');
    var rmBtn  = document.getElementById('komix-discord-remove');
    if (regBtn) regBtn.addEventListener('click', function() { discordSetup('register'); });
    if (rmBtn)  rmBtn.addEventListener('click', function() { discordSetup('remove'); });

    if (typeof wpApiSettings !== 'undefined') {
        if (document.getElementById('komix-discord-info')) {
            loadStatus();
        }
    } else {
        document.addEventListener('DOMContentLoaded', function() {
            if (typeof wpApiSettings !== 'undefined' && document.getElementById('komix-discord-info')) {
                loadStatus();
            }
        });
    }
})();
