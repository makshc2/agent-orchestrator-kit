import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Count distinct words, not occurrences (repeated UI labels should not win).
const profiles = {
  uk: 'зверстай зверстати відтвори додай додати зроби зробити виправ виправити онови зміни створи створити реалізуй налаштуй давай потрібно хочу перепиши розроби оновити додамо допоможи будь ласка переклади підготуй пошук звіт перевірку видали прибери перевір помилку помилки колір кнопку сторінку сторінки файли файлів файлі текст для треба щоб має автоматично мову українською користувача новий нову форму та і з',
  en: 'add fix change create build update remove delete implement make write show rename refactor migrate improve translate support ensure allow check use set enable disable replace correct adjust handle new small local task helper typo spelling password authentication migration security release publish page button login form color file files header label text test tests error design screen dashboard please the a an and in on to for with of this from without',
  pl: 'dodaj trzeba wyszukiwanie dodanie dodawać popraw napraw zmień utwórz stwórz zaktualizuj usuń zbuduj zaimplementuj przygotuj ustaw sprawdź przetłumacz chcę proszę nowy nową stronę strony przycisk przycisku logowania formularz hasło kolor pliki plikach plików błąd literówkę dla na do w i z',
  es: 'añade puedes quiero búsqueda agrega añadir agregar crea crear cambia actualiza modifica corrige arregla elimina implementa haz muestra mejora necesito nueva nuevo botón página inicio sesión archivo archivos contraseña formulario error para una un los las el en de del con la y',
  de: 'füge suche bitte hinzufügen erstelle erstellen ändere aktualisiere behebe korrigiere entferne lösche implementiere zeige passe an neue neuen schaltfläche anmeldung seite datei dateien fehler passwort formular die der das ein eine einen für den und mit auf in zu',
  fr: 'ajoute recherche peux ajouter crée créer modifie change corrige mettre mets jour supprime implémente affiche améliore veux nouveau nouvelle bouton connexion page fichier fichiers formulaire mot passe erreur veuillez pour le la les des du une un et de en dans avec',
  ja: '', zh: '',
};
export const languages = Object.freeze(Object.keys(profiles));
export function validateLanguage(code) {
  if (!languages.includes(code)) throw Error('Invalid Factory language');
  return code;
}

const words = new Map();
for (const [code, text] of Object.entries(profiles)) {
  for (const word of text.split(' ').filter(Boolean)) {
    if (!words.has(word)) words.set(word, new Set());
    words.get(word).add(code);
  }
}

function projectLanguage(cwd) {
  try {
    const yaml = readFileSync(join(cwd, '.agents/orchestrator.yaml'), 'utf8') + '\n';
    const project = yaml.match(/^project:[^\n]*\n((?:[ \t][^\n]*\n|\n)*)/m)?.[1];
    const code = project?.match(/^\s+agent_language:\s*["']?([a-z]{2})(?=[_\s"'#-]|$)/im)?.[1].toLowerCase();
    if (languages.includes(code)) return code;
  } catch { /* New projects may not have configuration. */ }
  return 'en';
}

export function detectLanguage(description = '', cwd = process.cwd()) {
  const text = description.normalize('NFC')
    .replace(/(?<![\p{L}\d])(?:[a-z]+[A-Z]\w*|[A-Z]{2,}-\d+)(?![\p{L}\d])/gu, ' ')
    .toLowerCase()
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]*"|«[^»]*»|“[^”]*”|‘[^’]*’|„[^“”]*[“”]|「[^」]*」|『[^』]*』|(?<!\p{L})'[^'\n]*'|^>.*$/gmu, ' ')
    .replace(/https?:\/\/\S+|(?:^|\s)(?:--\S+|\S*[/\\_]\S*|\S+\.\w+|[a-z]+-\d+)(?=\s|$)/gu, ' ');
  const scores = Object.fromEntries(languages.map(code => [code, 0]));
  for (const word of new Set(text.match(/[\p{L}\p{M}]+/gu))) {
    const hits = words.get(word);
    if (hits) for (const code of hits) scores[code] += hits.size > 1 ? 1 : 2;
  }
  if (/[іїєґ]/u.test(text)) scores.uk += 2;
  if (/[ąćęłńśźż]/u.test(text)) scores.pl += 2;
  if (/[ñ¿¡]/u.test(text)) scores.es += 2;
  if (/[ß]/u.test(text)) scores.de += 2;
  if (/mise à jour|s’il vous plaît/u.test(text)) scores.fr += 2;
  if (/por favor|iniciar sesión/u.test(text)) scores.es += 2;
  if (/[ぁ-ヿ]|作成|修正|追加|実装|移行/u.test(text)) scores.ja += 2;
  else if (/添加|增加|新增|创建|建立|修改|更新|删除|移除|实现|修复|更改|请|按钮|页面|登录|文件|支援|請|按鈕|頁面|登入|檔案|創建|刪除/u.test(text)) scores.zh += 2;
  const max = Math.max(...Object.values(scores));
  const winners = languages.filter(code => scores[code] === max);
  return max >= 2 && winners.length === 1 ? winners[0] : projectLanguage(cwd);
}

export function workflowLanguage(state, cwd) {
  if (state?.triage && Object.hasOwn(state.triage, 'language')) return validateLanguage(state.triage.language);
  return detectLanguage(state?.identity?.startsWith('description:') ? state.identity.slice(12) : '', cwd);
}

// Read only an existing task. Do not apply the project fallback to unrelated sessions.
export function storedLanguage(cwd, name) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) || name.length > 100 || name === 'archive') return;
  try {
    let path = cwd;
    for (const part of ['.agents', 'factory', 'workflows']) {
      path = join(path, part);
      if (!lstatSync(path).isDirectory()) return;
    }
    const file = join(path, name + '.json');
    if (!lstatSync(file).isFile()) return;
    const state = JSON.parse(readFileSync(file, 'utf8'));
    if (state.triage?.language !== undefined) return validateLanguage(state.triage.language);
  } catch { /* Unknown or unreadable task has no trusted language override. */ }
}
