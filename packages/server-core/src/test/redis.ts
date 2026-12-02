// Test-only: a tiny RESP client and a fake fetch that speaks Upstash's REST shape, so the real Lua scripts run
// against a real Redis (CI service container, or a local one via REDIS_URL). Never used in production code.
import { createConnection, type Socket } from 'node:net';

type Reply = string | number | null | Reply[] | Error;

function parse(buf: Buffer, pos: number): [Reply, number] | null {
  const end = buf.indexOf('\r\n', pos);
  if (end < 0) return null;
  const type = String.fromCharCode(buf[pos] as number);
  const line = buf.toString('utf8', pos + 1, end);
  const next = end + 2;
  if (type === '+') return [line, next];
  if (type === '-') return [new Error(line), next];
  if (type === ':') return [Number(line), next];
  if (type === '$') {
    const len = Number(line);
    if (len < 0) return [null, next];
    if (buf.length < next + len + 2) return null;
    return [buf.toString('utf8', next, next + len), next + len + 2];
  }
  if (type === '*') {
    const n = Number(line);
    if (n < 0) return [null, next];
    const items: Reply[] = [];
    let p = next;
    for (let i = 0; i < n; i++) {
      const r = parse(buf, p);
      if (!r) return null;
      items.push(r[0]);
      p = r[1];
    }
    return [items, p];
  }
  throw new Error(`Unknown RESP type ${type}`);
}

export class RespClient {
  private buf = Buffer.alloc(0);
  private queue: ((r: Reply) => void)[] = [];
  private constructor(private readonly socket: Socket) {
    socket.on('data', (d: Buffer) => {
      this.buf = Buffer.concat([this.buf, d]);
      for (let r = parse(this.buf, 0); r; r = parse(this.buf, 0)) {
        this.buf = this.buf.subarray(r[1]);
        this.queue.shift()?.(r[0]);
      }
    });
  }
  /**
   * Connects and selects `db`. Test files run in parallel, so each must use its own database: a shared one
   * lets one file's FLUSHDB wipe another's keys mid-test.
   */
  static async connect(url: string, db: number): Promise<RespClient> {
    const u = new URL(url);
    const client = await new Promise<RespClient>((resolve, reject) => {
      const s = createConnection({ host: u.hostname, port: Number(u.port || 6379) }, () =>
        resolve(new RespClient(s)),
      );
      s.once('error', reject);
    });
    await client.send(['SELECT', db]);
    return client;
  }
  send(cmd: (string | number)[]): Promise<Reply> {
    const parts = cmd.map(String);
    const payload = `*${parts.length}\r\n${parts.map((p) => `$${Buffer.byteLength(p)}\r\n${p}\r\n`).join('')}`;
    return new Promise((resolve) => {
      this.queue.push(resolve);
      this.socket.write(payload);
    });
  }
  close() {
    this.socket.end();
  }
}

/** fetch that answers Upstash REST calls (`/` and `/pipeline`) from a real Redis. */
export function upstashFetch(redis: RespClient): typeof fetch {
  const wrap = (r: Reply) => (r instanceof Error ? { error: r.message } : { result: r });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = JSON.parse(String(init?.body)) as (string | number)[] | (string | number)[][];
    const out = path.endsWith('/pipeline')
      ? await Promise.all(
          (body as (string | number)[][]).map(async (c) => wrap(await redis.send(c))),
        )
      : wrap(await redis.send(body as (string | number)[]));
    return new Response(JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
}
