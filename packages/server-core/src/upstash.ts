// Minimal Upstash Redis REST client (no SDK needed for a handful of commands). Server-only: the token is a
// secret and never leaves the server. fetch is injectable so tests never touch the network.
export interface UpstashClient {
  command(cmd: (string | number)[]): Promise<unknown>;
  pipeline(cmds: (string | number)[][]): Promise<unknown[]>;
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

export function upstashClient(
  url: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): UpstashClient {
  const post = async (path: string, body: unknown) => {
    const res = await fetchImpl(`${url.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Upstash request failed: ${res.status}`);
    return res.json() as Promise<unknown>;
  };
  const unwrap = (r: { result?: unknown; error?: string }) => {
    if (r.error) throw new Error(`Upstash error: ${r.error}`);
    return r.result;
  };
  return {
    command: async (cmd) => unwrap((await post('/', cmd)) as { result?: unknown; error?: string }),
    pipeline: async (cmds) =>
      ((await post('/pipeline', cmds)) as { result?: unknown; error?: string }[]).map(unwrap),
    eval: async (script, keys, args) =>
      unwrap(
        (await post('/', ['EVAL', script, keys.length, ...keys, ...args])) as {
          result?: unknown;
          error?: string;
        },
      ),
  };
}
