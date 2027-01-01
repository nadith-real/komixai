<?php

declare(strict_types=1);

namespace OpenClaw\Services;

defined('ABSPATH') || exit;

/**
 * Session Store — persistent multi-chat storage.
 *
 * Replaces the old single-session transient approach with a per-user
 * store of chats that persist across visits. Each chat holds the full
 * ReAct message history plus pending actions and metadata (title,
 * timestamps).
 *
 * Storage: one option per user (komix_chats_{user_id}), capped at
 * MAX_CHATS to prevent unbounded growth.
 */
class SessionStore {

    /** Maximum number of chats kept per user (older ones are pruned). */
    private const MAX_CHATS = 50;

    /**
     * Get the option key for a user's chats.
     */
    private function option_key(int $user_id): string {
        return 'komix_chats_' . $user_id;
    }

    /**
     * Get the option key for the user's last-active chat pointer.
     */
    private function active_key(int $user_id): string {
        return 'komix_active_chat_' . $user_id;
    }

    /**
     * Load all chats for a user (full data, including messages).
     *
     * @return array<string, array> Chats keyed by chat id.
     */
    public function get_all(int $user_id): array {
        $chats = get_option($this->option_key($user_id), []);

        if (! is_array($chats)) {
            return [];
        }

        return $chats;
    }

    /**
     * Get a single chat by id.
     *
     * @return array|false The chat data, or false if not found.
     */
    public function get(int $user_id, string $chat_id) {
        $chats = $this->get_all($user_id);

        return $chats[$chat_id] ?? false;
    }

    /**
     * List chats as metadata only (no full message bodies) for the sidebar.
     *
     * @return array<int, array> Sorted by updated_at descending.
     */
    public function list(int $user_id): array {
        $chats = $this->get_all($user_id);
        $list  = [];

        foreach ($chats as $id => $chat) {
            $messages = $chat['messages'] ?? [];
            $preview  = '';
            $count    = 0;

            // Build a preview from the last user/assistant message.
            foreach (array_reverse($messages) as $msg) {
                $role = $msg['role'] ?? '';
                if ($role === 'user' || $role === 'assistant') {
                    $text = is_string($msg['content']) ? $msg['content'] : '';
                    if ($text !== '') {
                        $preview = $text;
                        break;
                    }
                }
            }
            $count = count($messages);

            $list[] = [
                'id'            => $id,
                'title'         => $chat['title'] ?? 'New Chat',
                'preview'       => mb_substr(strip_tags($preview), 0, 80),
                'message_count' => $count,
                'created_at'    => $chat['created_at'] ?? 0,
                'updated_at'    => $chat['updated_at'] ?? 0,
            ];
        }

        usort($list, function ($a, $b) {
            return ($b['updated_at'] ?? 0) <=> ($a['updated_at'] ?? 0);
        });

        return $list;
    }

    /**
     * Save (create or update) a chat.
     *
     * @param int    $user_id      Owner user id.
     * @param string $chat_id      Chat UUID.
     * @param array  $data         Chat data: title, messages, pending_actions.
     */
    public function save(int $user_id, string $chat_id, array $data): void {
        $chats = $this->get_all($user_id);

        $now = time();
        $existing = $chats[$chat_id] ?? [];

        $chats[$chat_id] = [
            'title'            => $data['title'] ?? ($existing['title'] ?? 'New Chat'),
            'messages'         => $data['messages'] ?? [],
            'pending_actions'  => $data['pending_actions'] ?? [],
            'created_at'       => $existing['created_at'] ?? $now,
            'updated_at'       => $now,
        ];

        // Prune oldest chats beyond the cap (keep most-recently updated).
        if (count($chats) > self::MAX_CHATS) {
            $sorted = array_keys($chats);
            usort($sorted, function ($a, $b) use ($chats) {
                return ($chats[$a]['updated_at'] ?? 0) <=> ($chats[$b]['updated_at'] ?? 0);
            });
            $remove = array_slice($sorted, 0, count($chats) - self::MAX_CHATS);
            foreach ($remove as $cid) {
                unset($chats[$cid]);
            }
        }

        update_option($this->option_key($user_id), $chats);
    }

    /**
     * Delete a chat by id.
     */
    public function delete(int $user_id, string $chat_id): bool {
        $chats = $this->get_all($user_id);

        if (! isset($chats[$chat_id])) {
            return false;
        }

        unset($chats[$chat_id]);
        update_option($this->option_key($user_id), $chats);

        // If the deleted chat was the active one, clear the pointer.
        if (get_option($this->active_key($user_id)) === $chat_id) {
            delete_option($this->active_key($user_id));
        }

        return true;
    }

    /**
     * Create a fresh chat.
     *
     * @return array The new chat metadata (id, title).
     */
    public function create(int $user_id, string $title = 'New Chat'): array {
        $chat_id = wp_generate_uuid4();
        $now     = time();

        $this->save($user_id, $chat_id, [
            'title'    => $title,
            'messages' => [],
        ]);

        $this->set_active($user_id, $chat_id);

        return [
            'id'    => $chat_id,
            'title' => $title,
        ];
    }

    /**
     * Get the last-active chat id for a user.
     */
    public function get_active(int $user_id): string {
        return (string) get_option($this->active_key($user_id), '');
    }

    /**
     * Set the last-active chat id for a user.
     */
    public function set_active(int $user_id, string $chat_id): void {
        update_option($this->active_key($user_id), $chat_id);
    }

    /**
     * Rename a chat.
     */
    public function rename(int $user_id, string $chat_id, string $title): bool {
        $chats = $this->get_all($user_id);

        if (! isset($chats[$chat_id])) {
            return false;
        }

        $chats[$chat_id]['title']      = $title;
        $chats[$chat_id]['updated_at'] = time();
        update_option($this->option_key($user_id), $chats);

        return true;
    }
}
