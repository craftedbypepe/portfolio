// The visible mode label (S6): every surface says whether it is a recorded demo or a live answer.
import { Badge } from '@portfolio/ui';

export type DemoMode = 'recorded' | 'live';

export const MODE_LABEL: Record<DemoMode, string> = {
  recorded: 'Recorded demo',
  live: 'Live answer',
};

export function ModeBadge({ mode, recordedAt }: { mode: DemoMode; recordedAt?: string }) {
  return (
    <Badge
      variant={mode === 'live' ? 'default' : 'outline'}
      data-mode={mode}
      className="self-start"
    >
      {MODE_LABEL[mode]}
      {mode === 'recorded' && recordedAt ? ` · recorded ${recordedAt}` : ''}
    </Badge>
  );
}
