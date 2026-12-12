import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = new URL('../src/', import.meta.url);
const output = new URL('../dist/', import.meta.url);
mkdirSync(output, { recursive: true });

for (const name of readdirSync(source).filter((name) => name.endsWith('.ts'))) {
  const code = readFileSync(new URL(name, source), 'utf8');
  const target = new URL(name.replace(/\.ts$/, '.js'), output);
  writeFileSync(target, stripTypeScriptTypes(code), { mode: 0o755 });
}
