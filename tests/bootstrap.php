<?php

define('ABSPATH', __DIR__ . '/');
require dirname(__DIR__) . '/vendor/autoload.php';

function wp_json_encode($value) {
    return json_encode($value);
}

function wp_generate_uuid4() {
    return 'next-action';
}

function get_option($key, $default = false) {
    return $GLOBALS['test_options'][$key] ?? $default;
}

function update_option($key, $value, $autoload = null) {
    if (get_option($key) === $value) {
        return false;
    }
    $GLOBALS['test_options'][$key] = $value;
    return true;
}

function delete_option($key) {
    unset($GLOBALS['test_options'][$key]);
}
