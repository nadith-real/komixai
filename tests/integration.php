<?php
// Run with wp eval-file on a disposable installation only.
defined('WP_CLI') || exit;
$check = static function ($condition, $message) {
    if (! $condition) {
        WP_CLI::error($message);
    }
};
$check(isset(rest_get_server()->get_routes()['/komix-ai/v1/agent/confirm']), 'Missing confirmation route');
$store = new OpenClaw\Services\SessionStore();
$user = get_current_user_id();
$check($store->beginWrite($user), 'Lock not acquired');
$chat = $store->create($user);
$store->save($user, $chat['id'], ['messages' => [['role' => 'user', 'content' => 'Hello']]]);
$check($store->get($user, $chat['id'])['messages'][0]['content'] === 'Hello', 'Chat not persisted');
$check(! $store->get($user + 1, $chat['id']), 'Chat isolation failed');
$page = (new OpenClaw\Actions\PageTool())->execute(['action' => 'create', 'title' => 'Smoke test']);
$check($page['success'] && get_post_status($page['data']['page_id']) === 'draft', 'Draft creation failed');
$tool = new OpenClaw\Actions\ProductTool();
$result = $tool->execute(['action' => 'create', 'name' => 'Test item', 'stock_quantity' => -2]);
if (class_exists('WooCommerce')) {
    $check($result['success'], 'Product creation failed');
    $product = wc_get_product($result['data']['product_id']);
    $check((int) $product->get_stock_quantity() === -2, 'Stock sign changed');
} else {
    $check(! $result['success'], 'Missing WooCommerce not handled');
}

// Browsing must still work when every AI request slot is occupied.
$key = 'komix_ai_requests_' . $user;
delete_transient($key);
for ($i = 0; $i < 20; ++$i) {
    $check(OpenClaw\REST\ChatRateLimit::consume($user) === null, 'Premature throttling');
}
$check(OpenClaw\REST\ChatRateLimit::consume($user) !== null, 'Missing AI request limit');
foreach (['/chats', '/chats/' . $chat['id'], '/memory'] as $path) {
    $response = rest_do_request(new WP_REST_Request('GET', '/komix-ai/v1' . $path));
    $check($response->get_status() === 200, 'Browsing blocked: ' . $path);
}
set_transient($key, array_merge([time() - 61], array_fill(0, 19, time())), 60);
$check(OpenClaw\REST\ChatRateLimit::consume($user) === null, 'Old requests did not expire independently');
delete_transient($key);
