<?php

use PHPUnit\Framework\TestCase;

final class ProviderTest extends TestCase {
    public function testToolArguments(): void {
        foreach (['OpenAI', 'OpenRouter', 'Cloudflare', 'Coarena', 'Anthropic', 'Gemini'] as $name) {
            $class = new ReflectionClass('OpenClaw\\LLM\\' . $name . 'Client');
            $client = $class->newInstanceWithoutConstructor();
            $method = $class->getMethod(in_array($name, ['Anthropic', 'Gemini'], true) ? 'parseResponse' : 'parseChoice');
            if (PHP_VERSION_ID < 80100) {
                $method->setAccessible(true);
            }
            foreach ([['title' => 'Test'], 'broken'] as $args) {
                $call = ['id' => 'abc', 'name' => 'write'];
                if ($name === 'Anthropic') {
                    $payload = ['content' => [$call + ['type' => 'tool_use', 'input' => $args]]];
                } elseif ($name === 'Gemini') {
                    $part = ['functionCall' => $call + ['args' => $args]];
                    $payload = ['candidates' => [['content' => ['parts' => [$part]]]]];
                } else {
                    $call['arguments'] = is_array($args) ? json_encode($args) : $args;
                    $payload = ['message' => ['tool_calls' => [['id' => 'abc', 'function' => $call]]]];
                }
                $result = $method->invoke($client, $payload);
                if (is_array($args)) {
                    self::assertSame($args, $result['tool_calls'][0]['arguments']);
                } else {
                    self::assertSame(true, $result['error']);
                }
            }
        }
    }
}
