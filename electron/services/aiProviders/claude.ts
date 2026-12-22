import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { CLAUDE_MODEL } from '../../config';
import type { ProviderRequest } from '../ai';
import { tr } from '../../../shared/i18n';

const ADVICE_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          verdict: { type: 'string', enum: ['safe', 'review', 'keep'] },
          reason: { type: 'string' },
        },
        required: ['path', 'verdict', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['answer', 'suggestions'],
  additionalProperties: false,
} as const;

function friendlyError(err: unknown): Error {
  if (err instanceof Anthropic.AuthenticationError) return new Error(tr('Your Claude API key was rejected. Check it in Settings.'));
  if (err instanceof Anthropic.PermissionDeniedError) return new Error(tr('Your Claude API key does not have access to this model.'));
  if (err instanceof Anthropic.RateLimitError) return new Error(tr('Claude is getting too many requests right now. Wait a minute and try again.'));
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new Error(tr('Claude took too long to answer. Please try again.'));
  if (err instanceof Anthropic.APIConnectionError) return new Error(tr('Could not reach Claude. Check your internet connection.'));
  if (err instanceof Anthropic.BadRequestError) return new Error(tr('Claude could not process this request. Try a shorter question.'));
  if (err instanceof Anthropic.InternalServerError) return new Error(tr('Claude is having trouble right now. Please try again shortly.'));
  if (err instanceof Anthropic.APIError) return new Error(err.status ? tr('Claude returned an error ({status}). Please try again.', { status: err.status }) : tr('Claude returned an error. Please try again.'));
  if (err instanceof Anthropic.AnthropicError) return new Error(tr('Claude sent an answer Cleanly could not read. Please try again.'));
  return err instanceof Error ? err : new Error(tr('Something went wrong talking to Claude.'));
}

export async function askClaude(req: ProviderRequest): Promise<unknown> {
  const client = new Anthropic({ apiKey: req.apiKey, timeout: 60_000, maxRetries: 1 });

  let response;
  try {
    // Claude Opus 5.5 always thinks; no thinking parameter is sent.
    response = await client.messages.parse({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
      output_config: { format: jsonSchemaOutputFormat(ADVICE_SCHEMA) },
    });
  } catch (err) {
    throw friendlyError(err);
  }

  if (response.stop_reason === 'refusal') {
    throw new Error(tr('Claude could not help with that request. Try asking in a different way.'));
  }
  if (response.stop_reason === 'max_tokens') {
    throw new Error(tr('The answer got cut off. Try a narrower question.'));
  }
  if (!response.parsed_output) {
    throw new Error(tr('Claude sent an answer Cleanly could not read. Please try again.'));
  }
  return response.parsed_output;
}
