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
 * Storage: per-user index and non-autoloaded chat bodies, capped at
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

    private string $lock = '';

    // Hold through read, model execution and save. A competing request must reload.
    public function beginWrite(int $user_id): bool {
        global $wpdb;
        $name = 'komix:' . md5(DB_NAME . ':' . $wpdb->options . ':' . $user_id);
        if ('1' !== (string) $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 0)', $name))) {
            return false;
        }
        $this->lock = $name;
        return true;
    }

    public function __destruct() {
        global $wpdb;
        if ($this->lock !== '' && isset($wpdb)) {
            $wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $this->lock));
        }
    }

    private function bodyKey(int $user_id, string $id): string {
        return 'komix_body_' . $user_id . '_' . $id;
    }

    public function get_all(int $user_id): array {
        $result = [];
        foreach ($this->index($user_id) as $id => $row) {
            $result[$id] = $this->get($user_id, $id);
        }
        return $result;
    }

    private function index(int $user_id): array {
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
        $chats = $this->index($user_id);

        $row = $chats[$chat_id] ?? false;
        if (! $row || isset($row['messages'])) {
            return $row; // Legacy inline chat: split on its next save.
        }
        $body = get_option($this->bodyKey($user_id, $chat_id));
        return is_array($body) ? $row + $body : false;
    }

    /**
     * List chats as metadata only (no full message bodies) for the sidebar.
     *
     * @return array<int, array> Sorted by updated_at descending.
     */
    public function list(int $user_id): array {
        $chats = $this->index($user_id);
        $list  = [];

        foreach ($chats as $id => $chat) {
            if (isset($chat['messages'])) {
                $chat += $this->summary($chat['messages']);
            }
            unset($chat['messages'], $chat['pending_actions']);
            $list[] = ['id' => $id] + $chat;
        }

        usort($list, function ($a, $b) {
            return ($b['updated_at'] ?? 0) <=> ($a['updated_at'] ?? 0);
        });

        return $list;
    }

    private function summary(array $messages): array {
        $preview = '';
        for ($i = count($messages) - 1; $i >= 0; --$i) {
            $msg = $messages[$i];
            if (in_array($msg['role'] ?? '', ['user', 'assistant'], true)
                && is_string($msg['content'] ?? null) && $msg['content'] !== '') {
                $preview = mb_substr(strip_tags($msg['content']), 0, 80);
                break;
            }
        }
        return ['preview' => $preview, 'message_count' => count($messages)];
    }

    /**
     * Save (create or update) a chat.
     *
     * @param int    $user_id      Owner user id.
     * @param string $chat_id      Chat UUID.
     * @param array  $data         Chat data: title, messages, pending_actions.
     */
    public function save(int $user_id, string $chat_id, array $data): void {
        $chats = $this->index($user_id);

        $now = time();
        $existing = $chats[$chat_id] ?? [];

        $body = [
            'messages' => $data['messages'] ?? [],
            'pending_actions' => $data['pending_actions'] ?? [],
        ];
        $key = $this->bodyKey($user_id, $chat_id);
        if (! update_option($key, $body, false) && get_option($key) !== $body) {
            throw new \RuntimeException('Could not persist conversation.');
        }
        $chats[$chat_id] = $this->summary($body['messages']) + [
            'title'            => $data['title'] ?? ($existing['title'] ?? 'New Chat'),
            'created_at'       => $existing['created_at'] ?? $now,
            'updated_at'       => $now,
        ];

        // Prune oldest chats beyond the cap (keep most-recently updated).
        if (count($chats) > self::MAX_CHATS) {
            $sorted = array_keys(array_diff_key($chats, [$chat_id => true]));
            usort($sorted, function ($a, $b) use ($chats) {
                return ($chats[$a]['updated_at'] ?? 0) <=> ($chats[$b]['updated_at'] ?? 0);
            });
            $remove = array_slice($sorted, 0, count($chats) - self::MAX_CHATS);
            foreach ($remove as $cid) {
                unset($chats[$cid]);
            }
        }

        $key = $this->option_key($user_id);
        if (! update_option($key, $chats, false) && get_option($key) !== $chats) {
            throw new \RuntimeException('Could not persist chat index.');
        }
        foreach ($remove ?? [] as $id) {
            delete_option($this->bodyKey($user_id, $id));
        }
    }

    /**
     * Delete a chat by id.
     */
    public function delete(int $user_id, string $chat_id): bool {
        $chats = $this->index($user_id);

        if (! isset($chats[$chat_id])) {
            return false;
        }

        unset($chats[$chat_id]);
        if (! update_option($this->option_key($user_id), $chats, false)) {
            return false;
        }
        delete_option($this->bodyKey($user_id, $chat_id));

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
        $id = (string) get_option($this->active_key($user_id), '');
        return isset($this->index($user_id)[$id]) ? $id : '';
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
        $chats = $this->index($user_id);

        if (! isset($chats[$chat_id])) {
            return false;
        }

        $chats[$chat_id]['title']      = $title;
        $chats[$chat_id]['updated_at'] = time();
        $key = $this->option_key($user_id);
        return update_option($key, $chats, false) || get_option($key) === $chats;
    }
}
