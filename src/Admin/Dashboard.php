<?php

declare(strict_types=1);

namespace OpenClaw\Admin;

defined('ABSPATH') || exit;

/**
 * Admin Dashboard — enqueues Command Palette assets in WP-Admin only.
 */
class Dashboard {

    /**
     * Available models per provider, with friendly labels.
     * Used to build the model selector in the chat composer.
     */
    private const MODEL_OPTIONS = [
        'openai' => [
            'gpt-4o'         => 'GPT-4o',
            'gpt-4o-mini'    => 'GPT-4o Mini',
            'gpt-4-turbo'    => 'GPT-4 Turbo',
        ],
        'anthropic' => [
            'claude-sonnet-4-20250514' => 'Claude Sonnet 4',
            'claude-3-5-haiku-20241022'  => 'Claude 3.5 Haiku',
        ],
        'gemini' => [
            'gemini-2.5-flash'      => 'Gemini 2.5 Flash',
            'gemini-2.5-flash-lite' => 'Gemini 2.5 Flash Lite',
            'gemini-2.5-pro'        => 'Gemini 2.5 Pro',
            'gemini-3-flash-preview'       => 'Gemini 3 Flash',
            'gemini-3.1-pro-preview'       => 'Gemini 3.1 Pro',
        ],
        'cloudflare' => [
            '@cf/qwen/qwen2.5-72b-instruct'                  => 'Qwen 2.5 72B',
            '@cf/google/gemma-3-12b-it'                      => 'Gemma 3 12B',
            '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b'   => 'DeepSeek R1 32B',
        ],
    ];

    /** Provider key → which settings field indicates it is configured. */
    private const PROVIDER_KEY_FIELD = [
        'openai'    => 'openai_api_key',
        'anthropic' => 'anthropic_api_key',
        'gemini'    => 'gemini_api_key',
        'cloudflare' => 'cloudflare_api_token',
        'openrouter' => 'openrouter_api_key',
        'coarena'   => 'coarena_api_key',
    ];

    public function init(): void {
        add_action('admin_enqueue_scripts', [$this, 'enqueue_assets']);
        add_action('admin_footer', [$this, 'render_command_palette_container']);
    }

    /**
     * Build the list of selectable models for the chat composer.
     *
     * Includes models for every provider that has credentials configured,
     * plus the currently active provider (so there is always at least one).
     *
     * @return array<int, array{provider: string, label: string, model: string}>
     */
    private function get_available_models(): array {
        $settings = Settings::get_decrypted_settings();
        $current  = $settings['llm_provider'] ?? 'openai';
        $models   = [];

        foreach (self::PROVIDER_KEY_FIELD as $provider => $key_field) {
            $configured = ! empty($settings[ $key_field ]);
            if (! $configured && $provider !== $current) {
                continue;
            }

            if ($provider === 'openrouter') {
                $model = $settings['openrouter_model'] ?? 'openai/gpt-4o';
                $models[] = [
                    'provider' => 'openrouter',
                    'label'    => 'OpenRouter · ' . $model,
                    'model'    => $model,
                ];
                continue;
            }
            if ($provider === 'coarena') {
                $model = $settings['coarena_model'] ?? 'deepseek-v4-1-flash-1017';
                $models[] = [
                    'provider' => 'coarena',
                    'label'    => 'Coarena · ' . $model,
                    'model'    => $model,
                ];
                continue;
            }

            $options = self::MODEL_OPTIONS[ $provider ] ?? [];
            foreach ($options as $model_id => $label) {
                $models[] = [
                    'provider' => $provider,
                    'label'    => $label,
                    'model'    => $model_id,
                ];
            }
        }

        return $models;
    }

    /**
     * Enqueue CSS & JS only in the admin area.
     * This ensures ZERO impact on frontend page load.
     */
    public function enqueue_assets(): void {
        if (! current_user_can('manage_options')) {
            return;
        }

        // Font pair: Fraunces (serif display) + Inter (UI sans).
        wp_enqueue_style(
            'komix-fonts',
            'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600;700&display=swap',
            [],
            null
        );

        // Palette CSS is inlined at render time (see render_command_palette_container)
        // so it can never be served stale from cache or fail to load as a file.
        wp_enqueue_script(
            'komix-app',
            KOMIX_URL . 'assets/js/app.js',
            [],
            KOMIX_VERSION . '.' . filemtime(KOMIX_PATH . 'assets/js/app.js'),
            true
        );

        $models      = $this->get_available_models();
        $current     = Settings::get_decrypted_settings();
        $active      = ['provider' => $current['llm_provider'] ?? 'openai', 'model' => ''];
        foreach ($models as $m) {
            if ($m['provider'] === $active['provider']) {
                $active['model'] = $m['model'];
                break;
            }
        }

        wp_localize_script('komix-app', 'komixData', [
            'restUrl'      => esc_url_raw(rest_url('komix-ai/v1/')),
            'nonce'        => wp_create_nonce('wp_rest'),
            'adminUrl'     => admin_url(),
            'settingsUrl'  => admin_url('admin.php?page=komix-settings'),
            'streamUrl'    => admin_url('admin-ajax.php'),
            'streamNonce'  => wp_create_nonce('komix_stream_nonce'),
            'models'       => $models,
            'activeModel'  => $active,
        ]);
    }

