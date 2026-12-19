import { closeSync, openSync, readSync } from 'fs';

/** (code, value) pairs read line by line, so files larger than a JS string (~0.5 GB) work too. */
export function* filePairs(p: string): Generator<{ code: number; value: string }> {
  const fd = openSync(p, 'r');
  const buf = Buffer.alloc(64 << 20);
  let rest = '';
  let code: number | null = null;
  try {
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      const text = rest + buf.toString('latin1', 0, n);
      const lines = text.split(/\r?\n/);
      rest = n > 0 ? lines.pop()! : '';
      for (const line of lines) {
        if (code === null) { const c = Number(line.trim()); code = Number.isFinite(c) && line.trim() !== '' ? c : null; if (code === null) code = NaN; }
        else { if (Number.isFinite(code)) yield { code, value: line.trim() }; code = null; }
      }
      if (n === 0) break;
    }
  } finally { closeSync(fd); }
}
