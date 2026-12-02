// Input validation and safe source/URL resolution (SF-13). The model never chooses a network destination:
// tools fetch only from allowlisted https hosts, and user input is parsed against a schema with a size cap.
import { isIP } from 'node:net';
import type { z } from 'zod';

export class InputError extends Error {
  constructor(
    readonly code: 'too_large' | 'invalid_json' | 'invalid_input',
    message: string,
  ) {
    super(message);
  }
}

/** Parses an untrusted request body: size cap first, then JSON, then the schema. */
export function parseInput<S extends z.ZodType>(
  schema: S,
  raw: unknown,
  maxBytes = 16_000,
): z.infer<S> {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? null);
  if (text.length > maxBytes)
    throw new InputError('too_large', `Body is ${text.length} bytes; limit ${maxBytes}`);
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new InputError('invalid_json', 'Body is not JSON');
    }
  }
  const r = schema.safeParse(value);
  if (!r.success)
    throw new InputError(
      'invalid_input',
      r.error.issues.map((i) => `${i.path.join('.')}: ${i.code}`).join('; '),
    );
  return r.data;
}

/**
 * Returns a URL a server-side tool may fetch, or throws. https only, host on the allowlist, default port, no
 * credentials, no IP literals (blocks localhost, metadata endpoints and private ranges by construction).
 */
export function resolveSafeUrl(input: string, allowlist: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new InputError('invalid_input', 'Not a URL');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:') throw new InputError('invalid_input', 'Only https is allowed');
  if (url.username || url.password) throw new InputError('invalid_input', 'Credentials in URL');
  if (url.port && url.port !== '443') throw new InputError('invalid_input', 'Non-default port');
  if (
    isIP(host) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  )
    throw new InputError('invalid_input', 'IP literals and local hosts are not allowed');
  if (!allowlist.includes(host))
    throw new InputError('invalid_input', `Host ${host} is not allowlisted`);
  return url;
}
