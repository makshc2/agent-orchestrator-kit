import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function parseEnvFile(filePath) {
  if (!existsSync(filePath)) return {};
  const values = {};
  for (const line of readFileSync(filePath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

export function readFigmaToken(projectDir) {
  const dir = join(projectDir, '.agents');
  const envPath = join(dir, 'figma.local.env');
  const info = path => lstatSync(path, { throwIfNoEntry: false });
  if (!info(dir)?.isDirectory()) return '';
  const file = info(envPath);
  if (!file?.isFile() || file.size > 65536) return '';
  const values = parseEnvFile(envPath);
  return values.FIGMA_ACCESS_TOKEN || values.FIGMA_API_KEY || '';
}

// A shared link identifies a selection. Neither the link nor a forwarded query
// string is used as an API destination.
export function parseFigmaUrl(value) {
  const invalid = { fileKey: '', nodeId: '' };
  let url;
  try { url = new URL(value); } catch { return invalid; }
  if (url.protocol !== 'https:' || !['www.figma.com', 'figma.com'].includes(url.host)
      || url.username || url.password) return invalid;
  const match = url.pathname.match(/^\/(?:design|file|proto)\/([\w-]{1,128})(?:\/branch\/([\w-]{1,128}))?(?:\/[^/]*)?\/?$/);
  if (!match || url.searchParams.getAll('node-id').length > 1) return invalid;
  const nodeId = (url.searchParams.get('node-id') ?? '').replaceAll('-', ':');
  const version = url.searchParams.get('version-id') ?? url.searchParams.get('version');
  if ((nodeId && !validNodeId(nodeId)) || (version !== null && !/^\d{1,32}$/.test(version))) return invalid;
  return { fileKey: match[2] || match[1], nodeId, ...(version && { version }) };
}

export function validNodeId(id) {
  return typeof id === 'string' && id.length <= 160 && /^I?\d+:\d+(?:;I?\d+:\d+)*$/.test(id);
}

export function frameUrl({ fileKey, nodeId, version }) {
  const base = 'https://www.figma.com/design/' + fileKey;
  const params = new URLSearchParams();
  if (nodeId) params.set('node-id', nodeId.replaceAll(':', '-'));
  if (version) params.set('version-id', version);
  return base + (params.toString() ? '?' + params : '');
}

export class FigmaError extends Error {}

function assetAddress(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new FigmaError('Figma не повернула адресу зображення.'); }
  const host = url.hostname;
  const cdn = /(^|\.)figma(?:usercontent)?\.com$/.test(host);
  const s3 = /^(?:figma-(?:alpha|production)(?:-api|-img)?\.)?s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(host)
    && (host.startsWith('figma-') || /^\/figma-(?:alpha|production)(?:-api|-img)?\//.test(url.pathname));
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !(cdn || s3)) {
    throw new FigmaError('Невідома адреса сховища Figma. Завантаження зупинено.');
  }
  return url.href;
}

// One approved intake has one shared time and byte budget. Signed image URLs
// never receive credentials. Do not include response bodies or URLs in errors.
export function designClient(cwd, fetch = globalThis.fetch) {
  const token = readFigmaToken(cwd);
  if (!token) {
    throw new FigmaError('Запустіть npx agent-orchestrator-kit figma-setup і задайте FIGMA_ACCESS_TOKEN у .agents/figma.local.env локально. Не надсилайте токен у чат.');
  }
  const signal = AbortSignal.timeout(90000);
  let remaining = 48 * 1024 * 1024;
  const tooBig = () => new FigmaError('Матеріали Figma завеликі. Виберіть менші фрейми або локальний експорт.');
  async function get(url, api, limit) {
    if (signal.aborted) throw new FigmaError('Час очікування Figma минув. Повторіть пізніше або виберіть менший фрейм.');
    if (remaining <= 0) throw tooBig();
    const response = await fetch(url, { signal, redirect: 'error', ...(api && { headers: { 'X-Figma-Token': token } }) });
    const { status, headers, body } = response;
    if (!response.ok) {
      await body?.cancel();
      if (status === 429) {
        const wait = headers.get('retry-after');
        throw new FigmaError('Ліміт запитів Figma (429). Спробуйте ' + (/^\d{1,8}$/.test(wait) ? 'через ' + wait + ' с.' : 'пізніше.'));
      }
      if (status === 401 || status === 403) throw new FigmaError('Немає доступу до Figma. Перевірте токен, file_content:read і доступ до файлу.');
      if (status === 404) throw new FigmaError('Файл або фрейм Figma не знайдено. Перевірте посилання і доступ.');
      throw new FigmaError('Помилка відповіді Figma. Перевірте посилання і повторіть пізніше.');
    }
    if (!body || Number(headers.get('content-length')) > Math.min(limit, remaining)) {
      await body?.cancel();
      throw tooBig();
    }
    const chunks = [];
    for await (const bytes of body) {
      limit -= bytes.length;
      remaining -= bytes.length;
      if (limit < 0 || remaining < 0) throw tooBig();
      chunks.push(bytes);
    }
    return Buffer.concat(chunks);
  }
  return {
    async json(path, query = {}) {
      const url = new URL('https://api.figma.com/v1/' + path);
      url.search = new URLSearchParams(query);
      const data = JSON.parse((await get(url.href, true, 16 * 1024 * 1024)).toString('utf8'));
      if (!data || data.err || data.error || typeof data !== 'object') throw new FigmaError('Некоректна відповідь Figma.');
      return data;
    },
    async image(url) {
      return get(assetAddress(url), false, 12 * 1024 * 1024);
    },
  };
}
