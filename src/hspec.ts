import { headingAnchors, markdownLines, namedAnchors, pathKey, resolveLink, sectionIndex, visitLinks } from './markdown.js';

type Read = (path: string) => string | undefined;

export function humanSpecification(address: string, read: Read, humanPaths: ReadonlySet<string>, verifyLinks = false) {
  const link = resolveLink('.', address);
  if (link.kind !== 'local' || !/\.md$/i.test(link.target) || link.line !== undefined) {
    throw new Error(`${address}: HSpec requires a repository-relative Markdown file or section.`);
  }
  const path = link.target;
  const text = read(path);
  if (text === undefined) throw new Error(`${path}: HSpec file not found.`);
  const lines = markdownLines(text);
  const items = headingAnchors(lines);
  const errors: string[] = [];
  const inspectIds = (file: string, documentLines: typeof lines, headings: typeof items) => {
    const declared = new Set<string>();
    for (const { id, line } of namedAnchors(documentLines)) {
      if (declared.has(id)) errors.push(`${file}:${line}: duplicate named anchor #${id}.`);
      declared.add(id);
    }
    for (const heading of headings) {
      if (!heading.stableId) continue;
      try { sectionIndex(headings, heading.stableId); }
      catch (error) { errors.push(`${file}:${heading.start + 1}: ${(error as Error).message}`); }
    }
  };
  inspectIds(path, lines, items);
  let start = 0;
  let end = lines.length;
  if (link.fragment) {
    const index = sectionIndex(items, link.fragment);
    if (index < 0) throw new Error(`${address}: HSpec heading not found.`);
    const found = items[index];
    start = found.index;
    end = items.slice(index + 1).find(({ level }) => level <= found.level)?.start ?? end;
  } else if (!items.some(({ level }) => level === 1)) {
    errors.push(`${path}: HSpec requires a document heading.`);
  }

  const specifications: { path: string; anchor: string; line: number }[] = [];
  const specFiles = new Map<string, typeof items>();
  for (let index = start; index < end; index++) {
    const { visible } = lines[index];
    if (!/^\s*(?:[-*]\s+)?Spec:\s*/.test(visible)) continue;
    const before = specifications.length;
    const addresses: string[] = [];
    visitLinks(visible, (address) => { addresses.push(address); });
    for (const address of addresses.reverse()) {
      const target = resolveLink(path, address);
      if (target.kind !== 'local' || !target.fragment || !/\.md$/i.test(target.target) || target.line !== undefined ||
          humanPaths.has(pathKey(target.target))) {
        errors.push(`${path}:${index + 1}: Spec links must point to a heading in a separate technical specification: ${address}.`);
        continue;
      }
      specifications.push({ path: target.target, anchor: target.fragment, line: index + 1 });
      if (!verifyLinks) continue;
      try {
        if (!specFiles.has(target.target)) {
          const spec = read(target.target);
          if (spec === undefined) throw new Error('Spec file not found.');
          const specLines = markdownLines(spec);
          const headings = headingAnchors(specLines);
          inspectIds(target.target, specLines, headings);
          specFiles.set(target.target, headings);
        }
        if (sectionIndex(specFiles.get(target.target)!, target.fragment) < 0) throw new Error('Spec heading not found.');
      } catch (error) {
        errors.push(`${path}:${index + 1}: ${address}: ${(error as Error).message}`);
      }
    }
    if (before === specifications.length) errors.push(`${path}:${index + 1}: add at least one technical link after Spec:.`);
  }
  if (!specifications.length) errors.push(`${address}: HSpec requires a Spec: line linking to one or more technical headings.`);
  return { path, line: start + 1, body: lines.slice(start, end).map(({ raw }) => raw).join('\n').trim(), specifications, errors: [...new Set(errors)] };
}
