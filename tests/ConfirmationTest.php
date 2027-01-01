<?php

use OpenClaw\Agent\Kernel;
use OpenClaw\Tools\Manager;
use PHPUnit\Framework\TestCase;

final class ConfirmationTest extends TestCase {
    public function testSingleDecisionAndQueuedConfirmation(): void {
        global $wpdb;
        $wpdb = new class {
            public $options = 'wp_options';
            private $claimed = [];
            public function prepare($sql, $key, $time) { return $key; }
            public function query($key) {
                if (isset($this->claimed[$key])) {
                    return 0;
                }
                $this->claimed[$key] = true;
                return 1;
            }
        };
        $manager = new class extends Manager {
            public $executions = 0;
            public function executeDirectly($tool, array $params): array {
                ++$this->executions;
                return ['success' => true];
            }
            public function dispatch(string $name, array $params): array {
                return ['requires_confirmation' => true, 'message' => 'Approve?'];
            }
        };
        $class = new ReflectionClass(Kernel::class);
        $kernel = $class->newInstanceWithoutConstructor();
        foreach (['tools' => $manager, 'maxIterations' => 0] as $key => $value) {
            $property = $class->getProperty($key);
            if (PHP_VERSION_ID < 80100) {
                $property->setAccessible(true);
            }
            $property->setValue($kernel, $value);
        }
        $kernel->setMessages([[
            'role' => 'tool', 'tool_call_id' => 'first',
            'content' => '{"status":"pending_confirmation"}',
        ]]);
        $kernel->setPendingActions(['initial' => [
            'tool_call_id' => 'first', 'tool_name' => 'write', 'params' => [],
            'remaining' => [['id' => 'second', 'name' => 'write', 'arguments' => []]],
        ]]);
        $stale = clone $kernel;
        $kernel->confirmAction('initial');
        self::assertSame(true, $stale->confirmAction('initial')[0]['conflict']);
        self::assertSame(1, $manager->executions);
        self::assertSame(['next-action'], array_keys($kernel->getPendingActions()));
        $kernel->rejectAction('next-action');
        self::assertSame([], $kernel->getPendingActions());
        $messages = $kernel->getMessages();
        self::assertSame(3, count($messages));
        self::assertSame(true, json_decode($messages[0]['content'], true)['success']);
        self::assertSame('rejected', json_decode($messages[2]['content'], true)['status']);
    }
}
