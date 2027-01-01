<?php

use OpenClaw\Services\SessionStore;
use PHPUnit\Framework\TestCase;

final class SessionStoreTest extends TestCase {
    public function testMigrationAndPruning(): void {
        $legacy = ['messages' => [['role' => 'user', 'content' => 'Hello']], 'created_at' => 1];
        $GLOBALS['test_options'] = ['komix_chats_1' => ['old' => $legacy]];
        $store = new SessionStore();
        self::assertSame($legacy, $store->get(1, 'old'));
        self::assertSame('Hello', $store->list(1)[0]['preview']);
        $store->save(1, 'old', $legacy);
        self::assertSame(false, isset(get_option('komix_chats_1')['old']['messages']));
        self::assertSame($legacy['messages'], $store->get(1, 'old')['messages']);
        self::assertSame(false, $store->get(2, 'old'));
        for ($i = 0; $i < 51; ++$i) {
            $store->save(1, 'chat-' . $i, []);
        }
        self::assertSame(50, count($store->list(1)));
        self::assertSame(true, $store->delete(1, 'chat-50'));
        self::assertSame(false, get_option('komix_body_1_chat-50'));
        self::assertSame(50, count($GLOBALS['test_options']));
    }
}
