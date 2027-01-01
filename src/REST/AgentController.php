<?php

declare(strict_types=1);

namespace OpenClaw\REST;

defined('ABSPATH') || exit;

use OpenClaw\Agent\Kernel;
use OpenClaw\Services\SessionStore;
use OpenClaw\Services\MemoryStore;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

/**
 * REST API controller for the KOMIX AI Agent.
 *
 * Endpoints:
 *   POST   /komix-ai/v1/agent/chat     — Send a message to the Agent
 *   POST   /komix-ai/v1/agent/confirm  — Approve/reject a pending action
 *   GET    /komix-ai/v1/chats          — List all chats (sidebar)
 *   POST   /komix-ai/v1/chats          — Create a new chat
 *   GET    /komix-ai/v1/chats/{id}     — Get a specific chat (full messages)
 *   DELETE /komix-ai/v1/chats/{id}     — Delete a chat
 *   PATCH  /komix-ai/v1/chats/{id}     — Rename a chat
 *   GET    /komix-ai/v1/memory         — List memory entries
 *   POST   /komix-ai/v1/memory         — Add a memory entry
 *   DELETE /komix-ai/v1/memory         — Clear all memory
 */
class AgentController {

    private const NAMESPACE = 'komix-ai/v1';
    private const RATE_LIMIT = 20;
    private const RATE_WINDOW = 60;

    /**
     * Register REST API routes.
     */
    public function register_routes(): void {
        // --- Agent endpoints (existing) ---
        register_rest_route(self::NAMESPACE, '/agent/chat', [
            'methods'             => 'POST',
            'callback'            => [$this, 'handle_chat'],
            'permission_callback' => [$this, 'check_permissions'],
            'args' => [
                'message' => [
                    'required'          => true,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                    'validate_callback' => function ($value) {
                        return ! empty(trim($value));
                    },
                ],
                'session_id' => [
                    'required'          => false,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                ],
                'provider' => [
                    'required'          => false,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                ],
                'model' => [
                    'required'          => false,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                ],
            ],
        ]);

        register_rest_route(self::NAMESPACE, '/agent/confirm', [
            'methods'             => 'POST',
            'callback'            => [$this, 'handle_confirm'],
            'permission_callback' => [$this, 'check_permissions'],
            'args' => [
                'action_id' => [
                    'required'          => true,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                ],
                'approved' => [
                    'required'          => true,
                    'type'              => 'boolean',
                ],
                'session_id' => [
                    'required'          => true,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                ],
            ],
        ]);

        // --- Chat management ---
        register_rest_route(self::NAMESPACE, '/chats', [
            'methods'             => 'GET',
            'callback'            => [$this, 'list_chats'],
            'permission_callback' => [$this, 'check_permissions'],
        ]);

        register_rest_route(self::NAMESPACE, '/chats', [
            'methods'             => 'POST',
            'callback'            => [$this, 'create_chat'],
            'permission_callback' => [$this, 'check_permissions'],
        ]);

        register_rest_route(self::NAMESPACE, '/chats/(?P<chat_id>[a-f0-9-]+)', [
            'methods'             => 'GET',
            'callback'            => [$this, 'get_chat'],
            'permission_callback' => [$this, 'check_permissions'],
            'args' => [
                'chat_id' => [
                    'required'          => true,
                    'sanitize_callback' => 'sanitize_text_field',
                ],
            ],
        ]);

        register_rest_route(self::NAMESPACE, '/chats/(?P<chat_id>[a-f0-9-]+)', [
            'methods'             => 'DELETE',
            'callback'            => [$this, 'delete_chat'],
            'permission_callback' => [$this, 'check_permissions'],
            'args' => [
                'chat_id' => [
                    'required'          => true,
                    'sanitize_callback' => 'sanitize_text_field',
                ],
            ],
        ]);

        register_rest_route(self::NAMESPACE, '/chats/(?P<chat_id>[a-f0-9-]+)', [
            'methods'             => 'PATCH',
            'callback'            => [$this, 'rename_chat'],
            'permission_callback' => [$this, 'check_permissions'],
            'args' => [
                'chat_id' => [
                    'required'          => true,
                    'sanitize_callback' => 'sanitize_text_field',
                ],
                'title' => [
                    'required'          => true,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                ],
            ],
        ]);

        // --- Memory management ---
        register_rest_route(self::NAMESPACE, '/memory', [
            'methods'             => 'GET',
            'callback'            => [$this, 'list_memory'],
            'permission_callback' => [$this, 'check_permissions'],
        ]);

        register_rest_route(self::NAMESPACE, '/memory', [
            'methods'             => 'POST',
            'callback'            => [$this, 'add_memory'],
            'permission_callback' => [$this, 'check_permissions'],
            'args' => [
                'text' => [
                    'required'          => true,
                    'type'              => 'string',
                    'sanitize_callback' => 'sanitize_text_field',
                ],
            ],
        ]);

        register_rest_route(self::NAMESPACE, '/memory', [
            'methods'             => 'DELETE',
            'callback'            => [$this, 'clear_memory'],
            'permission_callback' => [$this, 'check_permissions'],
        ]);

        register_rest_route(self::NAMESPACE, '/memory/(?P<entry_id>[a-f0-9-]+)', [
            'methods'             => 'DELETE',
            'callback'            => [$this, 'delete_memory'],
            'permission_callback' => [$this, 'check_permissions'],
            'args' => [
                'entry_id' => [
                    'required'          => true,
                    'sanitize_callback' => 'sanitize_text_field',
                ],
            ],
        ]);
    }

