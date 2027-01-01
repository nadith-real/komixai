<?php

declare(strict_types=1);

namespace OpenClaw\LLM;

defined('ABSPATH') || exit;

use Generator;

/**
 * OpenRouter API client.
 *
 * OpenRouter exposes an OpenAI-compatible Chat Completions API, so this
 * client mirrors OpenAIClient with a different base URL and Bearer auth.
 * Models are identified by their `author/model` slug (e.g. openai/gpt-4o).
 *
 * Docs: https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request
 */
class OpenRouterClient implements ClientInterface {

    use ErrorMapper;

    private const API_URL = 'https://openrouter.ai/api/v1/chat/completions';

    private string $apiKey;
    private string $model;

    public function __construct(?string $apiKey = null, ?string $model = null) {
        $settings       = \OpenClaw\Admin\Settings::get_decrypted_settings();
        $this->apiKey   = $apiKey ?? ($settings['openrouter_api_key'] ?? '');
        $this->model    = $model ?? ($settings['openrouter_model'] ?? 'openai/gpt-4o');
    }

    /**
     * @inheritDoc
     */
    public function chat(array $messages, array $tools = []): array {
        $body = [
            'model'      => $this->model,
            'messages'   => $messages,
            'max_tokens' => 8192,
        ];

        if (! empty($tools)) {
            $body['tools']       = $tools;
            $body['tool_choice'] = 'auto';
        }

        $response = wp_remote_post(self::API_URL, [
            'timeout' => 120,
            'headers' => [
                'Content-Type'  => 'application/json',
                'Authorization' => 'Bearer ' . $this->apiKey,
            ],
            'body' => wp_json_encode($body),
        ]);

        if (is_wp_error($response)) {
            return [
                'error'   => true,
                'message' => $response->get_error_message(),
            ];
        }

        $status = wp_remote_retrieve_response_code($response);
        $data   = json_decode(wp_remote_retrieve_body($response), true);

        if ($status !== 200) {
            $rawMsg = $data['error']['message'] ?? '';
            return [
                'error'       => true,
                'message'     => $this->mapApiError($status, $rawMsg),
                'error_code'  => $status,
            ];
        }

        $choice = $data['choices'][0] ?? null;

        return is_array($choice) ? $this->parseChoice($choice) : ['error' => true, 'message' => 'Invalid provider response.'];
    }

    /**
     * @inheritDoc
     */
    public function stream(array $messages, array $tools = []): Generator {
        // wp_remote_post doesn't support SSE, so use non-streaming and yield.
        $result = $this->chat($messages, $tools);

        if (isset($result['error'])) {
            yield [
                'type'    => 'error',
                'content' => $result['message'],
            ];
            return;
        }

        if ($result['content']) {
            yield [
                'type'    => 'content',
                'content' => $result['content'],
            ];
        }

        foreach ($result['tool_calls'] as $tc) {
            yield [
                'type'      => 'tool_call',
                'id'        => $tc['id'] ?? wp_generate_uuid4(),
                'name'      => $tc['name'],
                'arguments' => $tc['arguments'],
            ];
        }

        yield [
            'type'          => 'done',
            'finish_reason' => $result['finish_reason'],
            'full_content'  => $result['content'] ?? '',
        ];
    }

    /**
     * Parse a single choice from the OpenAI-compatible response.
     */
    private function parseChoice(array $choice): array {
        $message = $choice['message'] ?? [];
        $result  = [
            'content'       => $message['content'] ?? null,
            'tool_calls'    => [],
            'finish_reason' => $choice['finish_reason'] ?? null,
        ];

        if (! empty($message['tool_calls'])) {
            foreach ($message['tool_calls'] as $tc) {
                $arguments = $tc['function']['arguments'] ?? null;
                if (is_string($arguments)) {
                    $arguments = json_decode($arguments, true);
                }
                if (! is_array($arguments) || ! is_string($tc['function']['name'] ?? null)) {
                    return ['error' => true, 'message' => 'Invalid tool call from provider.'];
                }
                $result['tool_calls'][] = [
                    'id'        => $tc['id'] ?? ('or_' . wp_generate_uuid4()),
                    'name'      => $tc['function']['name'],
                    'arguments' => $arguments,
                ];
            }
        }

        if (! empty($result['tool_calls']) && $result['finish_reason'] !== 'tool_calls') {
            $result['finish_reason'] = 'tool_calls';
        }

        return $result;
    }
}
