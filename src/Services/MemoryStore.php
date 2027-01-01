<?php

declare(strict_types=1);

namespace OpenClaw\Services;

defined('ABSPATH') || exit;

/**
 * Memory Store — long-term, cross-chat memory.
 *
 * Stores persistent facts and notes that the Agent remembers across all
 * chats. The memory is injected into the system prompt so the Agent has
 * continuity regardless of which chat is active.
 *
 * Storage: one option per user (komix_memory_{user_id}).
 */
class MemoryStore {

    /** Maximum number of memory entries kept per user. */
    private const MAX_ENTRIES = 100;

    /**
     * Get the option key for a user's memory.
     */
    private function option_key(int $user_id): string {
        return 'komix_memory_' . $user_id;
    }

    /**
     * Get all memory entries for a user.
     *
     * @return array<int, array{id: string, text: string, created_at: int}>
     */
    public function get(int $user_id): array {
        $entries = get_option($this->option_key($user_id), []);

        if (! is_array($entries)) {
            return [];
        }

        return $entries;
    }

    /**
     * Add a memory entry.
     *
     * @return array The new entry.
     */
    public function add(int $user_id, string $text): array {
        $text = trim($text);
        if ($text === '') {
            return ['id' => '', 'text' => '', 'created_at' => 0];
        }

        $entries   = $this->get($user_id);
        $entry     = [
            'id'         => wp_generate_uuid4(),
            'text'       => mb_substr($text, 0, 2000),
            'created_at' => time(),
        ];
        $entries[] = $entry;

        // Prune oldest beyond the cap.
        if (count($entries) > self::MAX_ENTRIES) {
            $entries = array_slice($entries, -self::MAX_ENTRIES);
        }

        update_option($this->option_key($user_id), $entries);

        return $entry;
    }

    /**
     * Remove a single memory entry by id.
     */
    public function remove(int $user_id, string $entry_id): bool {
        $entries = $this->get($user_id);

        $found = false;
        foreach ($entries as $i => $entry) {
            if (($entry['id'] ?? '') === $entry_id) {
                unset($entries[$i]);
                $found = true;
                break;
            }
        }

        if ($found) {
            update_option($this->option_key($user_id), array_values($entries));
        }

        return $found;
    }

    /**
     * Clear all memory for a user.
     */
    public function clear(int $user_id): void {
        delete_option($this->option_key($user_id));
    }

    /**
     * Format memory entries as a section for the system prompt.
     *
     * @return string Empty string if no memory, else a formatted section.
     */
    public function get_for_prompt(int $user_id): string {
        $entries = $this->get($user_id);

        if (empty($entries)) {
            return '';
        }

        $lines = ["## Long-Term Memory", "", "Remember these facts across all conversations:", ""];

        foreach ($entries as $entry) {
            $lines[] = '- ' . esc_html((string) ($entry['text'] ?? ''));
        }

        return implode("\n", $lines) . "\n\n";
    }
}
