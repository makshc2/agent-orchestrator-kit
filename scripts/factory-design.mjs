import { designMessages, fillDesign } from './factory-design-messages.mjs';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FigmaError, frameUrl, parseFigmaUrl } from '../bin/figma.js';
import { captureFigma, imageType } from './factory-figma.mjs';

const info = path => lstatSync(path, { throwIfNoEntry: false });
const urlPattern = /https?:\/\/[^\s<>"'()\x60\[\]]+/gi;
const imagePattern = /(?:^|[\s("'=\x60])((?:\.\/)?[\p{L}\d_./-]+\.(?:png|jpe?g|webp))(?=$|[\s)"',.!?\x60])/iu;
function figmaLink(raw) {
  const value = raw.replace(/[.,;:!?…]+$/u, '');
  return /figma\.com/i.test(value) && /\/(?:design|file|proto|board)\//i.test(value) ? parseFigmaUrl(value) : null;
}

// Drop share/tracking parameters before an address reaches chat state, tickets or an agent.
export function cleanDesignInput(text, language = 'uk') {
  const m = designMessages[language];
  if (typeof text !== 'string' || text.length > 16000 || /figd_|FIGMA_(?:API_KEY|ACCESS_TOKEN)\s*=/i.test(text)) {
    throw Error(m.invalid + '. ' + m.secret + ' .agents/figma.local.env.');
  }
  return text.trim().replace(urlPattern, raw => {
    const frame = figmaLink(raw);
    return !frame ? raw : frame.fileKey ? frameUrl(frame) : '[Figma]';
  });
}

// Keep the connection between a clause in the task and its selection without
// forwarding live URLs to a role. The brief lists sources in the same order.
export function designTaskText(description, design) {
  return description.replace(urlPattern, raw => {
    const frame = figmaLink(raw);
    if (!frame) return raw;
    const index = design?.frames?.findIndex(f => frameUrl(f) === frameUrl(frame)) ?? -1;
    return index < 0 ? '[reference omitted]' : '[Figma ' + (index + 1) + ']';
  });
}

function visualTask(text) {
  if (/test\S* (?:de |der |du )?ui\b|tests? (?:de )?capture|ui[- ]?(?:test|тест|テスト|测试)|тест\S* (?:для )?ui|(?:nagłów|cabecera|en-tête|заголов).{0,10}http/iu.test(text)) return false;
  const source = /(?:zrzut ekranu|captura de pantalla|capture d’écran|bildschirmfoto|スクリーンショット|截图|\bfigma\b|фігм|макет|скрін(?:шот|у|а|\s)|знім(?:ок|к[ау]) екрана|за дизайном|з дизайну|по дизайну|референс|mock[- ]?up|screenshot|wireframe|pixel[- ]perfect|match (?:the )?design|implement (?:this |the )?design)/iu;
  const visual = /(?:\b(?:ui|ux|redesign|landing page|design system|responsive|typography|dark mode)\b|(?:пере|з|с)?верста(?:й|ти|тись)|верстк|лендінг|редизайн|адаптивн|інтерфейс|дизайн[- ]систем|типографі|темн[ау] тем)/iu;
  const element = /(?:сторінк|екран|хедер|футер|сайдбар|кнопк|картк|модал|банер|дашборд|форм[ауи](?:\s|$)|меню|навігаці|\b(?:page|screen|header|footer|sidebar|button|card|modal|dashboard|navbar|dialog|banner|form|menu|toolbar|layout)\b)/iu;
  const action = /(?:дизайн|намалюй|створи|зроби|реалізу|оформ|перероби|онови|додай|відступ|колір|шрифт|\b(?:add|build|create|design|implement|style|restyle|redraw|layout|color|spacing|font|align)\b)/iu;
  const integration = /(?:figma|фігм).{0,12}(?:api|mcp|token|plugin|integration|токен|плагін|інтеграці)|(?:api|mcp|token|plugin|integration|інтеграці|токен).{0,12}(?:figma|фігм)/iu;
  if (integration.test(text) && !visual.test(text)) return false;
  if (/(?:\b(?:http|response|request|csv|auth) headers?\b|заголовк\S* (?:запит|відповід)|скріншотн\S* тест|\b(?:ui|screenshot) tests?\b)/iu.test(text)) return false;
  if (source.test(text) || /(?:онови|зроби|реалізуй|відтвори|повтори|втілити|втіль|перенеси|зміни) (?:новий )?дизайн/iu.test(text)) return true;
  if (/(?:інтерфейс\S* typescript|typescript[- ]інтерфейс|бекенд для|валідаці\S* форм|\bform validation\b|header (?:to|in) (?:the )?request)/iu.test(text)) return false;
  if (/walidac\S* formularz|validación de(?:l)? formulario|validierung.{0,14}formular|validation du formulaire|フォーム検証|表单验证/iu.test(text)) return false;
  const target = /formular(?:io|z|e|ios|ze)?(?!\p{L})|formulaire|フォーム|表单|表單|stron[ęay]|przycisk|ekran|página|botón|pantalla|seite\b|schaltfläche|bildschirm|bouton|écran|ページ|画面|ボタン|页面|按钮|頁面|按鈕/iu;
  const build = /utwórz|stwórz|dodaj|zaprojektuj|zmień|crea|añade|agrega|diseña|erstelle|füge|gestalte|crée|ajoute|dessine|作成|追加|変更|创建|添加|修改|新增/iu;
  return visual.test(text) || ((element.test(text) || target.test(text)) && (action.test(text) || build.test(text)));
}

function localImage(cwd, path) {
  const parts = path.split('/');
  if (!/\.(png|jpe?g|webp)$/i.test(path) || path.length > 512
      || parts.some(p => !p || p.startsWith('.') || !/^[\p{L}\d _.()-]+$/u.test(p))) return null;
  let file = cwd;
  for (const part of parts.slice(0, -1)) {
    file = join(file, part);
    if (!info(file)?.isDirectory()) return null;
  }
  file = join(file, parts.at(-1));
  const stat = info(file);
  if (!stat?.isFile() || stat.size > 12 * 1024 * 1024) return null;
  const bytes = readFileSync(file);
  const type = imageType(bytes);
  if (!type) return null;
  return { bytes, type, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export function designFor(description, answer, cwd, language = 'uk') {
  const m = designMessages[language];
  const sourceQuestion = [m.source, 'Figma (1–6, node-id)', 'PNG/JPG/WebP (≤12 MiB)',
    'project — ' + m.project, 'none — ' + m.none].join(' · ');
  if (answer === 'none') return null;
  const text = answer ?? description;
  if (answer === undefined && /(?:bez (?:zmian )?(?:w )?(?:ui|projektu|design)|sin (?:cambios de )?(?:diseño|ui)|ohne (?:design|ui)|sans (?:changement d[e’] ?)?(?:design|ui)|デザインなし|无需设计|不改界面|без (?:змін (?:у )?)?(?:дизайн|інтерфейс|ui)|\b(?:no|without) (?:any )?(?:ui|design|visual) changes?\b)/iu.test(text)) return null;
  const frames = new Map();
  const withoutLinks = text.replace(urlPattern, raw => {
    const frame = figmaLink(raw);
    if (!frame?.fileKey || !frame.nodeId) return raw;
    frames.set(frameUrl(frame), frame);
    return '';
  });
  const roles = { intake: 'design-agent', Implementer: 'design-implementer', Reviewer: 'visual and code review' };
  const visual = visualTask(text.replace(urlPattern, ' '));
  const existing = /(?:без (?:макет|фігм|figma)|наявн\S* стил|existing design system|without (?:figma|a mockup))/iu.test(text);
  if (answer === 'project' || (!answer && !frames.size && existing && visual)) {
    return { source: 'project', roles, extraTokens: 60000 };
  }
  if (/(?:figma\.com\/(?:design|file|proto|board)\/|\[Figma\])/i.test(withoutLinks) || frames.size > 6
      || (answer !== undefined && frames.size && withoutLinks.trim())) {
    return { question: m.invalid + '. ' + sourceQuestion };
  }
  if (frames.size) return { source: 'figma', frames: [...frames.values()], roles, extraTokens: 40000 + 10000 * frames.size };
  const image = answer ?? (visual ? text.match(imagePattern)?.[1] : null);
  if (image) {
    const path = image.replace(/^\.\//, '');
    const file = localImage(cwd, path);
    if (file) return { source: 'image', path, sha256: file.sha256, roles, extraTokens: 50000 };
    return { question: m.invalid + '. ' + sourceQuestion };
  }
  return answer !== undefined || visual ? { question: sourceQuestion } : null;
}

export function designReason(design, language = 'uk') {
  const m = designMessages[language];
  const source = design.source === 'figma'
    ? 'Figma — ' + design.frames.map(f => f.fileKey + ' / ' + f.nodeId + (f.version ? ' v' + f.version : '')).join(', ')
      + '. ' + m.capture + ' (figma-setup)'
    : design.source === 'image' ? m.image + ' ' + design.path : m.project;
  return [source, 'Design Intake + Design Agent — ' + m.effort + ' +' + design.extraTokens + '. Design Implementer + Reviewer ≥ Standard.'];
}

export async function captureDesign(design, name, { cwd, fetch, language = 'en' }) {
  const m = designMessages[language];
  const assets = new Map();
  let content;
  if (design.source === 'figma') {
    try {
      content = await captureFigma(design.frames, assets, { cwd, fetch, language });
    } catch (error) {
      if (!(error instanceof FigmaError) || language === 'uk') throw error;
      const reason = error.message;
      const seconds = reason.match(/через (\d+) с/)?.[1];
      const hint = reason.includes('figma-setup') ? 'figma-setup · .agents/figma.local.env'
        : reason.includes('file_content:read') ? 'file_content:read'
        : reason.includes('429') ? '429 · ' + m.wait + (seconds ? ' (' + seconds + ' s)' : '')
        : /завеликі|10 000|Забагато/.test(reason) ? m.large
        : reason.includes('адрес') ? m.address
        : /не знайдено|Фрейм Figma недоступний/.test(reason) ? m.notFound : m.invalid;
      throw new FigmaError('Figma — ' + hint);
    }
  } else if (design.source === 'image') {
    const image = localImage(cwd, design.path);
    if (!image || image.sha256 !== design.sha256) throw Error(m.invalid);
    const reference = 'reference.' + image.type;
    assets.set(reference, image.bytes);
    content = {
      source: m.image + ' ' + design.path, references: ['assets/' + reference],
      structure: m.layout, tokens: m.estimate, warnings: [m.raster],
    };
  } else {
    content = { source: m.project, references: [], structure: m.reuse, tokens: m.project, warnings: [m.missing] };
  }
  const captured = new Date().toISOString();
  const brief = composeBrief({ name, captured, content, language });
  return { brief, assets, warnings: content.warnings, content, captured };
}

// The brief is written once from what was captured and, when the design agent returns a design, once more with its
// decisions between the constraints and the confidence notes. Both writes happen before the design is frozen.
export function composeBrief({ name, captured, content, language = 'en', decisions }) {
  const m = designMessages[language];
  const { source, structure, tokens, references, warnings } = content;
  return [
    '# Design Brief', '', '**Change:** ' + name, '**Captured:** ' + captured, '',
    '## Source', '', source, '', '## Structure', '', structure, '', '## Tokens', '', tokens, '',
    '## Reference images', '', ...references.map(ref => '- ' + ref), ...(references.length ? [] : ['—']), '',
    '## Constraints', '', m.safe, m.reuse, '',
    ...(decisions ? ['## Design decisions', '', m.agentBrief, '', decisions, ''] : []),
    '## Confidence notes', '', ...warnings.map(w => '- ' + w), '- ' + m.verify, '',
  ].join('\n');
}

const DESIGN_LIMIT = 12000;
const DESIGN_MINIMUM = 40;
const secret = /figd_|FIGMA_(?:API_KEY|ACCESS_TOKEN)\s*=/i;

// What the design agent wrote becomes part of a file that Git may keep and that every later role reads as data. So it
// is only text: no control characters, no heading that could pass for a section of the brief, a bounded length, and
// nothing that looks like a Figma token. Anything else is not a design and the captured brief stays as it was.
export function cleanDecisions(raw) {
  if (typeof raw !== 'string') return { reason: 'SUMMARY_NOT_STRING' };
  const text = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/^#{1,2}(?=[ \t])/gm, '###').trim();
  if (text.length < DESIGN_MINIMUM) return { reason: 'EMPTY_DESIGN' };
  if (secret.test(text)) return { reason: 'UNSAFE_TEXT' };
  if (text.length <= DESIGN_LIMIT) return { text };
  const marker = '\n[truncated]';
  return { text: text.slice(0, DESIGN_LIMIT - marker.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + marker };
}

// With a design from the agent the capture is rewritten. For an existing-style task the agent replaces the note that
// said there was no reference to follow, because now there is a design.
export function withDecisions(capture, name, language, decisions) {
  const m = designMessages[language];
  const content = { ...capture.content, warnings: capture.content.warnings.filter(warning => warning !== m.missing) };
  return { ...capture, content, warnings: content.warnings,
    brief: composeBrief({ name, captured: capture.captured, content, language, decisions }) };
}

// The agent did not give a design. The person is told, and the brief stays exactly as it was captured.
export function withFailure(capture, language, reason) {
  return { ...capture, warnings: [...capture.warnings, fillDesign(designMessages[language].agentFailed, reason)] };
}

export function checkDesignPath(cwd, language = 'uk') {
  for (const dir of ['openspec', 'openspec/changes']) {
    if (info(join(cwd, dir))?.isDirectory() === false) throw Error(designMessages[language].invalid + ' · OpenSpec');
  }
}

export function saveDesign(cwd, name, { brief, assets, warnings }, language = 'uk') {
  checkDesignPath(cwd, language);
  const parent = join(cwd, 'openspec/changes');
  const dir = join(parent, name);
  mkdirSync(parent, { recursive: true });
  mkdirSync(dir, { mode: 0o700 });
  const options = { mode: 0o600, flag: 'wx' };
  try {
    mkdirSync(join(dir, 'assets'), { mode: 0o700 });
    for (const [file, bytes] of assets) writeFileSync(join(dir, 'assets', file), bytes, options);
    writeFileSync(join(dir, 'design-brief.md'), brief, options);
    return { brief: 'openspec/changes/' + name + '/design-brief.md', assets: assets.size, warnings };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