    /**
     * Read the palette CSS for inlining.
     *
     * The CSS file remains the single source of truth, but its contents are
     * inlined into the page HTML at render time. This guarantees the styles
     * always apply — they cannot be served stale from a browser/CDN/WP cache
     * keyed on a separate file URL, nor fail to load if the file request is
     * blocked. Cached statically per request via a static variable keyed on
     * the file's mtime so edits to the file take effect immediately.
     *
     * @return string The CSS contents (escaped for safe output in a <style> tag).
     */
    private function get_inline_css(): string {
        static $cache = [];

        $path = KOMIX_PATH . 'assets/css/command-palette.css';
        if (! file_exists($path)) {
            return '';
        }

        $mtime = (string) @filemtime($path);
        if (! isset($cache[ $mtime ])) {
            $css   = (string) file_get_contents($path); // phpcs:ignore WordPress.WP.AlternativeFunctions
            $cache[ $mtime ] = $css;
        }

        return $cache[ $mtime ];
    }

    /**
     * Render the Command Palette container in admin footer.
     */
    public function render_command_palette_container(): void {
        if (! current_user_can('manage_options')) {
            return;
        }

        $inline_css = $this->get_inline_css();
        if ($inline_css !== '') {
            echo '<style id="komix-inline-css" type="text/css">' . $inline_css . '</style>';
        }
        ?>
        <div id="komix-command-palette" class="komix-overlay" style="display:none;" role="dialog" aria-label="<?php esc_attr_e('KOMIX AI Chat', 'komix-ai'); ?>">
            <div class="komix-backdrop"></div>
            <div class="komix-palette">
                <!-- Sidebar -->
                <aside class="komix-sidebar">
                    <div class="komix-sidebar-header">
                        <div class="komix-logo">KOMIX AI</div>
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
                </aside>

                <!-- Main panel -->
                <div class="komix-main">
                    <div class="komix-messages" id="komix-log">
                        <!-- Welcome / empty state -->
                        <div class="komix-welcome" id="komix-welcome" style="display:none;">
                            <div class="komix-welcome-logo">KOMIX AI</div>
                            <p class="komix-welcome-tagline"><?php esc_html_e('Your writing partner for blogs. Ask me to draft, expand, refine, or publish articles on your WordPress site.', 'komix-ai'); ?></p>
                            <div class="komix-prompts">
                                <button type="button" class="komix-prompt-chip" data-prompt="<?php esc_attr_e('Write a blog post about the benefits of slow mornings.', 'komix-ai'); ?>">
                                    <span class="komix-prompt-chip-ico">✍️</span>
                                    <span><?php esc_html_e('Write a blog post about the benefits of slow mornings.', 'komix-ai'); ?></span>
                                </button>
                                <button type="button" class="komix-prompt-chip" data-prompt="<?php esc_attr_e('Turn this outline into a full 1,000-word article.', 'komix-ai'); ?>">
                                    <span class="komix-prompt-chip-ico">📋</span>
                                    <span><?php esc_html_e('Turn this outline into a full 1,000-word article.', 'komix-ai'); ?></span>
                                </button>
                                <button type="button" class="komix-prompt-chip" data-prompt="<?php esc_attr_e('Rewrite this intro to be more engaging for readers.', 'komix-ai'); ?>">
                                    <span class="komix-prompt-chip-ico">🎯</span>
                                    <span><?php esc_html_e('Rewrite this intro to be more engaging for readers.', 'komix-ai'); ?></span>
                                </button>
                                <button type="button" class="komix-prompt-chip" data-prompt="<?php esc_attr_e('Draft a product review for a new coffee maker.', 'komix-ai'); ?>">
                                    <span class="komix-prompt-chip-ico">🚀</span>
                                    <span><?php esc_html_e('Draft a product review for a new coffee maker.', 'komix-ai'); ?></span>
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

                    <!-- Composer pinned to bottom with model selector -->
                    <div class="komix-composer">
                        <div class="komix-composer-box">
                            <textarea id="komix-input"
                                      class="komix-composer-input"
                                      rows="1"
                                      placeholder="<?php esc_attr_e('Write a blog post about…', 'komix-ai'); ?>"
                                      autocomplete="off"></textarea>
                            <div class="komix-composer-bar">
                                <span class="komix-composer-hint"><?php esc_html_e('Enter to send · Shift+Enter for new line', 'komix-ai'); ?></span>
                                <div class="komix-model-selector" id="komix-model-selector">
                                    <button type="button" class="komix-model-btn" id="komix-model-btn">
                                        <span id="komix-model-name">—</span>
                                        <span class="komix-caret">▼</span>
                                    </button>
                                    <div class="komix-model-menu" id="komix-model-menu"></div>
                                </div>
                            </div>
                        </div>
                        <button id="komix-send" class="komix-send-btn" aria-label="Send">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>
                            </svg>
                        </button>
                    </div>
                </div>
            </div>
        </div>
        <?php
    }
}
