import { type Locale } from './config.js';
import { markdownLines } from './markdown.js';

const begin = '<!-- hasw:begin -->';
const end = '<!-- hasw:end -->';
const legacyBegin = '<!-- isw:begin -->';
const legacyEnd = '<!-- isw:end -->';
const entryPoints: Record<Locale, string[]> = {
  en: [
    'For changes managed by HASW, run `hasw guide` for the workflow.',
    'For a new task, find its project route with `hasw route`.',
    'To resume a change by ID, start with `hasw context <id> --resume`.',
    'Read the linked HSpec with `hasw hspec <route-id>` when reviewing behavior or a significant design decision.',
  ],
  ru: [
    'Для работы с HASW начни с `hasw guide`, чтобы получить порядок работы.',
    'Для новой задачи найди маршрут проекта через `hasw route`.',
    'Для продолжения задачи по ID используй `hasw context <id> --resume`.',
    'Читай HSpec через `hasw hspec <маршрут>` для согласования поведения или значимого технического решения.',
  ],
};

const instructions: Record<Locale, string[]> = {
  en: [
    'Run `hasw route` to find a topic, then `hasw route <id>` for the project rules, code entry point, and targeted check. For a local fix, start there.',
    'For a substantial change, create a card with `hasw new <id>` and record the scope and observable acceptance criteria. Add `--route <route-id>` when you have a matching route. Use `--detailed` when requirements, design, and implementation steps need separate review.',
    'Use the project stack and follow the architectural boundaries from the route. Inspect existing implementations before introducing dependencies or patterns. Append decisions that affect maintenance or compatibility with `hasw update <id> --section decisions --append --text "<decision and reason>"`.',
    'For a performance change, record a baseline and measure the result under comparable conditions. Run targeted checks and append the actual command or scenario, outcome, and any gaps to Checks using `hasw update`.',
    'To resume, start with `hasw context <id> --resume` for the handoff, acceptance criteria, and linked route. If it lists changes since the handoff was saved, review those files before relying on the recorded status. Read more on demand with `hasw context <id> --section design` or `--section checks`.',
    'Replace Continuation with the next action, last verified result, and any blocker after meaningful progress. If the linked rules heading needs an agreed update, save its new body with `hasw update <id> --section rules --from <file>`. Use checkboxes for work due before archive and prose for archive and later verification. Verify workflow files with `hasw check` and review Closure in `hasw context <id> --resume` before archiving.',
  ],
  ru: [
    'Найди тему через `hasw route`, затем вызови `hasw route <id>`, чтобы получить правила проекта, точку входа в код и целевую проверку. Для локальной правки начни с них.',
    'Для существенного изменения создай карточку через `hasw new <id>` и запиши границы и наблюдаемые критерии приёмки. Если есть подходящий маршрут, добавь `--route <route-id>`. Используй `--detailed`, когда требования, проектирование и план реализации нужно обсуждать отдельно.',
    'Используй стек проекта и соблюдай архитектурные границы из маршрута. Изучи существующий код перед введением зависимостей или паттернов. Решения, влияющие на сопровождение или совместимость, добавляй через `hasw update <id> --section decisions --append --text "<решение и причина>"`.',
    'Для оптимизации зафиксируй исходный показатель и измерь результат в сопоставимых условиях. Выполни целевые проверки и допиши в раздел «Проверки» команды или сценарии, результаты и то, что ещё не проверено. Используй `hasw update`.',
    'Для продолжения начни с `hasw context <id> --resume`, чтобы получить сводку, критерии приёмки и маршрут. Если команда показывает изменения после записи сводки, сверяй статус с этими файлами в первую очередь. При необходимости запроси отдельный раздел через `hasw context <id> --section design` или `--section checks`.',
    'После значимого шага обновляй «Продолжение». Записывай следующее действие, последний подтверждённый результат и блокер. Новый текст согласованного правила сохрани через `hasw update <id> --section rules --from <file>`. Ставь чекбоксы для работы до архивации. Саму архивацию и последующую проверку записывай обычным текстом. Перед закрытием проверь файлы через `hasw check` и посмотри блок «Закрытие» через `hasw context <id> --resume`.',
  ],
};

const specificationInstructions: Record<Locale, string> = {
  en: 'Use Spec for precise implementation and tests. Open HSpec only for work affecting observable behavior, human decisions, or significant trade-offs. Update the affected rules in both layers when needed and link technical headings on a `Spec:` line. Surface disagreements for review. Use `hasw update <id> --section rules --target <file.md#heading>` for each existing section and review their combined diff with `hasw archive <id> --preview`.',
  ru: 'Используй Spec для точной реализации и проверки. Открывай HSpec, когда задача затрагивает наблюдаемое поведение, решения человека или значимые компромиссы. Обновляй только затронутые правила и связывай их с техническими разделами строкой `Spec:`. Выноси расхождения на согласование. Правки существующих разделов сохраняй через `hasw update <id> --section rules --target <file.md#заголовок>` и проверяй общий diff через `hasw archive <id> --preview`.',
};

function baseGuide(locale: Locale) {
  return `# Human-AI Spec Workflow\n\n${instructions[locale].map((line) => `- ${line}`).join('\n')}\n`;
}

export function guide(locale: Locale) {
  return `${baseGuide(locale)}- ${specificationInstructions[locale]}\n`;
}

export function updateAgentGuide(existing: string | undefined, locale: Locale) {
  const eol = existing?.includes('\r\n') ? '\r\n' : '\n';
  const block = [
    begin, '## Human-AI Spec Workflow', '', ...entryPoints[locale].map((line) => `- ${line}`), end,
  ].join(eol);
  if (!existing) return block + eol;

  const lines = markdownLines(existing);
  const markers = lines.flatMap(({ raw, visible }, index) => {
    const line = index === 0 ? raw.replace(/^\uFEFF/, '') : raw;
    return visible && [begin, end, legacyBegin, legacyEnd].includes(line) ? [{ line, index }] : [];
  });
  if (!markers.length) {
    const normalized = existing.replace(/\r\n/g, '\n').trim();
    if (normalized === guide(locale).trim() || normalized === baseGuide(locale).trim()) return existing;
    const gap = /(?:\r?\n){2}$/.test(existing) ? '' : existing.endsWith('\n') ? eol : eol + eol;
    const probe = 'HASW instruction insertion point';
    if (markdownLines(existing + gap + probe).at(-1)?.visible !== probe) {
      const bom = existing.startsWith('\uFEFF') ? '\uFEFF' : '';
      return bom + block + eol + eol + existing.slice(bom.length);
    }
    return existing + gap + block + eol;
  }
  if (markers.length !== 2 || ![[begin, end], [legacyBegin, legacyEnd]]
    .some(([first, last]) => markers[0].line === first && markers[1].line === last)) {
    throw new Error('AGENTS.md has ambiguous HASW markers. Keep one matched hasw:begin/end or isw:begin/end pair.');
  }

  const offsets = [0];
  for (const newline of existing.matchAll(/\r?\n/g)) offsets.push(newline.index + newline[0].length);
  const first = markers[0].index;
  const last = markers[1].index;
  const start = offsets[first] + Number(first === 0 && existing.startsWith('\uFEFF'));
  return existing.slice(0, start) + block + existing.slice(offsets[last] + lines[last].raw.length);
}
