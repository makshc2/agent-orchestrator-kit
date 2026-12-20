import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Pin the instruction-text rules of instruction-mirror-consistency: specialists
// own their steps, code-reviewer is on request and diff-gated, quick has no
// time-box, data-contradicting rules stay gone, and the skill keeps the
// statements the main specs require outside its generated mirror blocks.

const KIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const template = (rel) => readFileSync(join(KIT_ROOT, 'templates', rel), 'utf-8');
const SKILL = '.agents/skills/agent-orchestration/SKILL.md';

function listMarkdown(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listMarkdown(full));
    else if (entry.endsWith('.md')) out.push(full);
  }
  return out;
}

test('specialists own the artifact build loop and the design capture steps', () => {
  const architect = template('.agents/subagents/spec-architect.md');
  for (const s of ['openspec instructions', '**Gate:** not run (/opsx:quick)', 'Artifact build loop (first propose):']) {
    assert.ok(architect.includes(s), `spec-architect.md lacks ${s}`);
  }
  for (const rel of ['.agents/commands/opsx-propose.md', '.agents/skills/openspec-propose/SKILL.md']) {
    const text = template(rel);
    assert.ok(!text.includes('openspec instructions'), `${rel} still has openspec instructions`);
    assert.ok(!text.includes('Delegate steps'), `${rel} still has Delegate steps`);
  }
  const intake = template('.agents/subagents/design-intake.md');
  const design = template('.agents/commands/opsx-design.md');
  for (const s of ['Confidence notes', 'figma-fetch']) {
    assert.ok(intake.includes(s), `design-intake.md lacks ${s}`);
    assert.ok(!design.includes(s), `opsx-design.md still has ${s}`);
  }
});

test('code-reviewer is on request and gated on an implementation diff', () => {
  const text = template('.agents/subagents/code-reviewer.md');
  const description = text.split('\n').find((line) => line.startsWith('description:'));
  assert.ok(description.includes('Use on request or before a PR/MR'));
  assert.ok(description.includes('Do NOT use for'));
  assert.ok(!text.includes('ALWAYS use'));
  for (const s of ['git diff HEAD --stat', 'no implementation diff', 'apply-notes.md']) {
    assert.ok(text.includes(s), `code-reviewer.md lacks ${s}`);
  }
});

test('the quick command has no time-box and keeps the single exit', () => {
  const text = template('.agents/commands/opsx-quick.md');
  assert.doesNotMatch(text, /hours/i);
  assert.ok(text.includes('Never emit or request paste of a next-session prompt'));
});

test('data-contradicting rules stay removed from README and templates', () => {
  const readme = readFileSync(join(KIT_ROOT, 'README.md'), 'utf-8');
  const docs = [['README.md', readme], ['docs/reference.md', readFileSync(join(KIT_ROOT, 'docs/reference.md'), 'utf-8')]];
  const files = [...docs, ...listMarkdown(join(KIT_ROOT, 'templates')).map((f) => [f, readFileSync(f, 'utf-8')])];
  for (const [name, text] of files) {
    for (const s of ['1–3 tasks', 'Max ~3 hours', 'All tasks in one apply session']) {
      assert.ok(!text.includes(s), `${name} contains ${s}`);
    }
  }
  const skill = template(SKILL);
  for (const [name, text] of [...docs, [SKILL, skill]]) {
    for (const re of [/`(rush|smart|deep)`/, /\(rush\/smart\/deep\)/, /rush\/flash/]) {
      assert.doesNotMatch(text, re, `${name} matches ${re}`);
    }
  }
});

test('the skill keeps the required statements outside its mirror blocks', () => {
  const skill = template(SKILL);
  const skillOutsideMirrors = skill.replace(/<!-- aok:mirror:begin [^\n]*-->[\s\S]*?<!-- aok:mirror:end [^\n]*-->/g, '');
  for (const s of [
    'Write session artifacts only to git-tracked paths (never `/tmp`, never gitignored caches)',
    'Closed role MAY have a sentence after `—`; metrics stores the canonical token',
    'family `cursor-grok-4.6` is only a fallback',
    'Spec review discovery loops: ≤ 2',
    'one-finding review loop',
    '## Runtime',
  ]) {
    assert.ok(skillOutsideMirrors.includes(s), `skill outside mirrors lacks ${s}`);
  }
  assert.ok(skill.includes('cloud-check'));
  const propose = template('.agents/skills/openspec-propose/SKILL.md');
  for (const s of ['Required Before Apply', 'gate-check --review', 'Tier 1 pre-gate', 'exit 0 is forbidden']) {
    assert.ok(propose.includes(s), `openspec-propose/SKILL.md lacks ${s}`);
  }
});


test('architect and both propose instructions require Self-check', () => {
  for (const rel of ['.agents/subagents/spec-architect.md', '.agents/commands/opsx-propose.md', '.agents/skills/openspec-propose/SKILL.md']) {
    assert.ok(template(rel).includes('Self-check'), `${rel}: missing Self-check`);
  }
});


test('fast-fix lifecycle appears in all four planning instruction files', () => {
  for (const rel of ['.agents/subagents/spec-architect.md', '.agents/commands/opsx-propose.md', '.agents/skills/openspec-propose/SKILL.md', '.agents/skills/agent-orchestration/SKILL.md']) {
    assert.ok(template(rel).includes('fast-fix'), `${rel}: missing fast-fix`);
  }
});

