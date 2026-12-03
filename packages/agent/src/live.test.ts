// The provider factory builds models without any network call, so this is $0.
import { describe, expect, it } from 'vitest';
import { liveModel } from './live.js';

describe('liveModel', () => {
  it('builds only the approved pair', () => {
    expect(liveModel('claude-haiku-5-5', 'test-key')).toMatchObject({
      modelId: 'claude-haiku-5-5',
      provider: 'anthropic.messages',
    });
    expect(liveModel('claude-sonnet-5-5', 'test-key').modelId).toBe('claude-sonnet-5-5');
    expect(() => liveModel('claude-opus-5-5', 'test-key')).toThrow(/approved pair/);
    expect(() => liveModel('claude-haiku-5-5', '')).toThrow(/key/);
  });
});
