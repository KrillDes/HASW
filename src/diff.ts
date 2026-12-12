import { diff } from 'node:util';

export function fileDiff(path: string, before: string, after: string) {
  const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const edits = diff(lines(before), lines(after));
  const ranges: { start: number; end: number }[] = [];
  for (const [index, [operation]] of edits.entries()) {
    if (operation === 0) continue;
    const start = Math.max(0, index - 3);
    const end = Math.min(edits.length, index + 4);
    const last = ranges.at(-1);
    if (last && last.end >= start) last.end = end;
    else ranges.push({ start, end });
  }
  if (!ranges.length) return '';

  const output = [`--- a/${path}`, `+++ b/${path}`];
  let cursor = 0;
  let oldLine = 0;
  let newLine = 0;
  for (const { start, end } of ranges) {
    for (; cursor < start; cursor++) {
      if (edits[cursor][0] !== -1) oldLine++;
      if (edits[cursor][0] !== 1) newLine++;
    }
    const hunk = edits.slice(start, end);
    const oldCount = hunk.filter(([operation]) => operation !== -1).length;
    const newCount = hunk.filter(([operation]) => operation !== 1).length;
    output.push(`@@ -${oldLine + Number(oldCount > 0)},${oldCount} +${newLine + Number(newCount > 0)},${newCount} @@`);
    for (const [operation, line] of hunk) {
      const prefix = operation === 1 ? '-' : operation === -1 ? '+' : ' ';
      output.push(prefix + line.replace(/\r?\n$/, ''));
      if (!line.endsWith('\n')) output.push('\\ No newline at end of file');
    }
  }
  return output.join('\n');
}