    /**
     * Permission check — must have manage_options capability.
     *
     * @return bool|\WP_Error
     */
    public function check_permissions(WP_REST_Request $request) {
        if (! current_user_can('manage_options')) {
            return new WP_Error(
                'rest_forbidden',
                esc_html__('You do not have permission to use KOMIX AI.', 'komix-ai'),
                ['status' => 403]
            );
        }

        // Rate limiting per user.
        $user_id = get_current_user_id();
        $key     = 'komix_rate_' . $user_id;
        $count   = (int) get_transient($key);

        if ($count >= self::RATE_LIMIT) {
            return new WP_Error(
                'rest_rate_limit',
                esc_html__('Rate limit exceeded. Please wait before sending more requests.', 'komix-ai'),
                ['status' => 429]
            );
        }

        set_transient($key, $count + 1, self::RATE_WINDOW);

        return true;
    }

    /**
     * Validate session/chat ID format (UUID v4 only).
     */
    private function validate_session_id(string $session_id): bool {
        return (bool) preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $session_id);
    }

    /**
     * Auto-generate a chat title from a message.
     */
    private function generate_title(string $message): string {
        $title = trim(wp_strip_all_tags($message));
        $title = mb_substr($title, 0, 40);
        return $title !== '' ? $title : 'New Chat';
    }

    /**
     * Handle a chat message — runs the ReAct loop.
     */
    public function handle_chat(WP_REST_Request $request): WP_REST_Response {
        $message    = $request->get_param('message');
        $session_id = $request->get_param('session_id');
        $provider   = $request->get_param('provider');
        $model      = $request->get_param('model');
        $user_id    = get_current_user_id();
        $store = new SessionStore();
        if (! $store->beginWrite($user_id)) {
            return new WP_REST_Response(['success' => false, 'message' => 'Another chat operation is in progress. Try again.'], 409);
        }

        if (empty($session_id) || $session_id === 'null') {
            // Create a new chat in the persistent store.
            $new    = $store->create($user_id, 'New Chat');
            $session_id = $new['id'];
        }

        if (! $this->validate_session_id($session_id)) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Invalid session ID format.',
            ], 400);
        }

        $kernel = new Kernel();

        // Apply model selector override (provider + model) if provided.
        if ($model !== '' || $provider !== '') {
            $kernel->setModelOverride((string) $provider, (string) $model);
        }

        // Restore session from persistent store.
        $session = $store->get($user_id, $session_id);
        if (! $session) {
            return new WP_REST_Response(['success' => false, 'message' => 'Chat not found.'], 404);
        }
        $kernel->setMessages($session['messages'] ?? []);
        $kernel->setPendingActions($session['pending_actions'] ?? []);

        if (function_exists('set_time_limit')) {
            // phpcs:ignore Squiz.PHP.DiscouragedFunctions.Discouraged
            set_time_limit(300);
        }

        $steps = $kernel->handle($message);

        // Persist to the chat store.
        $title = 'New Chat';
        $store->save($user_id, $session_id, [
            'messages'        => $kernel->getMessages(),
            'pending_actions' => $kernel->getPendingActions(),
        ]);

        // Auto-title from first message if still "New Chat".
        $chat = $store->get($user_id, $session_id);
        if ($chat && ($chat['title'] ?? 'New Chat') === 'New Chat') {
            $store->rename($user_id, $session_id, $this->generate_title($message));
            $title = $this->generate_title($message);
        }

        $store->set_active($user_id, $session_id);

        return new WP_REST_Response([
            'success'    => true,
            'session_id' => $session_id,
            'title'      => $title,
            'steps'      => $steps,
        ], 200);
    }

    /**
     * Handle action confirmation (approve/reject).
     */
    public function handle_confirm(WP_REST_Request $request): WP_REST_Response {
        $action_id  = $request->get_param('action_id');
        $approved   = $request->get_param('approved');
        $session_id = $request->get_param('session_id');
        $user_id    = get_current_user_id();
        $store = new SessionStore();
        if (! $store->beginWrite($user_id)) {
            return new WP_REST_Response(['success' => false, 'message' => 'Another chat operation is in progress. Try again.'], 409);
        }

        if (! $this->validate_session_id($session_id) || ! $this->validate_session_id($action_id)) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Invalid ID format.',
            ], 400);
        }

        $session = $store->get($user_id, $session_id);
        if (! $session) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Session expired. Please try again.',
            ], 404);
        }

        $kernel = new Kernel();
        $kernel->setMessages($session['messages'] ?? []);
        $kernel->setPendingActions($session['pending_actions'] ?? []);

        if ($approved) {
            $steps = $kernel->confirmAction($action_id);
        } else {
            $result = $kernel->rejectAction($action_id);
            $steps  = [$result];
        }

        if (! empty($steps[0]['conflict'])) {
            return new WP_REST_Response(['success' => false, 'message' => $steps[0]['content']], 409);
        }

        $store->save($user_id, $session_id, [
            'messages'        => $kernel->getMessages(),
            'pending_actions' => $kernel->getPendingActions(),
        ]);
        $store->set_active($user_id, $session_id);

        return new WP_REST_Response([
            'success'    => true,
            'session_id' => $session_id,
            'steps'      => $steps,
        ], 200);
    }

    /**
     * List all chats (metadata for the sidebar).
     */
    public function list_chats(WP_REST_Request $request): WP_REST_Response {
        $store   = new SessionStore();
        $user_id = get_current_user_id();

        return new WP_REST_Response([
            'success'    => true,
            'chats'      => $store->list($user_id),
            'active_id'  => $store->get_active($user_id),
        ], 200);
    }

    /**
     * Create a new chat.
     */
    public function create_chat(WP_REST_Request $request): WP_REST_Response {
        $user_id = get_current_user_id();
        $store = new SessionStore();
        if (! $store->beginWrite($user_id)) {
            return new WP_REST_Response(['success' => false, 'message' => 'Another chat operation is in progress. Try again.'], 409);
        }

        $new = $store->create($user_id, 'New Chat');

        return new WP_REST_Response([
            'success' => true,
            'chat'    => $new,
        ], 201);
    }

    /**
     * Get a specific chat's full messages.
     */
    public function get_chat(WP_REST_Request $request): WP_REST_Response {
        $store   = new SessionStore();
        $user_id = get_current_user_id();
        $chat_id = $request->get_param('chat_id');

        $chat = $store->get($user_id, $chat_id);

        if (! $chat) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Chat not found.',
            ], 404);
        }

        return new WP_REST_Response([
            'success'  => true,
            'chat'     => [
                'id'            => $chat_id,
                'title'         => $chat['title'] ?? 'New Chat',
                'messages'      => $chat['messages'] ?? [],
                'pending_actions' => $chat['pending_actions'] ?? [],
                'created_at'    => $chat['created_at'] ?? 0,
                'updated_at'    => $chat['updated_at'] ?? 0,
            ],
        ], 200);
    }

    /**
     * Delete a chat.
     */
    public function delete_chat(WP_REST_Request $request): WP_REST_Response {
        $user_id = get_current_user_id();
        $store = new SessionStore();
        if (! $store->beginWrite($user_id)) {
            return new WP_REST_Response(['success' => false, 'message' => 'Another chat operation is in progress. Try again.'], 409);
        }
        $chat_id = $request->get_param('chat_id');

        if (! $this->validate_session_id($chat_id)) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Invalid chat ID.',
            ], 400);
        }

        $deleted = $store->delete($user_id, $chat_id);

        if (! $deleted) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Chat not found.',
            ], 404);
        }

        return new WP_REST_Response([
            'success' => true,
        ], 200);
    }

    /**
     * Rename a chat.
     */
    public function rename_chat(WP_REST_Request $request): WP_REST_Response {
        $user_id = get_current_user_id();
        $store = new SessionStore();
        if (! $store->beginWrite($user_id)) {
            return new WP_REST_Response(['success' => false, 'message' => 'Another chat operation is in progress. Try again.'], 409);
        }
        $chat_id = $request->get_param('chat_id');
        $title   = $request->get_param('title');

        if (! $this->validate_session_id($chat_id)) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Invalid chat ID.',
            ], 400);
        }

        $renamed = $store->rename($user_id, $chat_id, $title);

        if (! $renamed) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Chat not found.',
            ], 404);
        }

        return new WP_REST_Response([
            'success' => true,
            'title'   => $title,
        ], 200);
    }

    /**
     * List memory entries.
     */
    public function list_memory(WP_REST_Request $request): WP_REST_Response {
        $store   = new MemoryStore();
        $user_id = get_current_user_id();

        return new WP_REST_Response([
            'success' => true,
            'memory'  => $store->get($user_id),
        ], 200);
    }

    /**
     * Add a memory entry.
     */
    public function add_memory(WP_REST_Request $request): WP_REST_Response {
        $store   = new MemoryStore();
        $user_id = get_current_user_id();
        $text    = $request->get_param('text');

        $entry = $store->add($user_id, $text);

        if ($entry['id'] === '') {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Memory text is required.',
            ], 400);
        }

        return new WP_REST_Response([
            'success' => true,
            'entry'   => $entry,
        ], 201);
    }

    /**
     * Clear all memory for the user.
     */
    public function clear_memory(WP_REST_Request $request): WP_REST_Response {
        $store   = new MemoryStore();
        $user_id = get_current_user_id();

        $store->clear($user_id);

        return new WP_REST_Response([
            'success' => true,
        ], 200);
    }

    /**
     * Delete a single memory entry by id.
     */
    public function delete_memory(WP_REST_Request $request): WP_REST_Response {
        $store    = new MemoryStore();
        $user_id  = get_current_user_id();
        $entry_id = $request->get_param('entry_id');

        if (! preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $entry_id)) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Invalid memory entry ID.',
            ], 400);
        }

        $deleted = $store->remove($user_id, $entry_id);

        if (! $deleted) {
            return new WP_REST_Response([
                'success' => false,
                'message' => 'Memory entry not found.',
            ], 404);
        }

        return new WP_REST_Response([
            'success' => true,
        ], 200);
    }
}
