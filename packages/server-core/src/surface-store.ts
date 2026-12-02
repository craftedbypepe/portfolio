// Persistent surface authority for genui's SurfaceStore (SF-04 persistence): current revision per surface and
// replay protection for event ids, with TTLs. The revision check and write happen in one Lua script.
import type { SurfaceRecord, SurfaceStateStore } from '@portfolio/genui';
import type { UpstashClient } from './upstash.js';

const PUT_LUA = `
local cur = redis.call('GET', KEYS[1])
if cur then
  local rev = tonumber(cjson.decode(cur)['spec']['revision'])
  if tonumber(ARGV[2]) <= rev then return {0, rev} end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[3]))
return {1, tonumber(ARGV[2])}
`;

export class UpstashSurfaceStateStore implements SurfaceStateStore {
  constructor(
    private readonly redis: UpstashClient,
    private readonly surfaceTtlS = 2 * 3_600,
  ) {}

  async get(sessionId: string, surfaceId: string) {
    const raw = await this.redis.command(['GET', `surface:${sessionId}:${surfaceId}`]);
    return typeof raw === 'string' ? (JSON.parse(raw) as SurfaceRecord) : null;
  }
  async put(record: SurfaceRecord) {
    const r = (await this.redis.eval(
      PUT_LUA,
      [`surface:${record.sessionId}:${record.spec.surfaceId}`],
      [JSON.stringify(record), String(record.spec.revision), String(this.surfaceTtlS)],
    )) as number[];
    if (r[0] !== 1) throw new Error(`non-monotonic revision ${record.spec.revision} <= ${r[1]}`);
  }
  async claimEvent(eventId: string, ttlS: number) {
    return (await this.redis.command(['SET', `event:${eventId}`, '1', 'NX', 'EX', ttlS])) === 'OK';
  }
}
