import { posix } from 'node:path';
import { pathInRepo } from './config.js';

const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const fencePattern = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const checkbox = /^\s*(?:[-+*]|\d+[.)])\s+\[([ xX])\](?:\s|$)/;

export function markdownLines(text: string) {
  const lines = text.split(/\r?\n/);
  let fence = '';
  let comment = false;
  return lines.map((line) => {
    const marker = line.match(fencePattern);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
      return { raw: line, visible: '' };
    }
    if (marker && !comment) {
      fence = marker[1];
      return { raw: line, visible: '' };
    }
    let visible = line.replace(/^\uFEFF/, ' ');
    let start = comment ? 0 : visible.indexOf('<!--');
    while (start >= 0) {
      const end = visible.indexOf('-->', start + (comment ? 0 : 4));
      const stop = end < 0 ? visible.length : end + 3;
      visible = visible.slice(0, start) + ' '.repeat(stop - start) + visible.slice(stop);
      comment = end < 0;
      start = comment ? -1 : visible.indexOf('<!--', stop);
    }
    return { raw: line, visible };
  });
}

export function headings(lines: ReturnType<typeof markdownLines>) {
  return lines.flatMap(({ visible }, index) => {
    const atx = visible.match(heading);
    if (atx) return [{ index, end: index + 1, level: atx[1].length, title: atx[2].trim() }];
    const setext = lines[index + 1]?.visible.match(/^ {0,3}(=+|-+)\s*$/);
    return setext && /^ {0,3}\S/.test(visible) && !/^\s*(?:[-+*>]|\d+[.)])\s/.test(visible)
      ? [{ index, end: index + 2, level: setext[1][0] === '=' ? 1 : 2, title: visible.trim() }]
      : [];
  });
}

export function checklist(lines: string[]) {
  return lines.flatMap((line, index) => {
    const mark = line.match(checkbox);
    return mark ? [{ checked: mark[1] !== ' ', label: line.slice(mark[0].length).trim(), line: index + 1 }] : [];
  });
}

