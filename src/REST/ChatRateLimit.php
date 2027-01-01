<?php

declare(strict_types=1);

namespace OpenClaw\REST;

defined('ABSPATH') || exit;

final class ChatRateLimit {
    private const LIMIT = 20;
    private const WINDOW = 60;

    /** Called under the session write lock. Null means the request was admitted. */
    public static function consume(int $userId): ?string {
        $key = 'komix_ai_requests_' . $userId;
        $now = time();
        $recent = array_values(array_filter((array) get_transient($key), static function ($timestamp) use ($now) {
            return is_int($timestamp) && $timestamp > $now - self::WINDOW;
        }));
        if (count($recent) >= self::LIMIT) {
            return sprintf(
                __('KOMIX AI local limit: 20 requests per minute. Try again in %d seconds.', 'komix-ai'),
                $recent[0] + self::WINDOW - $now
            );
        }
        $recent[] = $now;
        set_transient($key, $recent, self::WINDOW);
        return null;
    }
}
