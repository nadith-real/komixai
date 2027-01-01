<?php
/**
 * Uninstall script — runs when plugin is deleted.
 *
 * @package OpenClaw
 */

if (! defined('WP_UNINSTALL_PLUGIN')) {
    exit;
}

// Remove plugin options.
delete_option('komix_settings');

// Remove capabilities.
$komix_admin_role = get_role('administrator');
if ($komix_admin_role) {
    $komix_admin_role->remove_cap('manage_komix');
}

// Clear transients (including user-bound sessions).
global $wpdb;
// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One-time cleanup during uninstall, caching not applicable.
$wpdb->query(
    $wpdb->prepare(
        "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s OR option_name LIKE %s",
        $wpdb->esc_like('_transient_komix_') . '%',
        $wpdb->esc_like('_transient_timeout_komix_') . '%'
    )
);

// Persistent admin conversations, active pointers, memories and decision receipts.
foreach (['komix_body_', 'komix_chats_', 'komix_active_chat_', 'komix_memory_', 'komix_decision_'] as $prefix) {
    $wpdb->query($wpdb->prepare(
        "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s",
        $wpdb->esc_like($prefix) . '%'
    ));
}
