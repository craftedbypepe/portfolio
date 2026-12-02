// The recorded journey (S6 fixtures written by apps/mosaic/api `bun run record`), bundled statically.
import { RecordedLibrary, RecordedFixtureSchema } from '@portfolio/demo';

const files = import.meta.glob('./recorded/*.recorded.json', { eager: true, import: 'default' });
export const library = new RecordedLibrary(
  Object.values(files).map((f) => RecordedFixtureSchema.parse(f)),
);
