import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// A real `npx openspec …` pays for a whole `npm exec` (about 0.4 s of npm start-up) on every call, and one Factory
// cycle makes ten or more of them through gate-check and the spec preview. A fixture that already links the local
// `openspec` binary into `bin` can resolve the tool there and run it directly. The arguments reach the tool unchanged;
// only the flags that belong to npx itself (`--no-install`, `--yes=false`, `--`) are dropped.
// Do not use this where npx resolution itself is under test.
export function installFastNpx(bin) {
  writeFileSync(join(bin, 'npx'), [
    '#!/bin/sh',
    'while [ "${1#-}" != "$1" ]; do shift; done',
    'tool=$1',
    'shift',
    'exec "${0%/*}/$tool" "$@"',
    '',
  ].join('\n'), { mode: 0o755 });
}
