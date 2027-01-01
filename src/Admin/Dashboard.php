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
                <div class="komix-header">
                    <div class="komix-logo">⚡ KOMIX AI</div>
                    <div style="display:flex;align-items:center;gap:4px;">
                        <button id="komix-new-chat" class="komix-new-chat" aria-label="New Chat" title="New Chat">🗑️</button>
                        <button class="komix-close" aria-label="Close">&times;</button>
                    </div>
                </div>
                <div class="komix-input-area">
                    <textarea id="komix-input"
                              class="komix-search-input"
                              rows="1"
                              placeholder="<?php esc_attr_e('Ask me to do something... (e.g. "Create a post about Da Nang")', 'komix-ai'); ?>"
                              autocomplete="off"></textarea>
                    <button id="komix-send" class="komix-send-btn" aria-label="Send">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>
                        </svg>
                    </button>
                </div>
                <div id="komix-log" class="komix-log-container"></div>
                <div id="komix-actions" class="komix-actions-container"></div>
                <div class="komix-footer">
                    <span class="komix-shortcut">Ctrl+I / Ctrl+G</span>
                    <span class="komix-status" id="komix-status"><?php esc_html_e('Ready', 'komix-ai'); ?></span>
                </div>
            </div>
        </div>
        <?php
    }
}