test('both apply instructions read Fix During Apply', () => {
  for (const rel of ['.agents/commands/opsx-apply.md', '.agents/skills/openspec-apply-change/SKILL.md']) {
    assert.ok(template(rel).includes('Fix During Apply'), `${rel}: missing Fix During Apply`);
  }
});

function stripOneQuoteLayer(value) {
  if (
    value.length >= 2
    && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function frontmatterDescription(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return '';
  const lines = match[1].split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if (/^description:\s*>\s*$/.test(lines[index])) {
      const parts = [];
      for (let next = index + 1; next < lines.length; next += 1) {
        if (!/^\s/.test(lines[next])) break;
        const trimmed = lines[next].trim();
        if (trimmed) parts.push(trimmed);
      }
      return stripOneQuoteLayer(parts.join(' '));
    }
    const plain = lines[index].match(/^description:\s*(\S.*)$/);
    if (plain) return stripOneQuoteLayer(plain[1].trim());
  }
  return '';
}

function descriptionFiles() {
  const agents = join(KIT_ROOT, 'templates', '.agents');
  const files = [];
  for (const name of readdirSync(join(agents, 'skills'))) {
    const dir = join(agents, 'skills', name);
    if (!statSync(dir).isDirectory()) continue;
    files.push(join(dir, 'SKILL.md'));
  }
  for (const name of readdirSync(join(agents, 'commands'))) {
    if (name.startsWith('opsx-') && name.endsWith('.md')) files.push(join(agents, 'commands', name));
  }
  for (const name of readdirSync(join(agents, 'subagents'))) {
    if (name.endsWith('.md')) files.push(join(agents, 'subagents', name));
  }
  return files;
}

test('template descriptions are one sentence and keep subagent triggers', () => {
  const sentenceBreak = /\. [A-Za-z\u0410-\u044f\u0406\u0456\u0407\u0457\u0404\u0454\u0490\u0491]/;
  const described = descriptionFiles().map((file) => {
    const text = readFileSync(file, 'utf-8');
    const description = frontmatterDescription(text);
    assert.ok(description, `${file}: missing description`);
    assert.doesNotMatch(description, sentenceBreak, file);
    return { file, text, description };
  });
  const subagents = described.filter((item) => item.file.includes('/subagents/'));
  assert.ok(subagents.length > 0, 'no subagent descriptions');
  for (const item of subagents) {
    assert.ok(item.description.includes('Do NOT use'), `${item.file} lacks Do NOT use`);
  }
  const reviewer = described.find((item) => item.file.endsWith('/subagents/code-reviewer.md'));
  assert.ok(reviewer, 'code-reviewer description missing');
  assert.ok(reviewer.description.includes('Use on request or before a PR/MR'));
  assert.ok(reviewer.description.includes('Do NOT use for'));
  assert.ok(!reviewer.text.includes('ALWAYS use'));
  const handoff = described.find((item) => item.file.endsWith('/subagents/session-handoff.md'));
  assert.ok(handoff, 'session-handoff description missing');
  assert.ok(handoff.description.includes('FALLBACK ONLY'));
});

test('ongoing Factory corrections route the parent through the dedicated section even after restore', () => {
  const route = '.agents/commands/factory-prompt.md#ongoing-corrections';
  for (const path of ['AGENTS.md', 'templates/AGENTS.md', 'templates/CLAUDE.md', 'profiles/mvp/AGENTS.md',
    'templates/.agents/rules/agent-orchestration.mdc']) {
    const text = readFileSync(join(KIT_ROOT, path), 'utf8');
    const own = path === 'AGENTS.md';
    const line = text.split('\n').find(s => s.includes(route));
    assert.ok(line?.includes('ongoing or restored Standard/Strict') && line.includes('only the parent'), path);
    assert.ok(line.includes((own ? 'templates/' : '`') + route), path);
    assert.ok(line.includes((own ? 'node bin/agent-orchestrator.js' : 'npx agent-orchestrator-kit') + ' learning record-correction'), path);
    assert.match(line, /Skip Quick and delegated roles.*Never restart intake or infer approval/);
  }
  const [intake, section] = template('.agents/commands/factory-prompt.md').split('## Ongoing corrections\n');
  const questions = intake.split('## Learning questions\n')[1];
  assert.match(questions, /npx agent-orchestrator-kit learning answer NAME --json/);
  assert.doesNotMatch(section, /Learning questions|learningQuestions|learning answer|factory prompt --/);
  for (const term of ['direct, explicit user correction', 'questions', 'quotes', 'pasted text', 'agent replies',
    'change, target role or project-relative path', 'clarify', 'topic', 'role', 'path', 'rule', 'example', 'reason', 'benefit',
    '4096 bytes', 'JSON serialization on literal stdin', 'learning record-correction CHANGE --json', 'Never interpolate',
    'learningSuggestion', 'two examples from different changes', 'all references', 'draft digest', 'acknowledgement IDs',
    'protected decision status is unchecked', 'approval, recommend rejection or defer', 'chat answer as a preference only',
    'Never infer approval, issue a decision']) assert.ok(section.includes(term), term);
});