function maskInlineCode(line: string): string {
  return line.replace(/(?<![\\`])(`+)(?!`).*?(?<!`)\1(?!`)/g, (code) => ' '.repeat(code.length));
}

type Link = { start: number; end: number; address: string };
const inline = /^\(\s*(?:<([^<>]*)>|((?:\\[^\s]|[^()\\\s]|\((?:\\[^\s]|[^()\\\s])*\))*))(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/d;
const definition = /^ {0,3}\[(?!\^)(?:\\\]|[^\]])+\]:\s*(?:<([^<>]+)>|(\S+))/d;

function links(line: string, visible: string): Link[] {
  const masked = maskInlineCode(visible);
  const reference = definition.exec(masked);
  if (reference) {
    const span = reference.indices?.[1] ?? reference.indices?.[2];
    return span ? [{ start: span[0], end: span[1], address: line.slice(...span) }] : [];
  }
  const destinations: Link[] = [];
  let brackets = 0;
  for (let i = 0; i < masked.length; i++) {
    const char = masked[i];
    if (char === '\\') {
      i++;
    } else if (char === '[') {
      brackets++;
    } else if (char === ']' && brackets > 0) {
      brackets--;
      const match = inline.exec(masked.slice(i + 1));
      const span = match?.indices?.[1] ?? match?.indices?.[2];
      if (match && span) {
        const start = i + 1 + span[0];
        const end = i + 1 + span[1];
        destinations.push({ start, end, address: line.slice(start, end) });
        i += match[0].length;
      }
    }
  }
  return destinations;
}

export function joinLines(original: string, lines: string[]): string {
  const endings = original.match(/\r?\n/g) ?? [];
  return lines.map((line, index) => line + (endings[index] ?? '')).join('');
}

export function markdownBody(text: string) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '');
}

export function replaceBody(text: string, startLine: number, endLine: number, body: string) {
  const lineStarts = [0];
  for (const ending of text.matchAll(/\r?\n/g)) lineStarts.push(ending.index + ending[0].length);
  const prefix = text.slice(0, lineStarts[startLine] ?? text.length);
  const suffix = text.slice(lineStarts[endLine] ?? text.length);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const separator = prefix.endsWith('\n') ? eol : eol + eol;
  return prefix + separator + body.replace(/\n/g, eol) + eol + (suffix ? eol + suffix : '');
}

export function markdownLinks(text: string) {
  const endings = text.match(/\r?\n/g) ?? [];
  let offset = 0;
  return markdownLines(text).flatMap(({ raw, visible }, index) => {
    const start = offset;
    offset += raw.length + (endings[index]?.length ?? 0);
    if (!visible.includes('[')) return [];
    return links(raw, visible).reverse().map((link) => ({ ...link, line: index + 1,
      start: start + link.start, end: start + link.end }));
  });
}

export function visitLinks(
  text: string, visit: (address: string, line: number) => string | void, references = markdownLinks(text),
): string {
  const edits = references.flatMap((link) => {
    const replacement = visit(link.address, link.line);
    return typeof replacement === 'string' && replacement !== link.address ? [{ ...link, replacement }] : [];
  });
  if (!edits.length) return text;
  let result = '';
  let cursor = 0;
  for (const { start, end, replacement } of edits.sort((left, right) => left.start - right.start)) {
    result += text.slice(cursor, start) + replacement;
    cursor = end;
  }
  return result + text.slice(cursor);
}

export function headingAnchors(lines: ReturnType<typeof markdownLines>) {
  const used = new Set<string>();
  return headings(lines).map((item) => {
    const base = item.title.toLowerCase().replace(/!?(?:\[([^\]]+)\])\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replace(/ /g, '-');
    let anchor = base;
    for (let count = 1; used.has(anchor); count++) anchor = `${base}-${count}`;
    used.add(anchor);
    let preceding = item.index - 1;
    while (preceding >= 0 && !lines[preceding].raw.trim()) preceding--;
    const stableId = /^\s*<a\s+id=["']([a-z0-9][a-z0-9-]*)["']\s*><\/a>\s*$/i.exec(lines[preceding]?.visible ?? '')?.[1];
    return { ...item, anchor, base, stableId, start: stableId ? preceding : item.index };
  });
}

export function sectionIndex(items: ReturnType<typeof headingAnchors>, anchor: string) {
  const matches = items.flatMap((item, index) => item.anchor === anchor || item.stableId === anchor ? [index] : []);
  if (matches.length > 1) throw new Error(`Ambiguous section anchor #${anchor}.`);
  return matches[0] ?? -1;
}

export function anchors(text: string): Set<string> {
  const lines = markdownLines(text);
  return new Set([...headingAnchors(lines).map(({ anchor }) => anchor), ...namedAnchors(lines).map(({ id }) => id)]);
}

export function namedAnchors(lines: ReturnType<typeof markdownLines>) {
  return lines.flatMap(({ visible }, index) => [...maskInlineCode(visible)
    .matchAll(/<a\s+[^>]*?\b(?:name|id)=["']([^"']+)["']/gi)].map((match) => ({ id: match[1], line: index + 1 })));
}

export function resolveLink(source: string, address: string) {
  const [pathWithLine, suffix] = address.match(/^([^?#]*)(.*)$/)?.slice(1) ?? ['', ''];
  const lineMatch = /^([^:]+):(\d+)$/.exec(pathWithLine);
  // A bare filename with an extension can otherwise look like a URI scheme.
  const fileLine = lineMatch && /[/.]/.test(lineMatch[1]) && !lineMatch[1].startsWith('//') ? lineMatch : undefined;
  if (!fileLine && /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(address)) return { kind: 'external' } as const;
  const pathname = fileLine?.[1] ?? pathWithLine;
  try {
    const decoded = decodeURIComponent(pathname.replace(/\\([()[\]])/g, '$1'));
    const target = decoded ? posix.join(posix.dirname(source), decoded) : source;
    if (decoded.startsWith('/') || !pathInRepo(target.replace(/\/$/, '') || '.')) {
      return { kind: 'invalid' } as const;
    }
    const hash = suffix.indexOf('#');
    const fragment = hash === -1 ? '' : decodeURIComponent(suffix.slice(hash + 1));
    return { kind: 'local', target: target.replace(/\/$/, ''), pathname, suffix, fragment, line: fileLine?.[2] } as const;
  } catch {
    return { kind: 'invalid' } as const;
  }
}

export function linkPath(path: string): string {
  return path.replace(/[\s#?%()[\]<>\\&]/g, (char) =>
    char === '(' ? '%28' : char === ')' ? '%29' : encodeURIComponent(char));
}

export function pathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

export function samePath(left: string, right: string): boolean {
  return pathKey(left) === pathKey(right);
}

export function movedLink(source: string, destination: string, address: string, relocate: (path: string) => string) {
  const link = resolveLink(source, address);
  if (link.kind !== 'local' || !link.pathname) return address;
  const target = relocate(link.target);
  if (target === link.target && posix.dirname(source) === posix.dirname(destination)) return address;
  const relative = posix.relative(posix.dirname(destination), target) || '.';
  const line = link.line === undefined ? '' : `:${link.line}`;
  return linkPath(relative) + (link.pathname.endsWith('/') ? '/' : '') + line + link.suffix;
}
