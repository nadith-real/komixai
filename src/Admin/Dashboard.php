<?php

declare(strict_types=1);

namespace OpenClaw\Admin;

defined('ABSPATH') || exit;

/**
 * Admin Dashboard — enqueues Command Palette assets in WP-Admin only.
 */
class Dashboard {

    public function init(): void {
        add_action('admin_enqueue_scripts', [$this, 'enqueue_assets']);
        add_action('admin_footer', [$this, 'render_command_palette_container']);
    }

    /**
     * Enqueue CSS & JS only in the admin area.
     * This ensures ZERO impact on frontend page load (AC3).
     */
    public function enqueue_assets(): void {
        if (! current_user_can('manage_options')) {
            return;
        }

        wp_enqueue_style(
            'komix-command-palette',
            KOMIX_URL . 'assets/css/command-palette.css',
            [],
            KOMIX_VERSION
        );

        wp_enqueue_script(
            'komix-app',
            KOMIX_URL . 'assets/js/app.js',
            [],
            KOMIX_VERSION,
            true
        );

        wp_localize_script('komix-app', 'komixData', [
            'restUrl'      => esc_url_raw(rest_url('komix-ai/v1/')),
            'nonce'        => wp_create_nonce('wp_rest'),
            'adminUrl'     => admin_url(),
            'settingsUrl'  => admin_url('admin.php?page=komix-settings'),
            'streamUrl'    => admin_url('admin-ajax.php'),
            'streamNonce'  => wp_create_nonce('komix_stream_nonce'),
        ]);
    }

    /**
     * Render the Command Palette container in admin footer.
     */
    public function render_command_palette_container(): void {
        if (! current_user_can('manage_options')) {
            return;
        }
        ?>
        <div id="komix-command-palette" class="komix-overlay" style="display:none;" role="dialog" aria-label="<?php esc_attr_e('KOMIX AI Command Palette', 'komix-ai'); ?>">
            <div class="komix-backdrop"></div>
            <div class="komix-palette">
                <!-- Sidebar -->
                <aside class="komix-sidebar">
                    <div class="komix-sidebar-header">
                        <div class="komix-logo">⚡ KOMIX AI</div>
                        <button class="komix-close" aria-label="Close" title="<?php esc_attr_e('Close', 'komix-ai'); ?>">&times;</button>
                    </div>

                    <button id="komix-new-chat" class="komix-new-chat-btn">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <line x1="12" y1="5" x2="12" y2="19"/>
                            <line x1="5" y1="12" x2="19" y2="12"/>
                        </svg>
                        <?php esc_html_e('New Chat', 'komix-ai'); ?>
                    </button>

                    <div class="komix-chat-list" id="komix-chat-list">
                        <!-- Chat items injected by JS -->
                    </div>

                    <div class="komix-sidebar-footer">
                        <button id="komix-memory-btn" class="komix-memory-btn" title="<?php esc_attr_e('Memory', 'komix-ai'); ?>">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M12 2a7 7 0 0 0-7 7c0 2.4 1.2 4.5 3 5.7V18h8v-3.3c1.8-1.2 3-3.3 3-5.7a7 7 0 0 0-7-7z"/>
                                <line x1="9" y1="18" x2="15" y2="18"/>
                            </svg>
                            <span id="komix-memory-count">0</span>
                        </button>
                        <a href="<?php echo esc_url(admin_url('admin.php?page=komix-settings')); ?>" class="komix-settings-link" title="<?php esc_attr_e('Settings', 'komix-ai'); ?>">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="12" cy="12" r="3"/>
                                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                            </svg>
                        </a>
                    </div>
                </aside>

                <!-- Main panel -->
                <div class="komix-main">
                    <div class="komix-main-header">
                        <div class="komix-chat-title" id="komix-chat-title"><?php esc_html_e('New Chat', 'komix-ai'); ?></div>
                        <div class="komix-status" id="komix-status"><?php esc_html_e('Ready', 'komix-ai'); ?></div>
                    </div>

                    <div id="komix-log" class="komix-log-container">
                        <!-- Welcome / empty state shown when no messages -->
                        <div class="komix-welcome" id="komix-welcome" style="display:none;">
                            <div class="komix-welcome-logo">
                                <span class="komix-welcome-bolt">⚡</span> KOMIX AI
                            </div>
                            <p class="komix-welcome-tagline">Your AI agent that runs real WordPress operations — create posts, manage content, and research the web.</p>
                            <div class="komix-welcome-prompts">
                                <button type="button" class="komix-prompt-chip" data-prompt="Create a new blog post about Da Nang, Vietnam.">
                                    <span class="komix-prompt-chip-icon">✍️</span>
                                    <span>Create a new blog post about Da Nang, Vietnam.</span>
                                </button>
                                <button type="button" class="komix-prompt-chip" data-prompt="List my recent posts and summarize what I've been writing about.">
                                    <span class="komix-prompt-chip-icon">📋</span>
                                    <span>List my recent posts and summarize what I've been writing about.</span>
                                </button>
                                <button type="button" class="komix-prompt-chip" data-prompt="Create a category called Travel and tag a post under it.">
                                    <span class="komix-prompt-chip-icon">🏷️</span>
                                    <span>Create a category called Travel and tag a post under it.</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- Scroll-to-bottom button -->
                    <button id="komix-scroll-bottom" class="komix-scroll-btn" aria-label="Scroll to bottom">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <polyline points="6 9 12 15 18 9"/>
                        </svg>
                    </button>

                    <div id="komix-actions" class="komix-actions-container"></div>

                    <!-- Input pinned to bottom -->
                    <div class="komix-input-area">
                        <textarea id="komix-input"
                                  class="komix-search-input"
                                  rows="1"
                                  placeholder="<?php esc_attr_e('Ask me to do something... (e.g. \"Create a post about Da Nang\")', 'komix-ai'); ?>"
                                  autocomplete="off"></textarea>
                        <button id="komix-send" class="komix-send-btn" aria-label="Send">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>
                            </svg>
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <!-- Memory panel (hidden by default) -->
        <div id="komix-memory-panel" class="komix-memory-panel" style="display:none;">
            <div class="komix-memory-panel-header">
                <span><?php esc_html_e('Memory', 'komix-ai'); ?></span>
                <button class="komix-memory-close" id="komix-memory-close">&times;</button>
            </div>
            <div class="komix-memory-list" id="komix-memory-list"></div>
            <div class="komix-memory-input-area">
                <input type="text" id="komix-memory-input" class="komix-memory-input" placeholder="<?php esc_attr_e('Add a fact to remember...', 'komix-ai'); ?>" />
                <button id="komix-memory-add" class="komix-memory-add-btn" aria-label="Add"><?php esc_html_e('Add', 'komix-ai'); ?></button>
            </div>
        </div>
        <?php
    }
}
