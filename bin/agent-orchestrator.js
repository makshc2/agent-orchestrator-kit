#!/usr/bin/env node
import { Command, program } from 'commander';
import pc from 'picocolors';
import { readFileSync, readSync, lstatSync, existsSync, mkdirSync, copyFileSync, readdirSync, statSync, writeFileSync, rmSync, renameSync, chmodSync, realpathSync } from 'fs';
import { isatty } from 'node:tty';
import { join, dirname, basename, resolve, isAbsolute } from 'path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'url';
import { execSync, execFileSync } from 'child_process';
import { parseEnvFile, parseFigmaUrl, readFigmaToken } from './figma.js';
import { reviewVerdicts } from './review-verdict.js';
import {
  INSTALLED_PREFIX as FACTORY_PREFIX, callInfo, factoryStoreIssue, holdFactory, intakeDone, operatorFor, statusReport, usageLine, validName,
} from '../scripts/factory-status.mjs';
import { codexLines, liveView, readLive } from '../scripts/factory-live.mjs';
import { randomUUID } from 'node:crypto';
import { attributeCodex, projectSourceIds, warnAttribution, withMetricsLock } from './codex-progress.js';
import { collectSpend } from './spend-collect.js';
import { describeClaudeCostEstimate } from './claude-cost-estimate.js';
import { resolveRestoreClient, ampThreadIdFromEnv } from './session-client.js';
import { changeIssues, validateProjectedSpecs } from './spec-preflight.js';
import { collectRecoverySources } from './recovery-sources.js';
import { CANONICAL_ROLE_TOKENS, readKnowledge, renderKnowledge, slug, validKnowledgePath } from './project-knowledge.js';
import { storedLanguage } from '../scripts/factory-language.mjs';
import { cliMessages } from '../scripts/factory-cli-messages.mjs';
import { sessionMessages } from '../scripts/factory-session-messages.mjs';
import { buildRecoveryBriefing } from './session-recovery.js';
import { syncInstructionMirrors } from './instruction-mirrors.js';
import { refreshRootInstructions } from './root-instructions.js';
import {
  HOOK_CLIENTS,
  enableHooksClient,
  disableHooksClient,
  hooksStatus,
  refreshOwnedHookAssets,
} from './hooks/install.js';
import { bindSession, linkChild, resolveBinding, seenSessions } from './hooks/binding.js';
import { captureSnapshot } from './hooks/policies/recovery.js';
import { scopeIds } from './hooks/adapters/shared.js';
import { createStore as createHookStore } from './hooks/store.js';
import { recoverWorker, runWorker } from './hooks/workflow/worker.js';
import { registerCompletionIntent } from './hooks/workflow/completion.js';
import { runVerification } from './hooks/workflow/evidence.js';
import { buildReport, renderJson, renderMarkdown, ReportInputError } from './hooks/workflow/pr-report.js';
import {
  CHECKPOINT_DECISIONS_TOTAL,
  CHECKPOINT_TMP,
  buildRecord,
  buildSnapshot,
  decisionKey,
  mergeDecisions,
  readCheckpoint,
  saveCheckpoint,
  validateCheckpointInput,
} from './session-checkpoint.js';
import {
  earlierTimestamp,
  formatKyivDisplay,
  isoOrNull,
  laterTimestamp,
  nowUtcIso,
  parseFlexibleIso,
} from './metrics-time.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = join(__dirname, '..');
const KIT_VERSION = JSON.parse(readFileSync(join(KIT_ROOT, 'package.json'), 'utf-8')).version;

const VALID_PROFILES = ['generic', 'vue3', 'node', 'mvp'];

function listTemplateKitSkillDirs() {
  const skillsDir = join(KIT_ROOT, 'templates', '.agents', 'skills');
  if (!existsSync(skillsDir)) return [];
  return readdirSync(skillsDir)
    .filter((name) => {
      if (name.startsWith('subagent-')) return false;
      const full = join(skillsDir, name);
      return existsSync(full) && statSync(full).isDirectory();
    })
    .sort();
}

const KIT_MANAGED_PATHS = [
  '.agents/commands',
  '.agents/rules',
  '.agents/subagents',
  ...listTemplateKitSkillDirs().map((s) => `.agents/skills/${s}`),
  'scripts/sync-local-agent-skills.sh',
];

// CI workflow files are provider-specific and chosen once at `init --ci`.
// `update` must only refresh them if already present — never resurrect a
// workflow file for a provider the project doesn't use (e.g. after switching
// from GitHub Actions to GitLab CI and deleting the GitHub workflow).
const CI_WORKFLOW_PATHS = ['.github/workflows/agent-verify.yml', '.gitlab/agent-verify.yml'];

// Opt-in AI Spec Verifier files, per CI provider. `scripts/verify-specs.sh` is
// shared — it is stack- and CI-agnostic already.
const GITLAB_SPEC_VERIFY_PATHS = [
  '.gitlab/spec-verify.yml',
  'scripts/verify-specs.sh',
  'scripts/post-mr-verdict.sh',
];
const GITHUB_SPEC_VERIFY_PATHS = [
  '.github/workflows/spec-verify.yml',
  'scripts/verify-specs.sh',
  'scripts/post-pr-verdict-github.sh',
];

// Opt-in files: refreshed by `update` only when already present in the project
const KIT_OPTIN_PATHS = [...new Set([...GITLAB_SPEC_VERIFY_PATHS, ...GITHUB_SPEC_VERIFY_PATHS])];

function specVerifyPathsFor(ci) {
  return ci === 'github' ? GITHUB_SPEC_VERIFY_PATHS : GITLAB_SPEC_VERIFY_PATHS;
}

const VALID_CI_PROVIDERS = ['gitlab', 'github', 'none'];
const VERIFY_OPENSPEC_SCRIPT = 'npx openspec validate --all --strict';

const GITIGNORE_LINES = [
  '.cursor',
  '.cursor/memory.json',
  '.amp/settings.json',
  '.claude',
  '.agents/figma.local.env',
  '.agents/github.local.env',
  '.agents/gitlab.local.env',
  '.agents/spend/',
  '.agents/factory/',
];

const FIGMA_ENV_REL = join('.agents', 'figma.local.env');
const FIGMA_ENV_EXAMPLE_REL = join('.agents', 'figma.local.env.example');
const FIGMA_LAUNCHER_REL = join('scripts', 'figma-mcp-launcher.cjs');
const MEMORY_LAUNCHER_REL = join('scripts', 'memory-mcp-launcher.cjs');
const MEMORY_FILE_REL = join('.cursor', 'memory.json');
const GITHUB_ENV_REL = join('.agents', 'github.local.env');
const GITHUB_ENV_EXAMPLE_REL = join('.agents', 'github.local.env.example');
const GITHUB_LAUNCHER_REL = join('scripts', 'github-mcp-launcher.cjs');
const GITLAB_ENV_REL = join('.agents', 'gitlab.local.env');
const GITLAB_ENV_EXAMPLE_REL = join('.agents', 'gitlab.local.env.example');
const GITLAB_LAUNCHER_REL = join('scripts', 'gitlab-mcp-launcher.cjs');
const BROWSER_LAUNCHER_REL = join('scripts', 'browser-mcp-launcher.cjs');
const HOOK_SCRIPT_REL = join('scripts', 'pre-commit-gate-check.sh');
const CURSOR_SPEND_HOOK_REL = join('scripts', 'cursor-spend-hook.cjs');
const CURSOR_SPEND_COLLECT_REL = join('scripts', 'cursor-spend-collect.cjs');
const CURSOR_HOOKS_JSON_REL = join('.cursor', 'hooks.json');
const CURSOR_SPEND_HOOK_COMMAND = 'node scripts/cursor-spend-hook.cjs';
const CURSOR_SPEND_COLLECT_COMMAND = 'node scripts/cursor-spend-collect.cjs';
const CURSOR_SPEND_HOOK_EVENTS = ['stop', 'subagentStop', 'afterAgentResponse'];
const CURSOR_SPEND_COLLECT_EVENTS = ['sessionEnd'];
const CURSOR_USAGE_FILE_REL = join('.agents', 'spend', 'cursor-usage.jsonl');
const MCP_EXAMPLE_REL = join('.agents', 'mcp.json.example');
const AMP_EXAMPLE_REL = join('.agents', 'amp.settings.json.example');
const CODEX_CONFIG_EXAMPLE_REL = join('.agents', 'codex.config.toml.example');
const CODEX_CONFIG_REL = join('.codex', 'config.toml');
const OPTIONAL_MCP_SEED_STRIP = ['github', 'gitlab', 'browser'];
const HOOK_MARKER = '# agent-orchestrator-kit gate';
const HOOK_LINE = 'sh scripts/pre-commit-gate-check.sh';
const DEFAULT_GITLAB_API_URL = 'https://gitlab.com/api/v4';
const DEFAULT_MCP_INVENTORY = {
  baseline: ['memory'],
  optional: ['figma', 'github', 'gitlab', 'browser'],
};
const FIGMA_MANAGED_PATHS = [
  FIGMA_ENV_EXAMPLE_REL,
  FIGMA_LAUNCHER_REL,
  MCP_EXAMPLE_REL,
  AMP_EXAMPLE_REL,
  CODEX_CONFIG_EXAMPLE_REL,
];
const MEMORY_MANAGED_PATHS = [
  MEMORY_LAUNCHER_REL,
  MCP_EXAMPLE_REL,
  AMP_EXAMPLE_REL,
  CODEX_CONFIG_EXAMPLE_REL,
];
const OPTIONAL_MCP_MANAGED_PATHS = [
  GITHUB_ENV_EXAMPLE_REL,
  GITHUB_LAUNCHER_REL,
  GITLAB_ENV_EXAMPLE_REL,
  GITLAB_LAUNCHER_REL,
  BROWSER_LAUNCHER_REL,
  HOOK_SCRIPT_REL,
  MCP_EXAMPLE_REL,
  AMP_EXAMPLE_REL,
  CODEX_CONFIG_EXAMPLE_REL,
];
const MCP_SERVER_CONFIGS = {
  github: { command: 'node', args: [GITHUB_LAUNCHER_REL.replace(/\\/g, '/')] },
  gitlab: { command: 'node', args: [GITLAB_LAUNCHER_REL.replace(/\\/g, '/')] },
  browser: { command: 'node', args: [BROWSER_LAUNCHER_REL.replace(/\\/g, '/')] },
};
const MCP_TOOL_META = {
  memory: { launcher: MEMORY_LAUNCHER_REL, envRel: null, tokenKeys: [] },
  figma: { launcher: FIGMA_LAUNCHER_REL, envRel: FIGMA_ENV_REL, tokenKeys: ['FIGMA_ACCESS_TOKEN', 'FIGMA_API_KEY'] },
  github: {
    launcher: GITHUB_LAUNCHER_REL,
    envRel: GITHUB_ENV_REL,
    tokenKeys: ['GITHUB_PERSONAL_ACCESS_TOKEN', 'GITHUB_TOKEN'],
    vcs: 'github',
  },
  gitlab: {
    launcher: GITLAB_LAUNCHER_REL,
    envRel: GITLAB_ENV_REL,
    tokenKeys: ['GITLAB_PERSONAL_ACCESS_TOKEN', 'GITLAB_TOKEN'],
    vcs: 'gitlab',
  },
  browser: { launcher: BROWSER_LAUNCHER_REL, envRel: null, tokenKeys: [] },
};
const AMP_SPAWN_PREAMBLE =
  'CRITICAL (Amp / Cursor / Claude): Parent MUST spawn this skill as an isolated subagent with fresh context. Do not execute it in the main thread. If spawn is unavailable, STOP and report blocked — do not perform this specialist\'s work in the parent. Return only the structured subagent report.';
const HANDOFF_REQUIRED_SECTIONS = ['Closed role', 'Done', 'Next command'];
const HANDOFF_SECTIONS = [
  'Closed role',
  'Change',
  'Done',
  'Decisions',
  'Blocked',
  'Next command',
  'Next role',
  'Attach',
  'Subagents to spawn',
  'Constraints',
  'Runtime',
  'Prompt',
];
const CLOUD_ENV_MARKERS = ['CURSOR_BACKGROUND_AGENT'];
const VALID_RUNTIMES = new Set(['local', 'cloud']);
const CLOUD_PUSH_HINT = 'git push -u origin HEAD';

const log = {
  info: (msg) => console.log(pc.cyan('  →'), msg),
  ok: (msg) => console.log(pc.green('  ✓'), msg),
  warn: (msg) => console.log(pc.yellow('  !'), msg),
  err: (msg) => console.log(pc.red('  ✗'), msg),
  title: (msg) => console.log(pc.bold(pc.white(`\n${msg}`))),
};

function copyDir(src, dest, opts = {}) {
  const { overwrite = true, skip = [], delete: deleteStale = false } = opts;
  if (!existsSync(src)) return;
  mkdirSync(dest, { recursive: true });
  const srcEntries = readdirSync(src);
  for (const entry of srcEntries) {
    if (skip.includes(entry)) continue;
    const srcPath = join(src, entry);
    const destPath = join(dest, entry);
    if (statSync(srcPath).isDirectory()) {
      copyDir(srcPath, destPath, opts);
    } else {
      if (!overwrite && existsSync(destPath)) {
        log.warn(`skip (exists): ${destPath}`);
        continue;
      }
      copyFileSync(srcPath, destPath);
      log.ok(destPath.replace(process.cwd() + '/', ''));
    }
  }

  // Remove entries that exist in dest but no longer exist in src (e.g. skills
  // removed by a kit `update`), keeping .cursor/.claude in sync with .agents/.
  if (deleteStale && existsSync(dest)) {
    for (const entry of readdirSync(dest)) {
      if (skip.includes(entry) || srcEntries.includes(entry)) continue;
      const destPath = join(dest, entry);
      rmSync(destPath, { recursive: true, force: true });
      log.warn(`removed stale: ${destPath.replace(process.cwd() + '/', '')}`);
    }
  }
}

// `.agents/commands/opsx-<phase>.md` is the source of truth for the /opsx:*
// role commands. Cursor reads `.cursor/commands/<file>.md` as `/<file>`, so it
// gets a flat copy. Claude Code namespaces by subdirectory —
// `.claude/commands/opsx/<phase>.md` is what makes the documented
// `/opsx:<phase>` actually exist there.
function syncCommands(projectDir, ideDir, { namespaced }) {
  const src = join(projectDir, '.agents', 'commands');
  const dest = join(projectDir, ideDir, 'commands');
  if (!existsSync(src)) return;

  const files = readdirSync(src).filter((f) => f.endsWith('.md'));
  const written = new Set();
  mkdirSync(dest, { recursive: true });

  for (const file of files) {
    const match = namespaced && file.match(/^([a-z0-9]+)-(.+\.md)$/i);
    const rel = match ? join(match[1], match[2]) : file;
    const destPath = join(dest, rel);
    mkdirSync(dirname(destPath), { recursive: true });
    copyFileSync(join(src, file), destPath);
    written.add(rel);
    log.ok(destPath.replace(process.cwd() + '/', ''));
  }

  // Drop commands a kit `update` removed, mirroring the skills/subagents sync.
  const walk = (dir, prefix = '') => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const rel = prefix ? join(prefix, entry) : entry;
      if (statSync(full).isDirectory()) {
        walk(full, rel);
        if (readdirSync(full).length === 0) rmSync(full, { recursive: true, force: true });
      } else if (!written.has(rel)) {
        rmSync(full, { force: true });
        log.warn(`removed stale: ${join(dest, rel).replace(process.cwd() + '/', '')}`);
      }
    }
  };
  walk(dest);
}

function gitignoreLines(content) {
  return content.split('\n').map((l) => l.trim()).filter(Boolean);
}

function mergeGitignore(projectDir, lines, { silent = false } = {}) {
  const gitignorePath = join(projectDir, '.gitignore');
  const raw = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf-8') : '';
  const existing = gitignoreLines(raw);
  const toAdd = lines.filter((line) => !existing.includes(line));
  if (toAdd.length === 0) return;
  const prefix = raw.length > 0 && !raw.endsWith('\n') ? '\n' : '';
  writeFileSync(gitignorePath, raw + prefix + toAdd.join('\n') + '\n');
  if (!silent) log.ok('.gitignore updated');
}

function isFigmaConfigured(projectDir) {
  return Boolean(readFigmaToken(projectDir));
}

function ensureFigmaEnvFile(projectDir) {
  const dest = join(projectDir, FIGMA_ENV_REL);
  const example = join(projectDir, FIGMA_ENV_EXAMPLE_REL);
  const kitExample = join(KIT_ROOT, 'templates', FIGMA_ENV_EXAMPLE_REL);

  if (existsSync(dest)) {
    return { created: false, path: dest };
  }

  const src = existsSync(example) ? example : kitExample;
  if (!existsSync(src)) {
    throw new Error(`Missing template: ${FIGMA_ENV_EXAMPLE_REL}`);
  }

  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  chmodSync(dest, 0o600);
  return { created: true, path: dest };
}

function refreshFigmaManagedFiles(projectDir) {
  const templateDir = join(KIT_ROOT, 'templates');
  for (const rel of FIGMA_MANAGED_PATHS) {
    const src = join(templateDir, rel);
    const dest = join(projectDir, rel);
    if (!existsSync(src)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    log.ok(rel);
  }
}

function ensureFigmaMcpEntry(projectDir) {
  const figmaServer = {
    command: 'node',
    args: ['scripts/figma-mcp-launcher.cjs'],
  };

  upsertCodexMcpServer(projectDir, 'figma', figmaServer);
  const cursorPath = join(projectDir, '.mcp.json');
  if (existsSync(cursorPath)) {
    try {
      const cfg = JSON.parse(readFileSync(cursorPath, 'utf-8'));
      cfg.mcpServers = cfg.mcpServers || {};
      if (!cfg.mcpServers.figma) {
        cfg.mcpServers.figma = figmaServer;
        writeFileSync(cursorPath, `${JSON.stringify(cfg, null, 2)}\n`);
        log.ok('.mcp.json ← added figma server');
      } else {
        log.ok('.mcp.json already has figma server');
      }
    } catch {
      log.warn('.mcp.json present but invalid JSON — merge figma server manually from .agents/mcp.json.example');
    }
  }

  const ampPath = join(projectDir, '.amp', 'settings.json');
  if (existsSync(ampPath)) {
    try {
      const cfg = JSON.parse(readFileSync(ampPath, 'utf-8'));
      cfg['amp.mcpServers'] = cfg['amp.mcpServers'] || {};
      if (!cfg['amp.mcpServers'].figma) {
        cfg['amp.mcpServers'].figma = figmaServer;
        writeFileSync(ampPath, `${JSON.stringify(cfg, null, 2)}\n`);
        log.ok('.amp/settings.json ← added figma server');
      } else {
        log.ok('.amp/settings.json already has figma server');
      }
    } catch {
      log.warn('.amp/settings.json present but invalid JSON — merge figma server manually');
    }
  }
}

function memoryServerConfig() {
  return { command: 'node', args: [MEMORY_LAUNCHER_REL.replace(/\\/g, '/')] };
}

function refreshMemoryManagedFiles(projectDir) {
  const templateDir = join(KIT_ROOT, 'templates');
  for (const rel of MEMORY_MANAGED_PATHS) {
    const src = join(templateDir, rel);
    const dest = join(projectDir, rel);
    if (!existsSync(src)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    log.ok(rel);
  }
}

function chmodX(filePath) {
  try {
    chmodSync(filePath, 0o755);
  } catch {}
}

function refreshManagedRelPaths(projectDir, rels) {
  const templateDir = join(KIT_ROOT, 'templates');
  for (const rel of rels) {
    const src = join(templateDir, rel);
    const dest = join(projectDir, rel);
    if (!existsSync(src)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    if (rel.endsWith('.sh')) chmodX(dest);
    log.ok(rel);
  }
}

function refreshOptionalMcpManagedFiles(projectDir) {
  refreshManagedRelPaths(projectDir, OPTIONAL_MCP_MANAGED_PATHS);
}

function hookEventHasCommand(hooks, event, needle) {
  const entries = hooks[event];
  return Array.isArray(entries)
    && entries.some((entry) => entry && String(entry.command || '').includes(needle));
}

function cursorSpendHookEntryOk(projectDir) {
  const hooksPath = join(projectDir, CURSOR_HOOKS_JSON_REL);
  if (!existsSync(hooksPath)) return false;
  let config;
  try {
    config = JSON.parse(readFileSync(hooksPath, 'utf-8'));
  } catch {
    return false;
  }
  const hooks = config && typeof config === 'object' ? config.hooks : null;
  if (!hooks || typeof hooks !== 'object') return false;
  const writesOk = CURSOR_SPEND_HOOK_EVENTS.every((event) => hookEventHasCommand(hooks, event, 'cursor-spend-hook.cjs'));
  const collectOk = CURSOR_SPEND_COLLECT_EVENTS.every((event) => hookEventHasCommand(hooks, event, 'cursor-spend-collect.cjs'));
  return writesOk && collectOk;
}

// Mandatory spend capture: every kit project must record Cursor token usage
// locally so handoff/archive can collect real spend without manual flags.
function ensureManagedScript(projectDir, rel) {
  const src = join(KIT_ROOT, 'templates', rel);
  const dest = join(projectDir, rel);
  if (!existsSync(src)) return false;
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  return true;
}

function mergeHookCommands(config, events, command, needle) {
  let changed = false;
  for (const event of events) {
    const entries = Array.isArray(config.hooks[event]) ? config.hooks[event] : [];
    if (!entries.some((entry) => entry && String(entry.command || '').includes(needle))) {
      entries.push({ command });
      config.hooks[event] = entries;
      changed = true;
    }
  }
  return changed;
}

function ensureCursorSpendHook(projectDir) {
  const result = { script: false, hooksJson: false, error: null };
  if (ensureManagedScript(projectDir, CURSOR_SPEND_HOOK_REL)) result.script = true;
  ensureManagedScript(projectDir, CURSOR_SPEND_COLLECT_REL);

  const hooksPath = join(projectDir, CURSOR_HOOKS_JSON_REL);
  let config = { version: 1, hooks: {} };
  if (existsSync(hooksPath)) {
    try {
      config = JSON.parse(readFileSync(hooksPath, 'utf-8'));
    } catch {
      result.error = `${CURSOR_HOOKS_JSON_REL} is not valid JSON — fix it, then re-run any kit command`;
      return result;
    }
  }
  if (!config || typeof config !== 'object') config = { version: 1, hooks: {} };
  if (config.version == null) config.version = 1;
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  let changed = !existsSync(hooksPath);
  changed = mergeHookCommands(config, CURSOR_SPEND_HOOK_EVENTS, CURSOR_SPEND_HOOK_COMMAND, 'cursor-spend-hook.cjs') || changed;
  changed = mergeHookCommands(config, CURSOR_SPEND_COLLECT_EVENTS, CURSOR_SPEND_COLLECT_COMMAND, 'cursor-spend-collect.cjs') || changed;
  if (changed) {
    mkdirSync(dirname(hooksPath), { recursive: true });
    writeFileSync(hooksPath, `${JSON.stringify(config, null, 2)}\n`);
    result.hooksJson = true;
  }
  return result;
}

function reportCursorSpendHook(projectDir, emit) {
  const result = ensureCursorSpendHook(projectDir);
  if (result.error) {
    emit.warn(`Cursor spend hook: ${result.error}`);
    return result;
  }
  if (result.script) emit.ok(CURSOR_SPEND_HOOK_REL);
  if (result.hooksJson) emit.ok(`${CURSOR_HOOKS_JSON_REL} (stop / subagentStop / afterAgentResponse + sessionEnd collect)`);
  return result;
}

function countCursorUsageRecords(projectDir) {
  const filePath = join(projectDir, CURSOR_USAGE_FILE_REL);
  if (!existsSync(filePath)) return null;
  try {
    return readFileSync(filePath, 'utf-8').split('\n').filter((line) => line.trim()).length;
  } catch {
    return null;
  }
}

function printSpendHealth(projectDir) {
  console.log(pc.bold('\nSpend capture'));
  const scriptOk = existsSync(join(projectDir, CURSOR_SPEND_HOOK_REL));
  const entryOk = cursorSpendHookEntryOk(projectDir);
  const records = countCursorUsageRecords(projectDir);
  const cursorState = scriptOk && entryOk
    ? `ok${records != null ? ` (${records} records)` : ' (no turns recorded yet)'}`
    : 'optional — not configured (init/update/sync/mcp-setup)';
  console.log(`  cursor   ${cursorState}`);
  const home = process.env.HOME || '';
  const claudeOk = home && existsSync(join(home, '.claude', 'projects'));
  console.log(`  claude   ${claudeOk ? 'ok (~/.claude/projects)' : 'no local Claude data'}`);
  const ampDir = process.env.AMP_DATA_DIR && String(process.env.AMP_DATA_DIR).trim()
    ? String(process.env.AMP_DATA_DIR).trim()
    : join(home, '.local', 'share', 'amp');
  const ampOk = existsSync(join(ampDir, 'threads'));
  console.log(`  amp      ${ampOk ? 'ok (threads found)' : 'no local Amp data'}; locked client + amp threads export`);
  console.log('');
}

function parseGitRemoteHostname(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    if (/^(https?|ssh|git):\/\//i.test(raw)) {
      return new URL(raw).hostname.replace(/^www\./i, '').toLowerCase();
    }
  } catch {}
  const scp = raw.match(/^(?:[^@\s]+@)?([^:/\s]+)[:/]/);
  return scp ? scp[1].replace(/^www\./i, '').toLowerCase() : '';
}

function detectVcsHostFromRemoteUrl(url) {
  const hostname = parseGitRemoteHostname(url);
  if (!hostname) return { kind: 'none', hostname: '', apiUrl: '' };
  if (hostname === 'github.com') return { kind: 'github', hostname, apiUrl: '' };
  if (hostname === 'gitlab.com' || hostname.includes('gitlab')) {
    return { kind: 'gitlab', hostname, apiUrl: `https://${hostname}/api/v4` };
  }
  return { kind: 'none', hostname, apiUrl: '' };
}

function readGitOriginUrl(projectDir) {
  try {
    return execSync('git remote get-url origin', {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf-8',
    }).trim();
  } catch {
    return '';
  }
}

function detectVcsHost(projectDir) {
  return detectVcsHostFromRemoteUrl(readGitOriginUrl(projectDir));
}

function gitConfigGet(projectDir, key) {
  try {
    return execSync(`git config --get ${key}`, {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf-8',
    }).trim();
  } catch {
    return '';
  }
}

function isGitRepo(projectDir) {
  try {
    execSync('git rev-parse --is-inside-work-tree', {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

function isKitHooksPath(value) {
  const v = String(value || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return v === '.githooks' || v.endsWith('/.githooks');
}

function ensureHookLine(filePath, { shebang = false } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  let content = existsSync(filePath) ? readFileSync(filePath, 'utf-8') : shebang ? '#!/usr/bin/env sh\n' : '';
  if (content.includes('pre-commit-gate-check.sh')) {
    chmodX(filePath);
    return { added: false };
  }
  const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
  writeFileSync(filePath, `${content}${prefix}${HOOK_MARKER}\n${HOOK_LINE}\n`);
  chmodX(filePath);
  return { added: true };
}

function runHooksSetup(projectDir) {
  refreshManagedRelPaths(projectDir, [HOOK_SCRIPT_REL]);
  const huskyDir = join(projectDir, '.husky');
  if (existsSync(huskyDir) && statSync(huskyDir).isDirectory()) {
    const result = ensureHookLine(join(huskyDir, 'pre-commit'));
    if (result.added) log.ok('.husky/pre-commit ← gate line');
    else log.ok('.husky/pre-commit already has gate line');
    return { ok: true, mode: 'husky' };
  }

  if (!isGitRepo(projectDir)) {
    log.err('not a git repository — run git init, then re-run hooks-setup');
    return { ok: false, mode: 'none' };
  }

  const current = gitConfigGet(projectDir, 'core.hooksPath');
  if (current && !isKitHooksPath(current)) {
    log.err(`refusing to overwrite core.hooksPath (${current})`);
    log.info('Add this line to your existing pre-commit hook:');
    log.info(`  ${HOOK_LINE}`);
    log.info('Or reset: git config --unset core.hooksPath  then re-run hooks-setup');
    return { ok: false, mode: 'foreign' };
  }

  const result = ensureHookLine(join(projectDir, '.githooks', 'pre-commit'), { shebang: true });
  if (result.added) log.ok('.githooks/pre-commit');
  else log.ok('.githooks/pre-commit already present');
  if (!isKitHooksPath(current)) {
    execSync('git config core.hooksPath .githooks', { cwd: projectDir, stdio: 'pipe' });
    log.ok('core.hooksPath = .githooks');
  } else {
    log.ok('core.hooksPath already .githooks');
  }
  return { ok: true, mode: 'githooks' };
}

function ensureEnvFromExample(projectDir, destRel, exampleRel) {
  const dest = join(projectDir, destRel);
  const example = join(projectDir, exampleRel);
  const kitExample = join(KIT_ROOT, 'templates', exampleRel);
  if (existsSync(dest)) return { created: false, path: dest };
  const src = existsSync(example) ? example : kitExample;
  if (!existsSync(src)) throw new Error(`Missing template: ${exampleRel}`);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  return { created: true, path: dest };
}

function upsertEnvKey(filePath, key, value) {
  const raw = existsSync(filePath) ? readFileSync(filePath, 'utf-8') : '';
  const re = new RegExp(`^${key}=.*$`, 'm');
  const line = `${key}=${value}`;
  const next = re.test(raw)
    ? raw.replace(re, line)
    : `${raw}${raw && !raw.endsWith('\n') ? '\n' : ''}${line}\n`;
  writeFileSync(filePath, next.endsWith('\n') ? next : `${next}\n`);
}

function envHasAnyKey(projectDir, envRel, keys) {
  if (!envRel || !keys.length) return true;
  const values = parseEnvFile(join(projectDir, envRel));
  return keys.some((key) => Boolean(values[key]));
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

const MCP_JSON_CLIENTS = [
  { file: '.cursor/mcp.json', key: 'mcpServers', example: MCP_EXAMPLE_REL, cursor: true },
  { file: '.mcp.json', key: 'mcpServers', example: MCP_EXAMPLE_REL },
  { file: '.amp/settings.json', key: 'amp.mcpServers', example: AMP_EXAMPLE_REL, amp: true },
];
const LEGACY_MEMORY = {
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-memory'],
  env: { MEMORY_FILE_PATH: '.cursor/memory.json' },
};

function isManagedLauncher(server, relative, amp) {
  if (server?.command !== 'node' || Object.keys(server).length !== 2 ||
      !Array.isArray(server.args) || server.args.length !== 1) return false;
  const [arg] = server.args;
  // An Amp project may have moved since the previous setup.
  return arg === relative || (amp && typeof arg === 'string' && isAbsolute(arg) &&
    arg.replace(/\\/g, '/').endsWith('/' + relative));
}

function mergeMcpJson(projectDir, setup) {
  const configs = { memory: memoryServerConfig(), ...MCP_SERVER_CONFIGS };
  for (const { file, key, example, amp, cursor } of MCP_JSON_CLIENTS) {
    const path = join(projectDir, file);
    const fresh = !existsSync(path);
    const cfg = readJsonFile(fresh ? join(projectDir, example) : path);
    const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
    if (!isMap(cfg) || (Object.hasOwn(cfg, key) && !isMap(cfg[key]))) {
      log.warn(`${file} invalid JSON or server map — skipped`);
      continue;
    }
    const servers = cfg[key] ??= {};
    if (fresh) {
      for (const name of OPTIONAL_MCP_SEED_STRIP) delete servers[name];
    }
    let changed = fresh;
    for (const [name, server] of Object.entries(configs)) {
      const present = Object.hasOwn(servers, name);
      const required = name === 'memory' || setup?.vcs === name || (name === 'browser' && setup?.browser);
      const remove = setup && (name === 'github' || name === 'gitlab') && !required;
      if (!present && !required) continue;
      const current = servers[name];
      const [relative] = server.args;
      const legacy = name === 'memory' && !cursor && isDeepStrictEqual(current, LEGACY_MEMORY);
      if (present && !legacy && !isManagedLauncher(current, relative, amp)) {
        log.warn(`${file} conflicting ${name} server — kept existing entry`);
        continue;
      }
      if (remove) {
        delete servers[name];
      } else {
        const desired = amp ? { command: 'node', args: [resolve(projectDir, relative)] } : server;
        if (isDeepStrictEqual(current, desired)) continue;
        servers[name] = desired;
      }
      changed = true;
    }
    if (changed) {
      writeJsonFile(path, cfg);
      log.ok(`${file} ${fresh ? 'created from example' : 'updated'}`);
    }
  }
}

function liveMcpHasServer(projectDir, name) {
  return MCP_JSON_CLIENTS.some(({ file, key }) => readJsonFile(join(projectDir, file))?.[key]?.[name]);
}

function parseMcpInventory(content) {
  const baseline = [];
  const optional = [];
  let inMcp = false;
  let section = null;
  for (const line of String(content || '').split('\n')) {
    if (/^mcp:\s*$/.test(line)) {
      inMcp = true;
      section = null;
      continue;
    }
    if (inMcp && /^\S/.test(line)) break;
    if (!inMcp) continue;
    if (/^\s+baseline:\s*$/.test(line)) {
      section = 'baseline';
      continue;
    }
    if (/^\s+optional:\s*$/.test(line)) {
      section = 'optional';
      continue;
    }
    const item = line.match(/^\s+-\s+([A-Za-z0-9_-]+)\s*$/);
    if (item && section === 'baseline') baseline.push(item[1]);
    else if (item && section === 'optional') optional.push(item[1]);
  }
  return { baseline, optional };
}

function readMcpInventory(projectDir) {
  const orchPath = join(projectDir, '.agents', 'orchestrator.yaml');
  if (!existsSync(orchPath)) return { ...DEFAULT_MCP_INVENTORY };
  const parsed = parseMcpInventory(readFileSync(orchPath, 'utf-8'));
  if (!parsed.baseline.length && !parsed.optional.length) return { ...DEFAULT_MCP_INVENTORY };
  return parsed;
}

function parseSkillsInventory(content) {
  const kit = [];
  const stack = [];
  let external = '';
  let found = false;
  let inSkills = false;
  let section = null;
  for (const line of String(content || '').split(/\r?\n/)) {
    if (/^skills:\s*$/.test(line)) {
      found = true;
      inSkills = true;
      section = null;
      continue;
    }
    if (inSkills && /^\S/.test(line)) break;
    if (!inSkills) continue;
    if (/^\s+kit:\s*$/.test(line) || /^\s+kit:\s*\[\s*\]\s*$/.test(line)) {
      section = 'kit';
      continue;
    }
    if (/^\s+stack:\s*$/.test(line) || /^\s+stack:\s*\[\s*\]\s*$/.test(line)) {
      section = 'stack';
      continue;
    }
    const ext = line.match(/^\s+external:\s*(.*?)\s*$/);
    if (ext) {
      section = null;
      let raw = ext[1];
      if (
        (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
        (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
      ) {
        raw = raw.slice(1, -1);
      }
      external = raw;
      continue;
    }
    const item = line.match(/^\s+-\s+([A-Za-z0-9_-]+)\s*$/);
    if (item && section === 'kit') kit.push(item[1]);
    else if (item && section === 'stack') stack.push(item[1]);
  }
  return { kit, stack, external, found };
}

function readSkillsInventory(projectDir) {
  const fallback = { kit: listTemplateKitSkillDirs(), stack: [], external: '' };
  const orchPath = join(projectDir, '.agents', 'orchestrator.yaml');
  if (!existsSync(orchPath)) return fallback;
  const parsed = parseSkillsInventory(readFileSync(orchPath, 'utf-8'));
  if (!parsed.found) return fallback;
  return { kit: parsed.kit, stack: parsed.stack, external: parsed.external };
}

function printMcpHealth(projectDir) {
  const inventory = readMcpInventory(projectDir);
  const tools = [...new Set([...inventory.baseline, ...inventory.optional])];
  if (!tools.length) return;
  const detected = detectVcsHost(projectDir);
  console.log(pc.bold('\nMCP health'));
  for (const name of tools) {
    const meta = MCP_TOOL_META[name] || { launcher: join('scripts', `${name}-mcp-launcher.cjs`), envRel: null, tokenKeys: [] };
    if (meta.vcs && detected.kind !== meta.vcs) {
      console.log(`  ${name.padEnd(8)} skipped (no origin match)`);
      continue;
    }
    const launcherOk = existsSync(join(projectDir, meta.launcher));
    const tokenOk = envHasAnyKey(projectDir, meta.envRel, meta.tokenKeys);
    const entryOk = liveMcpHasServer(projectDir, name);
    const ok = launcherOk && tokenOk && entryOk;
    console.log(`  ${name.padEnd(8)} ${ok ? 'ok' : 'not configured'}`);
  }
  console.log('');
}

function resolveMcpSetupVcs(projectDir, override) {
  const detected = detectVcsHost(projectDir);
  if (override === 'github' || override === 'gitlab') {
    if (override === 'gitlab') {
      const apiUrl = detected.kind === 'gitlab' && detected.apiUrl ? detected.apiUrl : DEFAULT_GITLAB_API_URL;
      return { kind: 'gitlab', hostname: detected.kind === 'gitlab' ? detected.hostname : 'gitlab.com', apiUrl, overridden: true };
    }
    return { kind: 'github', hostname: detected.hostname || 'github.com', apiUrl: '', overridden: true };
  }
  return { ...detected, overridden: false };
}

function runMcpSetup(projectDir, { vcs = '', browser = true } = {}) {
  refreshFigmaManagedFiles(projectDir);
  refreshMemoryManagedFiles(projectDir);
  refreshOptionalMcpManagedFiles(projectDir);
  reportCursorSpendHook(projectDir, log);
  mergeGitignore(projectDir, GITIGNORE_LINES);

  const selected = resolveMcpSetupVcs(projectDir, vcs);
  if (selected.kind === 'github') log.info('VCS MCP: github');
  else if (selected.kind === 'gitlab') log.info(`VCS MCP: gitlab (${selected.hostname})`);
  else log.info('VCS MCP: skipped (no origin match)');

  if (selected.kind === 'github') {
    const env = ensureEnvFromExample(projectDir, GITHUB_ENV_REL, GITHUB_ENV_EXAMPLE_REL);
    log.ok(env.created ? `Created ${GITHUB_ENV_REL}` : `${GITHUB_ENV_REL} already exists`);
    if (!envHasAnyKey(projectDir, GITHUB_ENV_REL, ['GITHUB_PERSONAL_ACCESS_TOKEN', 'GITHUB_TOKEN'])) {
      log.warn('GitHub token: missing — set GITHUB_PERSONAL_ACCESS_TOKEN in .agents/github.local.env (do not paste into chat)');
    }
  } else if (selected.kind === 'gitlab') {
    const env = ensureEnvFromExample(projectDir, GITLAB_ENV_REL, GITLAB_ENV_EXAMPLE_REL);
    log.ok(env.created ? `Created ${GITLAB_ENV_REL}` : `${GITLAB_ENV_REL} already exists`);
    upsertEnvKey(env.path, 'GITLAB_API_URL', selected.apiUrl || DEFAULT_GITLAB_API_URL);
    log.ok(`GITLAB_API_URL host: ${selected.hostname || 'gitlab.com'}`);
    if (!envHasAnyKey(projectDir, GITLAB_ENV_REL, ['GITLAB_PERSONAL_ACCESS_TOKEN', 'GITLAB_TOKEN'])) {
      log.warn('GitLab token: missing — set GITLAB_PERSONAL_ACCESS_TOKEN in .agents/gitlab.local.env (do not paste into chat)');
    }
  }

  mergeMcpJson(projectDir, { vcs: selected.kind, browser });

  const namesToAdd = [];
  if (selected.kind === 'github' || selected.kind === 'gitlab') namesToAdd.push(selected.kind);
  if (browser) namesToAdd.push('browser');
  for (const name of namesToAdd) {
    upsertCodexMcpServer(projectDir, name, MCP_SERVER_CONFIGS[name]);
  }

  log.info('Restart Cursor / Amp after saving tokens');
}

function writeJsonFile(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function codexMcpHeaderAt(content, name) {
  const ident = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `^[ \\t]*\\[mcp_servers\\.(?:${ident}|"${ident}"|'${ident}')\\][ \\t]*(?:#.*)?\\r?$`,
    'm',
  ).exec(content);
  if (!match) return null;
  return { index: match.index, length: match[0].length };
}

function codexMcpTableSpan(content, name) {
  const header = codexMcpHeaderAt(content, name);
  if (!header) return null;
  const start = header.index;
  let cursor = start + header.length;
  if (content.startsWith('\r\n', cursor)) cursor += 2;
  else if (content[cursor] === '\n' || content[cursor] === '\r') cursor += 1;

  while (cursor < content.length) {
    const nextNl = content.indexOf('\n', cursor);
    const lineEnd = nextNl === -1 ? content.length : nextNl;
    const line = content.slice(cursor, lineEnd).replace(/\r$/, '');
    if (/^[ \t]*\[/.test(line)) break;
    cursor = nextNl === -1 ? content.length : nextNl + 1;
  }

  let contentEnd = cursor;
  while (contentEnd > start && /\s/.test(content[contentEnd - 1])) contentEnd -= 1;
  let end = contentEnd;
  if (content.startsWith('\r\n', end)) end += 2;
  else if (content[end] === '\n' || content[end] === '\r') end += 1;
  return { start, end };
}

function codexMcpServerText(name, server) {
  const args = (server?.args || []).map((arg) => tomlBasicString(String(arg).replace(/\\/g, '/')));
  return `[mcp_servers.${name}]\ncommand = ${tomlBasicString(String(server?.command || 'node'))}\nargs = [${args.join(', ')}]\n`;
}

function codexMcpTableUsesLauncher(tableText, server) {
  const commandOk = /^[ \t]*command[ \t]*=[ \t]*(?:"node"|'node')[ \t]*(?:#.*)?\r?$/m.test(tableText);
  if (!commandOk) return false;
  return (server?.args || []).some((arg) => {
    const base = String(arg).replace(/\\/g, '/').split('/').pop();
    return Boolean(base) && tableText.includes(base);
  });
}

function codexMcpTextIsSafe(text) {
  return !/MEMORY_FILE_PATH|ghp_|glpat-|figd_/.test(text);
}

// Dotted keys and inline tables can define a server without a [mcp_servers.name] header.
function codexMcpDeclaration(text, name) {
  let section = [];
  for (const raw of text.split('\n')) {
    const line = raw.trimStart();
    const header = /^\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    const key = header?.[1] ?? /^([^#=]+)=/.exec(line)?.[1];
    if (!key) continue;
    const parts = key.split('.').map(part => part.trim().replace(/^(?:"(\w+)"|'(\w+)')$/, '$1$2'));
    if (header) section = parts;
    const path = header ? section : [...section, ...parts];
    if (path[0] !== 'mcp_servers') continue;
    if (!header && path.length === 1) return 'inline-map';
    if (path[1] === name) return 'server';
  }
  return null;
}

function upsertCodexMcpServer(projectDir, name, server) {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    log.warn(`.codex/config.toml — skipped invalid server name ${name}`);
    return false;
  }
  const filePath = join(projectDir, CODEX_CONFIG_REL);
  const label = '.codex/config.toml';
  let existing = '';
  if (existsSync(filePath)) {
    try {
      existing = readFileSync(filePath, 'utf-8');
    } catch {
      log.warn(`${label} present but unreadable — merge ${name} server manually`);
      return false;
    }
  }

  const bare = codexMcpServerText(name, server);
  const rendered = name === 'browser'
    ? bare + 'env_vars = ["PLAYWRIGHT_MCP_HEADLESS", "PLAYWRIGHT_MCP_ISOLATED", "PLAYWRIGHT_MCP_SANDBOX"]\n'
    : bare;
  if (!codexMcpTextIsSafe(rendered)) {
    log.warn(`${label} — refused to write ${name} server`);
    return false;
  }

  const span = codexMcpTableSpan(existing, name);
  const kept = name === 'memory'
    ? `${label} already uses memory launcher`
    : `${label} already has ${name} server`;
  const wrote = name === 'memory'
    ? `${label} ← memory launcher`
    : span
      ? `${label} ← updated ${name} server`
      : `${label} ← added ${name} server`;

  if (!span || name === 'browser' || name === 'figma') {
    // An apparently stock table can still have user-owned settings in a separate subtable.
    const rest = span ? existing.slice(0, span.start) + existing.slice(span.end) : existing;
    const declaration = codexMcpDeclaration(rest, name);
    if (declaration === 'inline-map') {
      log.warn(`${label} uses an inline mcp_servers map — merge ${name} manually`);
      return false;
    }
    if (declaration || (span && existing.slice(span.start, span.end) !== bare)) {
      log.ok(kept);
      return false;
    }
  }
  if (span) {
    const current = existing.slice(span.start, span.end);
    if (name !== 'browser' && (codexMcpTableUsesLauncher(current, server) || current === rendered)) {
      log.ok(kept);
      return false;
    }
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, existing.slice(0, span.start) + rendered + existing.slice(span.end));
    log.ok(wrote);
    return true;
  }

  let next = rendered;
  if (existing) {
    let prefix = existing;
    if (!prefix.endsWith('\n')) prefix += '\n';
    if (!prefix.endsWith('\n\n')) prefix += '\n';
    next = prefix + rendered;
  }
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, next);
  log.ok(wrote);
  return true;
}

function ensureMemoryMcpEntry(projectDir) {
  mkdirSync(join(projectDir, '.cursor'), { recursive: true });
  const memoryFile = join(projectDir, MEMORY_FILE_REL);
  if (!existsSync(memoryFile)) {
    writeFileSync(memoryFile, '');
    log.ok('.cursor/memory.json created');
  }

  mergeMcpJson(projectDir);
  upsertCodexMcpServer(projectDir, 'memory', memoryServerConfig());
}

// `handoff.spawn_handoff_subagent` defaults to false (templates/orchestrator.yaml):
// the next-session prompt names the `session-handoff` fallback spawn only when
// the consumer opted in. A missing key or a missing file both read as false.
function readOrchestratorMeta(projectDir) {
  const orchPath = join(projectDir, '.agents', 'orchestrator.yaml');
  if (!existsSync(orchPath)) return { agentLanguage: 'en', spawnHandoffSubagent: false };
  const content = readFileSync(orchPath, 'utf-8');
  const lang = content.match(/agent_language:\s*["']?([A-Za-z_-]+)/);
  const spawn = content.match(/spawn_handoff_subagent:\s*(true|false)/);
  return {
    agentLanguage: lang ? lang[1] : 'en',
    spawnHandoffSubagent: Boolean(spawn && spawn[1] === 'true'),
  };
}

function parseHandoffMarkdown(content) {
  const sections = {};
  const parts = String(content || '').split(/^## /m);
  for (const part of parts.slice(1)) {
    const nl = part.indexOf('\n');
    const title = (nl === -1 ? part : part.slice(0, nl)).trim();
    const body = nl === -1 ? '' : part.slice(nl + 1).trim();
    sections[title] = body;
  }
  return sections;
}

// The `## Change` section is a bullet list (`- name: <x>`), but the next-thread
// prompt inlines it after its own bullet. Flatten it so the prompt does not
// read "- Change: - name: <x>".
function inlineChangeLabel(value, fallbackName) {
  const text = String(value || '').trim();
  if (!text) return fallbackName;
  const parts = text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter(Boolean);
  if (parts.length === 0) return fallbackName;
  const named = parts.find((p) => /^name:\s*/i.test(p));
  if (named) {
    const rest = parts.filter((p) => p !== named);
    const label = named.replace(/^name:\s*/i, '').trim() || fallbackName;
    return rest.length ? `${label} (${rest.join('; ')})` : label;
  }
  return parts.join('; ');
}

function firstLineCommand(value) {
  const match = String(value || '').match(/\/opsx:[^\s`]+(?:\s+[^\s`]+)?/);
  if (match) return match[0].trim();
  return String(value || '').replace(/^[`\s]+|[`\s]+$/g, '').split('\n')[0].trim();
}

function firstSpawnName(value) {
  const tick = String(value || '').match(/`([a-z0-9-]+)`/i);
  if (tick) return tick[1];
  const role = canonicalRole(value);
  return {
    Explorer: 'explorer',
    Architect: 'spec-architect',
    'Spec Reviewer': 'spec-reviewer',
    Implementer: '',
    Archiver: '',
  }[role] || '';
}

function sectionOr(sections, title, fallback = '') {
  const value = sections[title];
  return value && value.trim() ? value.trim() : fallback;
}

function parseRuntimeBulletFields(body) {
  const text = String(body || '');
  const runtimeMatch = text.match(/(?:^|\n)\s*[-*]?\s*runtime:\s*(\S+)/i);
  const agentMatch = text.match(/(?:^|\n)\s*[-*]?\s*agent_id:\s*(\S+)/i);
  return {
    runtime: runtimeMatch ? runtimeMatch[1].trim() : '',
    agentId: agentMatch ? agentMatch[1].trim() : '',
  };
}

function normalizeRuntimeToken(value) {
  const v = String(value || '').trim().toLowerCase();
  return VALID_RUNTIMES.has(v) ? v : '';
}

function resolveRuntime(opts, env, existingFields) {
  const flag = opts && opts.runtime != null ? String(opts.runtime).trim() : '';
  if (flag) {
    const normalized = normalizeRuntimeToken(flag);
    if (!normalized) return { error: 'invalid --runtime (use local or cloud)' };
    return { value: normalized };
  }
  const fromEnv = normalizeRuntimeToken(env && env.AOK_RUNTIME);
  if (fromEnv) return { value: fromEnv };
  for (const key of CLOUD_ENV_MARKERS) {
    const raw = env && env[key];
    if (raw != null && String(raw).trim() !== '') return { value: 'cloud' };
  }
  const existing = normalizeRuntimeToken(existingFields && existingFields.runtime);
  if (existing) return { value: existing };
  return { value: 'local' };
}

function resolveAgentId(opts, env, existingFields) {
  const flag = opts && opts.agentId != null ? String(opts.agentId).trim() : '';
  if (flag) return flag;
  const fromEnv = env && env.AOK_AGENT_ID != null ? String(env.AOK_AGENT_ID).trim() : '';
  if (fromEnv) return fromEnv;
  const existing = existingFields && existingFields.agentId != null ? String(existingFields.agentId).trim() : '';
  if (existing) return existing;
  return 'none';
}

function applyRuntimeToFields(fields, opts, env) {
  const resolved = resolveRuntime(opts, env, fields);
  if (resolved.error) {
    log.err(resolved.error);
    return false;
  }
  fields.runtime = resolved.value;
  fields.agentId = resolveAgentId(opts, env, fields);
  return true;
}

const VALID_PLATFORMS = new Set(['cursor', 'claude', 'amp', 'codex']);

function firstNonNull(...values) {
  for (const value of values) {
    if (value != null) return value;
  }
  return null;
}

function isPlaceholderModel(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return !normalized || ['unknown', 'none', 'n/a', '-', '—', 'null', 'amp-default'].includes(normalized);
}

function resolveModel(opts, env) {
  const pick = (value) => {
    const text = value == null ? '' : String(value).trim();
    if (!text || isPlaceholderModel(text)) return '';
    return text;
  };
  const flag = pick(opts && opts.model);
  if (flag) return flag;
  const fromEnv = pick(env && env.AOK_MODEL);
  if (fromEnv) return fromEnv;
  return null;
}

function envFlagOn(value) {
  if (value == null) return false;
  const normalized = String(value).trim().toLowerCase();
  return normalized !== '' && normalized !== '0' && normalized !== 'false';
}

function inferPlatformFromHost(env) {
  if (!env) return null;
  if (env.AMP_CURRENT_THREAD != null && String(env.AMP_CURRENT_THREAD).trim()) return 'amp';
  if (env.AMP_THREAD_ID != null && String(env.AMP_THREAD_ID).trim()) return 'amp';
  if (envFlagOn(env.CURSOR_AGENT) || (env.CURSOR_CONVERSATION_ID != null && String(env.CURSOR_CONVERSATION_ID).trim())) {
    return 'cursor';
  }
  if (envFlagOn(env.CLAUDECODE) || envFlagOn(env.CLAUDE_CODE) || (env.CLAUDE_CODE_ENTRYPOINT != null && String(env.CLAUDE_CODE_ENTRYPOINT).trim())) {
    return 'claude';
  }
  return null;
}

function resolvePlatform(opts, env, pending) {
  const flag = opts && opts.platform != null ? String(opts.platform).trim() : '';
  if (flag) {
    const lower = flag.toLowerCase();
    if (!VALID_PLATFORMS.has(lower)) {
      return { error: 'invalid --platform (use cursor, claude, amp, or codex)' };
    }
    return { value: lower };
  }
  const fromEnv = env && env.AOK_PLATFORM != null ? String(env.AOK_PLATFORM).trim() : '';
  if (fromEnv) {
    const lower = fromEnv.toLowerCase();
    if (VALID_PLATFORMS.has(lower)) return { value: lower };
    return { value: null, warn: 'invalid AOK_PLATFORM (use cursor, claude, amp, or codex)' };
  }
  const pendingPlatform = pending && pending.platform != null ? String(pending.platform).trim() : '';
  if (pendingPlatform && VALID_PLATFORMS.has(pendingPlatform)) {
    return { value: pendingPlatform };
  }
  return { value: inferPlatformFromHost(env) };
}

function warnMissingModel() {
  console.error('metrics: session.model is null — pass --model <llm-product-id> or set AOK_MODEL');
}

function warnMissingUsd() {
  console.error('metrics: spend.costUsd is null — USD spend was not collected');
}

function gitTry(projectDir, command) {
  try {
    const stdout = execSync(command, {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf-8',
    });
    return { ok: true, stdout: String(stdout || '') };
  } catch (e) {
    return {
      ok: false,
      stdout: String((e && e.stdout) || ''),
      stderr: String((e && e.stderr) || (e && e.message) || ''),
    };
  }
}

function porcelainChangePaths(stdout) {
  return String(stdout || '')
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim())
    .map((line) => line.slice(3).trim());
}

function collectCloudCheckFindings(projectDir, name) {
  const findings = [];
  const rel = `openspec/changes/${name}/`;
  const status = gitTry(projectDir, `git status --porcelain -- ${rel}`);
  if (!status.ok) {
    const detail = status.stderr.trim().split('\n')[0];
    findings.push(detail ? `git status failed for ${rel}: ${detail}` : `git status failed for ${rel}`);
    findings.push(CLOUD_PUSH_HINT);
  } else {
    findings.push(...porcelainChangePaths(status.stdout));
  }

  const upstream = gitTry(projectDir, "git rev-parse --abbrev-ref '@{upstream}'");
  if (!upstream.ok) {
    findings.push(CLOUD_PUSH_HINT);
  } else {
    const count = gitTry(projectDir, "git rev-list --count '@{upstream}..HEAD'");
    if (!count.ok) {
      findings.push(CLOUD_PUSH_HINT);
    } else {
      const n = Number.parseInt(String(count.stdout).trim(), 10);
      if (!Number.isFinite(n) || n > 0) findings.push(CLOUD_PUSH_HINT);
    }
  }

  return [...new Set(findings)];
}

function printCloudPersistNextSteps(name) {
  console.error('Cloud session exit is incomplete until artifacts are on the remote:');
  console.error(`  git add openspec/changes/${name}/`);
  console.error('  git commit');
  console.error('  git push');
  console.error(`  npx agent-orchestrator-kit handoff ${name} --cloud-check`);
  console.error('Require --cloud-check exit 0 before closing.');
}

function buildHandoffMarkdown(fields) {
  const prompt = fields.prompt ? `\n\n## Prompt\n\n\`\`\`text\n${fields.prompt}\n\`\`\`` : '';
  const runtime = fields.runtime || 'local';
  const agentId = fields.agentId || 'none';
  return `# Session Handoff

## Closed role
${fields.closedRole}

## Change
${fields.change}

## Done
${fields.done}

## Decisions
${fields.decisions}

## Blocked
${fields.blocked}

## Next command
\`${fields.nextCommand}\`

## Next role
${fields.nextRole}

## Attach
${fields.attach}

## Subagents to spawn
${fields.spawn}

## Constraints
${fields.constraints}

## Runtime
- runtime: ${runtime}
- agent_id: ${agentId}${prompt}
`;
}

function fieldsFromSections(changeName, sections, extra = {}) {
  const nextCommand = extra.nextCommand || firstLineCommand(sectionOr(sections, 'Next command'));
  const runtimeParsed = parseRuntimeBulletFields(sectionOr(sections, 'Runtime', ''));
  return {
    changeName,
    closedRole: extra.closedRole || sectionOr(sections, 'Closed role', extra.closedRole || ''),
    change: extra.change || sectionOr(sections, 'Change', `- name: ${changeName}`),
    done: extra.done || extra.summary || sectionOr(sections, 'Done', extra.done || ''),
    decisions: extra.decisions || sectionOr(sections, 'Decisions', 'none'),
    blocked: extra.blocked || sectionOr(sections, 'Blocked', 'none'),
    nextCommand,
    nextRole: extra.nextRole || sectionOr(sections, 'Next role', ''),
    attach: extra.attach || sectionOr(sections, 'Attach', `- \`openspec/changes/${changeName}/\``),
    spawn: extra.spawn || sectionOr(sections, 'Subagents to spawn', ''),
    constraints: extra.constraints || sectionOr(sections, 'Constraints', ''),
    runtime: extra.runtime || runtimeParsed.runtime,
    agentId: extra.agentId || runtimeParsed.agentId,
    status: extra.status || '',
    tasks: extra.tasks || '',
    review: extra.review || '',
    sessionCount: extra.sessionCount || '',
    summary: extra.summary || extra.done || sectionOr(sections, 'Done', ''),
  };
}

// Green apply: the Implementer closes with every task done and nothing blocked, so
// the next step is a terminal command after merge, not a new chat.
function archiveCommandLine(name) {
  return `npx agent-orchestrator-kit archive ${name} --sync`;
}

// `## Blocked` counts as empty only for these exact values (case-insensitive,
// one optional list bullet and trailing dot ignored); any other text means blocked.
function isBlockedEmpty(value) {
  const text = String(value || '')
    .trim()
    .replace(/^[-*]\s+/, '')
    .replace(/\.$/, '')
    .trim()
    .toLowerCase();
  return ['', 'none', '-', '—', 'n/a', 'немає'].includes(text);
}

function isGreenApplyExit(fields, progress) {
  return (
    canonicalRole(fields.closedRole) === 'Implementer' &&
    Boolean(progress) &&
    progress.total > 0 &&
    progress.done === progress.total &&
    isBlockedEmpty(fields.blocked)
  );
}

function missingHandoffFields(fields) {
  const missing = [];
  if (!fields.closedRole) missing.push('Closed role');
  if (!fields.done) missing.push('Done');
  if (!fields.nextCommand) missing.push('Next command');
  return missing;
}

function isUkLang(lang) {
  const value = String(lang || 'en').toLowerCase();
  return value === 'uk' || value.startsWith('uk');
}

// The prompt mirrors `.agents/rules/session-handoff.mdc`: one CLI call to
// start, a two-line HARD STOP to exit. Decisions are not inlined — restore
// prints them from decisions.md. `session-handoff` appears only when
// `handoff.spawn_handoff_subagent: true` in orchestrator.yaml, and then only as
// the fallback the rule allows.
function buildNextSessionPrompt(fields, agentLanguage, meta = {}) {
  const name = fields.changeName;
  const cmd = firstLineCommand(fields.nextCommand);
  const spawnName = firstSpawnName(fields.spawn) || firstSpawnName(fields.nextRole);
  const ampWrapper = spawnName ? `subagent-${spawnName}` : 'subagent-<phase-specialist>';
  const uk = isUkLang(agentLanguage);
  const languageName = uk ? 'українська' : 'English';
  const spawnFallback = Boolean(meta && meta.spawnHandoffSubagent);
  const extra = [
    fields.status ? `- status: ${fields.status}` : '',
    fields.tasks ? `- tasks: ${fields.tasks}` : '',
    fields.review ? `- review: ${fields.review}` : '',
  ]
    .filter(Boolean)
    .map((line) => `\n${line}`)
    .join('');

  if (meta.messages) {
    const m = meta.messages;
    const handoff = `openspec/changes/${name}/handoff.md`;
    const specialist = spawnName || '<phase-specialist>';
    const fallback = mode => spawnFallback
      ? `
${mode === 'restore' ? m.both : m.failure}: \`session-handoff\` (${mode}, Amp: ${m.spawn} \`subagent-session-handoff\`).`
      : '';
    return `${cmd}

${m.intro} \`${name}\` (\`project.agent_language: ${agentLanguage}\`). ${m.phase}

## Role
- Next role / phase subagent: \`${specialist}\`
- Amp: ${m.spawn} \`${ampWrapper}\`.
- Cursor / Claude: ${m.spawn} \`.cursor/agents/${specialist}.md\` / \`.claude/agents/${specialist}.md\`.
- conductor: ${m.parent}

## Start
\`npx agent-orchestrator-kit handoff ${name} --restore\` (handoff.md, decisions.md, Attach)
${m.restore} \`${handoff}\`.${fallback('restore')}
${m.then} \`Handoff.next_command\`.

## Context
- Closed role: ${fields.closedRole || m.missing}
- Change: ${inlineChangeLabel(fields.change, name)}
- Done:
${fields.done || m.missing}
- Blocked:
${fields.blocked || 'none'}
- Attach:
${fields.attach || `- \`openspec/changes/${name}/\``}
- Subagents for this session:
${fields.spawn || `- \`${specialist}\``}
- Constraints:
${fields.constraints || m.constraints}${extra}

## HARD STOP
${m.save} \`${handoff}\` → \`npx agent-orchestrator-kit handoff ${name}\` (exit 0) → ${m.exit} (\`/opsx:…\`)${fallback('persist')}
${m.truth} \`.agents/rules/session-handoff.mdc\`.`;
  }

  if (uk) {
    const restoreFallback = spawnFallback
      ? ' Заспавни `session-handoff` у режимі restore лише якщо недоступні і CLI, і handoff.md (Amp: isolated `subagent-session-handoff`).'
      : '';
    const persistFallback = spawnFallback
      ? ' Якщо CLI впав — заспавни `session-handoff` у режимі persist (Amp: isolated `subagent-session-handoff`).'
      : '';
    return `${cmd}

Ти — conductor наступної рольової сесії для зміни \`${name}\`.
Мова відповіді: ${languageName} (\`project.agent_language: ${agentLanguage}\`). НЕ змішуй фази: наступна роль починається в НОВОМУ чаті після HARD STOP.

## Роль
- Наступна роль / субагент фази: \`${spawnName || fields.nextRole || 'див. таблицю маршрутизації'}\`
- Amp: заспавни isolated skill \`${ampWrapper}\` зі свіжим контекстом — тіло спеціаліста ніколи не виконується в головному треді Amp.
- Cursor / Claude: заспавни \`.cursor/agents/${spawnName || '<name>'}.md\` / \`.claude/agents/${spawnName || '<name>'}.md\`.
- Батьківська сесія — лише conductor: перевіряє звіт, не виконує роботу спеціаліста.

## Старт
\`npx agent-orchestrator-kit handoff ${name} --restore\` — канонічний брифінг (handoff.md, decisions.md, Attach). Читай \`openspec/changes/${name}/handoff.md\` лише якщо restore впав.${restoreFallback} Лише після цього заспавни субагента фази. Free-form «продовжуй» / «далі» при одній активній зміні = \`Handoff.next_command\`.

## Контекст (самодостатній)
- Закрита роль: ${fields.closedRole || 'не вказано'}
- Зміна: ${inlineChangeLabel(fields.change, name)}
- Зроблено:
${fields.done || 'не вказано'}
- Блокери:
${fields.blocked || 'none'}
- Attach:
${fields.attach || `- \`openspec/changes/${name}/\``}
- Субагенти цієї сесії:
${fields.spawn || `- \`${spawnName || 'phase specialist'}\``}
- Обмеження:
${fields.constraints || 'не змішувати фази; не писати поза дозволеними шляхами ролі'}${extra}

## HARD STOP на виході (ти НЕ закінчив, поки це не виконано)
Запиши \`openspec/changes/${name}/handoff.md\` → \`npx agent-orchestrator-kit handoff ${name}\` (exit 0) → встав stdout CLI одним fenced-блоком (перший рядок \`/opsx:…\`, без скорочень і ярлика) → зупинись.${persistFallback}
Повний протокол: \`.agents/rules/session-handoff.mdc\`. OpenSpec-файли — source of truth.`;
  }

  const restoreFallback = spawnFallback
    ? ' Spawn `session-handoff` in restore mode only if both the CLI and handoff.md are unavailable (Amp: isolated `subagent-session-handoff`).'
    : '';
  const persistFallback = spawnFallback
    ? ' If the CLI failed, spawn `session-handoff` in persist mode (Amp: isolated `subagent-session-handoff`).'
    : '';
  return `${cmd}

You are the conductor for the next role session of change \`${name}\`.
Reply language: ${languageName} (\`project.agent_language: ${agentLanguage}\`). Do not mix phases: the next role starts in a NEW chat after HARD STOP.

## Role
- Next role / phase subagent: \`${spawnName || fields.nextRole || 'see routing table'}\`
- Amp: spawn isolated skill \`${ampWrapper}\` with fresh context — the specialist body never runs in Amp's main thread.
- Cursor / Claude: spawn \`.cursor/agents/${spawnName || '<name>'}.md\` / \`.claude/agents/${spawnName || '<name>'}.md\`.
- The parent is conductor-only: verify the report, do not do the specialist's work.

## Start
\`npx agent-orchestrator-kit handoff ${name} --restore\` is the canonical briefing (handoff.md, decisions.md, Attach). Read \`openspec/changes/${name}/handoff.md\` only if restore failed.${restoreFallback} Only then spawn the phase specialist. Free-form "continue" / "next" with one active change = \`Handoff.next_command\`.

## Context (self-contained)
- Closed role: ${fields.closedRole || 'not set'}
- Change: ${inlineChangeLabel(fields.change, name)}
- Done:
${fields.done || 'not set'}
- Blocked:
${fields.blocked || 'none'}
- Attach:
${fields.attach || `- \`openspec/changes/${name}/\``}
- Subagents for this session:
${fields.spawn || `- \`${spawnName || 'phase specialist'}\``}
- Constraints:
${fields.constraints || 'do not mix phases; do not write outside the role allowed paths'}${extra}

## Exit HARD STOP (you are NOT done until this succeeds)
Write \`openspec/changes/${name}/handoff.md\` → \`npx agent-orchestrator-kit handoff ${name}\` (exit 0) → paste CLI stdout as one fenced block (first line \`/opsx:…\`, not shortened, no banner) → stop.${persistFallback}
Full protocol: \`.agents/rules/session-handoff.mdc\`. OpenSpec files are the source of truth.`;
}

function loadMemoryItems(filePath) {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, 'utf-8').trim();
  if (!raw) return [];

  // Aggregate form is a single JSON document: { entities: [...], relations: [...] }.
  // Every JSONL line is an object too, so the *shape* decides — not the first
  // character. Keying off `{` classified every JSONL graph as an aggregate,
  // parsed it as one document, failed, and returned [] — which made the next
  // persist overwrite the whole graph with just the current change.
  try {
    const parsed = JSON.parse(raw);
    if (parsed && !Array.isArray(parsed) && (Array.isArray(parsed.entities) || Array.isArray(parsed.relations))) {
      const entities = (parsed.entities || []).map((entity) => ({ type: 'entity', ...entity }));
      const relations = (parsed.relations || []).map((relation) => ({ type: 'relation', ...relation }));
      return [...entities, ...relations];
    }
  } catch {
    // Not a single JSON document — fall through to JSONL.
  }

  // JSONL: the format @modelcontextprotocol/server-memory reads and writes,
  // one entity or relation per line. A line we cannot parse is kept verbatim
  // so a persist never drops memory it failed to understand.
  const items = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      items.push({ __raw: trimmed });
      continue;
    }
    if (parsed && typeof parsed === 'object' && parsed.type) items.push(parsed);
    else items.push({ __raw: trimmed });
  }
  return items;
}

function saveMemoryItems(filePath, items) {
  mkdirSync(dirname(filePath), { recursive: true });
  const body = items
    .map((item) => (item && item.__raw !== undefined ? item.__raw : JSON.stringify(item)))
    .join('\n');
  writeFileSync(filePath, body ? `${body}\n` : '');
}

function upsertMemoryEntity(items, name, entityType, observations) {
  const entity = { type: 'entity', name, entityType, observations };
  const idx = items.findIndex((item) => item.type === 'entity' && item.name === name);
  if (idx >= 0) items[idx] = entity;
  else items.push(entity);
}

function parseDecisionItems(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter((line) => line && !/^none$/i.test(line));
}

function decisionTopic(text) {
  const value = String(text || '');
  const topicMatch = value.match(/^([^:]+):/);
  return (topicMatch ? topicMatch[1] : value).trim().slice(0, 80) || value.slice(0, 80);
}

function normalizeDecisionText(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function localIsoDate(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const RESTORE_DECISIONS_LIMIT = 10;
function printRecoveryBriefing(projectDir, changeName, fields, unpersisted, m) {
  if (unpersisted.length === 0) return;
  try {
    const sources = collectRecoverySources(projectDir, changeName, {
      neutralFiles: HANDOFF_NEUTRAL_FILES,
      slackMs: UNPERSISTED_MTIME_SLACK_MS,
      handoffFields: fields,
      missingHandoffFields,
      parseDecisionsFileEntries,
    });
    for (const line of buildRecoveryBriefing(sources, { changeName, messages: m })) console.log(line);
  } catch (error) {
    log.warn(`recovery briefing failed: ${String(error.message || error).split('\n')[0]}`);
  }
}

const UNPERSISTED_MTIME_SLACK_MS = 2000;
const HANDOFF_NEUTRAL_FILES = new Set(['handoff.md', 'metrics.json', 'decisions.md', '.openspec.yaml', 'checkpoint.json', 'checkpoint.json.tmp']);

function newestArtifactMtimeMs(dir, top = true) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (top && HANDOFF_NEUTRAL_FILES.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestArtifactMtimeMs(full, false));
    else newest = Math.max(newest, statSync(full).mtimeMs);
  }
  return newest;
}

function printUnpersistedWarnings(warnings, m) {
  for (const warning of warnings) {
    log.warn(m ? `UNPERSISTED SESSION — ${warning}. ${m.recover}` : `UNPERSISTED SESSION — ${warning}. Tell the user, and recover what you can from git history and the artifacts before continuing.`);
  }
}

// A previous /opsx:* session that skipped Session Exit leaves no trace the
// next session would notice; restore is the one place every client passes.
function collectUnpersistedSessionWarnings(changeDir, m) {
  const warnings = [];
  if (!existsSync(changeDir)) return warnings;
  try {
    const metricsPath = join(changeDir, 'metrics.json');
    if (existsSync(metricsPath)) {
      const pending = JSON.parse(readFileSync(metricsPath, 'utf-8')).pending;
      if (pending && pending.startedAt) {
        warnings.push(m ? `${pending.role || m.unknown} (${pending.startedAt}) — ${m.missing}: handoff <name>` : `previous session (${pending.role || 'unknown role'}, started ${pending.startedAt}) was never persisted: no \`handoff <name>\` run closed it. Its context may be missing from handoff.md / decisions.md`);
      }
    }
    const handoffPath = join(changeDir, 'handoff.md');
    const newest = newestArtifactMtimeMs(changeDir);
    if (!existsSync(handoffPath)) {
      if (newest > 0) warnings.push(m ? `handoff.md: ${m.missing}` : 'change has artifacts but no handoff.md: the session that wrote them did not run Session Exit');
    } else if (newest > statSync(handoffPath).mtimeMs + UNPERSISTED_MTIME_SLACK_MS) {
      warnings.push(m ? m.stale : 'handoff.md is older than the change artifacts: the last session edited them without a Session Exit, so handoff.md may be stale');
    }
  } catch {
    // The check is advisory; a malformed metrics.json must not block restore.
  }
  return warnings;
}


function decisionsFilePath(projectDir, changeName) {
  return join(projectDir, 'openspec', 'changes', changeName, 'decisions.md');
}

function parseDecisionsFileEntries(content) {
  const entries = [];
  for (const line of String(content || '').split(/\r?\n/)) {
    const match = line.match(/^- (\d{4}-\d{2}-\d{2}) (.+)$/);
    if (match) entries.push({ date: match[1], text: match[2] });
  }
  return entries;
}

function appendDecisionsFromHandoff(projectDir, changeName, decisionsText) {
  const items = parseDecisionItems(decisionsText);
  if (!items.length) return;
  const filePath = decisionsFilePath(projectDir, changeName);
  const header = `# Decisions — ${changeName}\n\n<!-- append-only; пише npx agent-orchestrator-kit handoff <name> з handoff.md ## Decisions -->\n\n`;
  let body = existsSync(filePath) ? readFileSync(filePath, 'utf-8') : header;
  const seen = new Set(parseDecisionsFileEntries(body).map((entry) => normalizeDecisionText(entry.text)));
  const date = localIsoDate();
  const additions = [];
  for (const item of items) {
    const norm = normalizeDecisionText(item);
    if (seen.has(norm)) continue;
    seen.add(norm);
    additions.push(`- ${date} ${item}`);
  }
  if (!additions.length) return;
  if (!body.endsWith('\n')) body += '\n';
  writeFileSync(filePath, `${body}${additions.join('\n')}\n`);
}

function persistMemoryFromHandoff(projectDir, fields) {
  const filePath = resolve(projectDir, MEMORY_FILE_REL);
  const items = loadMemoryItems(filePath);
  const name = fields.changeName;
  const changeObs = [
    fields.status ? `status: ${fields.status}` : null,
    fields.tasks ? `tasks: ${fields.tasks}` : null,
    fields.closedRole ? `last_role: ${fields.closedRole}` : null,
    fields.review ? `review: ${fields.review}` : null,
    fields.summary ? `summary: ${fields.summary}` : null,
  ].filter(Boolean);
  if (changeObs.length) upsertMemoryEntity(items, `Change:${name}`, 'Change', changeObs);

  const handoffObs = [
    fields.nextRole ? `next_role: ${fields.nextRole}` : null,
    fields.nextCommand ? `next_command: ${fields.nextCommand}` : null,
    fields.sessionCount ? `session_count: ${fields.sessionCount}` : null,
    fields.summary ? `summary: ${fields.summary}` : null,
    fields.blocked ? `blocked: ${fields.blocked}` : null,
  ].filter(Boolean);
  if (handoffObs.length) upsertMemoryEntity(items, `Handoff:${name}`, 'Handoff', handoffObs);

  const decisionsPath = decisionsFilePath(projectDir, name);
  if (existsSync(decisionsPath)) {
    for (const entry of parseDecisionsFileEntries(readFileSync(decisionsPath, 'utf-8'))) {
      upsertMemoryEntity(items, `Decision:${decisionTopic(entry.text)}`, 'Decision', [`chosen: ${entry.text}`]);
    }
  }

  saveMemoryItems(filePath, items);
  return filePath;
}

function resolveHandoffChange(projectDir, requested) {
  if (requested) return requested;
  const changes = listActiveChanges(projectDir);
  if (changes.length === 1) return changes[0];
  if (changes.length === 0) return null;
  return { ambiguous: changes };
}

function readHandoffFields(projectDir, changeName) {
  const filePath = join(projectDir, 'openspec', 'changes', changeName, 'handoff.md');
  if (!existsSync(filePath)) return { filePath, fields: null };
  const sections = parseHandoffMarkdown(readFileSync(filePath, 'utf-8'));
  return { filePath, fields: fieldsFromSections(changeName, sections) };
}

const METRICS_VERSION = 2;
const METRICS_CACHE_KEYS = ['cacheReadTokens', 'cacheCreationTokens'];
const METRICS_SPEND_KEYS = ['inputTokens', 'outputTokens', 'totalTokens', 'costUsd', 'costUsdEstimated', ...METRICS_CACHE_KEYS];
// Plausibility bounds for the invariant warnings (fail-open: stderr + session.notes only).
const METRICS_MAX_SESSION_MS = 24 * 60 * 60 * 1000;
// The propose chat legitimately starts before openspec/changes/<name>/ exists,
// so startedAt may precede createdAt by hours — but not by days.
const METRICS_START_BEFORE_CREATED_MS = 12 * 60 * 60 * 1000;
const LEFTOVER_GRACE_MS = 120000;

function roundUsd4(x) {
  if (x == null) return null;
  return Math.round(Number(x) * 10000) / 10000;
}

function costUsdTotalOf(obj) {
  const billed = numOrNull(obj && obj.costUsd);
  if (billed != null) return billed;
  return numOrNull(obj && obj.costUsdEstimated);
}

function metricsFilePath(projectDir, changeName) {
  return join(projectDir, 'openspec', 'changes', changeName, 'metrics.json');
}

function emptySpendTotals() {
  return {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    costUsd: null,
    costUsdEstimated: null,
    costUsdTotal: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
  };
}

function emptyPlatformSpend(source = 'none') {
  return {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    costUsd: null,
    ampCredits: null,
    costUsdEstimated: null,
    costUsdTotal: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    source,
  };
}

function defaultSpendByPlatform() {
  return {
    cursor: emptyPlatformSpend(),
    claude: emptyPlatformSpend(),
    amp: emptyPlatformSpend(),
    codex: emptyPlatformSpend(),
  };
}

function mergeSpendByPlatform(raw) {
  const base = defaultSpendByPlatform();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  for (const key of ['cursor', 'claude', 'amp', 'codex']) {
    const row = raw[key] && typeof raw[key] === 'object' && !Array.isArray(raw[key]) ? raw[key] : {};
    base[key] = { ...base[key], ...row };
  }
  return base;
}

function defaultMetrics(changeName, nowIso) {
  return {
    version: METRICS_VERSION,
    change: changeName,
    createdAt: nowIso,
    updatedAt: nowIso,
    archivedAt: null,
    spend: emptySpendTotals(),
    spendByPlatform: defaultSpendByPlatform(),
    spendByModel: [],
    totals: { sessions: 0, durationMs: null, leadTimeMs: null, cloudSessions: 0 },
    phases: {},
    sessions: [],
    pending: null,
  };
}

const VALID_COST_SOURCES = new Set(['api-estimate', 'api-estimate-fallback', 'amp-usage']);

function compactModelRows(sources) {
  const byModel = new Map();
  for (const source of sources || []) {
    if (!source) continue;
    const platform = VALID_PLATFORMS.has(source.platform) ? source.platform : null;
    const model = source.model == null || source.model === '' ? null : String(source.model);
    const key = `${platform || ''}::${model || ''}`;
    const row = byModel.get(key) || {
      model,
      platform,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      costUsd: null,
      costUsdEstimated: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
    };
    for (const field of ['inputTokens', 'outputTokens', 'totalTokens', 'costUsd', ...METRICS_CACHE_KEYS]) {
      row[field] = addNullable(row[field], numOrNull(source[field]));
    }
    row.costUsdEstimated = roundUsd4(addNullable(row.costUsdEstimated, numOrNull(source.costUsdEstimated)));
    if (VALID_COST_SOURCES.has(source.costSource)) {
      if (!row.costSource || row.costSource === source.costSource) row.costSource = source.costSource;
      else delete row.costSource;
    }
    byModel.set(key, row);
  }
  return [...byModel.values()];
}

function compactSourceTotals(sources) {
  const sourceIds = [];
  const sourceTotals = {};
  for (const source of sources || []) {
    if (!source || source.id == null || source.id === '') continue;
    const id = String(source.id);
    if (!sourceIds.includes(id)) sourceIds.push(id);
    const total = numOrNull(source.totalTokens);
    if (total != null) sourceTotals[id] = Math.max(numOrNull(sourceTotals[id]) ?? 0, total);
  }
  return { sourceIds, sourceTotals };
}

function normalizeSessionV2(session) {
  const normalized = session && typeof session === 'object' && !Array.isArray(session) ? { ...session } : {};
  const legacySources = Array.isArray(normalized.sources) ? normalized.sources : null;
  if (legacySources) {
    const bestById = new Map();
    for (const source of legacySources) {
      if (!source || source.id == null || source.id === '') continue;
      const id = String(source.id);
      const previous = bestById.get(id);
      if (!previous || (numOrNull(source.totalTokens) ?? 0) >= (numOrNull(previous.totalTokens) ?? 0)) bestById.set(id, source);
    }
    const compactSources = [...bestById.values()].map((source) => ({
      ...source,
      model: source.model || normalized.model || null,
      platform: source.platform || normalized.platform || null,
    }));
    const compact = compactSourceTotals(compactSources);
    normalized.sourceIds = compact.sourceIds;
    normalized.sourceTotals = compact.sourceTotals;
    normalized.byModel = compactModelRows(compactSources);
    if (!normalized.platform && compactSources[0] && compactSources[0].platform) normalized.platform = compactSources[0].platform;
    if (!normalized.model && compactSources[0] && compactSources[0].model) normalized.model = compactSources[0].model;
    delete normalized.sources;
  } else {
    normalized.sourceIds = Array.isArray(normalized.sourceIds)
      ? [...new Set(normalized.sourceIds.filter((id) => id != null && id !== '').map(String))]
      : [];
    normalized.sourceTotals = normalized.sourceTotals && typeof normalized.sourceTotals === 'object' && !Array.isArray(normalized.sourceTotals)
      ? { ...normalized.sourceTotals }
      : {};
    normalized.byModel = Array.isArray(normalized.byModel) ? normalized.byModel.map((row) => ({ ...row })) : [];
  }
  return normalized;
}

function normalizeMetricsV2(metrics) {
  if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) return metrics;
  metrics.version = METRICS_VERSION;
  metrics.sessions = Array.isArray(metrics.sessions) ? metrics.sessions.map(normalizeSessionV2) : [];
  return metrics;
}

function loadMetricsFile(filePath, changeName, nowIso) {
  if (!existsSync(filePath)) return defaultMetrics(changeName, nowIso);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
  } catch {
    return defaultMetrics(changeName, nowIso);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return defaultMetrics(changeName, nowIso);
  }
  const base = defaultMetrics(changeName, parsed.createdAt || nowIso);
  return normalizeMetricsV2({
    ...base,
    ...parsed,
    version: METRICS_VERSION,
    change: changeName,
    spend: { ...base.spend, ...(parsed.spend && typeof parsed.spend === 'object' ? parsed.spend : {}) },
    spendByPlatform: mergeSpendByPlatform(parsed.spendByPlatform),
    spendByModel: Array.isArray(parsed.spendByModel) ? parsed.spendByModel : [],
    totals: { ...base.totals, ...(parsed.totals && typeof parsed.totals === 'object' ? parsed.totals : {}) },
    phases: parsed.phases && typeof parsed.phases === 'object' && !Array.isArray(parsed.phases) ? parsed.phases : {},
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
  });
}

function metricsWriter(action, enabled = () => true) {
  return (name, opts) => {
    if (!enabled(opts)) return action(name, opts);
    try {
      return withMetricsLock(process.cwd(), () => action(name, opts));
    } catch (error) {
      if (error.code !== 'METRICS_BUSY') throw error;
      console.error(error.message);
      process.exitCode = 1;
    }
  };
}

function saveMetricsFile(filePath, metrics) {
  mkdirSync(dirname(filePath), { recursive: true });
  const out = normalizeMetricsV2({ ...metrics });
  delete out.timezone;
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(out, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(temp, filePath);
  } finally {
    rmSync(temp, { force: true });
  }
}

function numOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function addNullable(a, b) {
  if (a == null && b == null) return null;
  return (a ?? 0) + (b ?? 0);
}

function isCanonicalRole(role) {
  return CANONICAL_ROLE_TOKENS.includes(String(role || '').trim());
}

function canonicalRole(role) {
  const raw = String(role || '').trim();
  if (!raw) return '';
  const segment = raw.split(/[—,]/)[0].trim();
  const known = (text) => {
    const value = String(text || '').trim();
    if (/^spec\s+reviewer\b/i.test(value)) return 'Spec Reviewer';
    // a bare Reviewer is the review phase's Closed role; Code Reviewer does not start with it and stays raw
    if (/^reviewer\b/i.test(value)) return 'Spec Reviewer';
    if (/^design\s+intake\b/i.test(value)) return 'Design Intake';
    if (/^explorer\b/i.test(value)) return 'Explorer';
    // `spec-architect` is the kit's own propose subagent; its report role is the Architect phase
    if (/^spec\s+architect\b/i.test(value)) return 'Architect';
    if (/^architect\b/i.test(value)) return 'Architect';
    // `code-writer` is the kit's own apply subagent; its report role is the Implementer phase
    if (/^code[\s-]+writer\b/i.test(value)) return 'Implementer';
    if (/^implementer\b/i.test(value)) return 'Implementer';
    if (/^archiver\b/i.test(value)) return 'Archiver';
    return '';
  };
  return known(segment) || known(raw) || segment;
}

// --- Ledger invariants (contract test + write-time warnings) ---
// Fail-open by design: persist/archive never exit non-zero on these; they only
// print `metrics: warning: …` to stderr and keep the issue in session.notes[].

function metricsSessionInvariantIssues(session, metrics = {}) {
  const issues = [];
  if (!session || typeof session !== 'object') return issues;
  const role = String(session.role || '').trim();
  if (role && !isCanonicalRole(role)) issues.push(`role "${role}" is not a canonical Closed role token`);
  const durationMs = numOrNull(session.durationMs);
  if (durationMs != null && durationMs > METRICS_MAX_SESSION_MS) {
    issues.push(`durationMs ${durationMs} exceeds 24h (${formatMetricsDuration(durationMs)})`);
  }
  const startedMs = parseFlexibleIso(session.startedAt);
  const createdMs = parseFlexibleIso(metrics && metrics.createdAt);
  if (Number.isFinite(startedMs) && Number.isFinite(createdMs) && startedMs < createdMs - METRICS_START_BEFORE_CREATED_MS) {
    issues.push(`startedAt ${session.startedAt} is more than 12h before createdAt ${metrics.createdAt}`);
  }
  const endedMs = parseFlexibleIso(session.endedAt);
  const archivedMs = parseFlexibleIso(metrics && metrics.archivedAt);
  if (Number.isFinite(endedMs) && Number.isFinite(archivedMs) && endedMs > archivedMs) {
    issues.push(`endedAt ${session.endedAt} is after archivedAt ${metrics.archivedAt}`);
  }
  if (session.spendSource === 'adapter') {
    const hasSources = Array.isArray(session.sourceIds) && session.sourceIds.length > 0;
    const hasTokens = ['inputTokens', 'outputTokens', 'totalTokens'].some((key) => numOrNull(session[key]) != null);
    if (!hasSources && !hasTokens) issues.push('spendSource "adapter" without sourceIds and without tokens');
  }
  const expectedTotal = roundUsd4(costUsdTotalOf({
    costUsd: sessionFieldOrSources(session, 'costUsd'),
    costUsdEstimated: sessionFieldOrSources(session, 'costUsdEstimated'),
  }));
  const storedTotal = roundUsd4(numOrNull(session.costUsdTotal));
  if (storedTotal !== expectedTotal) {
    issues.push(`costUsdTotal ${storedTotal} does not equal round4(costUsd ?? costUsdEstimated) = ${expectedTotal}`);
  }
  return issues;
}

function metricsLedgerInvariantIssues(metrics) {
  const issues = [];
  if (!metrics || typeof metrics !== 'object') return ['metrics is not an object'];
  if (metrics.version !== METRICS_VERSION) issues.push(`version ${metrics.version} is not ${METRICS_VERSION}`);
  const sessions = Array.isArray(metrics.sessions) ? metrics.sessions : [];
  let sum = null;
  sessions.forEach((session, index) => {
    for (const issue of metricsSessionInvariantIssues(session, metrics)) issues.push(`sessions[${index}]: ${issue}`);
    sum = addNullable(sum, costUsdTotalOf({
      costUsd: sessionFieldOrSources(session || {}, 'costUsd'),
      costUsdEstimated: sessionFieldOrSources(session || {}, 'costUsdEstimated'),
    }));
  });
  const expected = roundUsd4(sum);
  const stored = roundUsd4(numOrNull(metrics.spend && metrics.spend.costUsdTotal));
  if (stored !== expected) issues.push(`spend.costUsdTotal ${stored} does not equal round4(Σ session costUsdTotal) = ${expected}`);
  return issues;
}

function warnMetricsIssues(issues) {
  for (const issue of issues || []) console.error(`metrics: warning: ${issue}`);
}

// Keeps the raw values (no clamp) and records why they look implausible.
function annotateSessionInvariants(session, metrics, { print = true } = {}) {
  const issues = metricsSessionInvariantIssues(session, metrics)
    .filter((issue) => !issue.startsWith('costUsdTotal '));
  if (!issues.length) return issues;
  session.notes = [...(Array.isArray(session.notes) ? session.notes : []), ...issues];
  if (print) warnMetricsIssues(issues);
  return issues;
}

function phaseForRole(role) {
  const value = String(role || '').toLowerCase();
  if (/explor/.test(value)) return 'explore';
  if (/architect|propose/.test(value)) return 'spec';
  if (/review/.test(value)) return 'review';
  if (/implement|apply|code-writer|test-writer/.test(value)) return 'apply';
  if (/design/.test(value)) return 'design';
  if (/archiv/.test(value)) return 'archive';
  return 'other';
}

function sessionFieldOrSources(session, key) {
  if (session[key] != null && session[key] !== '') return numOrNull(session[key]);
  let sum = null;
  for (const src of session.byModel || []) {
    sum = addNullable(sum, numOrNull(src[key]));
  }
  return sum;
}

function lastSessionEndedAt(metrics) {
  let last = null;
  for (const session of metrics.sessions || []) {
    if (session.endedAt) last = last == null ? session.endedAt : laterTimestamp(last, session.endedAt);
  }
  return last;
}

function collectWindowStart(metrics, extra = {}) {
  const explicit = isoOrNull(extra.explicitStartedAt);
  const pending = isoOrNull(metrics.pending && metrics.pending.startedAt);
  const selected = explicit || pending || isoOrNull(extra.lastEndedAt) || isoOrNull(metrics.createdAt);
  if (!selected) return nowUtcIso();
  if (!explicit && !pending) return selected;
  const selectedMs = parseFlexibleIso(selected);
  return Number.isFinite(selectedMs) ? new Date(selectedMs - LEFTOVER_GRACE_MS).toISOString() : selected;
}

function leftoverGraceEnd(endedAt) {
  const ms = parseFlexibleIso(endedAt);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + LEFTOVER_GRACE_MS).toISOString();
}

function sessionLeftoverEnd(session, pendingStartedAt) {
  const pending = isoOrNull(pendingStartedAt);
  const grace = leftoverGraceEnd(session?.endedAt);
  if (pending && (session?.threadId || !grace || parseFlexibleIso(pending) <= parseFlexibleIso(grace))) {
    return { leftoverEnd: pending, exclusiveEnd: true };
  }
  return { leftoverEnd: grace, exclusiveEnd: false };
}

function leftoverTimestampInWindow(at, windowStart, leftoverEnd, exclusiveEnd) {
  const t = parseFlexibleIso(at);
  if (!Number.isFinite(t)) return false;
  const start = parseFlexibleIso(windowStart);
  if (Number.isFinite(start) && t < start) return false;
  const end = parseFlexibleIso(leftoverEnd);
  if (Number.isFinite(end)) {
    if (exclusiveEnd) {
      if (t >= end) return false;
    } else if (t > end) return false;
  }
  return true;
}

function uniqueAmpSourceThreadPrefix(sourceIds) {
  const prefixes = [];
  for (const sourceId of sourceIds || []) {
    const id = sourceId == null ? '' : String(sourceId);
    if (!id.startsWith('T-')) continue;
    const prefix = id.split(':')[0];
    if (!prefix) continue;
    if (!prefixes.includes(prefix)) prefixes.push(prefix);
  }
  return prefixes.length === 1 ? prefixes[0] : null;
}

function leftoverAmpThreadId(session) {
  if (!session) return null;
  if (session.threadId) return String(session.threadId);
  return uniqueAmpSourceThreadPrefix(session.sourceIds);
}

function sessionAmpThreadKeys(session) {
  const keys = new Set();
  if (session && session.threadId) keys.add(String(session.threadId));
  for (const sourceId of (session && session.sourceIds) || []) {
    const id = sourceId == null ? '' : String(sourceId);
    if (!id.startsWith('T-')) continue;
    const prefix = id.split(':')[0];
    if (prefix) keys.add(prefix);
  }
  return keys;
}

function usageModelTokenCount(row) {
  const total = numOrNull(row && row.totalTokens);
  if (total != null) return total;
  return (numOrNull(row && row.inputTokens) ?? 0) + (numOrNull(row && row.outputTokens) ?? 0);
}

function usageModelsForSession(session, ampThreads) {
  const allowed = sessionAmpThreadKeys(session);
  const byModel = new Map();
  for (const thread of ampThreads || []) {
    const id = thread && thread.id != null ? String(thread.id) : '';
    if (!allowed.has(id)) continue;
    for (const row of (thread && thread.models) || []) {
      if (!row || !row.model) continue;
      const key = String(row.model);
      const prev = byModel.get(key);
      if (!prev || usageModelTokenCount(row) >= usageModelTokenCount(prev)) {
        byModel.set(key, row);
      }
    }
  }
  return [...byModel.values()];
}

function sessionSpendIsFrozen(session) {
  return Boolean(session) && session.spendSource === 'flag';
}

function existingSourceTotals(metrics) {
  const out = {};
  for (const session of metrics.sessions || []) {
    for (const [id, total] of Object.entries(session.sourceTotals || {})) {
      out[id] = Math.max(numOrNull(out[id]) ?? 0, numOrNull(total) ?? 0);
    }
  }
  return out;
}

function existingSourceIdSet(metrics) {
  const ids = new Set();
  for (const session of metrics.sessions || []) {
    for (const id of session.sourceIds || []) ids.add(String(id));
  }
  return ids;
}

function existingSessionThreadIds(metrics) {
  return [...new Set((metrics.sessions || []).map((session) => session && session.threadId).filter(Boolean).map(String))];
}

function lastNonArchiverSession(sessions) {
  const list = Array.isArray(sessions) ? sessions : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i] && list[i].role !== 'Archiver') return list[i];
  }
  return null;
}

function uniqueSourceModels(sources) {
  const seen = [];
  for (const src of sources || []) {
    if (src.model && !seen.includes(src.model)) seen.push(src.model);
  }
  return seen;
}

function sessionTotalsFromModels(byModel) {
  const totals = {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    costUsd: null,
    costUsdEstimated: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
  };
  for (const row of byModel || []) {
    for (const key of Object.keys(totals)) totals[key] = addNullable(totals[key], numOrNull(row[key]));
  }
  totals.costUsdEstimated = roundUsd4(totals.costUsdEstimated);
  return totals;
}

function mergeModelRows(current, incoming) {
  const merged = new Map();
  for (const raw of [...(current || []), ...(incoming || [])]) {
    if (!raw) continue;
    const model = raw.model == null || raw.model === '' ? null : String(raw.model);
    const key = `${raw.platform || ''}::${model || ''}`;
    const row = merged.get(key) || {
      model,
      platform: raw.platform || null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      costUsd: null,
      costUsdEstimated: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
    };
    for (const field of ['inputTokens', 'outputTokens', 'totalTokens', 'costUsd', ...METRICS_CACHE_KEYS]) {
      row[field] = addNullable(row[field], numOrNull(raw[field]));
    }
    row.costUsdEstimated = roundUsd4(addNullable(row.costUsdEstimated, numOrNull(raw.costUsdEstimated)));
    if (raw.costSource) row.costSource = raw.costSource;
    merged.set(key, row);
  }
  return [...merged.values()];
}

function compactCollectedDelta(session, sources) {
  const adjusted = [];
  for (const source of sources || []) {
    if (!source || source.id == null) continue;
    // Codex was already reduced against the project history.
    const previous = source.platform === 'codex' ? null : numOrNull(session.sourceTotals?.[source.id]);
    const next = numOrNull(source.totalTokens);
    if (previous == null || next == null) {
      adjusted.push(source);
      continue;
    }
    const delta = Math.max(0, next - previous);
    if (delta === 0) continue;
    const ratio = next > 0 ? delta / next : 0;
    const copy = { ...source };
    for (const field of ['inputTokens', 'outputTokens', 'totalTokens', 'costUsd', 'costUsdEstimated']) {
      const value = numOrNull(copy[field]);
      if (value != null) copy[field] = field.includes('Usd') ? roundUsd4(value * ratio) : Math.round(value * ratio);
    }
    adjusted.push(copy);
  }
  return adjusted;
}

function rankSources(sources) {
  return [...sources].sort((a, b) => {
    const ta = a.totalTokens ?? 0;
    const tb = b.totalTokens ?? 0;
    if (tb !== ta) return tb - ta;
    const platformCmp = String(a.platform || '').localeCompare(String(b.platform || ''));
    if (platformCmp !== 0) return platformCmp;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

function primaryModelFromSources(sources) {
  const withModel = (sources || []).filter((src) => src && src.model);
  if (!withModel.length) return null;
  const top = rankSources(withModel)[0];
  const model = top && top.model;
  return model == null || model === '' ? null : String(model);
}

function primaryPlatformFromSources(sources) {
  if (!sources || !sources.length) return null;
  const platform = rankSources(sources)[0] && rankSources(sources)[0].platform;
  return platform && VALID_PLATFORMS.has(platform) ? platform : null;
}

function hasSpendOverride(opts) {
  return Boolean(
    opts
    && (opts.inputTokens != null || opts.outputTokens != null || opts.totalTokens != null || opts.costUsd != null || opts.ampCredits != null),
  );
}

function sourceAmpCredits(sources) {
  let sum = null;
  for (const src of sources || []) {
    sum = addNullable(sum, numOrNull(src.ampCredits));
  }
  return sum;
}

function sourceEstimatedUsd(sources) {
  let sum = null;
  for (const src of sources || []) {
    sum = addNullable(sum, numOrNull(src.costUsdEstimated));
  }
  return roundUsd4(sum);
}

function ampThreadTotals(threads) {
  const list = Array.isArray(threads) ? threads : [];
  let costUsd = null;
  let agentMode = null;
  const models = [];
  for (const thread of list) {
    costUsd = addNullable(costUsd, numOrNull(thread && thread.costUsd));
    if (!agentMode && thread && thread.agentMode) agentMode = String(thread.agentMode);
    for (const row of (thread && thread.models) || []) {
      if (row && row.model && !models.includes(row.model)) models.push(row.model);
    }
  }
  let inputTokens = null;
  let outputTokens = null;
  let totalTokens = null;
  let cacheReadTokens = null;
  for (const thread of list) {
    inputTokens = addNullable(inputTokens, numOrNull(thread && thread.inputTokens));
    outputTokens = addNullable(outputTokens, numOrNull(thread && thread.outputTokens));
    totalTokens = addNullable(totalTokens, numOrNull(thread && thread.totalTokens));
    cacheReadTokens = addNullable(cacheReadTokens, numOrNull(thread && thread.cacheReadTokens));
  }
  return { costUsd, agentMode, models, inputTokens, outputTokens, totalTokens, cacheReadTokens };
}

function resolveSessionSpend(opts, sources, extra = {}) {
  const flags = opts || {};
  const fromSources = sessionTotalsFromSources(sources || []);
  const sourceCredits = sourceAmpCredits(sources || []);
  const fromAmp = ampThreadTotals(extra.ampThreads);
  const flagInput = numOrNull(flags.inputTokens);
  const flagOutput = numOrNull(flags.outputTokens);
  const flagTotal = numOrNull(flags.totalTokens);
  const flagCost = numOrNull(flags.costUsd);
  const flagCredits = numOrNull(flags.ampCredits);
  const inputTokens = firstNonNull(flagInput, fromAmp.inputTokens, fromSources.inputTokens);
  const outputTokens = firstNonNull(flagOutput, fromAmp.outputTokens, fromSources.outputTokens);
  let totalTokens = firstNonNull(flagTotal, fromAmp.totalTokens, fromSources.totalTokens);
  if (totalTokens == null && (inputTokens != null || outputTokens != null)) {
    totalTokens = (inputTokens ?? 0) + (outputTokens ?? 0);
  }
  const costUsd = firstNonNull(flagCost, fromAmp.costUsd, fromSources.costUsd);
  const ampCredits = firstNonNull(flagCredits, sourceCredits);
  const costUsdEstimated = sourceEstimatedUsd(sources || []);
  let spendSource = 'unreported';
  if (hasSpendOverride(flags)) spendSource = 'flag';
  else if (fromAmp.costUsd != null) spendSource = 'amp-usage';
  else if (
    fromSources.inputTokens != null
    || fromSources.outputTokens != null
    || fromSources.totalTokens != null
    || fromSources.costUsd != null
    || sourceCredits != null
  ) {
    spendSource = 'adapter';
  }
  // cache split is additive and null-honest: inputTokens keeps including cache tokens (spec),
  // the extra keys only say how much of it was served from / written to the cache
  const cacheReadTokens = firstNonNull(fromAmp.cacheReadTokens, fromSources.cacheReadTokens);
  const cacheCreationTokens = fromSources.cacheCreationTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    costUsd,
    ampCredits,
    costUsdEstimated,
    cacheReadTokens,
    cacheCreationTokens,
    spendSource,
    agentMode: fromAmp.agentMode,
  };
}

function sessionTotalsFromFlags(opts) {
  const inputTokens = numOrNull(opts.inputTokens);
  const outputTokens = numOrNull(opts.outputTokens);
  let totalTokens = numOrNull(opts.totalTokens);
  if (totalTokens == null && (inputTokens != null || outputTokens != null)) {
    totalTokens = (inputTokens ?? 0) + (outputTokens ?? 0);
  }
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    costUsd: numOrNull(opts.costUsd),
  };
}

function sessionTotalsFromSources(sources) {
  let inputTokens = null;
  let outputTokens = null;
  let totalTokens = null;
  let costUsd = null;
  let cacheReadTokens = null;
  let cacheCreationTokens = null;
  for (const src of sources || []) {
    inputTokens = addNullable(inputTokens, numOrNull(src.inputTokens));
    outputTokens = addNullable(outputTokens, numOrNull(src.outputTokens));
    totalTokens = addNullable(totalTokens, numOrNull(src.totalTokens));
    if (src.costUsd != null) costUsd = addNullable(costUsd, numOrNull(src.costUsd));
    cacheReadTokens = addNullable(cacheReadTokens, numOrNull(src.cacheReadTokens));
    cacheCreationTokens = addNullable(cacheCreationTokens, numOrNull(src.cacheCreationTokens));
  }
  return { inputTokens, outputTokens, totalTokens, costUsd, cacheReadTokens, cacheCreationTokens };
}

function printCollectNotes(notes) {
  // stdout stays prompt-only on persist; adapter notes are diagnostics for the operator
  for (const note of notes || []) console.error(`metrics: ${note}`);
}

function accountedSources(metrics, session, sources = [], ampThreads, cwd = process.cwd()) {
  // A cumulative update belongs to its original session only.
  if (sources.some(row => row.platform === 'cursor')) {
    const owned = new Set((metrics.sessions || []).filter(s => s !== session).flatMap(s => s.sourceIds || []));
    sources = sources.filter(row => row.platform !== 'cursor'
      || (!owned.has(row.id) && (!session.sourceBindings?.[row.id] || session.sourceBindings[row.id].platform === 'cursor')));
  }
  if (!sources.some(row => row.platform === 'codex')) return sources;
  const amp = ampThreadTotals(ampThreads);
  const hasUsage = [amp.inputTokens, amp.outputTokens, amp.totalTokens, amp.cacheReadTokens, amp.costUsd]
    .some(value => value != null);
  const platform = session.platform || primaryPlatformFromSources(sources);
  if (hasUsage || (platform === 'amp' && amp.models.length)) {
    console.error('metrics: deferred Codex collection because Amp usage takes priority');
    return sources.filter(row => row.platform !== 'codex');
  }
  return attributeCodex(cwd, metrics, sources);
}

function runCollectSpend(metrics, windowStart, windowEnd, extra = {}) {
  let collected;
  let invalidated = false;
  try {
    const cwd = extra.cwd || process.cwd();
    const wantsClaude = !Array.isArray(extra.platforms) || extra.platforms.length === 0 || extra.platforms.includes('claude');
    const project = wantsClaude ? projectSourceIds(cwd) : { ids: new Set(), unreadable: [] };
    collected = collectSpend({
      cwd,
      windowStart,
      windowEnd,
      deferCodexProgress: true,
      existingSourceIds: existingSourceIdSet(metrics),
      existingSourceTotals: existingSourceTotals(metrics),
      // Revoke a disputed association even if the repeated total did not grow.
      onCursorKeys(keys) {
        for (const session of metrics.sessions || []) {
          for (const [id, binding] of Object.entries(session.sourceBindings || {})) {
            if (binding?.platform === 'cursor' && keys.has(id) && keys.get(id) !== binding.fingerprint) {
              delete session.sourceBindings[id];
              invalidated = true;
            }
          }
        }
      },
      existingClaudeSourceIds: project.ids,
      claudeBlockedBy: project.unreadable,
      env: extra.env || process.env,
      homedir: extra.homedir || process.env.HOME,
      platforms: extra.platforms,
      ampThreadId: extra.ampThreadId,
      ampCli: extra.ampCli === true,
      cursorConversationId: extra.cursorConversationId,
      exportAmpThread: extra.exportAmpThread,
      usageAmpThread: extra.usageAmpThread,
      listRecentAmpThreads: extra.listRecentAmpThreads,
      listAmpThreads: extra.listAmpThreads,
      collectAll: extra.collectAll === true,
      existingThreadIds: existingSessionThreadIds(metrics),
      rebillThreadId: extra.rebillThreadId,
    });
  } catch (error) {
    const reason = error && error.message ? error.message : String(error);
    collected = {
      sources: [],
      ids: [],
      totals: {},
      byPlatform: defaultSpendByPlatform(),
      byModel: [],
      notes: [`collect: adapters failed: ${reason}`],
    };
  }
  printCollectNotes(collected.notes);
  if (invalidated) collected.invalidated = true;
  return collected;
}

function leftoverCollectPlatforms(session, collectAll, ampThreadId) {
  if (collectAll) return undefined;
  if (session.platform === 'amp' || session.platform === 'cursor' || session.platform === 'claude' || session.platform === 'codex') {
    if (session.platform === 'amp' && !ampThreadId) return [];
    return [session.platform];
  }
  if (session.platform == null && ampThreadId) return ['amp'];
  return [];
}

function resyncLeftoverSessionSpend(session, priorCost, priorSource) {
  const fromSources = sessionTotalsFromModels(session.byModel || []);
  session.inputTokens = fromSources.inputTokens;
  session.outputTokens = fromSources.outputTokens;
  let totalTokens = fromSources.totalTokens;
  if (totalTokens == null && (fromSources.inputTokens != null || fromSources.outputTokens != null)) {
    totalTokens = (fromSources.inputTokens ?? 0) + (fromSources.outputTokens ?? 0);
  }
  session.totalTokens = totalTokens;
  for (const key of METRICS_CACHE_KEYS) {
    if (fromSources[key] != null) session[key] = fromSources[key];
  }
  if (fromSources.costUsd == null && priorCost != null) {
    session.costUsd = priorCost;
  }
  if (priorSource === 'amp-usage' && numOrNull(session.costUsd) != null) {
    session.spendSource = 'amp-usage';
  }
}

function attachLeftoverSources(metrics, session, leftoverEnd, extra = {}) {
  if (!session || !session.endedAt || !leftoverEnd) return 0;
  const exclusiveEnd = extra.exclusiveEnd === true;
  const collectAll = extra.collect === true;
  const ampThreadId = leftoverAmpThreadId(session);
  const platforms = leftoverCollectPlatforms(session, collectAll, ampThreadId);
  if (!collectAll && (!Array.isArray(platforms) || platforms.length === 0)) return 0;
  const collectAmp = collectAll || (Array.isArray(platforms) && platforms.includes('amp'));
  const collectCursor = collectAll || (Array.isArray(platforms) && platforms.includes('cursor'));
  const collected = runCollectSpend(metrics, session.endedAt, leftoverEnd, {
    platforms,
    ...(ampThreadId ? { ampThreadId } : {}),
    listRecentAmpThreads: false,
    ampCli: extra.ampCli === true || collectAmp,
    cursorConversationId: extra.cursorConversationId
      || (collectCursor && session.platform === 'cursor' ? session.threadId : undefined),
    exportAmpThread: extra.exportAmpThread,
    usageAmpThread: extra.usageAmpThread,
    listAmpThreads: extra.listAmpThreads,
    env: extra.env,
    cwd: extra.cwd,
    homedir: extra.homedir,
    rebillThreadId: ampThreadId,
  });
  let incoming = (collected.sources || []).filter((src) => leftoverTimestampInWindow(
    src.at,
    session.endedAt,
    leftoverEnd,
    exclusiveEnd,
  ));
  if (ampThreadId) {
    const prefix = `${ampThreadId}:`;
    incoming = incoming.filter((src) => {
      if (src && src.platform === 'amp') return String(src.id || '').startsWith(prefix);
      return true;
    });
  }
  const ampThreads = Array.isArray(extra.ampThreads) ? extra.ampThreads : collected.ampThreads;
  incoming = accountedSources(metrics, session, incoming, ampThreads, extra.cwd);
  if (!incoming.length) return 0;
  const beforeIds = new Set(session.sourceIds || []);
  if (sessionSpendIsFrozen(session)) {
    recordSourceBindings(session, incoming);
    const delta = compactCollectedDelta(session, incoming);
    session.sourceIds = [...new Set([...(session.sourceIds || []), ...incoming.map((source) => String(source.id))])];
    session.sourceTotals = { ...(session.sourceTotals || {}) };
    for (const source of incoming) session.sourceTotals[source.id] = Math.max(numOrNull(session.sourceTotals[source.id]) ?? 0, numOrNull(source.cumulativeTotal ?? source.totalTokens) ?? 0);
    recordCodexSourceSessions(session, incoming);
    session.byModel = mergeModelRows(session.byModel, compactModelRows(delta));
    const uniqueModels = uniqueSourceModels(session.byModel);
    if (uniqueModels.length > 1) session.models = uniqueModels;
  } else {
    const priorCost = numOrNull(session.costUsd);
    const priorSource = session.spendSource;
    applyCollectedSessionFields(session, incoming, session.model, {}, { ampThreads });
    resyncLeftoverSessionSpend(session, priorCost, priorSource);
  }
  return incoming.filter((source) => !beforeIds.has(String(source.id))).length;
}

function recordSourceBindings(session, sources) {
  const existing = new Set(session.sourceIds);
  for (const { id, platform, fingerprint } of sources) {
    if (platform !== 'cursor' && platform !== 'claude') continue;
    if (!existing.has(id) && fingerprint) {
      session.sourceBindings = { ...session.sourceBindings, [id]: { platform, fingerprint } };
    }
  }
}

// Marks a Codex key as a thread and keeps its session_id for grouping.
function recordCodexSourceSessions(session, sources) {
  for (const source of sources) {
    if (source.platform !== 'codex' || source.threadKnown !== true) continue;
    session.sourceSessions = { ...(session.sourceSessions || {}), [source.id]: source.sessionId };
  }
}

function applyCollectedSessionFields(session, sources, resolvedModel, opts, extra = {}) {
  const incoming = sources || [];
  recordSourceBindings(session, incoming);
  const delta = compactCollectedDelta(session, incoming);
  session.sourceIds = [...new Set([...(session.sourceIds || []), ...incoming.map((source) => String(source.id))])];
  session.sourceTotals = { ...(session.sourceTotals || {}) };
  for (const source of incoming) {
    session.sourceTotals[source.id] = Math.max(numOrNull(session.sourceTotals[source.id]) ?? 0, numOrNull(source.cumulativeTotal ?? source.totalTokens) ?? 0);
  }
  recordCodexSourceSessions(session, incoming);
  session.byModel = mergeModelRows(session.byModel, compactModelRows(delta));
  const uniqueModels = uniqueSourceModels(session.byModel);
  const fromAmp = ampThreadTotals(extra.ampThreads);
  for (const model of fromAmp.models) {
    if (model && !uniqueModels.includes(model)) uniqueModels.push(model);
  }
  if (uniqueModels.length > 1) session.models = uniqueModels;
  const sourceModel = primaryModelFromSources(incoming);
  if (sourceModel) {
    session.model = sourceModel;
  } else {
    session.model = (resolvedModel && !isPlaceholderModel(resolvedModel) ? resolvedModel : null)
      || fromAmp.models[0]
      || null;
  }
  if (!session.platform) session.platform = primaryPlatformFromSources(incoming) || null;
  const spend = resolveSessionSpend(opts, incoming, extra);
  session.inputTokens = spend.inputTokens;
  session.outputTokens = spend.outputTokens;
  session.totalTokens = spend.totalTokens;
  session.costUsd = spend.costUsd;
  session.ampCredits = spend.ampCredits;
  session.costUsdEstimated = spend.costUsdEstimated;
  session.cacheReadTokens = spend.cacheReadTokens;
  session.cacheCreationTokens = spend.cacheCreationTokens;
  session.spendSource = spend.spendSource;
  if (spend.agentMode) session.agentMode = spend.agentMode;
  const usageModels = usageModelsForSession(session, extra.ampThreads);
  if (usageModels.length || Array.isArray(session.usageModels)) {
    session.usageModels = usageModels;
  }
  if (session.platform === 'amp' && usageModels.length) {
    session.byModel = usageModels.map((row) => ({
      model: row.model,
      platform: 'amp',
      inputTokens: numOrNull(row.inputTokens),
      outputTokens: numOrNull(row.outputTokens),
      totalTokens: numOrNull(row.totalTokens) ?? ((numOrNull(row.inputTokens) ?? 0) + (numOrNull(row.outputTokens) ?? 0)),
      costUsd: numOrNull(row.costUsd),
      costUsdEstimated: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      ...(numOrNull(row.costUsd) != null ? { costSource: 'amp-usage' } : {}),
    }));
  }
  if (session.costUsd == null) {
    for (const row of session.byModel) {
      if (row.costUsd != null) continue;
      // adapters already estimated with the cache-read / cache-write split; do not
      // overwrite it with the coarse input+output estimate below
      if (row.costUsdEstimated != null) continue;
      const described = describeClaudeCostEstimate({
        model: String(row.model || '').replace(/^Claude\s+/i, 'claude-').replaceAll(' ', '-').toLowerCase(),
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
      });
      if (described) {
        row.costUsdEstimated = described.usd;
        row.costSource = described.costSource;
      }
    }
    session.costUsdEstimated = sessionTotalsFromModels(session.byModel).costUsdEstimated;
  } else {
    session.costUsdEstimated = null;
  }
}

function sessionTotalsLookOverridden(session) {
  const fromSources = sessionTotalsFromModels(session.byModel || []);
  return ['inputTokens', 'outputTokens', 'totalTokens', 'costUsd'].some((key) => {
    const sessionVal = numOrNull(session[key]);
    const sourceVal = numOrNull(fromSources[key]);
    if (sessionVal == null) return false;
    if (sourceVal == null) return true;
    return sessionVal !== sourceVal;
  });
}

function metricsBackfillLastSession(projectDir, changeName) {
  const resolved = resolveMetricsFile(projectDir, changeName);
  if (resolved.missing) return { filePath: resolved.filePath, added: 0, missing: true };
  return metricsBackfillFile(resolved.filePath, changeName);
}

function metricsBackfillFile(filePath, changeName) {
  const nowIso = nowUtcIso();
  const metrics = loadMetricsFile(filePath, changeName, nowIso);
  const sessions = metrics.sessions || [];
  if (!sessions.length) return { filePath, added: 0, empty: true };
  const last = sessions[sessions.length - 1];
  const windowStart = last.startedAt || last.endedAt || metrics.createdAt;
  const lastPlatform = last && last.platform;
  const collected = runCollectSpend(metrics, windowStart, nowIso, {
    ampThreadId: last && last.threadId || ampThreadIdFromEnv(process.env) || null,
    ampCli: lastPlatform === 'amp',
    cursorConversationId: lastPlatform === 'cursor' ? last.threadId : undefined,
  });
  const overlaps = metrics.codexOverlaps?.length ?? 0;
  const progress = JSON.stringify(metrics.codexProgress);
  const incoming = accountedSources(metrics, last, collected.sources, collected.ampThreads);
  if (!incoming.length) {
    // A zero-credit transition base has no contribution but must survive.
    if (collected.invalidated || metrics.codexOverlaps?.length > overlaps || JSON.stringify(metrics.codexProgress) !== progress) saveMetricsFile(filePath, metrics);
    return { filePath, added: 0 };
  }
  if (sessionSpendIsFrozen(last)) {
    applyCollectedSessionFields(last, incoming, last.model, { inputTokens: last.inputTokens, outputTokens: last.outputTokens, totalTokens: last.totalTokens, costUsd: last.costUsd, ampCredits: last.ampCredits }, { ampThreads: collected.ampThreads });
  } else {
    const priorCost = numOrNull(last.costUsd);
    const priorSource = last.spendSource;
    applyCollectedSessionFields(last, incoming, last.model, {}, { ampThreads: collected.ampThreads });
    resyncLeftoverSessionSpend(last, priorCost, priorSource);
  }
  metrics.updatedAt = nowIso;
  recomputeMetricsAggregates(metrics);
  saveMetricsFile(filePath, metrics);
  return { filePath, added: incoming.length };
}

function adapterSourceName(platform, via) {
  if (platform === 'claude') return 'claude-jsonl';
  if (platform === 'amp') return via === 'amp-cli' ? 'amp-cli' : 'amp-thread';
  if (platform === 'cursor') return 'cursor-hook';
  if (platform === 'codex') return 'codex-rollout';
  return null;
}

function spendTuple(obj) {
  return {
    inputTokens: numOrNull(obj && obj.inputTokens),
    outputTokens: numOrNull(obj && obj.outputTokens),
    totalTokens: numOrNull(obj && obj.totalTokens),
    costUsd: numOrNull(obj && obj.costUsd),
    ampCredits: numOrNull(obj && obj.ampCredits),
    costUsdEstimated: numOrNull(obj && obj.costUsdEstimated),
    costUsdTotal: numOrNull(obj && obj.costUsdTotal) ?? costUsdTotalOf(obj),
    cacheReadTokens: numOrNull(obj && obj.cacheReadTokens),
    cacheCreationTokens: numOrNull(obj && obj.cacheCreationTokens),
  };
}

function spendTuplesMatch(a, b) {
  return ['inputTokens', 'outputTokens', 'totalTokens'].every((key) => {
    const left = a[key];
    const right = b[key];
    if (left == null && right == null) return true;
    return left === right;
  });
}

function addSpendNums(target, nums) {
  target.inputTokens = addNullable(target.inputTokens, nums.inputTokens);
  target.outputTokens = addNullable(target.outputTokens, nums.outputTokens);
  target.totalTokens = addNullable(target.totalTokens, nums.totalTokens);
  target.costUsd = addNullable(target.costUsd, nums.costUsd);
  target.ampCredits = addNullable(target.ampCredits, nums.ampCredits);
  target.costUsdEstimated = addNullable(target.costUsdEstimated, nums.costUsdEstimated);
  target.costUsdTotal = addNullable(target.costUsdTotal, nums.costUsdTotal);
  target.cacheReadTokens = addNullable(target.cacheReadTokens, nums.cacheReadTokens);
  target.cacheCreationTokens = addNullable(target.cacheCreationTokens, nums.cacheCreationTokens);
}

function recomputeSpendMaps(metrics) {
  const byPlatform = defaultSpendByPlatform();
  const byModel = new Map();

  function addModelRow(model, platform, nums) {
    if (!model) return;
    const key = `${model}::${platform || ''}`;
    const row = byModel.get(key) || {
      model,
      platform: platform || null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      costUsd: null,
      ampCredits: null,
      costUsdEstimated: null,
      costUsdTotal: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
    };
    addSpendNums(row, nums);
    byModel.set(key, row);
  }

  for (const session of metrics.sessions || []) {
    const sessionNums = spendTuple(session);
    if (session.platform && byPlatform[session.platform]) {
      addSpendNums(byPlatform[session.platform], sessionNums);
      if ((session.sourceIds || []).length) {
        byPlatform[session.platform].source = adapterSourceName(session.platform, session.platform === 'amp' ? 'amp-cli' : null);
      }
    }
    if ((session.byModel || []).length) {
      for (const row of session.byModel) addModelRow(row.model, row.platform || session.platform, spendTuple(row));
    } else {
      addModelRow(session.model, session.platform, sessionNums);
    }
  }
  for (const key of Object.keys(byPlatform)) {
    byPlatform[key].costUsd = roundUsd4(byPlatform[key].costUsd);
    byPlatform[key].costUsdEstimated = roundUsd4(byPlatform[key].costUsdEstimated);
    byPlatform[key].costUsdTotal = roundUsd4(byPlatform[key].costUsdTotal);
  }
  for (const row of byModel.values()) {
    row.costUsd = roundUsd4(row.costUsd);
    row.costUsdEstimated = roundUsd4(row.costUsdEstimated);
    row.costUsdTotal = roundUsd4(row.costUsdTotal);
  }
  metrics.spendByPlatform = byPlatform;
  metrics.spendByModel = [...byModel.values()];
}

function recomputeMetricsAggregates(metrics) {
  normalizeMetricsV2(metrics);
  const phases = {};
  const totals = { sessions: 0, durationMs: null, leadTimeMs: null, cloudSessions: 0 };
  const spend = emptySpendTotals();
  let firstStart = null;
  let lastEnd = null;
  for (const session of metrics.sessions) {
    session.costUsdEstimated = roundUsd4(session.costUsdEstimated);
    totals.sessions += 1;
    if (session.runtime === 'cloud') totals.cloudSessions += 1;
    totals.durationMs = addNullable(totals.durationMs, numOrNull(session.durationMs));
    if (Number.isFinite(parseFlexibleIso(session.startedAt))) {
      firstStart = firstStart == null ? session.startedAt : earlierTimestamp(firstStart, session.startedAt);
    }
    if (Number.isFinite(parseFlexibleIso(session.endedAt))) {
      lastEnd = lastEnd == null ? session.endedAt : laterTimestamp(lastEnd, session.endedAt);
    }
    const key = session.phase || 'other';
    const phase = phases[key] || {
      sessions: 0,
      durationMs: null,
      startedAt: null,
      endedAt: null,
      leadTimeMs: null,
      ...emptySpendTotals(),
      agents: [],
      models: [],
    };
    phase.sessions += 1;
    phase.durationMs = addNullable(phase.durationMs, numOrNull(session.durationMs));
    if (Number.isFinite(parseFlexibleIso(session.startedAt))) {
      phase.startedAt = phase.startedAt == null
        ? session.startedAt
        : earlierTimestamp(phase.startedAt, session.startedAt);
    }
    if (Number.isFinite(parseFlexibleIso(session.endedAt))) {
      phase.endedAt = phase.endedAt == null
        ? session.endedAt
        : laterTimestamp(phase.endedAt, session.endedAt);
    }
    for (const spendKey of METRICS_SPEND_KEYS) {
      const value = sessionFieldOrSources(session, spendKey);
      phase[spendKey] = addNullable(phase[spendKey], value);
      spend[spendKey] = addNullable(spend[spendKey], value);
    }
    const sessionCostUsdTotal = costUsdTotalOf({
      costUsd: sessionFieldOrSources(session, 'costUsd'),
      costUsdEstimated: sessionFieldOrSources(session, 'costUsdEstimated'),
    });
    session.costUsdTotal = roundUsd4(sessionCostUsdTotal);
    phase.costUsdTotal = addNullable(phase.costUsdTotal, sessionCostUsdTotal);
    spend.costUsdTotal = addNullable(spend.costUsdTotal, sessionCostUsdTotal);
    if (session.role && !phase.agents.includes(session.role)) phase.agents.push(session.role);
    if (session.model && !phase.models.includes(session.model)) phase.models.push(session.model);
    if (Array.isArray(session.models)) {
      for (const model of session.models) {
        if (model && !phase.models.includes(model)) phase.models.push(model);
      }
    }
    phases[key] = phase;
  }
  if (firstStart && lastEnd) {
    totals.leadTimeMs = Math.max(0, parseFlexibleIso(lastEnd) - parseFlexibleIso(firstStart));
  }
  for (const phase of Object.values(phases)) {
    const startMs = parseFlexibleIso(phase.startedAt);
    const endMs = parseFlexibleIso(phase.endedAt);
    phase.leadTimeMs = Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(0, endMs - startMs)
      : null;
    phase.costUsd = roundUsd4(phase.costUsd);
    phase.costUsdEstimated = roundUsd4(phase.costUsdEstimated);
    phase.costUsdTotal = roundUsd4(phase.costUsdTotal);
  }
  spend.costUsd = roundUsd4(spend.costUsd);
  spend.costUsdEstimated = roundUsd4(spend.costUsdEstimated);
  spend.costUsdTotal = roundUsd4(spend.costUsdTotal);
  metrics.phases = phases;
  metrics.totals = totals;
  metrics.spend = spend;
  recomputeSpendMaps(metrics);
}

function metricsRecordSessionStart(projectDir, changeName, role, client = {}) {
  const filePath = metricsFilePath(projectDir, changeName);
  const nowIso = nowUtcIso();
  const metrics = loadMetricsFile(filePath, changeName, nowIso);
  metrics.pending = {
    startedAt: nowIso,
    role: canonicalRole(role) || role || '',
    platform: client.platform || null,
    threadId: client.threadId || null,
    clientSource: client.source || null,
  };
  metrics.updatedAt = nowIso;
  recomputeMetricsAggregates(metrics);
  saveMetricsFile(filePath, metrics);
  return filePath;
}

function metricsRecordSessionEnd(projectDir, fields, opts = {}) {
  const filePath = metricsFilePath(projectDir, fields.changeName);
  const nowIso = nowUtcIso();
  const metrics = loadMetricsFile(filePath, fields.changeName, nowIso);
  const lastClosed = (metrics.sessions || [])[(metrics.sessions || []).length - 1];
  const { leftoverEnd, exclusiveEnd } = sessionLeftoverEnd(lastClosed, metrics.pending?.startedAt);
  attachLeftoverSources(metrics, lastClosed, leftoverEnd, {
    exclusiveEnd,
    collect: opts.collect === true,
  });
  const explicitStartedAt = isoOrNull(opts.startedAt);
  const pendingStartedAt = isoOrNull(metrics.pending && metrics.pending.startedAt);
  const startedAt = explicitStartedAt || pendingStartedAt || isoOrNull(lastClosed && lastClosed.endedAt) || isoOrNull(metrics.createdAt) || nowIso;
  if (!explicitStartedAt && !pendingStartedAt) console.error('Warning: persist without restore; collecting from the last closed session boundary.');
  const resolvedModel = opts.model === undefined ? resolveModel(opts, process.env) : opts.model;
  const windowStart = collectWindowStart(metrics, {
    explicitStartedAt,
    lastEndedAt: lastClosed && lastClosed.endedAt,
  });
  const pending = metrics.pending || {};
  const platform = opts.platform || pending.platform || null;
  const cursorThreadId = platform === 'cursor'
    ? (pending.threadId || String(process.env.CURSOR_CONVERSATION_ID || '').trim() || null)
    : null;
  const ampThreadId = platform === 'amp'
    ? (opts.ampThreadId || pending.threadId || ampThreadIdFromEnv(process.env) || null)
    : null;
  const collectAll = opts.collect === true;
  const platforms = collectAll ? undefined : (platform ? [platform] : []);
  const shouldCollect = collectAll || (Array.isArray(platforms) && platforms.length > 0);
  const endedAt = nowIso;
  const collected = shouldCollect
    ? runCollectSpend(metrics, windowStart, endedAt, {
      platforms,
      ampThreadId,
      ampCli: collectAll || platform === 'amp',
      cursorConversationId: cursorThreadId || undefined,
      listRecentAmpThreads: false,
      collectAll,
    })
    : { sources: [] };
  const startedMs = parseFlexibleIso(startedAt);
  const endedMs = parseFlexibleIso(endedAt);
  let durationMs = Number.isFinite(startedMs) && Number.isFinite(endedMs)
    ? Math.max(0, endedMs - startedMs)
    : null;
  const closedRole = canonicalRole(fields.closedRole) || fields.closedRole || '';
  const session = {
    startedAt,
    endedAt,
    durationMs,
    role: closedRole,
    phase: phaseForRole(closedRole),
    runtime: fields.runtime || 'local',
    agentId: fields.agentId || 'none',
    model: resolvedModel || null,
    platform: opts.platform || pending.platform || null,
    threadId: cursorThreadId || ampThreadId || pending.threadId || null,
    tasks: fields.tasks || null,
    sourceIds: [],
    sourceTotals: {},
    byModel: [],
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    costUsd: null,
    ampCredits: null,
    costUsdEstimated: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    spendSource: 'unreported',
  };
  const incoming = accountedSources(metrics, session, collected.sources, collected.ampThreads);
  applyCollectedSessionFields(session, incoming, resolvedModel, opts, collected);
  annotateSessionInvariants(session, metrics);
  metrics.sessions.push(session);
  metrics.pending = null;
  metrics.updatedAt = nowIso;
  recomputeMetricsAggregates(metrics);
  saveMetricsFile(filePath, metrics);
  if (opts.collect === true) metricsBackfillFile(filePath, fields.changeName);
  const latest = loadMetricsFile(filePath, fields.changeName, nowIso);
  const last = (latest.sessions || []).at(-1);
  if (!last || last.model == null) warnMissingModel();
  return filePath;
}

function metricsFinalizeArchive(targetDir, changeName, opts = {}) {
  const filePath = join(targetDir, 'metrics.json');
  const nowIso = nowUtcIso();
  const metrics = loadMetricsFile(filePath, changeName, nowIso);
  const pending = metrics.pending || {};
  const startedAt = isoOrNull(pending.startedAt) || nowIso;
  const endedAt = nowIso;
  const startedMs = parseFlexibleIso(startedAt);
  const endedMs = parseFlexibleIso(endedAt);
  const durationMs = Number.isFinite(startedMs) && Number.isFinite(endedMs)
    ? Math.max(0, endedMs - startedMs)
    : 0;
  const collectAll = opts.collect === true;
  const platform = opts.platform || pending.platform || null;
  const platforms = collectAll ? undefined : (platform ? [platform] : []);
  const shouldCollect = collectAll || (Array.isArray(platforms) && platforms.length > 0);
  const ampThreadId = opts.ampThreadId || pending.threadId || ampThreadIdFromEnv(process.env) || null;
  const archiveWindowStart = collectWindowStart(metrics, {});
  const collected = shouldCollect
    ? runCollectSpend(metrics, archiveWindowStart, endedAt, {
      platforms,
      ampThreadId,
      ampCli: collectAll || platform === 'amp',
      cursorConversationId: platform === 'cursor' ? (pending.threadId || ampThreadId) : undefined,
      listRecentAmpThreads: false,
      collectAll,
    })
    : { sources: [] };
  const resolvedModel = opts.model === undefined ? resolveModel(opts, process.env) : opts.model;
  const session = {
    startedAt,
    endedAt,
    durationMs,
    role: 'Archiver',
    phase: phaseForRole('Archiver'),
    runtime: opts.runtime || 'local',
    agentId: opts.agentId || 'none',
    model: resolvedModel || null,
    platform,
    threadId: ampThreadId || null,
    tasks: opts.tasks || null,
    sourceIds: [],
    sourceTotals: {},
    byModel: [],
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    costUsd: null,
    ampCredits: null,
    costUsdEstimated: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    spendSource: 'unreported',
  };
  const incoming = accountedSources(metrics, session, collected.sources, collected.ampThreads);
  applyCollectedSessionFields(session, incoming, resolvedModel, opts, collected);
  metrics.archivedAt = nowIso;
  annotateSessionInvariants(session, metrics, { print: false });
  metrics.sessions.push(session);
  metrics.pending = null;
  metrics.updatedAt = nowIso;
  recomputeMetricsAggregates(metrics);
  saveMetricsFile(filePath, metrics);
  if (opts.collect === true) metricsBackfillFile(filePath, changeName);
  const latest = loadMetricsFile(filePath, changeName, nowIso);
  // the archived ledger is final: say what looks implausible, never block the archive
  warnMetricsIssues(metricsLedgerInvariantIssues(latest));
  const last = (latest.sessions || []).at(-1);
  if (!last || last.model == null) warnMissingModel();
  if (latest.spend.costUsd === null) warnMissingUsd();
  return filePath;
}

function metricsPrepareArchiveStart(changeRoot, changeName, client = {}, extra = {}) {
  const filePath = join(changeRoot, 'metrics.json');
  if (!existsSync(filePath)) return;
  const nowIso = nowUtcIso();
  const metrics = loadMetricsFile(filePath, changeName, nowIso);
  if (metrics.pending == null) {
    metrics.pending = {
      startedAt: nowIso,
      role: 'Archiver',
      platform: client.platform || null,
      threadId: client.threadId || null,
      clientSource: client.source || null,
    };
  }
  const previous = lastNonArchiverSession(metrics.sessions);
  const { leftoverEnd, exclusiveEnd } = sessionLeftoverEnd(previous, metrics.pending?.startedAt);
  attachLeftoverSources(metrics, previous, leftoverEnd, {
    exclusiveEnd,
    collect: extra.collect === true,
  });
  metrics.updatedAt = nowIso;
  recomputeMetricsAggregates(metrics);
  saveMetricsFile(filePath, metrics);
}

function formatMetricsDuration(durationMs) {
  if (durationMs == null || !Number.isFinite(durationMs)) return '—';
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  return `${seconds}s`;
}

function formatMetricsNumber(value) {
  return value == null ? '—' : String(value);
}

function formatMetricsCost(value) {
  return value == null ? '—' : `$${Number(value).toFixed(2)}`;
}

function formatMetricsCostLine(spend) {
  const billed = spend && spend.costUsd;
  const estimated = spend && spend.costUsdEstimated;
  if (billed == null && estimated == null) return '—';
  if (billed != null && estimated != null) {
    const total = spend.costUsdTotal != null ? spend.costUsdTotal : billed + estimated;
    return `${formatMetricsCost(total)} (${formatMetricsCost(billed)} billed + ~${formatMetricsCost(estimated)} est.)`;
  }
  if (billed != null) return formatMetricsCost(billed);
  return `~${formatMetricsCost(estimated)} est.`;
}

function formatCacheHitLine(spend) {
  const cacheRead = numOrNull(spend && spend.cacheReadTokens);
  if (cacheRead == null) return null;
  const input = numOrNull(spend && spend.inputTokens);
  if (input == null || input <= 0) return `${cacheRead} cache-read tokens`;
  const pct = Math.min(100, (cacheRead / input) * 100);
  return `${pct.toFixed(1)}% (${cacheRead} cache-read of ${input} input tokens)`;
}

function sessionSpendSourceLabel(session) {
  const raw = session && session.spendSource;
  if (raw == null || String(raw).trim() === '') return 'unreported';
  return String(raw);
}

function renderMetricsSummary(metrics) {
  const lines = [];
  const sessions = Array.isArray(metrics.sessions) ? metrics.sessions : [];
  const unreported = sessions.filter((session) => sessionSpendSourceLabel(session) === 'unreported').length;
  lines.push(`sessions:  ${metrics.totals.sessions}${metrics.totals.cloudSessions ? ` (cloud: ${metrics.totals.cloudSessions})` : ''}`);
  lines.push(`work time: ${formatMetricsDuration(metrics.totals.durationMs)}`);
  lines.push(`lead time: ${formatMetricsDuration(metrics.totals.leadTimeMs)}`);
  lines.push(`tokens:    ${formatMetricsNumber(metrics.spend.totalTokens)} (in: ${formatMetricsNumber(metrics.spend.inputTokens)}, out: ${formatMetricsNumber(metrics.spend.outputTokens)})`);
  lines.push(`cost:      ${formatMetricsCostLine(metrics.spend)}`);
  const cacheHit = formatCacheHitLine(metrics.spend);
  if (cacheHit) lines.push(`cache hit: ${cacheHit}`);
  lines.push(`unreported: ${unreported}`);
  if (metrics.archivedAt) lines.push(`archived:  ${formatKyivDisplay(metrics.archivedAt)}`);
  if (metrics.pending) {
    const pendingClient = metrics.pending.platform
      ? ` ${metrics.pending.platform}${metrics.pending.threadId ? ` ${metrics.pending.threadId}` : ''}`
      : '';
    lines.push(`open session since ${metrics.pending.startedAt} (${metrics.pending.role || 'unknown role'}${pendingClient})`);
  }

  const phaseOrder = ['explore', 'design', 'spec', 'review', 'apply', 'archive', 'other'];
  const phaseKeys = phaseOrder.filter((key) => metrics.phases[key]);
  if (phaseKeys.length) {
    lines.push('');
    lines.push('phase      sessions  time      tokens    cost      roles                models');
    for (const key of phaseKeys) {
      const phase = metrics.phases[key];
      lines.push([
        key.padEnd(10),
        String(phase.sessions).padEnd(9),
        formatMetricsDuration(phase.durationMs).padEnd(9),
        formatMetricsNumber(phase.totalTokens).padEnd(9),
        formatMetricsCostLine(phase).padEnd(9),
        (phase.agents.join(', ') || '—').padEnd(20),
        phase.models.join(', ') || '—',
      ].join(' '));
    }
  }

  const byPlatform = metrics.spendByPlatform || defaultSpendByPlatform();
  lines.push('');
  lines.push('by platform:');
  lines.push('platform   tokens    cost      credits   source');
  for (const key of ['cursor', 'claude', 'amp', 'codex']) {
    const row = byPlatform[key] || emptyPlatformSpend();
    lines.push([
      key.padEnd(10),
      formatMetricsNumber(row.totalTokens).padEnd(9),
      formatMetricsCostLine(row).padEnd(9),
      formatMetricsNumber(row.ampCredits).padEnd(9),
      row.source || 'none',
    ].join(' '));
  }

  lines.push('');
  lines.push('by model:');
  lines.push('model                platform   tokens    cost      credits');
  const byModel = Array.isArray(metrics.spendByModel) ? metrics.spendByModel : [];
  if (!byModel.length) {
    lines.push('—                     —          —         —         —');
  } else {
    for (const row of byModel) {
      lines.push([
        String(row.model || '—').padEnd(20),
        String(row.platform || '—').padEnd(10),
        formatMetricsNumber(row.totalTokens).padEnd(9),
        formatMetricsCostLine(row).padEnd(9),
        formatMetricsNumber(row.ampCredits),
      ].join(' '));
    }
  }

  if (sessions.length) {
    lines.push('');
    lines.push('recent sessions:');
    for (const session of sessions.slice(-5)) {
      const spendLabel = session.totalTokens != null || session.costUsd != null || session.costUsdEstimated != null
        ? ` — ${formatMetricsNumber(session.totalTokens)} tok, ${formatMetricsCostLine(session)}`
        : '';
      const modeLabel = session.agentMode ? ` mode:${session.agentMode}` : '';
      lines.push(`- ${formatKyivDisplay(session.endedAt)}  ${String(session.phase || '').padEnd(7)} ${formatMetricsDuration(session.durationMs).padEnd(9)} ${session.role || '(no role)'}${session.model ? ` [${session.model}]` : ''}${modeLabel} (${sessionSpendSourceLabel(session)})${spendLabel}`);
    }
  }
  return lines;
}

function resolveMetricsFile(projectDir, changeName) {
  const activePath = metricsFilePath(projectDir, changeName);
  if (existsSync(activePath)) return { filePath: activePath, archived: false };
  const archiveDir = join(projectDir, 'openspec', 'changes', 'archive');
  if (existsSync(archiveDir)) {
    const folders = readdirSync(archiveDir)
      .filter((name) => name === changeName || name.endsWith(`-${changeName}`))
      .sort()
      .reverse();
    for (const folder of folders) {
      const archivedPath = join(archiveDir, folder, 'metrics.json');
      if (existsSync(archivedPath)) return { filePath: archivedPath, archived: true };
    }
  }
  return { filePath: activePath, archived: false, missing: true };
}

async function figmaApiGet(token, path) {
  const response = await fetch(`https://api.figma.com/v1${path}`, {
    headers: { 'X-Figma-Token': token },
    redirect: 'error',
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error('HTTP ' + response.status + ' — check Figma access, file and node IDs');
  }
  if (!data) {
    throw new Error('Figma API returned non-JSON response');
  }
  return { data, text };
}

function resolveTemplate(templateName, profile) {
  const profilePath = join(KIT_ROOT, 'profiles', profile, templateName);
  if (existsSync(profilePath)) return profilePath;
  return join(KIT_ROOT, 'templates', templateName);
}

function applyPlaceholders(filePath, vars) {
  if (!existsSync(filePath)) return;
  let content = readFileSync(filePath, 'utf-8');
  for (const [key, val] of Object.entries(vars)) {
    content = content.replaceAll(`{{${key}}}`, val);
  }
  writeFileSync(filePath, content);
}

function resolveProfile(profile) {
  if (VALID_PROFILES.includes(profile)) return profile;
  log.warn(`Unknown profile "${profile}". Valid: ${VALID_PROFILES.join(', ')}. Using generic.`);
  return 'generic';
}

function detectPackageManager(projectDir) {
  if (existsSync(join(projectDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(projectDir, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

function pmCommands(pm) {
  const map = {
    npm: { install: 'npm ci', lint: 'npm run lint', build: 'npm run build', test: 'npm test' },
    yarn: { install: 'yarn install --frozen-lockfile', lint: 'yarn lint', build: 'yarn build', test: 'yarn test' },
    pnpm: { install: 'pnpm install --frozen-lockfile', lint: 'pnpm run lint', build: 'pnpm run build', test: 'pnpm test' },
  };
  return map[pm] || map.npm;
}

function hasOpenSpec(projectDir) {
  return existsSync(join(projectDir, 'openspec', 'config.yaml'));
}

function listActiveChanges(projectDir) {
  const changesDir = join(projectDir, 'openspec', 'changes');
  if (!existsSync(changesDir)) return [];
  return readdirSync(changesDir)
    .filter((name) => name !== 'archive' && statSync(join(changesDir, name)).isDirectory())
    .sort();
}

function isReviewGateChange(projectDir, name) {
  const changeDir = join(projectDir, 'openspec', 'changes', name);
  return existsSync(join(changeDir, 'proposal.md')) || existsSync(join(changeDir, 'tasks.md'));
}

function parseTasksProgress(changeDir) {
  const tasksPath = join(changeDir, 'tasks.md');
  if (!existsSync(tasksPath)) return null;
  const content = readFileSync(tasksPath, 'utf-8');
  const total = (content.match(/^\s*- \[[ xX]\]/gm) || []).length;
  const done = (content.match(/^\s*- \[[xX]\]/gm) || []).length;
  return { total, done };
}

function parseReviewVerdict(changeDir) {
  const reviewPath = join(changeDir, 'review.md');
  if (!existsSync(reviewPath)) return null;
  const content = readFileSync(reviewPath, 'utf-8');
  return reviewVerdicts(content)[0]?.value ?? 'unknown';
}

function parseDesignBrief(changeDir) {
  return existsSync(join(changeDir, 'design-brief.md'));
}

function hasDesignOptOut(changeDir) {
  const proposalPath = join(changeDir, 'proposal.md');
  if (!existsSync(proposalPath)) return false;
  const content = readFileSync(proposalPath, 'utf-8');
  return /^Design:\s*none/mi.test(content);
}

// The single definition of "ready to archive": `status` prints these blockers and
// `archive --if-ready` skips on them. `config` is the readPipelineConfig result
// (null without .agents/orchestrator.yaml: review required, brief not).
function archiveReadinessBlockers(changeDir, config) {
  const requireReview = config ? config.requireSpecReview : true;
  const requireBrief = config ? config.requireDesignBrief : false;
  const progress = parseTasksProgress(changeDir);
  const verdict = parseReviewVerdict(changeDir);
  const blockers = [];
  if (!(progress && progress.total > 0 && progress.done === progress.total)) {
    blockers.push('tasks incomplete');
  }
  if (requireReview && !(verdict && /^APPROVE/i.test(verdict))) {
    blockers.push(verdict ? `review verdict "${verdict}" (need APPROVE)` : 'no review.md');
  }
  if (requireBrief && !parseDesignBrief(changeDir) && !hasDesignOptOut(changeDir)) {
    blockers.push('no design-brief.md');
  }
  return blockers;
}

// A YAML scalar as it appears after `key:` — quoted (the quotes are removed,
// a trailing `# comment` after the closing quote is dropped) or bare (cut at
// the first ` #` comment marker, then trimmed).
function readYamlScalar(raw) {
  const value = String(raw || '').trim();
  const quoted = value.match(/^"([^"]*)"|^'([^']*)'/);
  if (quoted) return quoted[1] !== undefined ? quoted[1] : quoted[2];
  return value.replace(/(^|\s)#.*$/, '').trim();
}

// Line reader for the top-level `pipeline:` block (same approach as
// parseSkillsInventory): only direct children of the block are read, comment
// lines are skipped and `# …` tails are stripped, so a commented-out
// `# require_spec_review: false` or the same key under another section
// (e.g. `verifier:`) can no longer flip the review gate. Returns the raw
// values keyed by name, plus `found` (whether a `pipeline:` block exists).
function parsePipelineSection(content) {
  const values = {};
  let found = false;
  let inPipeline = false;
  let childIndent = null;
  for (const line of String(content || '').split(/\r?\n/)) {
    if (/^pipeline:\s*(#.*)?$/.test(line)) {
      found = true;
      inPipeline = true;
      continue;
    }
    // A `#` at column 0 is a YAML comment, not the next top-level key: it
    // must not close the block (editors often comment lines out that way).
    if (inPipeline && /^#/.test(line)) continue;
    if (inPipeline && /^\S/.test(line)) break;
    if (!inPipeline) continue;
    const entry = line.match(/^(\s+)([A-Za-z_][A-Za-z0-9_]*):(?:\s+(.*))?$/);
    if (!entry) continue;
    if (childIndent === null) childIndent = entry[1];
    if (entry[1] !== childIndent) continue;
    values[entry[2]] = readYamlScalar(entry[3]);
  }
  return { values, found };
}

// Legacy reader for hand-edited configs without a `pipeline:` block: the
// first occurrence of each key anywhere in the file wins (the previous
// whole-file regex behaviour, kept so such configs do not change meaning).
function parsePipelineLegacy(content) {
  const values = {};
  const pick = (key, re) => {
    const m = content.match(re);
    if (m) values[key] = m[1];
  };
  pick('require_spec_review', /require_spec_review:\s*(true|false)/);
  pick('require_design_brief', /require_design_brief:\s*(true|false)/);
  pick('max_active_changes', /max_active_changes:\s*(\d+)/);
  pick('task_contract', /task_contract:\s*(warn|strict|off)/);
  pick('artifact_budget', /artifact_budget:\s*(warn|strict|off)/);
  pick('review_fast_fix', /^[ \t]*review_fast_fix:[ \t]*(on|off)[ \t]*(?:#.*)?$/m);
  pick('archive_after_merge', /archive_after_merge:\s*(true|false)/);
  // Quoted values may contain spaces or commas (multi-path lists); a bare
  // value runs to the end of the line, minus a trailing `# comment`.
  const srcGlob = content.match(/src_glob:[ \t]*("[^"\n]*"|'[^'\n]*'|[^\n]*)/);
  if (srcGlob) values.src_glob = readYamlScalar(srcGlob[1]);
  return values;
}

function parsePipelineConfig(content) {
  const text = String(content || '');
  const section = parsePipelineSection(text);
  const values = section.found ? section.values : parsePipelineLegacy(text);
  const bool = (raw, fallback) => (raw === 'true' ? true : raw === 'false' ? false : fallback);
  const srcGlob = typeof values.src_glob === 'string' ? values.src_glob.trim() : '';
  return {
    requireSpecReview: bool(values.require_spec_review, true),
    requireDesignBrief: bool(values.require_design_brief, false),
    maxActiveChanges: /^\d+$/.test(values.max_active_changes || '') ? parseInt(values.max_active_changes, 10) : null,
    taskContract: ['warn', 'strict', 'off'].includes(values.task_contract) ? values.task_contract : 'warn',
    artifactBudget: ['warn', 'strict', 'off'].includes(values.artifact_budget) ? values.artifact_budget : 'warn',
    reviewFastFix: values.review_fast_fix === 'on',
    srcGlob: srcGlob || null,
    // Policy flag, default true (the shipped templates). Read by `status` and `archive --if-ready`.
    archiveAfterMerge: bool(values.archive_after_merge, true),
  };
}

function readPipelineConfig(projectDir) {
  const orchPath = join(projectDir, '.agents', 'orchestrator.yaml');
  if (!existsSync(orchPath)) return null;
  return parsePipelineConfig(readFileSync(orchPath, 'utf-8'));
}

// Gate 0 of `archive`: positive evidence that this ACTIVE change folder is already
// archived (a copied or re-opened archive folder). Returns the marker text, or
// null. Missing, unreadable or invalid files are never evidence (fail-open).
function findArchivedMarker(changeRoot) {
  try {
    const parsed = JSON.parse(readFileSync(join(changeRoot, 'metrics.json'), 'utf-8'));
    if (parsed && typeof parsed.archivedAt === 'string' && parsed.archivedAt.trim()) {
      return `metrics.json archivedAt is set (${parsed.archivedAt.trim()})`;
    }
  } catch {
    // absent or invalid metrics.json: no evidence
  }
  try {
    const sections = parseHandoffMarkdown(readFileSync(join(changeRoot, 'handoff.md'), 'utf-8'));
    if (firstLineCommand(sectionOr(sections, 'Next command')).toLowerCase() === 'none') {
      return 'handoff.md Next command is none';
    }
  } catch {
    // absent handoff.md: no evidence
  }
  return null;
}

// --- Task-contract lint (gate-check --tasks) ---

const VAGUE_DO_PATTERNS = [/\bas needed\b/i, /\bif necessary\b/i, /\bas appropriate\b/i, /де потрібно/i, /за потреби/i];

function taskContractMode(projectDir) {
  const config = readPipelineConfig(projectDir);
  return config ? config.taskContract : 'warn';
}

function artifactBudgetMode(projectDir) {
  const config = readPipelineConfig(projectDir);
  return config ? config.artifactBudget : 'warn';
}

function parseTaskContracts(content) {
  const tasks = [];
  let current = null;
  for (const line of content.split(/\r?\n/)) {
    const taskMatch = line.match(/^\s*- \[[ xX]\]\s+(.*)$/);
    if (taskMatch) {
      current = { title: taskMatch[1].trim(), files: null, do: null, doneWhen: null };
      tasks.push(current);
      continue;
    }
    if (!current) continue;
    const fieldMatch = line.match(/^\s+(Files|Do|Done-when):\s*(.*)$/);
    if (fieldMatch) {
      const value = fieldMatch[2].trim();
      if (fieldMatch[1] === 'Files') current.files = value;
      else if (fieldMatch[1] === 'Do') current.do = value;
      else current.doneWhen = value;
    } else if (/^\S/.test(line)) {
      current = null;
    }
  }
  return tasks;
}

function lintTaskContracts(projectDir, tasks) {
  const errors = [];
  for (const task of tasks) {
    const label = `task "${task.title.slice(0, 60)}"`;
    if (!task.files) errors.push(`${label}: missing Files:`);
    if (!task.do) errors.push(`${label}: missing Do:`);
    if (!task.doneWhen) errors.push(`${label}: missing Done-when:`);
    if (task.do) {
      for (const pattern of VAGUE_DO_PATTERNS) {
        const match = task.do.match(pattern);
        if (match) errors.push(`${label}: vague wording in Do: "${match[0]}"`);
      }
    }
    if (task.files) {
      for (const entry of task.files.split(',').map((s) => s.trim()).filter(Boolean)) {
        if (/^new file:/i.test(entry)) continue;
        if (!existsSync(join(projectDir, entry))) errors.push(`${label}: Files: path does not exist: ${entry} (prefix with "new file:" if intentional)`);
      }
    }
  }
  return errors;
}

function runTasksLint(projectDir, name, { quiet = false, requireTasks = false } = {}) {
  const mode = taskContractMode(projectDir);
  const report = { mode, errors: [], warnings: [] };
  if (mode === 'off' && !requireTasks) return report;
  const tasksPath = join(projectDir, 'openspec', 'changes', name, 'tasks.md');
  if (!statSync(tasksPath, { throwIfNoEntry: false })?.isFile()) {
    if (requireTasks) report.errors.push('tasks.md not found');
    else report.warnings.push(`tasks.md not found: ${tasksPath}`);
    return report;
  }
  const tasks = parseTaskContracts(readFileSync(tasksPath, 'utf-8'));
  if (requireTasks && !tasks.some(task => task.title)) {
    report.errors.push('tasks.md: expected at least one checkbox task with a title');
    return report;
  }
  if (mode === 'off') return report;
  const findings = lintTaskContracts(projectDir, tasks);
  if (mode === 'strict') report.errors = findings;
  else report.warnings = [...report.warnings, ...findings];
  if (!quiet) {
    for (const e of report.errors) log.err(e);
    for (const w of report.warnings) log.warn(w);
  }
  return report;
}

// --- Tier 1 review (gate-check --review) ---

// Change names are interpolated into shell commands and paths; keep them slugs.
function isSafeChangeName(name) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name);
}

// Starting thresholds from docs/cost-lean-envelope-2026-10-02.md: every phase
// re-reads the artifacts, and R4 (archive-from-terminal) shipped a 102 718 B
// tasks.md inside a 203 753 B total.
const ARTIFACT_BUDGET_TASKS_BYTES = 60000;
const ARTIFACT_BUDGET_TOTAL_BYTES = 150000;

// Measures proposal.md, design.md, tasks.md and every delta spec in bytes (a
// missing file is 0; other change files such as review.md are not counted).
function artifactBudgetFindings(changeDir) {
  const bytes = (path) => (existsSync(path) ? statSync(path).size : 0);
  const tasksBytes = bytes(join(changeDir, 'tasks.md'));
  const totalBytes = bytes(join(changeDir, 'proposal.md'))
    + bytes(join(changeDir, 'design.md'))
    + tasksBytes
    + listDeltaSpecFiles(changeDir).reduce((sum, path) => sum + bytes(path), 0);
  const findings = [];
  if (tasksBytes > ARTIFACT_BUDGET_TASKS_BYTES) {
    findings.push(`artifact budget: tasks.md is ${tasksBytes} B (limit ${ARTIFACT_BUDGET_TASKS_BYTES} B) — split the change into slices, each within budget`);
  }
  if (totalBytes > ARTIFACT_BUDGET_TOTAL_BYTES) {
    findings.push(`artifact budget: proposal+design+tasks+delta specs total ${totalBytes} B (limit ${ARTIFACT_BUDGET_TOTAL_BYTES} B) — split the change into slices, each within budget`);
  }
  return findings;
}

function openspecFailureLine(output) {
  const line = String(output || '').split(/\r?\n/).map((item) => item.trim()).find((item) => item && !/^npm notice\b/i.test(item));
  return line || 'non-zero exit';
}

function runTier1Review(projectDir, name) {
  const errors = [];
  let changeValid = true;
  if (!isSafeChangeName(name)) {
    return { pass: false, errors: [`invalid change name: ${name}`] };
  }
  const changeDir = join(projectDir, 'openspec', 'changes', name);
  if (!existsSync(changeDir)) {
    return { pass: false, errors: [`change not found: ${name}`] };
  }

  try {
    execSync(`npx openspec validate ${name} --strict --type change`, {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf-8',
    });
  } catch (e) {
    changeValid = false;
    const detail = openspecFailureLine(`${e.stdout || ''}${e.stderr || ''}`);
    errors.push(`openspec validate --strict failed: ${detail}`);
    errors.push(...changeIssues(projectDir, name));
  }

  const lint = runTasksLint(projectDir, name, { quiet: true, requireTasks: true });
  errors.push(...lint.errors);

  const budgetMode = artifactBudgetMode(projectDir);
  const budgetFindings = budgetMode === 'off' ? [] : artifactBudgetFindings(changeDir);
  if (budgetMode === 'strict') errors.push(...budgetFindings);

  const proposalPath = join(changeDir, 'proposal.md');
  if (!statSync(proposalPath, { throwIfNoEntry: false })?.isFile()) {
    errors.push('proposal.md not found');
  } else {
    const lines = readFileSync(proposalPath, 'utf-8').split(/\r?\n/);
    for (const section of ['Non-goals', 'Acceptance criteria']) {
      const body = reviewSectionBody(lines, section, 2);
      if (body === null) errors.push(`proposal.md: missing "${section}" section`);
      else if (!body.some(line => line.trim())) errors.push(`proposal.md: empty "${section}" section`);
    }
  }

  const designPath = join(changeDir, 'design.md');
  if (existsSync(designPath) && (!statSync(designPath).isFile() || !readFileSync(designPath, 'utf-8').trim())) {
    errors.push('design.md: expected a non-empty file');
  }

  const deltaSpecs = listDeltaSpecFiles(changeDir);
  if (!deltaSpecs.length) errors.push('specs: expected at least one delta spec');
  for (const deltaPath of deltaSpecs) {
    const rel = deltaPath.replace(`${projectDir}/`, '');
    const sections = parseDeltaSpec(readFileSync(deltaPath, 'utf-8'));
    if (deltaSpecEntryCount(sections) === 0) errors.push(`${rel}: no non-empty ADDED/MODIFIED/REMOVED/RENAMED Requirements section`);
  }

  // Same heading-vs-main-spec check that `archive --sync` runs (planSpecSync),
  // so a MODIFIED/REMOVED/RENAMED heading that does not byte-match the main
  // spec, or an ADDED one that already exists, fails here instead of at archive.
  const sync = planSpecSync(projectDir, deltaSpecs, name);
  errors.push(...sync.conflicts);
  let preview = { errors: [], warnings: [] };
  if (changeValid && !sync.conflicts.length) {
    try {
      preview = validateProjectedSpecs(projectDir, sync.plan);
    } catch (error) {
      preview.errors.push(`projected main specs: could not validate: ${error.message}`);
    }
    errors.push(...preview.errors);
  }

  return { pass: errors.length === 0, errors, warnings: [...lint.warnings, ...(budgetMode === 'strict' ? [] : budgetFindings), ...preview.warnings] };
}

// --- review.md schema gate (gate-check --review-md) ---

// Body lines of the first section whose heading starts with `name` (by default any level,
// case-insensitive, so `## Checklist summary` is a Checklist section), up to
// the next heading of the same or a higher level. Null when there is no such
// heading.
function reviewSectionBody(lines, name, minLevel = 1) {
  const heading = new RegExp(`^(#{${minLevel},6})\\s*${name}\\b`, 'i');
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return null;
  const level = lines[start].match(heading)[1].length;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    const next = line.match(/^(#{1,6})(?!#)/);
    if (next && next[1].length <= level) break;
    body.push(line);
  }
  return body;
}

// Checks only what the /opsx:review schema requires; extra sections are
// allowed. A Tier 1 record (the parent writes it from the gate-check output)
// is held to its verdict alone.
function checkReviewMd(changeDir) {
  const reviewPath = join(changeDir, 'review.md');
  if (!existsSync(reviewPath)) return { pass: false, errors: ['review.md not found'] };
  const content = readFileSync(reviewPath, 'utf-8');
  const lines = content.split(/\r?\n/);
  const errors = [];

  let verdict = null;
  const verdictLines = reviewVerdicts(content);
  if (verdictLines.length === 0) {
    errors.push('review.md: no Verdict line');
  } else {
    if (verdictLines.length > 1) errors.push(`review.md: ${verdictLines.length} Verdict lines (exactly one required)`);
    const { value } = verdictLines[0];
    verdict = verdictLines[0].verdict;
    if (!verdict) errors.push(`review.md: Verdict "${value}" is neither APPROVE nor REQUEST CHANGES`);
  }

  if (/^\*\*Source:\*\* gate-check\s*$/m.test(content) && reviewSectionBody(lines, 'Checklist') === null) {
    if (verdict === 'APPROVE') errors.push('review.md: a Tier 1 record (**Source:** gate-check) must have Verdict REQUEST CHANGES');
    return { pass: errors.length === 0, errors };
  }

  if (reviewSectionBody(lines, 'Previous findings') === null) errors.push('review.md: missing "Previous findings" section');

  const fixDuringApply = reviewSectionBody(lines, 'Fix During Apply');
  if (fixDuringApply !== null && !fixDuringApply.some((line) => line.trim())) errors.push('review.md: "Fix During Apply" section is empty');

  if (verdict === 'REQUEST CHANGES') {
    for (const name of ['Checklist', 'Findings', 'Required Before Apply']) {
      const body = reviewSectionBody(lines, name);
      if (body === null) errors.push(`review.md: missing "${name}" section`);
      else if (!body.some((line) => line.trim())) errors.push(`review.md: "${name}" section is empty`);
    }
    // A bucket is a sub-heading of Findings or a bold line (`**Blocker**`).
    const findings = reviewSectionBody(lines, 'Findings');
    if (findings) {
      for (const bucket of ['Blocker', 'Major', 'Minor']) {
        const bucketLine = new RegExp(`^(?:#{1,6}\\s*|\\*\\*)${bucket}\\b`, 'i');
        if (!findings.some((line) => bucketLine.test(line))) errors.push(`review.md: Findings has no "${bucket}" bucket`);
      }
    }
  }

  if (verdict === 'APPROVE') {
    const notesPath = join(changeDir, 'apply-notes.md');
    if (!existsSync(notesPath)) {
      errors.push('apply-notes.md not found (required on APPROVE)');
    } else {
      // Trailing blank lines are not counted.
      const count = readFileSync(notesPath, 'utf-8').replace(/\s+$/, '').split('\n').length;
      if (count > 20) errors.push(`apply-notes.md has ${count} lines (max 20)`);
    }
  }

  return { pass: errors.length === 0, errors };
}

function runReviewMd(projectDir, name) {
  if (!isSafeChangeName(name)) {
    return { pass: false, errors: [`invalid change name: ${name}`] };
  }
  const changeDir = join(projectDir, 'openspec', 'changes', name);
  if (!existsSync(changeDir)) {
    return { pass: false, errors: [`change not found: ${name}`] };
  }
  return checkReviewMd(changeDir);
}

// --- Delta spec sync (archive --sync) ---

function listDeltaSpecFiles(changeDir) {
  const specsDir = join(changeDir, 'specs');
  if (!existsSync(specsDir)) return [];
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.md')) files.push(full);
    }
  };
  walk(specsDir);
  return files.sort();
}

function splitRequirementBlocks(sectionBody) {
  return String(sectionBody || '')
    .split(/^### Requirement: /m)
    .slice(1)
    .map((part) => {
      const nl = part.indexOf('\n');
      const name = (nl === -1 ? part : part.slice(0, nl)).trim();
      const body = nl === -1 ? '' : part.slice(nl + 1);
      return { name, block: `### Requirement: ${name}\n${body}`.replace(/\s+$/, '') };
    });
}

// `## RENAMED Requirements` lists pairs in the openspec FROM:/TO: form
// (`- FROM: \`### Requirement: Old\`` / `- TO: \`### Requirement: New\``);
// the line regexes mirror upstream openspec's change-parser.
function splitRenamePairs(sectionBody) {
  const pairs = [];
  let from = null;
  for (const line of String(sectionBody || '').split('\n')) {
    const fromMatch = line.match(/^\s*-?\s*FROM:\s*`?###\s*Requirement:\s*(.+?)`?\s*$/);
    const toMatch = line.match(/^\s*-?\s*TO:\s*`?###\s*Requirement:\s*(.+?)`?\s*$/);
    if (fromMatch) {
      from = fromMatch[1].trim();
    } else if (toMatch && from) {
      pairs.push({ from, to: toMatch[1].trim() });
      from = null;
    }
  }
  return pairs;
}

function deltaSpecEntryCount(sections) {
  return sections.ADDED.length + sections.MODIFIED.length + sections.REMOVED.length + sections.RENAMED.length;
}

function parseDeltaSpec(content) {
  const sections = { ADDED: [], MODIFIED: [], REMOVED: [], RENAMED: [] };
  const parts = String(content || '').split(/^## /m);
  for (const part of parts.slice(1)) {
    const nl = part.indexOf('\n');
    const title = (nl === -1 ? part : part.slice(0, nl)).trim();
    const body = nl === -1 ? '' : part.slice(nl + 1);
    const match = title.match(/^(ADDED|MODIFIED|REMOVED|RENAMED) Requirements$/);
    if (!match) continue;
    sections[match[1]] = match[1] === 'RENAMED' ? splitRenamePairs(body) : splitRequirementBlocks(body);
  }
  return sections;
}

function findRequirementSpan(content, name) {
  const header = `### Requirement: ${name}`;
  const idx = content.indexOf(header);
  if (idx === -1) return null;
  const rest = content.slice(idx + header.length);
  const relEnd = rest.search(/\n### Requirement: |\n## /);
  const end = relEnd === -1 ? content.length : idx + header.length + relEnd;
  return [idx, end];
}

function planSpecSync(projectDir, deltaSpecPaths, changeName) {
  const plan = [];
  const conflicts = [];
  for (const deltaPath of deltaSpecPaths) {
    const capability = basename(dirname(deltaPath));
    const mainPath = join(projectDir, 'openspec', 'specs', capability, 'spec.md');
    const delta = parseDeltaSpec(readFileSync(deltaPath, 'utf-8'));
    if (deltaSpecEntryCount(delta) === 0) continue;
    const existed = existsSync(mainPath);
    const dirExisted = existsSync(dirname(mainPath));
    const oldContent = existed ? readFileSync(mainPath, 'utf-8') : null;
    let content = existed
      ? oldContent
      : `## Purpose\n\nRequirements for ${capability}, introduced by change ${changeName}. This specification defines the supported behavior and acceptance scenarios.\n\n## Requirements\n`;

    // Renames go first: openspec validate requires MODIFIED to use the new name.
    for (const pair of delta.RENAMED) {
      const span = findRequirementSpan(content, pair.from);
      if (!span) {
        conflicts.push(`${capability}: RENAMED requirement not found in main spec: "${pair.from}"`);
        continue;
      }
      if (findRequirementSpan(content, pair.to)) {
        conflicts.push(`${capability}: RENAMED target already exists in main spec: "${pair.to}"`);
        continue;
      }
      const oldHeader = `### Requirement: ${pair.from}`;
      content = `${content.slice(0, span[0])}### Requirement: ${pair.to}${content.slice(span[0] + oldHeader.length)}`;
    }
    for (const req of delta.REMOVED) {
      const span = findRequirementSpan(content, req.name);
      if (!span) {
        conflicts.push(`${capability}: REMOVED requirement not found in main spec: "${req.name}"`);
        continue;
      }
      content = `${content.slice(0, span[0]).replace(/\n+$/, '\n\n')}${content.slice(span[1]).replace(/^\n+/, '')}`;
    }
    for (const req of delta.MODIFIED) {
      const span = findRequirementSpan(content, req.name);
      if (!span) {
        conflicts.push(`${capability}: MODIFIED requirement not found in main spec: "${req.name}"`);
        continue;
      }
      content = `${content.slice(0, span[0])}${req.block}\n\n${content.slice(span[1]).replace(/^\n+/, '')}`;
    }
    for (const req of delta.ADDED) {
      if (findRequirementSpan(content, req.name)) {
        conflicts.push(`${capability}: ADDED requirement already exists in main spec: "${req.name}"`);
        continue;
      }
      content = `${content.replace(/\s+$/, '')}\n\n${req.block}\n`;
    }
    if (!content.endsWith('\n')) content += '\n';
    plan.push({ mainPath, existed, dirExisted, oldContent, newContent: content });
  }
  return { plan, conflicts };
}

// `pipeline.src_glob` / `--src-glob` is a list of git pathspecs separated by
// commas and/or whitespace (`"bin/,scripts/,templates/"`, `"src/ lib/"`).
// Each entry is passed to git on its own: a joined string is one literal
// pathspec that matches nothing, which used to make the gate exit 0 with
// "nothing to gate" for every multi-directory repo.
function splitSrcGlob(srcGlob) {
  return String(srcGlob || '')
    .split(/[\s,]+/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function gitNameOnlyTouches(projectDir, rangeArgs, srcGlob) {
  const paths = splitSrcGlob(srcGlob);
  if (!paths.length) return null;
  const out = execFileSync('git', ['diff', '--name-only', ...rangeArgs, '--', ...paths], {
    cwd: projectDir,
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf-8',
  });
  return out.trim().length > 0;
}

// Returns true/false when the diff is known, or null when it could not be
// determined (no git repo, invalid base ref, shallow clone, etc.) — callers
// must treat null as "skip gracefully", never as "block".
function gitDiffTouchesGlob(projectDir, base, srcGlob) {
  try {
    return gitNameOnlyTouches(projectDir, [`${base}...HEAD`], srcGlob);
  } catch {
    return null;
  }
}

function gitStagedTouchesGlob(projectDir, srcGlob) {
  try {
    return gitNameOnlyTouches(projectDir, ['--cached'], srcGlob);
  } catch {
    return null;
  }
}

function installOpenspecConfigExample(projectDir, profile, vars, force) {
  const src = resolveTemplate('openspec-config.yaml.example', profile);
  if (!existsSync(src)) return;

  const openspecDir = join(projectDir, 'openspec');
  const configPath = join(openspecDir, 'config.yaml');
  const examplePath = join(openspecDir, 'config.yaml.example');

  mkdirSync(openspecDir, { recursive: true });

  if (existsSync(configPath) && !force) {
    log.warn('skip (exists): openspec/config.yaml');
    return;
  }

  if (!existsSync(configPath)) {
    copyFileSync(src, examplePath);
    applyPlaceholders(examplePath, vars);
    log.ok('openspec/config.yaml.example');
    return;
  }

  if (force) {
    copyFileSync(src, configPath);
    applyPlaceholders(configPath, vars);
    log.ok('openspec/config.yaml');
  }
}

function resolveCiProvider(ci) {
  if (VALID_CI_PROVIDERS.includes(ci)) return ci;
  log.warn(`Unknown --ci value "${ci}". Valid: ${VALID_CI_PROVIDERS.join(', ')}. Using github.`);
  return 'github';
}

function injectVerifyScripts(projectDir, { pm }) {
  const pkgPath = join(projectDir, 'package.json');
  if (!existsSync(pkgPath)) {
    log.warn('skip script injection: no package.json');
    return;
  }

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
  if (!pkg.scripts) pkg.scripts = {};

  if (pkg.scripts['verify:openspec']) {
    log.warn('skip (exists): verify:openspec script');
  } else {
    pkg.scripts['verify:openspec'] = VERIFY_OPENSPEC_SCRIPT;
    log.ok('verify:openspec script added');
  }

  const runCmd = `${pm} run verify:openspec`;
  const existingPrebuild = pkg.scripts.prebuild;

  if (existingPrebuild && existingPrebuild.includes('verify:openspec')) {
    log.warn('skip (exists): prebuild already chains verify:openspec');
  } else if (existingPrebuild) {
    pkg.scripts.prebuild = `${runCmd} && ${existingPrebuild}`;
    log.ok('prebuild script chained');
  } else {
    pkg.scripts.prebuild = runCmd;
    log.ok('prebuild script added');
  }

  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
}

function installCi(projectDir, templateDir, ci, force) {
  if (ci === 'none') {
    log.info('CI install skipped (--ci none)');
    return;
  }

  if (ci === 'github') {
    const githubWorkflow = join(templateDir, '.github', 'workflows', 'agent-verify.yml');
    const githubDest = join(projectDir, '.github', 'workflows', 'agent-verify.yml');
    if (!existsSync(githubWorkflow)) return;
    if (!force && existsSync(githubDest)) {
      log.warn('skip (exists): .github/workflows/agent-verify.yml');
      return;
    }
    mkdirSync(dirname(githubDest), { recursive: true });
    copyFileSync(githubWorkflow, githubDest);
    log.ok('.github/workflows/agent-verify.yml');
    return;
  }

  if (ci === 'gitlab') {
    const gitlabFragment = join(templateDir, '.gitlab', 'agent-verify.yml');
    const gitlabDest = join(projectDir, '.gitlab', 'agent-verify.yml');
    if (!existsSync(gitlabFragment)) return;
    if (!force && existsSync(gitlabDest)) {
      log.warn('skip (exists): .gitlab/agent-verify.yml');
      return;
    }
    mkdirSync(dirname(gitlabDest), { recursive: true });
    copyFileSync(gitlabFragment, gitlabDest);
    log.ok('.gitlab/agent-verify.yml');
  }
}

function installSpecVerify(projectDir, templateDir, force, ci) {
  const paths = specVerifyPathsFor(ci);
  for (const rel of paths) {
    const src = join(templateDir, rel);
    const dest = join(projectDir, rel);
    if (!existsSync(src)) continue;
    if (!force && existsSync(dest)) {
      log.warn(`skip (exists): ${rel}`);
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    log.ok(rel);
  }
  const scripts = paths.filter((rel) => rel.startsWith('scripts/')).map((rel) => join(projectDir, rel));
  try {
    execSync(`chmod +x ${scripts.join(' ')}`);
  } catch {}
}

function patchOrchestratorSpecVerify(projectDir) {
  const orchPath = join(projectDir, '.agents', 'orchestrator.yaml');
  if (!existsSync(orchPath)) return;

  let content = readFileSync(orchPath, 'utf-8');
  if (content.includes('spec-verify-blocking')) return;

  const anchor = /^(\s*)- openspec-validate-strict\s*$/m;
  if (!anchor.test(content)) {
    log.warn('could not add spec-verify-blocking gate: openspec-validate-strict anchor not found in orchestrator.yaml');
    return;
  }
  content = content.replace(anchor, '$1- openspec-validate-strict\n$1- spec-verify-blocking');
  writeFileSync(orchPath, content);
  log.ok('spec-verify-blocking gate added to orchestrator.yaml');
}

function patchOrchestratorVerifier(projectDir, pm) {
  const orchPath = join(projectDir, '.agents', 'orchestrator.yaml');
  if (!existsSync(orchPath)) return;

  const cmds = pmCommands(pm);
  let content = readFileSync(orchPath, 'utf-8');

  content = content.replace(/^(\s*package_manager:\s*).+$/m, `$1${pm}`);
  if (!/^package_manager:/m.test(content)) {
    content = content.replace(
      /^(project:\n(?:  .+\n)+)/m,
      `$1\npackage_manager: ${pm}\n`,
    );
  }

  content = content.replace(/^(\s*lint_command:\s*).+$/m, `$1"${cmds.lint}"`);
  content = content.replace(/^(\s*build_command:\s*).+$/m, `$1"${cmds.build}"`);
  content = content.replace(/^(\s*test_command:\s*).+$/m, `$1"${cmds.test}"`);

  writeFileSync(orchPath, content);
}

function printNextSteps(profile, projectDir, ci = 'github', specVerify = false) {
  const pm = detectPackageManager(projectDir);
  const openspecReady = hasOpenSpec(projectDir);
  const lines = [`${pc.bold('Next steps:')}`];

  if (!openspecReady) {
    lines.push(`  0. Install OpenSpec (required — kit does not install it):`);
    lines.push(`     ${pc.cyan('npm i -D @fission-ai/openspec && npx openspec init')}`);
    lines.push(`     Then copy ${pc.cyan('openspec/config.yaml.example')} → ${pc.cyan('openspec/config.yaml')} if present`);
  } else {
    lines.push(`  0. OpenSpec detected ✓ — run ${pc.cyan('npx openspec validate --all --strict')} to verify`);
  }

  lines.push(`  1. Review ${pc.cyan('AGENTS.md')} and ${pc.cyan('.agents/orchestrator.yaml')}`);
  lines.push(`  2. Sync to your IDE:`);
  lines.push(`     ${pc.cyan('./scripts/sync-local-agent-skills.sh')}`);

  if (profile === 'vue3') {
    lines.push(`  3. Install Vue/JS stack skills:`);
    lines.push(`     ${pc.cyan('npx frontend-agent-skills install --agent all --yes')}`);
    lines.push(`  4. MCP: ${pc.cyan('npx agent-orchestrator-kit mcp-setup')} (GitHub/GitLab from origin + browser)`);
    lines.push(`  5. Optional Figma: ${pc.cyan('npx agent-orchestrator-kit figma-setup')} then paste token into ${pc.cyan('.agents/figma.local.env')} (never in chat)`);
    lines.push(`  6. Optional pre-commit gate: ${pc.cyan('npx agent-orchestrator-kit hooks-setup')} or ${pc.cyan('init --hooks')}`);
    lines.push(`  7. Start your first change:`);
  } else if (profile === 'mvp') {
    lines.push(`  3. For small changes use ${pc.cyan('/opsx:quick <name>')} (propose + light review + apply in one session)`);
    lines.push(`  4. MCP: ${pc.cyan('npx agent-orchestrator-kit mcp-setup')} (GitHub/GitLab from origin + browser)`);
    lines.push(`  5. Optional Figma: ${pc.cyan('npx agent-orchestrator-kit figma-setup')} then paste token into ${pc.cyan('.agents/figma.local.env')} (never in chat)`);
    lines.push(`  6. Optional pre-commit gate: ${pc.cyan('npx agent-orchestrator-kit hooks-setup')} or ${pc.cyan('init --hooks')}`);
    lines.push(`  7. Start exploring:`);
  } else {
    lines.push(`  3. MCP: ${pc.cyan('npx agent-orchestrator-kit mcp-setup')} (GitHub/GitLab from origin + browser)`);
    lines.push(`  4. Optional Figma: ${pc.cyan('npx agent-orchestrator-kit figma-setup')} then paste token into ${pc.cyan('.agents/figma.local.env')} (never in chat)`);
    lines.push(`  5. Optional pre-commit gate: ${pc.cyan('npx agent-orchestrator-kit hooks-setup')} or ${pc.cyan('init --hooks')}`);
    lines.push(`  6. Start your first change:`);
  }

  const startCmd = profile === 'mvp' ? '/opsx:quick' : '/opsx:explore';
  lines.push(`     ${pc.cyan(startCmd)}`);

  if (pm !== 'npm') {
    lines.push(`  ${pc.dim(`Detected package manager: ${pm} (verifier commands updated in orchestrator.yaml)`)}`);
  }

  if (ci === 'gitlab') {
    lines.push(`  ${pc.dim(`GitLab verify: ${pm} run build triggers prebuild → verify:openspec automatically`)}`);
    lines.push(`  ${pc.dim('Optional dev CI: include local .gitlab/agent-verify.yml (see kit templates/.gitlab-ci.starter.yml.example)')}`);
  }

  if (specVerify) {
    lines.push(`  ${pc.bold('AI Spec Verifier:')}`);
    if (ci === 'gitlab') {
      lines.push(`    - include ${pc.cyan(".gitlab/spec-verify.yml")} from your .gitlab-ci.yml`);
      lines.push(`    - add CI/CD variables: ${pc.cyan('AMP_API_KEY')}, ${pc.cyan('GITLAB_VERIFIER_TOKEN')} (masked)`);
      lines.push(`    - BLOCKED verdict fails the MR pipeline (uncomment allow_failure for warning-only rollout)`);
    } else if (ci === 'github') {
      lines.push(`    - workflow ${pc.cyan('.github/workflows/spec-verify.yml')} runs automatically on pull_request`);
      lines.push(`    - add repo secret: ${pc.cyan('AMP_API_KEY')} (Settings → Secrets and variables → Actions)`);
      lines.push(`    - BLOCKED verdict fails the PR pipeline (remove continue-on-error for warning-only rollout)`);
    }
  }

  console.log('\n' + lines.join('\n') + '\n');
}

// Amp has no file-based custom subagents (only skills and plugin agents), but
// it natively loads skills from .agents/skills/ with the same description-driven
// delegation. Each .agents/subagents/<name>.md therefore gets a committed skill
// wrapper .agents/skills/subagent-<name>/SKILL.md so subagents work in Amp with
// zero local setup. Wrappers are regenerated on init/update/sync and stale ones
// are removed when their source subagent is deleted.
const AMP_SUBAGENT_SKILL_PREFIX = 'subagent-';
const OPSX_SKILL_PREFIX = 'opsx-';
const EXPLICIT_SKILL_POLICY = 'policy:\n  allow_implicit_invocation: false\n';

function listAmpSubagentWrappers(projectDir) {
  const skillsDir = join(projectDir, '.agents', 'skills');
  if (!existsSync(skillsDir)) return [];
  return readdirSync(skillsDir).filter((entry) => entry.startsWith(AMP_SUBAGENT_SKILL_PREFIX));
}

function parseAmpSubagentSource(content) {
  const parsed = String(content || '').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const name = parsed?.[1].match(/^name:\s*(.+)$/m)?.[1]?.trim();
  const description = parsed?.[1].match(/^description:\s*(.+)$/m)?.[1]?.trim();
  if (!parsed || !name || !description) return null;
  return { parsed, name, description };
}

function buildAmpSubagentSkillContent(file, parsed) {
  const name = parsed[1].match(/^name:\s*(.+)$/m)?.[1]?.trim();
  const description = parsed[1].match(/^description:\s*(.+)$/m)?.[1]?.trim();
  return [
    '---',
    `name: ${AMP_SUBAGENT_SKILL_PREFIX}${name}`,
    `description: ${description}`,
    '---',
    '',
    `<!-- AUTO-GENERATED from .agents/subagents/${file} — edit the source file, then run: npx agent-orchestrator-kit sync -->`,
    '',
    AMP_SPAWN_PREAMBLE,
    '',
    parsed[2].trim(),
    '',
  ].join('\n');
}

function stripYamlQuotes(value) {
  const text = String(value ?? '').trim();
  if (text.length < 2) return text;
  const open = text[0];
  const close = text[text.length - 1];
  if ((open === '"' && close === '"') || (open === "'" && close === "'")) return text.slice(1, -1);
  return text;
}

function escapeTomlBasic(value, multiline) {
  return String(value).replace(/\\|"|[\u0000-\u001F\u007F]/g, (ch) => {
    switch (ch) {
      case '\\': return '\\\\';
      case '"': return '\\"';
      case '\b': return '\\b';
      case '\t': return multiline ? '\t' : '\\t';
      case '\n': return multiline ? '\n' : '\\n';
      case '\f': return '\\f';
      case '\r': return '\\r';
      default: return `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
    }
  });
}

function tomlBasicString(value) {
  return `"${escapeTomlBasic(value, false)}"`;
}

function tomlMultilineBasicString(value) {
  return `"""\n${escapeTomlBasic(value, true)}\n"""`;
}

function isShoutOnlyLine(line) {
  let text = String(line).trim();
  if (!text) return false;
  text = text.replace(/^(?:>\s*)+/, '').trim();
  text = text.replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim();
  text = text.replace(/^[*_`]+|[*_`]+$/g, '').trim();
  return /^(?:CRITICAL|MUST NOT)[^A-Za-z0-9]*$/.test(text);
}

function codexInstructionBody(body) {
  const lines = String(body || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  return lines.filter((line) => !isShoutOnlyLine(line)).join('\n').trim();
}

function codexAgentFileName(source) {
  return `${stripYamlQuotes(source.name)}.toml`;
}

function buildCodexAgentToml(source) {
  const frontmatter = source.parsed[1];
  const effort = frontmatter.match(/^model_reasoning_effort:\s*(.+)$/m)?.[1]?.trim();
  const lines = [
    `name = ${tomlBasicString(stripYamlQuotes(source.name))}`,
    `description = ${tomlBasicString(stripYamlQuotes(source.description))}`,
    `developer_instructions = ${tomlMultilineBasicString(codexInstructionBody(source.parsed[2]))}`,
  ];
  if (effort) lines.push(`model_reasoning_effort = ${tomlBasicString(stripYamlQuotes(effort))}`);
  return `${lines.join('\n')}\n`;
}

function generateCodexAgents(projectDir) {
  const subagentsDir = join(projectDir, '.agents', 'subagents');
  const agentsDir = join(projectDir, '.codex', 'agents');
  const expected = new Set();

  if (existsSync(subagentsDir)) {
    for (const file of readdirSync(subagentsDir).filter((entry) => entry.endsWith('.md'))) {
      const parsed = parseAmpSubagentSource(readFileSync(join(subagentsDir, file), 'utf-8'));
      if (!parsed) {
        log.warn(`skip Codex agent (missing name/description frontmatter): .agents/subagents/${file}`);
        continue;
      }
      const fileName = codexAgentFileName(parsed);
      expected.add(fileName);
      mkdirSync(agentsDir, { recursive: true });
      writeFileSync(join(agentsDir, fileName), buildCodexAgentToml(parsed));
      log.ok(`.codex/agents/${fileName}`);
    }
  }

  if (!existsSync(agentsDir)) return;
  for (const file of readdirSync(agentsDir).filter((entry) => entry.endsWith('.toml'))) {
    if (expected.has(file)) continue;
    rmSync(join(agentsDir, file), { force: true });
    log.warn(`removed stale Codex agent: .codex/agents/${file}`);
  }
  if (readdirSync(agentsDir).length === 0) rmSync(agentsDir, { recursive: true, force: true });
}

function skillHealthState(projectDir, name) {
  const source = join(projectDir, '.agents', 'skills', name, 'SKILL.md');
  if (!existsSync(source)) return 'missing';
  const sourceBytes = readFileSync(source);
  for (const ide of ['.cursor', '.claude']) {
    const copy = join(projectDir, ide, 'skills', name, 'SKILL.md');
    if (!existsSync(copy)) return 'stale';
    if (Buffer.compare(sourceBytes, readFileSync(copy)) !== 0) return 'stale';
  }
  return 'ok';
}

function printSkillHealth(projectDir) {
  const inventory = readSkillsInventory(projectDir);
  const names = [...inventory.kit, ...inventory.stack];
  console.log(pc.bold('\nSkill health'));
  for (const name of names) {
    if (name.startsWith(OPSX_SKILL_PREFIX)) continue;
    const state = skillHealthState(projectDir, name);
    const isStack = inventory.stack.includes(name);
    let line = `  ${name.padEnd(28)} ${state}`;
    if (state === 'missing' && isStack && inventory.external) {
      line += `  npx ${inventory.external} install --agent all --yes`;
    }
    console.log(line);
  }

  const subagentsDir = join(projectDir, '.agents', 'subagents');
  const issues = [];
  let ok = 0;
  let total = 0;
  if (existsSync(subagentsDir)) {
    for (const file of readdirSync(subagentsDir).filter((f) => f.endsWith('.md'))) {
      const parsedWrap = parseAmpSubagentSource(readFileSync(join(subagentsDir, file), 'utf-8'));
      if (!parsedWrap) continue;
      total += 1;
      const expected = Buffer.from(buildAmpSubagentSkillContent(file, parsedWrap.parsed));
      const wrapperPath = join(
        projectDir,
        '.agents',
        'skills',
        `${AMP_SUBAGENT_SKILL_PREFIX}${parsedWrap.name}`,
        'SKILL.md',
      );
      if (!existsSync(wrapperPath) || Buffer.compare(expected, readFileSync(wrapperPath)) !== 0) {
        issues.push(`${AMP_SUBAGENT_SKILL_PREFIX}${parsedWrap.name}`);
      } else {
        ok += 1;
      }
    }
  }
  if (!total) {
    console.log('  subagent wrappers: ok (0/0)');
  } else if (!issues.length) {
    console.log(`  subagent wrappers: ok (${ok}/${total})`);
  } else {
    console.log(`  subagent wrappers: ${issues.join(', ')} stale/missing (${ok}/${total} ok)`);
  }

  const opsxIssues = [];
  let opsxOk = 0;
  let opsxTotal = 0;
  const commandsDir = join(projectDir, '.agents', 'commands');
  if (existsSync(commandsDir)) {
    for (const file of readdirSync(commandsDir)) {
      if (!file.startsWith(OPSX_SKILL_PREFIX) || !file.endsWith('.md')) continue;
      if (!statSync(join(commandsDir, file)).isFile()) continue;
      const parsedOpsx = parseOpsxCommandSource(readFileSync(join(commandsDir, file), 'utf-8'));
      if (!parsedOpsx) continue;
      opsxTotal += 1;
      const stem = file.slice(0, -3);
      const expected = Buffer.from(buildOpsxSkillContent(stem, parsedOpsx));
      const skillPath = join(projectDir, '.agents', 'skills', stem, 'SKILL.md');
      if (!existsSync(skillPath) || Buffer.compare(expected, readFileSync(skillPath)) !== 0) opsxIssues.push(stem);
      else opsxOk += 1;
    }
  }
  if (!opsxTotal) console.log('  opsx skills: ok (0/0)');
  else if (!opsxIssues.length) console.log(`  opsx skills: ok (${opsxOk}/${opsxTotal})`);
  else console.log(`  opsx skills: ${opsxIssues.join(', ')} stale/missing (${opsxOk}/${opsxTotal} ok)`);
  console.log('');
}

function generateAmpSubagentSkills(projectDir) {
  const subagentsDir = join(projectDir, '.agents', 'subagents');
  const skillsDir = join(projectDir, '.agents', 'skills');
  const expected = new Set();

  if (existsSync(subagentsDir)) {
    for (const file of readdirSync(subagentsDir).filter((f) => f.endsWith('.md'))) {
      const content = readFileSync(join(subagentsDir, file), 'utf-8');
      const parsedWrap = parseAmpSubagentSource(content);
      if (!parsedWrap) {
        log.warn(`skip Amp wrapper (missing name/description frontmatter): .agents/subagents/${file}`);
        continue;
      }

      const skillName = `${AMP_SUBAGENT_SKILL_PREFIX}${parsedWrap.name}`;
      expected.add(skillName);
      const skillDir = join(skillsDir, skillName);
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, 'SKILL.md'), buildAmpSubagentSkillContent(file, parsedWrap.parsed));
      writeExplicitSkillPolicy(skillDir);
      log.ok(`.agents/skills/${skillName}/SKILL.md (Amp wrapper)`);
    }
  }

  for (const entry of listAmpSubagentWrappers(projectDir)) {
    if (!expected.has(entry)) {
      rmSync(join(projectDir, '.agents', 'skills', entry), { recursive: true, force: true });
      log.warn(`removed stale Amp wrapper: .agents/skills/${entry}`);
    }
  }
}

function parseOpsxCommandSource(content) {
  const parsed = String(content || '').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const description = parsed?.[1].match(/^description:\s*(.+)$/m)?.[1]?.trim();
  if (!parsed || !description) return null;
  return { description, body: parsed[2] };
}

function buildOpsxSkillContent(stem, parsed) {
  return [
    '---',
    `name: ${stem}`,
    `description: ${parsed.description}`,
    '---',
    '',
    String(parsed.body || '').trim(),
    '',
  ].join('\n');
}

function listOpsxSkillDirs(projectDir) {
  const skillsDir = join(projectDir, '.agents', 'skills');
  if (!existsSync(skillsDir)) return [];
  return readdirSync(skillsDir).filter((entry) => entry.startsWith(OPSX_SKILL_PREFIX));
}

function writeExplicitSkillPolicy(skillDir) {
  mkdirSync(join(skillDir, 'agents'), { recursive: true });
  writeFileSync(join(skillDir, 'agents', 'openai.yaml'), EXPLICIT_SKILL_POLICY);
}

function generateOpsxSkills(projectDir) {
  const commandsDir = join(projectDir, '.agents', 'commands');
  const skillsDir = join(projectDir, '.agents', 'skills');
  const expected = new Set();

  if (existsSync(commandsDir)) {
    for (const file of readdirSync(commandsDir)) {
      if (!file.startsWith(OPSX_SKILL_PREFIX) || !file.endsWith('.md')) continue;
      if (!statSync(join(commandsDir, file)).isFile()) continue;
      const parsed = parseOpsxCommandSource(readFileSync(join(commandsDir, file), 'utf-8'));
      if (!parsed) {
        log.warn(`skip opsx skill (missing description frontmatter): .agents/commands/${file}`);
        continue;
      }
      const stem = file.slice(0, -3);
      expected.add(stem);
      const skillDir = join(skillsDir, stem);
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, 'SKILL.md'), buildOpsxSkillContent(stem, parsed));
      writeExplicitSkillPolicy(skillDir);
      log.ok(`.agents/skills/${stem}/SKILL.md (opsx skill)`);
    }
  }

  for (const entry of listOpsxSkillDirs(projectDir)) {
    if (!expected.has(entry)) {
      rmSync(join(skillsDir, entry), { recursive: true, force: true });
      log.warn(`removed stale opsx skill: .agents/skills/${entry}`);
    }
  }
}

// Root AGENTS.md and CLAUDE.md are project-owned and written once by `init`. Refresh only the
// managed Factory-first block and the version banner, so older installs start with Factory.
function applyRootInstructions(projectDir) {
  const changed = refreshRootInstructions(projectDir, KIT_VERSION);
  for (const file of changed) log.ok(`${file} (Factory-first block, version banner)`);
  const claudeCopy = join(projectDir, '.claude', 'CLAUDE.md');
  if (changed.includes('CLAUDE.md') && existsSync(claudeCopy)) {
    copyFileSync(join(projectDir, 'CLAUDE.md'), claudeCopy);
    log.ok('.claude/CLAUDE.md');
  }
}

function applyInstructionMirrors(projectDir) {
  const result = syncInstructionMirrors(projectDir);
  if (result.changed.length > 0) {
    log.ok('.agents/skills/agent-orchestration/SKILL.md (mirror blocks: ' + result.changed.join(', ') + ')');
  }
  if (result.skipped.length > 0 && !(result.skipped.length === 1 && result.skipped[0] === 'target')) {
    log.warn('mirror blocks skipped: ' + result.skipped.join(', ') + ' (run `update` to reinstall the skill and rules that carry the markers and sources)');
  }
}

program
  .name('agent-orchestrator')
  .description('Universal AI agent orchestration kit for Cursor, Claude Code, Amp Code, and Codex')
  .version(KIT_VERSION);

program
  .command('init')
  .description('Install orchestrator kit into the current project')
  .option('--profile <profile>', `Stack profile: ${VALID_PROFILES.join(' | ')}`, 'generic')
  .option('--lang <lang>', 'Agent response language (en | uk | ...)', 'en')
  .option('--name <name>', 'Project name (defaults to directory name)')
  .option('--force', 'Overwrite existing files', false)
  .option('--ci <provider>', 'CI provider: gitlab | github | none', 'github')
  .option('--spec-verify', 'Install AI Spec Verifier blocking gate (GitLab or GitHub)', false)
  .option('--hooks', 'Opt-in: install pre-commit gate-check hook (husky-first)', false)
  .action((opts) => {
    const projectDir = process.cwd();
    const projectName = opts.name || basename(projectDir);
    const profile = resolveProfile(opts.profile);
    const pm = detectPackageManager(projectDir);
    const ci = resolveCiProvider(opts.ci);

    log.title(`agent-orchestrator init  v${KIT_VERSION}`);
    log.info(`Project: ${projectName}`);
    log.info(`Profile: ${profile}`);
    log.info(`Language: ${opts.lang}`);
    log.info(`Package manager: ${pm}`);
    log.info(`CI provider: ${ci}`);

    const templateDir = join(KIT_ROOT, 'templates');
    const profileDir = join(KIT_ROOT, 'profiles', profile);
    const vars = { PROJECT_NAME: projectName, LANG: opts.lang, KIT_VERSION, PACKAGE_MANAGER: pm };

    log.title('Installing .agents/');
    copyDir(join(templateDir, '.agents'), join(projectDir, '.agents'), { overwrite: opts.force });
    if (existsSync(join(profileDir, '.agents'))) {
      copyDir(join(profileDir, '.agents'), join(projectDir, '.agents'), { overwrite: opts.force });
    }
    applyInstructionMirrors(projectDir);
    generateAmpSubagentSkills(projectDir);
    generateOpsxSkills(projectDir);
    generateCodexAgents(projectDir);

    log.title('Installing scripts/');
    copyDir(join(templateDir, 'scripts'), join(projectDir, 'scripts'), {
      overwrite: opts.force,
      skip: ['verify-specs.sh', 'post-mr-verdict.sh'],
    });
    try {
      execSync(`chmod +x ${join(projectDir, 'scripts', 'sync-local-agent-skills.sh')}`);
    } catch {}
    chmodX(join(projectDir, HOOK_SCRIPT_REL));

    log.title('Installing CI workflow');
    installCi(projectDir, templateDir, ci, opts.force);
    if (ci === 'gitlab') {
      injectVerifyScripts(projectDir, { pm });
    }

    const specVerify = Boolean(opts.specVerify) && (ci === 'gitlab' || ci === 'github');
    if (opts.specVerify && !specVerify) {
      log.warn('--spec-verify requires --ci gitlab or --ci github — skipping AI Spec Verifier install');
    }
    if (specVerify) {
      log.title('Installing AI Spec Verifier (opt-in)');
      installSpecVerify(projectDir, templateDir, opts.force, ci);
    }

    log.title('Installing root files');
    for (const f of ['AGENTS.md', 'CLAUDE.md']) {
      const src = resolveTemplate(f, profile);
      const dest = join(projectDir, f);
      if (!opts.force && existsSync(dest)) {
        log.warn(`skip (exists): ${f}`);
        continue;
      }
      if (existsSync(src)) {
        copyFileSync(src, dest);
        applyPlaceholders(dest, vars);
        log.ok(f);
      }
    }

    const orchSrc = resolveTemplate('orchestrator.yaml', profile);
    const orchDest = join(projectDir, '.agents', 'orchestrator.yaml');
    if (!opts.force && existsSync(orchDest)) {
      log.warn('skip (exists): .agents/orchestrator.yaml');
    } else if (existsSync(orchSrc)) {
      copyFileSync(orchSrc, orchDest);
      applyPlaceholders(orchDest, vars);
      patchOrchestratorVerifier(projectDir, pm);
      log.ok('.agents/orchestrator.yaml');
    }
    if (specVerify) {
      patchOrchestratorSpecVerify(projectDir);
    }

    log.title('OpenSpec config template');
    installOpenspecConfigExample(projectDir, profile, vars, opts.force);

    log.title('Updating .gitignore');
    mergeGitignore(projectDir, GITIGNORE_LINES);

    log.title('Configuring Memory MCP');
    refreshMemoryManagedFiles(projectDir);
    ensureMemoryMcpEntry(projectDir);

    log.title('Configuring Cursor spend hook');
    reportCursorSpendHook(projectDir, log);

    if (opts.hooks) {
      log.title('Installing pre-commit gate');
      const hookResult = runHooksSetup(projectDir);
      if (!hookResult.ok) process.exitCode = 1;
    }

    log.title('Done');
    log.ok(`agent-orchestrator-kit v${KIT_VERSION} installed`);
    printNextSteps(profile, projectDir, ci, specVerify);
  });

program
  .command('update')
  .description('Update kit files without overwriting project overlay (orchestrator.yaml, project-conventions)')
  .option('--sync', 'deliver owned IDE copies in this command and skip the shell sync hint')
  .option('--target <target>', 'cursor | claude | amp | codex | all', 'all')
  .action(async (opts) => {
    const projectDir = process.cwd();
    const templateDir = join(KIT_ROOT, 'templates');

    log.title(`agent-orchestrator update  v${KIT_VERSION}`);

    for (const rel of KIT_MANAGED_PATHS) {
      const src = join(templateDir, rel);
      const dest = join(projectDir, rel);
      if (!existsSync(src)) continue;
      if (statSync(src).isDirectory()) {
        copyDir(src, dest, { overwrite: true });
      } else {
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(src, dest);
        log.ok(rel);
      }
    }

    applyInstructionMirrors(projectDir);
    applyRootInstructions(projectDir);
    generateAmpSubagentSkills(projectDir);
    generateOpsxSkills(projectDir);
    generateCodexAgents(projectDir);

    for (const rel of CI_WORKFLOW_PATHS) {
      const src = join(templateDir, rel);
      const dest = join(projectDir, rel);
      if (!existsSync(src) || !existsSync(dest)) continue;
      copyFileSync(src, dest);
      log.ok(rel);
    }

    for (const rel of KIT_OPTIN_PATHS) {
      const src = join(templateDir, rel);
      const dest = join(projectDir, rel);
      if (!existsSync(src) || !existsSync(dest)) continue;
      copyFileSync(src, dest);
      log.ok(`${rel} (opt-in)`);
    }

    try {
      execSync(`chmod +x ${join(projectDir, 'scripts', 'sync-local-agent-skills.sh')}`);
    } catch {}

    log.title('Refreshing Figma setup templates');
    refreshFigmaManagedFiles(projectDir);
    log.title('Refreshing MCP launchers and hook script');
    refreshOptionalMcpManagedFiles(projectDir);
    log.title('Refreshing agent hook assets (opt-in)');
    const hookAssets = refreshOwnedHookAssets({ projectDir, kitRoot: KIT_ROOT, log });
    for (const conflict of hookAssets.conflicts) log.warn(conflict);
    if (!hookAssets.changed) log.info('no owned hook assets to refresh (hooks not enabled or already current)');
    log.title('Configuring Memory MCP');
    refreshMemoryManagedFiles(projectDir);
    ensureMemoryMcpEntry(projectDir);
    log.title('Configuring Cursor spend hook');
    reportCursorSpendHook(projectDir, log);
    mergeGitignore(projectDir, GITIGNORE_LINES);

    log.ok(`Updated to v${KIT_VERSION}`);
    if (opts.sync) {
      const { ownedSync } = await import('./hooks/workflow/owned-sync.js');
      const synced = await ownedSync({ projectDir, ids: scopeIds(projectDir), target: opts.target || 'all', log });
      for (const conflict of synced.conflicts) log.warn(`owned conflict: ${conflict}`);
      if (synced.conflicts.length > 0) process.exitCode = 1;
    } else {
      log.info('Run ./scripts/sync-local-agent-skills.sh to sync to local IDE');
    }
    log.info('Optional MCP: npx agent-orchestrator-kit mcp-setup');
    log.info('Optional Figma: npx agent-orchestrator-kit figma-setup');
    log.info('Optional pre-commit gate: npx agent-orchestrator-kit hooks-setup');
  });

program
  .command('sync')
  .description('Sync .agents/ to local IDE directories (Cursor, Claude Code, Amp, Codex)')
  .option('--target <target>', 'cursor | claude | amp | codex | all', 'all')
  .option('--owned', 'update only owned IDE copies and preserve local edits')
  .action(async (opts) => {
    const projectDir = process.cwd();

    if (opts.owned) {
      log.title('agent-orchestrator sync --owned');
      const { ownedSync } = await import('./hooks/workflow/owned-sync.js');
      const synced = await ownedSync({ projectDir, ids: scopeIds(projectDir), target: opts.target || 'all', log });
      for (const conflict of synced.conflicts) log.warn(`owned conflict: ${conflict}`);
      if (synced.conflicts.length > 0) process.exitCode = 1;
      else log.ok('Owned sync complete');
      return;
    }

    log.title('agent-orchestrator sync');

    const syncCursor = ['cursor', 'all'].includes(opts.target);
    const syncClaude = ['claude', 'all'].includes(opts.target);
    const syncAmpTarget = ['amp', 'all'].includes(opts.target);
    const syncCodex = ['codex', 'all'].includes(opts.target);

    applyInstructionMirrors(projectDir);
    applyRootInstructions(projectDir);
    generateAmpSubagentSkills(projectDir);
    generateOpsxSkills(projectDir);

    // Amp skill wrappers are redundant in Cursor/Claude (they get native
    // subagents from .agents/subagents/), so exclude them from skill sync.
    const skippedSkills = [...listAmpSubagentWrappers(projectDir), ...listOpsxSkillDirs(projectDir)];

    if (syncCursor) {
      log.info('Syncing .agents/ → .cursor/');
      copyDir(join(projectDir, '.agents', 'skills'), join(projectDir, '.cursor', 'skills'), { overwrite: true, delete: true, skip: skippedSkills });
      for (const name of skippedSkills) {
        rmSync(join(projectDir, '.cursor', 'skills', name), { recursive: true, force: true });
      }
      copyDir(join(projectDir, '.agents', 'rules'), join(projectDir, '.cursor', 'rules'), { overwrite: true, delete: true });
      copyDir(join(projectDir, '.agents', 'subagents'), join(projectDir, '.cursor', 'agents'), { overwrite: true, delete: true });
      syncCommands(projectDir, '.cursor', { namespaced: false });
    }

    if (syncClaude) {
      log.info('Syncing .agents/ → .claude/');
      copyDir(join(projectDir, '.agents', 'skills'), join(projectDir, '.claude', 'skills'), { overwrite: true, delete: true, skip: skippedSkills });
      for (const name of skippedSkills) {
        rmSync(join(projectDir, '.claude', 'skills', name), { recursive: true, force: true });
      }
      copyDir(join(projectDir, '.agents', 'subagents'), join(projectDir, '.claude', 'agents'), { overwrite: true, delete: true });
      syncCommands(projectDir, '.claude', { namespaced: true });

      const claudeMd = join(projectDir, 'CLAUDE.md');
      const claudeDir = join(projectDir, '.claude');
      if (existsSync(claudeMd)) {
        mkdirSync(claudeDir, { recursive: true });
        copyFileSync(claudeMd, join(claudeDir, 'CLAUDE.md'));
        log.ok('.claude/CLAUDE.md');
      }
    }

    if (syncAmpTarget) {
      log.info('Amp Code reads .agents/ natively — subagents exposed via skill wrappers');
    }

    if (syncCodex) {
      log.info('Writing .codex/agents/');
      generateCodexAgents(projectDir);
    }

    log.title('Configuring Memory MCP');
    ensureMemoryMcpEntry(projectDir);

    log.title('Configuring Cursor spend hook');
    reportCursorSpendHook(projectDir, log);

    mergeGitignore(projectDir, GITIGNORE_LINES);

    log.ok('Sync complete');
    log.warn('.cursor/, .claude/, .amp/ are local only — not committed to git');
  });

program
  .command('status')
  .description('Show status of active OpenSpec changes (tasks progress, review verdict, archive readiness, MCP and skill health)')
  .action(() => {
    const projectDir = process.cwd();
    log.title('agent-orchestrator status');

    const config = readPipelineConfig(projectDir);
    if (config) log.info(`archive_after_merge: ${config.archiveAfterMerge}`);

    const changes = listActiveChanges(projectDir);
    if (changes.length === 0) {
      log.info('No active changes');
    } else {
      for (const name of changes) {
        const changeDir = join(projectDir, 'openspec', 'changes', name);
        const progress = parseTasksProgress(changeDir);
        const verdict = parseReviewVerdict(changeDir);
        const hasBrief = parseDesignBrief(changeDir);
        const progressStr = progress ? `${progress.done}/${progress.total} tasks` : 'no tasks.md';
        const verdictStr = verdict || 'none';

        // Readiness must mirror the gates `archive` actually enforces — reporting
        // "ready" on task count alone told the conductor to archive a change the
        // CLI would then refuse. One shared definition, also used by `archive --if-ready`.
        const blockers = archiveReadinessBlockers(changeDir, config);

        console.log(`\n${pc.bold(name)}`);
        console.log(`  tasks:  ${progressStr}`);
        console.log(`  review: ${verdictStr}`);
        console.log(`  brief:  ${hasBrief ? 'yes' : 'no'}`);
        if (blockers.length === 0) log.ok('ready to archive');
        else log.info(`not ready to archive — ${blockers.join('; ')}`);
      }
      console.log('');
    }

    printMcpHealth(projectDir);
    printSpendHealth(projectDir);
    printSkillHealth(projectDir);
  });

program
  .command('gate-check [change-name]')
  .description('Deterministically check the review gate before apply/merge (exit non-zero if unmet)')
  .option('--src-glob <glob>', 'source paths used to detect code changes: git pathspecs separated by commas/spaces (default: pipeline.src_glob, else src/)')
  .option('--base <ref>', 'git ref to diff against', 'HEAD~1')
  .option('--staged', 'check staged files (git diff --cached) instead of --base...HEAD', false)
  .option('--tasks <name>', 'lint task contracts (Files/Do/Done-when) of a change')
  .option('--review <name>', 'run deterministic Tier 1 review checks on a change')
  .option('--review-md <name>', 'check review.md of a change against the /opsx:review schema (verdict, sections, apply-notes.md)')
  .option('--json', 'with --review or --review-md: print a {pass, errors[]} JSON report to stdout', false)
  .action((changeName, opts) => {
    const projectDir = process.cwd();

    if (opts.tasks) {
      log.title(`gate-check --tasks  ${opts.tasks}`);
      const mode = taskContractMode(projectDir);
      if (mode === 'off') {
        log.info('task contract lint disabled (pipeline.task_contract: off)');
        return;
      }
      const report = runTasksLint(projectDir, opts.tasks);
      if (report.errors.length) {
        console.error(`task contract gate failed — ${report.errors.length} error(s) (pipeline.task_contract: strict)`);
        process.exitCode = 1;
      } else if (report.warnings.length) {
        log.warn(`task contract: ${report.warnings.length} issue(s) — warn mode, not blocking`);
      } else {
        log.ok('all tasks follow the contract (Files/Do/Done-when)');
      }
      return;
    }

    if (opts.review) {
      const result = runTier1Review(projectDir, opts.review);
      if (opts.json) {
        console.log(JSON.stringify({ pass: result.pass, errors: result.errors }, null, 2));
      } else {
        log.title(`gate-check --review  ${opts.review}`);
        for (const e of result.errors) log.err(e);
        for (const w of result.warnings || []) log.warn(w);
        if (result.pass) log.ok('Tier 1 review passed — proceed to spec-reviewer (Tier 2)');
        else log.err(`Tier 1 review failed — ${result.errors.length} error(s)`);
      }
      if (!result.pass) process.exitCode = 1;
      return;
    }

    if (opts.reviewMd) {
      const result = runReviewMd(projectDir, opts.reviewMd);
      if (opts.json) {
        console.log(JSON.stringify({ pass: result.pass, errors: result.errors }, null, 2));
      } else {
        log.title(`gate-check --review-md  ${opts.reviewMd}`);
        for (const e of result.errors) log.err(e);
        if (result.pass) log.ok('review.md conforms to the schema');
        else log.err(`review.md schema check failed — ${result.errors.length} error(s)`);
      }
      if (!result.pass) process.exitCode = 1;
      return;
    }

    log.title('agent-orchestrator gate-check');

    const config = readPipelineConfig(projectDir);
    if (!config) {
      log.info('.agents/orchestrator.yaml not found — nothing to gate');
      return;
    }

    if (!config.requireSpecReview && !config.requireDesignBrief) {
      log.ok('review not required (pipeline.require_spec_review: false)');
      return;
    }

    // A repo whose code does not live in src/ used to fall through to
    // "nothing to gate" on every run, silently disabling the review gate.
    // A comma/space-separated list is normalised here and split into separate
    // git pathspecs by gitDiffTouchesGlob / gitStagedTouchesGlob.
    const srcGlobEntries = splitSrcGlob(opts.srcGlob || config.srcGlob);
    const srcGlob = srcGlobEntries.join(',') || 'src/';
    if (srcGlobEntries.some((p) => /[{}]/.test(p))) {
      // Brace expansion is a shell feature, not a git pathspec: `{src,lib}/`
      // is split on the comma into two literal entries that match nothing.
      log.warn(`src_glob entries with braces are not expanded (${srcGlob}) — list the paths separated by commas or spaces instead`);
    }

    const touchesSrc = opts.staged
      ? gitStagedTouchesGlob(projectDir, srcGlob)
      : gitDiffTouchesGlob(projectDir, opts.base, srcGlob);
    if (touchesSrc === false) {
      log.ok(`no ${opts.staged ? 'staged ' : ''}changes under ${srcGlob} — nothing to gate`);
      return;
    }
    if (touchesSrc === null) {
      // Cannot prove nothing changed (shallow clone, missing base ref, no
      // commits yet) — verify the gate instead of passing a blocking check.
      log.warn(`could not compute git ${opts.staged ? 'staged ' : ''}diff — verifying the review gate anyway`);
    }

    const changes = listActiveChanges(projectDir);
    if (config.maxActiveChanges && changes.length > config.maxActiveChanges) {
      log.warn(`${changes.length} active changes exceed pipeline.max_active_changes (${config.maxActiveChanges})`);
    }

    let target = changeName;
    if (!target) {
      const reviewTargets = changes.filter((name) => isReviewGateChange(projectDir, name));
      if (reviewTargets.length === 0) {
        if (changes.length === 0) {
          log.warn(`${srcGlob} changed but no active OpenSpec change found — cannot verify review gate`);
        } else {
          log.info(`active changes have no proposal.md or tasks.md — review gate skipped (${changes.join(', ')})`);
        }
        return;
      }
      target = reviewTargets
        .map((name) => ({ name, mtime: statSync(join(projectDir, 'openspec', 'changes', name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)[0].name;
      log.info(`auto-selected change: ${target} (override: gate-check <name>)`);
    }

    const changeDir = join(projectDir, 'openspec', 'changes', target);
    if (!existsSync(changeDir)) {
      log.err(`change not found: ${target}`);
      process.exitCode = 1;
      return;
    }

    if (config.requireSpecReview) {
      const verdict = parseReviewVerdict(changeDir);
      if (!(verdict && /^APPROVE/i.test(verdict))) {
        log.err(`review gate failed — change "${target}" has ${verdict ? `verdict "${verdict}"` : 'no review.md'}`);
        log.err(`Run /opsx:review ${target} and get an explicit APPROVE before apply/merge.`);
        process.exitCode = 1;
        return;
      }
      log.ok(`review gate passed — ${target}: APPROVE`);
    } else {
      log.ok('review not required (pipeline.require_spec_review: false)');
    }

    if (config.requireDesignBrief) {
      if (parseDesignBrief(changeDir) || hasDesignOptOut(changeDir)) {
        log.ok(`design brief gate passed — ${target}`);
      } else {
        log.err(`design brief gate failed — change "${target}" has no design-brief.md`);
        log.err(`Run /opsx:design ${target} (or add "Design: none" to proposal.md for non-UI changes).`);
        process.exitCode = 1;
      }
    }
  });

program
  .command('archive <name>')
  .description('Archive a completed change: check gates, optionally sync delta specs, move to a dated archive, validate, write final handoff')
  .option('--sync', 'merge delta specs into openspec/specs/ before archiving')
  .option('--no-sync', 'skip delta-spec merge (requires --force when delta specs exist)')
  .option('--force', 'confirm archiving without merge when delta specs exist', false)
  .option('--if-ready', 'CI mode: print `skip: <reason>` and exit 0 (nothing changed) when archive_after_merge is false, the change already looks archived, or it is not ready; real failures still exit 1', false)
  .option('--model <name>', 'LLM product id recorded on the Archiver session')
  .option('--platform <platform>', 'Session platform: cursor | claude | amp | codex')
  .option('--input-tokens <n>', 'Input tokens spent in the Archiver session')
  .option('--output-tokens <n>', 'Output tokens spent in the Archiver session')
  .option('--total-tokens <n>', 'Total tokens spent in the Archiver session (default: input + output)')
  .option('--cost-usd <usd>', 'Cost of the Archiver session in USD')
  .option('--collect', 'Collect all spend adapters (default: locked Cursor/Amp/Claude client only)', false)
  .action(metricsWriter((name, opts) => {
    const projectDir = process.cwd();
    const fail = (msg) => {
      console.error(msg);
      process.exitCode = 1;
    };
    log.title(`agent-orchestrator archive  ${name}`);

    if (!isSafeChangeName(name)) return fail(`invalid change name: ${name}`);

    const platformResult = resolvePlatform(opts, process.env);
    if (platformResult.error) {
      log.err(platformResult.error);
      process.exitCode = 1;
      return;
    }
    if (platformResult.warn) console.error(platformResult.warn);
    const resolvedModel = resolveModel(opts, process.env);

    let status;
    try {
      const out = execSync(`npx openspec status --change ${name} --json`, {
        cwd: projectDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf-8',
      });
      status = JSON.parse(out);
    } catch (e) {
      const detail = openspecFailureLine(`${e.stderr || ''}${e.stdout || ''}${e.message || ''}`);
      return fail(`could not resolve change "${name}" via openspec status: ${detail}`);
    }

    const changeRoot = status.changeRoot || join(projectDir, 'openspec', 'changes', name);
    const changesDir = (status.planningHome && status.planningHome.changesDir) || join(projectDir, 'openspec', 'changes');
    if (!existsSync(changeRoot)) return fail(`change not found: ${changeRoot}`);

    const config = readPipelineConfig(projectDir);
    // --if-ready (CI): "nothing to archive" is a skip, not a failure. Everything
    // below runs before any write, so a skip leaves the tree untouched.
    const skip = (reason) => console.log(`skip: ${reason}`);
    if (opts.ifReady && config && config.archiveAfterMerge === false) return skip('archive_after_merge is false');

    // Gate 0: positive evidence that this ACTIVE folder is already archived.
    const archivedMarker = findArchivedMarker(changeRoot);
    if (archivedMarker) {
      if (opts.ifReady) return skip(`already archived — ${archivedMarker}`);
      return fail(
        `already-archived gate failed — change "${name}" is marked as archived (${archivedMarker}). If this folder is a re-opened copy, clear "archivedAt" in metrics.json or set a real "## Next command" in handoff.md, then re-run archive.`,
      );
    }

    if (opts.ifReady) {
      const blockers = archiveReadinessBlockers(changeRoot, config);
      if (blockers.length) return skip(`not ready — ${blockers.join('; ')}`);
    }

    // Gate 1: review verdict (only when required by pipeline config)
    const requireReview = config ? config.requireSpecReview : true;
    if (requireReview) {
      const verdict = parseReviewVerdict(changeRoot);
      if (!(verdict && /^APPROVE/i.test(verdict))) {
        return fail(`review gate failed — change "${name}" has ${verdict ? `verdict "${verdict}"` : 'no review.md'} (require_spec_review: true)`);
      }
    }

    // Gate 2: all tasks checked (skipped when the schema has no tasks artifact)
    const tasksPaths = (status.artifactPaths && status.artifactPaths.tasks && status.artifactPaths.tasks.existingOutputPaths) || [];
    for (const tasksPath of tasksPaths) {
      if (/^\s*- \[ \]/m.test(readFileSync(tasksPath, 'utf-8'))) {
        return fail(`tasks gate failed — ${tasksPath.replace(`${projectDir}/`, '')} still has unchecked "- [ ]" items`);
      }
    }

    // Gate 3: target archive must not exist
    const dateStamp = new Date().toISOString().slice(0, 10);
    const targetDir = join(changesDir, 'archive', `${dateStamp}-${name}`);
    const targetRel = targetDir.replace(`${projectDir}/`, '');
    if (existsSync(targetDir)) return fail(`archive gate failed — target already exists: ${targetRel}`);

    // Sync decision for delta specs
    const deltaSpecs = listDeltaSpecFiles(changeRoot);
    let plan = [];
    let syncStatus = 'no delta specs';
    if (deltaSpecs.length) {
      if (opts.sync === undefined) {
        return fail(`change "${name}" has ${deltaSpecs.length} delta spec(s) — pass --sync to merge them into openspec/specs/, or --no-sync --force to archive without merging`);
      }
      if (opts.sync === false && !opts.force) {
        return fail('refusing --no-sync without --force — delta specs would be archived without merging into openspec/specs/');
      }
      if (opts.sync) {
        const result = planSpecSync(projectDir, deltaSpecs, name);
        if (result.conflicts.length) {
          for (const conflict of result.conflicts) console.error(`sync conflict: ${conflict}`);
          return fail('delta-spec merge refused — resolve conflicts manually with the openspec-sync-specs skill, then re-run archive');
        }
        plan = result.plan;
        // Snapshots of affected main specs are held in plan[].oldContent for rollback.
        for (const entry of plan) {
          mkdirSync(dirname(entry.mainPath), { recursive: true });
          writeFileSync(entry.mainPath, entry.newContent);
        }
        syncStatus = `synced ${plan.length} main spec file(s)`;
      } else {
        syncStatus = 'skipped (--no-sync --force)';
      }
    }

    const archiveClient = resolveRestoreClient({
      env: process.env,
      cwd: projectDir,
      homedir: process.env.HOME,
      platform: opts.platform,
    });
    metricsPrepareArchiveStart(changeRoot, name, archiveClient, { collect: opts.collect === true });
    mkdirSync(dirname(targetDir), { recursive: true });
    renameSync(changeRoot, targetDir);

    // Strict validation with full rollback on failure
    try {
      execSync('npx openspec validate --all --strict', {
        cwd: projectDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf-8',
      });
    } catch (e) {
      renameSync(targetDir, changeRoot);
      for (const entry of plan) {
        if (entry.existed) writeFileSync(entry.mainPath, entry.oldContent);
        else if (entry.dirExisted) rmSync(entry.mainPath, { force: true });
        else rmSync(dirname(entry.mainPath), { recursive: true, force: true });
      }
      const detail = `${e.stdout || ''}${e.stderr || ''}`.trim() || 'non-zero exit';
      console.error(detail);
      return fail('openspec validate --all --strict failed — rolled back: change restored, main specs reverted to pre-sync state');
    }

    // Final handoff: pipeline is complete, no next-session prompt.
    // Change dir has already been moved — read prior Runtime from the archive target.
    const archivedHandoffPath = join(targetDir, 'handoff.md');
    let priorFields = {};
    if (existsSync(archivedHandoffPath)) {
      priorFields = fieldsFromSections(name, parseHandoffMarkdown(readFileSync(archivedHandoffPath, 'utf-8')));
    }
    const client = resolveRestoreClient({
      env: process.env,
      cwd: projectDir,
      homedir: process.env.HOME,
      platform: opts.platform,
    });
    const archivePlatform = resolvePlatform(opts, process.env, {
      platform: client.platform,
      threadId: client.threadId,
    });
    const archiveModel = resolveModel(opts, process.env);
    if (archivePlatform.warn) console.error(archivePlatform.warn);
    const clientLabel = archivePlatform.value || client.platform
      ? `${archivePlatform.value || client.platform}${client.threadId ? ` ${client.threadId}` : ''}${client.source ? ` (${client.source})` : ''}`
      : 'unknown — pass --platform or run archive from Cursor/Amp/Claude';
    console.error(`metrics: archive client ${clientLabel}`);
    const runtimeResult = resolveRuntime({}, process.env, priorFields);
    const progress = parseTasksProgress(targetDir);
    const fields = {
      changeName: name,
      closedRole: 'Archiver',
      change: `- name: ${name}\n- status: archived`,
      done: `Change archived to ${targetRel}. Delta spec sync: ${syncStatus}. openspec validate --all --strict passed.`,
      decisions: 'none',
      blocked: 'none',
      nextCommand: 'none',
      nextRole: 'none',
      attach: `- \`${targetRel}/\``,
      spawn: 'none',
      constraints: 'Pipeline complete — no next session.',
      runtime: runtimeResult.value || 'local',
      agentId: resolveAgentId({}, process.env, priorFields),
      status: 'archived',
      tasks: progress ? `${progress.done}/${progress.total}` : '',
      review: parseReviewVerdict(targetDir) || '',
      summary: `archived to ${targetRel}`,
    };
    writeFileSync(join(targetDir, 'handoff.md'), `${buildHandoffMarkdown(fields).trim()}\n`);
    const memoryPath = persistMemoryFromHandoff(projectDir, fields);
    const metricsPath = metricsFinalizeArchive(targetDir, name, {
      model: archiveModel,
      platform: archivePlatform.value || client.platform || null,
      ampThreadId: client.threadId || ampThreadIdFromEnv(process.env) || null,
      runtime: fields.runtime,
      agentId: fields.agentId,
      tasks: fields.tasks,
      collect: opts.collect === true,
      inputTokens: opts.inputTokens,
      outputTokens: opts.outputTokens,
      totalTokens: opts.totalTokens,
      costUsd: opts.costUsd,
    });

    console.log(`change:   ${name}`);
    console.log(`schema:   ${status.schemaName || 'unknown'}`);
    console.log(`archive:  ${targetRel}`);
    console.log(`sync:     ${syncStatus}`);
    console.log(`handoff:  ${join(targetRel, 'handoff.md')} (next_command: none)`);
    console.log(`memory:   ${memoryPath.replace(`${projectDir}/`, '')}`);
    console.log(`metrics:  ${metricsPath.replace(`${projectDir}/`, '')} (archived_at set)`);
    try {
      const archivedMetrics = loadMetricsFile(metricsPath, name, nowUtcIso());
      for (const line of renderMetricsSummary(archivedMetrics)) console.log(line);
    } catch {}
    log.ok(`archived ${name}`);
  }));

program
  .command('hooks-setup')
  .description('Opt-in pre-commit gate: husky-first, otherwise core.hooksPath=.githooks (never writes .git/hooks)')
  .action(() => {
    const projectDir = process.cwd();
    log.title('agent-orchestrator hooks-setup');
    const result = runHooksSetup(projectDir);
    if (!result.ok) process.exitCode = 1;
  });

const hooksCommand = program
  .command('hooks')
  .description('Opt-in local agent hook runtime (context delivery, local diagnostics) — distinct from the Git pre-commit hooks-setup gate');

hooksCommand
  .command('enable')
  .description('Install kit-owned agent hook entries for one client (preserve foreign/spend/Git hooks)')
  .requiredOption('--client <client>', `client: ${HOOK_CLIENTS.join(' | ')}`)
  .action((opts) => {
    const projectDir = process.cwd();
    const client = String(opts.client || '').toLowerCase();
    log.title(`agent-orchestrator hooks enable  (${client})`);
    if (!HOOK_CLIENTS.includes(client)) {
      log.err(`invalid --client "${client}" (use ${HOOK_CLIENTS.join(' | ')})`);
      process.exitCode = 1;
      return;
    }
    const result = enableHooksClient({ projectDir, kitRoot: KIT_ROOT, client, log });
    for (const note of result.adopted) log.ok(`adopted owned entry ${note}`);
    for (const conflict of result.conflicts) log.warn(conflict);
    if (!result.ok) {
      log.err('hooks enable stopped — resolve the conflicts above, bytes left unchanged');
      process.exitCode = 1;
      return;
    }
    log.info('mode stays observe by default; enforcement requires explicit config opt-in');
    log.info('hook state is local (never committed); only .agents/hooks/ownership.json is git-tracked');
  });

hooksCommand
  .command('disable')
  .description('Remove kit-owned agent hook entries for one client (never touches foreign or modified files)')
  .requiredOption('--client <client>', `client: ${HOOK_CLIENTS.join(' | ')}`)
  .action((opts) => {
    const projectDir = process.cwd();
    const client = String(opts.client || '').toLowerCase();
    log.title(`agent-orchestrator hooks disable  (${client})`);
    if (!HOOK_CLIENTS.includes(client)) {
      log.err(`invalid --client "${client}" (use ${HOOK_CLIENTS.join(' | ')})`);
      process.exitCode = 1;
      return;
    }
    const result = disableHooksClient({ projectDir, kitRoot: KIT_ROOT, client, log });
    for (const conflict of result.conflicts) log.warn(conflict);
    if (!result.ok) {
      log.err('hooks disable stopped — owned entries left in place');
      process.exitCode = 1;
      return;
    }
  });

hooksCommand
  .command('status')
  .description('Report agent hook runtime state per client (labels it distinctly from the Git pre-commit gate)')
  .option('--json', 'machine-readable JSON status')
  .action(async (opts) => {
    const projectDir = process.cwd();
    const status = hooksStatus({ projectDir, kitRoot: KIT_ROOT });
    try {
      // Advisory: injected start context is authoritative when several sessions share a worktree.
      status.sessions = await seenSessions({ projectDir, ids: scopeIds(projectDir) });
    } catch {
      status.sessions = [];
    }
    if (opts.json) {
      console.log(JSON.stringify(status, null, 2));
      return;
    }
    log.title('agent-orchestrator hooks status  (agent hook runtime)');
    console.log(`  git pre-commit gate (hooks-setup): unchanged, managed separately`);
    for (const client of HOOK_CLIENTS) {
      const entry = status.clients[client];
      const state = entry.enabled
        ? `enabled${entry.adopted ? ' (adopted committed entries)' : ''}`
        : 'disabled';
      const version = entry.version ? `  version: ${entry.version}` : '';
      console.log(`  ${client.padEnd(7)} ${state}${version}`);
      for (const conflict of entry.conflicts) console.log(`          ! ${conflict}`);
    }
    console.log(`  state root: ${status.runtime.stateRoot}${status.runtime.fallbackStateRoot ? ' (non-Git fallback)' : ''}`);
  });

hooksCommand
  .command('bind')
  .description('Bind an explicit change/role/task to a native session id (or link a child with --token)')
  .option('--change <name>', 'active OpenSpec change name')
  .option('--role <role>', 'implementer | test-writer | code-writer | design-implementer | conductor')
  .option('--task <id>', 'task id from tasks.md, e.g. 3.4')
  .option('--session <id>', 'native session id echoed in injected start context or hooks status --json')
  .option('--agent <id>', 'native subagent id, when the client reports one')
  .option('--token <token>', 'single-use binding token printed by the parent bind')
  .option('--json', 'machine-readable output')
  .action(async (opts) => {
    const projectDir = process.cwd();
    const ids = scopeIds(projectDir);
    try {
      if (opts.token) {
        const linked = await linkChild({ projectDir, ids, token: opts.token, session: opts.session, agent: opts.agent ?? null, role: opts.role ?? null });
        if (opts.json) console.log(JSON.stringify(linked));
        else if (linked.ok) log.ok(`child linked to ${linked.binding.changeId} task ${linked.binding.task}`);
        else log.warn(`token not linked (${linked.reason}); child identity stays null — manually Read the resolved skill paths`);
        if (!linked.ok) process.exitCode = 1;
        return;
      }
      const result = await bindSession({ projectDir, ids, change: opts.change, role: opts.role, task: opts.task, session: opts.session, agent: opts.agent ?? null });
      if (opts.json) { console.log(JSON.stringify(result)); return; }
      log.ok(`bound ${result.binding.changeId} task ${result.binding.task} (${result.binding.role}) to session ${result.binding.sessionId}`);
      console.log(`  binding token (single use, expires ${result.expiresAt}): ${result.token}`);
      console.log('  pass the token in each child spawn prompt; children never inherit a binding without it');
    } catch (error) {
      log.err(String(error.message || error));
      process.exitCode = 1;
    }
  });

hooksCommand
  .command('snapshot')
  .description('Capture a technical snapshot (HEAD, changed paths, bound task, artifact digests) into local hook storage')
  .requiredOption('--session <id>', 'native session id of the bound session')
  .option('--agent <id>', 'native subagent id')
  .action(async (opts) => {
    const projectDir = process.cwd();
    const ids = scopeIds(projectDir);
    const binding = await resolveBinding({ projectDir, ids, sessionId: opts.session, agentId: opts.agent ?? null });
    if (!binding) {
      log.warn('no explicit binding for this session; nothing captured (run hooks bind first)');
      process.exitCode = 1;
      return;
    }
    const event = { eventId: `cli-snapshot-${Date.now()}`, kind: 'snapshot', scope: { changeId: binding.changeId, sessionId: opts.session, agentId: opts.agent ?? null }, data: {} };
    const level = opts.agent ? 'agent' : 'session';
    const store = createHookStore({ projectDir, scope: { level, ...ids, changeId: binding.changeId, sessionId: opts.session, agentId: opts.agent ?? null, eventId: event.eventId }, pruneIntervalMs: 10 ** 9 });
    const snapshot = await captureSnapshot({ projectDir, event, store, binding, trigger: 'explicit' });
    log.ok(`snapshot captured at ${snapshot.capturedAt} (technical observation only; semantic files untouched)`);
  });

hooksCommand
  .command('worker', { hidden: true })
  .option('--job <id>', 'queue envelope to drain')
  .option('--reservation <token>', 'startup reservation token')
  .option('--recover', 'recover an expired reservation or lease and start queued work')
  .action(async (opts) => {
    const projectDir = process.cwd();
    const ids = scopeIds(projectDir);
    if (opts.recover) {
      await recoverWorker({ projectDir, ids });
      return;
    }
    await runWorker({
      projectDir,
      ids,
      jobId: opts.job ?? null,
      reservationToken: opts.reservation ?? null,
    });
  });

hooksCommand
  .command('verify')
  .description('Run the configured verifier for the bound change and record local evidence')
  .requiredOption('--change <name>', 'bound OpenSpec change')
  .requiredOption('--session <id>', 'native session id')
  .option('--agent <id>', 'native subagent id')
  .option('--narrow-command <command>', 'narrow verifier command; requires --reason')
  .option('--reason <text>', 'why the verifier command is narrowed')
  .option('--json', 'print a safe receipt for a fresh successful verification')
  .action(async (opts) => {
    if (opts.narrowCommand && !opts.reason) {
      log.err('--reason is required with --narrow-command');
      process.exitCode = 1;
      return;
    }
    const projectDir = process.cwd();
    const { takeProofPipe } = await import('./hooks/workflow/learning-proof.js');
    const proof = takeProofPipe(projectDir, opts.session);
    const result = await runVerification({
      projectDir,
      ids: scopeIds(projectDir),
      changeId: opts.change,
      sessionId: opts.session,
      proof,
      agentId: opts.agent ?? null,
      narrowCommand: opts.narrowCommand ?? null,
      reason: opts.reason ?? null,
    });
    // Say which files moved while the verifier ran: the private Factory failure log is the one place that names them.
    // Only a project that already keeps a Factory store gets the file, so a plain project gains no untracked input.
    if (result.drift?.length && existsSync(join(projectDir, '.agents/factory'))) {
      const { logFailure } = await import('../scripts/factory-failure-log.mjs');
      logFailure(projectDir, opts.change, { phase: 'verify', reason: 'CONCURRENT_CHANGE', paths: result.drift });
    }
    if (!result.ok) {
      log.err(result.reason || 'verification failed');
      process.exitCode = 1;
      return;
    }
    if (opts.json) {
      const { record, key, reused } = result;
      const success = record?.reusable === true && ['full', 'narrowed'].includes(record.status)
        && key === record.key && record.evidenceId;
      console.log(JSON.stringify(success
        ? { change: opts.change, key, evidenceId: record.evidenceId, scope: record.status, reused }
        : null));
      return;
    }
    log.ok(`verification ${result.record?.status ?? 'done'}`);
    if (result.record?.reason) log.info(result.record.reason);
  });

// Keep the report path independent of intake and private state creation.
async function printEvidence(opts) {
  const projectDir = process.cwd();
  try {
    let input;
    if (opts.input) {
      let text;
      try {
        text = readFileSync(resolve(projectDir, opts.input), 'utf8');
      } catch {
        throw new ReportInputError('cannot read --input file');
      }
      try {
        input = JSON.parse(text);
      } catch {
        throw new ReportInputError('--input is not valid JSON');
      }
    }
    const report = await buildReport({ projectDir, ids: scopeIds(projectDir), changeId: opts.change, input });
    process.stdout.write(opts.json ? renderJson(report) : renderMarkdown(report, {
      summarizeChecks: opts.summarizeChecks,
      messages: opts.summarizeChecks ? cliMessages[storedLanguage(projectDir, opts.change)] : undefined,
    }));
  } catch (error) {
    const m = opts.summarizeChecks && !opts.json && cliMessages[storedLanguage(projectDir, opts.change)];
    const message = error instanceof ReportInputError ? error.message : 'report failed';
    if (opts.summarizeChecks && opts.json && error instanceof ReportInputError && error.code === 'NO_ACTIVE_CHANGE') {
      process.stdout.write(JSON.stringify({ error: error.code }) + '\n');
    }
    process.stderr.write(m && m !== cliMessages.en
      ? `Factory report: ${opts.input && error instanceof ReportInputError ? m.input : m.report}\n`
      : `hooks report: ${message}\n`);
    process.exitCode = 1;
  }
}

function evidenceOptions(command) {
  return command
    .option('--input <file>', 'reviewer-authored v1 JSON with links and findings (keep it outside the worktree)')
    .option('--json', 'version 1 JSON instead of Markdown');
}

evidenceOptions(hooksCommand
  .command('report')
  .description('Read-only PR evidence report for an active change (Markdown, or version 1 JSON with --json); never runs checks or writes state')
  .requiredOption('--change <name>', 'active OpenSpec change'))
  .action(printEvidence);

function prepareFactoryStore(cwd) {
  const store = '.agents/factory/';
  const issue = factoryStoreIssue(cwd);
  if (issue === 'STATE_LINKED') throw Error('Factory state and ignore paths must not be symbolic links');
  if (issue === 'STATE_TRACKED') throw Error('Factory state must not be tracked by Git');
  if (issue === 'NO_GIT') throw Error('Factory needs a Git repository');
  mergeGitignore(cwd, [store], { silent: true });
  try {
    execFileSync('git', ['check-ignore', '--quiet', '--', store], { cwd, encoding: 'utf8', stdio: 'pipe' });
  } catch {
    throw Error('Git must ignore .agents/factory/ before Factory can save private state');
  }
}

// Commander shares one output configuration, so the usage line is limited to Factory commands other than report.
program.configureOutput({
  outputError: (text, write) => write(process.argv[2] === 'factory' && process.argv[3] !== 'report' ? text + usageLine() + '\n' : text),
});
const factoryCommand = program.command('factory').description('Run the local Factory workflow in this project');
factoryCommand.command('prompt [description]').allowExcessArguments(false)
  .description('Choose automatic or guided Factory setup, preview USD costs and confirm before launch')
  .option('--json', 'read one chat request from stdin and print the next question, preview or result as JSON')
  .option('--progress', 'stream automatic Standard and Strict transitions to stderr with --json')
  .option('--review-baseline <directory>', 'match pre-existing setup and unrelated OpenSpec files before resuming a paused automatic code review')
  .option('--adaptive', 'continue an exhausted automatic review with explicit feedback and the same USD ceiling on stdin')
  .option('--continue <name>', 'continue a confirmed Standard or Strict task after specification review')
  .option('--resume-synthesis', 'preview or confirm synthesis from saved analyses with --continue NAME --json')
  .option('--raise-ceiling <usd>', 'raise the USD ceiling of a paused task (an amount or unlimited) with --continue NAME')
  .option('--unmeasured-cost <usd>', 'record your USD estimate of the call that reported no cost and continue a paused task with --continue NAME')
  .action(async (description, opts) => {
    const { promptCommand } = await import('../scripts/factory-prompt.mjs');
    try {
      await promptCommand(description, opts, { cwd: process.cwd(), prepareStore: prepareFactoryStore });
    } catch (error) {
      console.error(error instanceof SyntaxError ? 'Invalid Factory JSON' : error.message);
      process.exitCode = 1;
    }
  });
factoryCommand.command('providers [order]').allowExcessArguments(false)
  .description('Check CLI logins or set the allowed providers for new prompts, in priority order (e.g. codex,claude)')
  .option('--reset', 'restore automatic provider selection')
  .option('--json', 'print provider status as JSON')
  .action(async (order, opts) => {
    const { providerOrder, providerAvailability } = await import('../scripts/factory-auth.mjs');
    try {
      if (opts.reset && order !== undefined) throw Error('Use an order or --reset');
      if (opts.reset || order !== undefined) providerOrder(opts.reset ? null : order.split(',').map(v => v.trim()));
      const { order: priority, checks } = providerAvailability(process.cwd(), 'en');
      if (opts.json) console.log(JSON.stringify({ order: priority, checks }));
      else {
        console.log('Priority · ' + (priority?.join(' → ') ?? 'auto'));
        for (const [name, status] of Object.entries(checks)) console.log(name + ' · ' + status);
        console.log('Login status does not verify model access or quota.');
      }
    } catch (error) {
      console.error(error instanceof SyntaxError ? 'Invalid Factory providers file' : error.message);
      process.exitCode = 1;
    }
  });
factoryCommand.command('ceiling [usd]').allowExcessArguments(false)
  .description('Show or set the user default USD ceiling per new task (default $10; unlimited sets no ceiling)')
  .action(async usd => {
    const { ceiling, dollars } = await import('../scripts/factory-usd.mjs');
    try {
      console.log(dollars(ceiling(usd)));
    } catch (error) {
      console.error(error instanceof SyntaxError ? 'Invalid Factory JSON' : error.message);
      process.exitCode = 1;
    }
  });
// Every refusal ends with the line that states running or stopped, the phase and the required action.
function refuse(name, message) {
  const m = cliMessages[storedLanguage(process.cwd(), name)];
  const key = ['json', 'strict', 'locked', 'budgetLocked', 'identity', 'invalid', 'low', 'quick', 'reviewed', 'analysis'].find(key => cliMessages.en[key] === message);
  console.error(m && m !== cliMessages.en ? m[key] ?? m.failure : message);
  console.error(operatorFor(process.cwd(), name, { prefix: FACTORY_PREFIX }).line);
  process.exitCode = 1;
}

async function runWorkflow(...args) {
  try {
    const { workflow } = await import('../scripts/factory-workflow.mjs');
    const result = workflow(args, {
      cwd: process.cwd(), prepareStore: prepareFactoryStore, commandPrefix: FACTORY_PREFIX,
    });
    console.log(JSON.stringify(result));
    if (result.learningSuggestion || result.learningWarning) (await import('./factory-learning.js')).printLearning(result);
    console.error(result.operator.line);
    if (result.failed) process.exitCode = 1;
  } catch (error) {
    // JSON.parse diagnostics can include private ticket or checkpoint text.
    refuse(args[1], error instanceof SyntaxError ? 'Invalid Factory JSON' : error.message);
  }
}

factoryCommand.command('intake <name> <file>').allowExcessArguments(false)
  .description('Route a JSON ticket to Quick, Standard or Strict')
  .action((name, file) => runWorkflow('intake', name, file));
factoryCommand.command('triage <name> <file>').allowExcessArguments(false)
  .description('Show the recommended Quick, Standard or Strict mode with reasons without saving state')
  .action((name, file) => runWorkflow('triage', name, file));
factoryCommand.command('start <name>').allowExcessArguments(false)
  .description('Check the approved plan before implementation')
  .action(name => runWorkflow('start', name));
factoryCommand.command('verify <name>').allowExcessArguments(false)
  .description('Run configured checks before completing the last task')
  .option('--reviewed', 'confirm independent code review for Strict')
  .action((name, opts) => runWorkflow('verify', name, ...(opts.reviewed ? ['--reviewed'] : [])));
factoryCommand.command('resume <name>').allowExcessArguments(false)
  .description('Recover progress and check evidence freshness without running checks')
  .action(name => runWorkflow('resume', name));
factoryCommand.command('budget-check <name>').allowExcessArguments(false)
  .description('Check one run against the task budget history rules without changing state (JSON)')
  .action(async name => {
    if (!validName(name)) return refuse(name, 'Invalid name');
    const { budgetCheck } = await import('../scripts/factory-task-budget.mjs');
    console.log(JSON.stringify(budgetCheck(process.cwd(), name)));
  });
evidenceOptions(factoryCommand.command('report <name>').allowExcessArguments(false)
  .description('Read PR evidence without running checks or changing state'))
  .action((name, opts) => printEvidence({ ...opts, change: name, summarizeChecks: true }));
const statusEstimate = report => report.quickCall?.codexEstimate ?? report.agents?.codexEstimate;

function liveFor(name, report) {
  let call = 'unknown';
  try {
    call = callInfo(process.cwd(), name).state;
  } catch {
    call = 'unknown';
  }
  return renderLive(name, report, { call, live: readLive(process.cwd(), name), now: Date.now() });
}

function renderLive(name, report, { live, call, now }) {
  return liveView({ live, run: report.agents, call, now, name,
    language: report.workflow?.language, taskBudget: report.taskBudget, codexEstimate: statusEstimate(report) });
}

function liveSignature(data) {
  const { call, check, budget } = data;
  return JSON.stringify([data.state, data.running, data.taskBudget, data.codexEstimate,
    call && [call.role, call.action, call.tokens], check !== null && check !== undefined,
    budget && [budget.tokens.remaining, budget.tokens.state, budget.costMicros.remaining, budget.costMicros.state, budget.repairs.remaining]]);
}

factoryCommand.command('status [name]').allowExcessArguments(false)
  .description('Show read-only status. With --json omit the name to select the only active task')
  .option('--json', 'machine-readable status')
  .option('--live', 'add the live call view: role, executor, duration, tokens and budget')
  .action(async (name, opts) => {
    if (name === undefined && opts.json) {
      const { implicitStatus } = await import('../scripts/factory-discovery.mjs');
      const result = implicitStatus(process.cwd(), opts.live ? renderLive : undefined);
      if (result.error) process.exitCode = 1;
      console.log(JSON.stringify(result));
      return;
    }
    if (!validName(name)) return refuse(name, 'Invalid name');
    const report = statusReport(process.cwd(), name, { prefix: FACTORY_PREFIX });
    if (!opts.live) {
      console.log(opts.json ? JSON.stringify(report) : [report.operator.line, ...codexLines(statusEstimate(report), report.workflow?.language)].join('\n'));
      return;
    }
    const view = liveFor(name, report);
    if (opts.json) console.log(JSON.stringify({ ...report, live: view.data }));
    else console.log([report.operator.line, ...view.lines].join('\n'));
  });
factoryCommand.command('watch <name>').allowExcessArguments(false)
  .description('Follow an in-flight Factory call by polling status until no call is proven to be running')
  .option('--interval <seconds>', 'polling interval', '2')
  .option('--timeout <seconds>', 'stop watching after this long', '3600')
  .option('--live', 'also print the live call view when its state changes')
  .action(async (name, opts) => {
    const interval = Number(opts.interval);
    const timeout = Number(opts.timeout);
    if (!validName(name) || !(interval > 0 && interval <= 3600) || !(timeout > 0 && timeout <= 86400)) {
      return refuse(name, 'Invalid name, interval or timeout');
    }
    const deadline = Date.now() + timeout * 1000;
    let last;
    let lastLive;
    for (;;) {
      const status = operatorFor(process.cwd(), name, { prefix: FACTORY_PREFIX });
      if (status.line !== last) console.log(last = status.line);
      if (opts.live) {
        const view = liveFor(name, statusReport(process.cwd(), name, { prefix: FACTORY_PREFIX }));
        const signature = liveSignature(view.data);
        if (signature !== lastLive) {
          lastLive = signature;
          for (const line of view.lines) console.log(line);
        }
      }
      if (status.running !== true) return;
      if (Date.now() >= deadline) {
        console.error(cliMessages[storedLanguage(process.cwd(), name) ?? 'en'].timeout);
        process.exitCode = 1;
        return;
      }
      await new Promise(done => setTimeout(done, interval * 1000));
    }
  });
factoryCommand.command('run <name>').allowExcessArguments(false)
  .description('Run Architect, Implementer and Reviewer for Standard or Strict with one adapter or a provider map')
  .option('--adapter <file>', 'trusted adapter module (.mjs)')
  .option('--providers <file>', 'trusted role-to-provider map (JSON)')
  .option('--raise-tokens <total>', 'increase the total token limit after a recoverable budget stop')
  .requiredOption('--limits <file>', 'limits JSON')
  .addHelpText('after', 'For new task budgets, calculated token and time targets are advisory by default. Explicit caps still apply.')
  .action(async (name, opts, command) => {
    const m = cliMessages[storedLanguage(process.cwd(), name) ?? 'en'];
    if (Boolean(opts.adapter) === Boolean(opts.providers) || opts.adapter === '' || opts.providers === '') {
      command.error('error: ' + m.adapter);
    }
    if (opts.raiseTokens !== undefined && (!/^[1-9]\d*$/.test(opts.raiseTokens) || !Number.isSafeInteger(Number(opts.raiseTokens)))) {
      command.error('error: ' + m.raise);
    }
    const cwd = process.cwd();
    const { refusedRun, runAgents } = await import('../scripts/factory-agents.mjs');
    const { workflow } = await import('../scripts/factory-workflow.mjs');
    let output;
    try {
      output = runAgents(['run', name, resolve(cwd, opts.providers ?? opts.adapter), resolve(cwd, opts.limits)], {
        cwd, commandPrefix: FACTORY_PREFIX, providers: opts.providers !== undefined,
        raiseTokens: opts.raiseTokens === undefined ? undefined : Number(opts.raiseTokens),
        start: (args, options) => workflow(args, { ...options, prepareStore: prepareFactoryStore, commandPrefix: FACTORY_PREFIX }),
      });
    } catch {
      // Adapter and checkpoint diagnostics can include private text.
      output = refusedRun(cwd, name, FACTORY_PREFIX);
    }
    const { launchReport } = await import('../scripts/factory-usd.mjs');
    console.log(JSON.stringify(launchReport(output, cwd, name)));
    if (output.learningSuggestion || output.learningWarning) (await import('./factory-learning.js')).printLearning(output);
    console.error(output.operator.line);
    const accepted = opts.raiseTokens === undefined ? ['review', 'verify'] : ['review', 'verify', 'Implementer', 'Reviewer'];
    if (!accepted.includes(output.phase)) process.exitCode = 1;
  });
for (const kind of ['pause', 'stop']) {
  factoryCommand.command(kind + ' <name>').allowExcessArguments(false)
    .description('Record an operator ' + kind + ': no further launch until resume; the in-flight call is not interrupted')
    .action(name => {
      const cwd = process.cwd();
      try {
        if (!validName(name)) throw Error('Invalid name');
        if (!intakeDone(cwd, name)) throw Error('Run intake first');
        prepareFactoryStore(cwd);
        const held = holdFactory(cwd, name, kind, { prefix: FACTORY_PREFIX });
        console.log(JSON.stringify(held));
        console.error(held.operator.line);
      } catch (error) {
        refuse(name, error.message);
      }
    });
}

hooksCommand
  .command('complete')
  .description('Confirm the bound task handoff and print completion findings')
  .requiredOption('--change <name>', 'bound OpenSpec change')
  .requiredOption('--session <id>', 'native session id')
  .option('--agent <id>', 'native subagent id')
  .option('--task <id>', 'must match the bound task id')
  .option('--confirm-handoff', 'record a semantic handoff receipt for the current inputs')
  .action(async (opts) => {
    const projectDir = process.cwd();
    try {
      const result = await registerCompletionIntent({
        projectDir,
        ids: scopeIds(projectDir),
        change: opts.change,
        session: opts.session,
        agent: opts.agent ?? null,
        task: opts.task ?? null,
        confirmHandoff: Boolean(opts.confirmHandoff),
      });
      for (const finding of result.findings ?? []) log.warn(`${finding.id}: ${finding.reason}`);
      log.warn('Claude parent Stop cannot request a follow-up; run hooks complete again from the CLI');
      if (result.receipt?.confirmationId) log.ok(`handoff receipt ${result.receipt.confirmationId}`);
      else log.err('completion was not confirmed');
      if (!result.accepted) process.exitCode = 1;
    } catch (error) {
      log.err(String(error.message || error));
      process.exitCode = 1;
    }
  });

program
  .command('mcp-setup')
  .description('Install optional GitHub/GitLab (from git origin) and browser MCP launchers (never prints tokens)')
  .option('--vcs <provider>', 'Override VCS detection: github | gitlab')
  .option('--no-browser', 'Skip browser MCP')
  .action((opts) => {
    const projectDir = process.cwd();
    log.title('agent-orchestrator mcp-setup');
    const vcs = opts.vcs ? String(opts.vcs).toLowerCase() : '';
    if (vcs && vcs !== 'github' && vcs !== 'gitlab') {
      log.err('invalid --vcs (use github or gitlab)');
      process.exitCode = 1;
      return;
    }
    runMcpSetup(projectDir, { vcs, browser: opts.browser !== false });
  });

program
  .command('figma-setup')
  .description('Create local Figma token env file (never prints the token)')
  .action(() => {
    const projectDir = process.cwd();
    log.title('agent-orchestrator figma-setup');

    refreshFigmaManagedFiles(projectDir);
    mergeGitignore(projectDir, GITIGNORE_LINES);

    const result = ensureFigmaEnvFile(projectDir);
    if (result.created) {
      log.ok(`Created ${FIGMA_ENV_REL}`);
    } else {
      log.ok(`${FIGMA_ENV_REL} already exists`);
    }

    ensureFigmaMcpEntry(projectDir);

    if (isFigmaConfigured(projectDir)) {
      log.ok('Figma token: configured');
    } else {
      log.warn('Figma token: missing — open .agents/figma.local.env and set FIGMA_ACCESS_TOKEN locally (do not paste into chat)');
    }

    log.info('Restart Codex / Cursor / Amp for MCP after saving the token');
    log.info('Check: npx agent-orchestrator-kit figma-status');
  });

program
  .command('figma-status')
  .description('Report whether a local Figma token is configured (never prints the token)')
  .action(() => {
    const projectDir = process.cwd();
    log.title('agent-orchestrator figma-status');

    const envPath = join(projectDir, FIGMA_ENV_REL);
    if (!existsSync(envPath)) {
      log.err(`Figma token: not configured (missing ${FIGMA_ENV_REL})`);
      log.info('Run: npx agent-orchestrator-kit figma-setup');
      process.exitCode = 1;
      return;
    }

    if (!isFigmaConfigured(projectDir)) {
      log.err('Figma token: not configured (FIGMA_ACCESS_TOKEN is empty)');
      log.info('Edit .agents/figma.local.env locally — never paste the token into chat');
      process.exitCode = 1;
      return;
    }

    log.ok('Figma token: configured');
    if (existsSync(join(projectDir, FIGMA_LAUNCHER_REL))) {
      log.ok(`MCP launcher: ${FIGMA_LAUNCHER_REL}`);
    } else {
      log.warn(`MCP launcher missing — run npx agent-orchestrator-kit update`);
    }
  });

program
  .command('figma-fetch')
  .description('Fetch Figma file/nodes JSON via REST API using the local token')
  .option('--url <url>', 'Figma design URL (file key + optional node-id)')
  .option('--file <key>', 'Figma file key')
  .option('--nodes <ids>', 'Comma-separated node ids (1:2 or 1-2)')
  .option('--depth <n>', 'Limit node tree depth (use for large frames; omit = full tree)')
  .option('--out <path>', 'Output JSON path', 'figma-nodes.json')
  .action(async (opts) => {
    const projectDir = process.cwd();
    log.title('agent-orchestrator figma-fetch');

    const token = readFigmaToken(projectDir);
    if (!token) {
      log.err('Figma token: not configured');
      log.info('Run: npx agent-orchestrator-kit figma-setup');
      process.exitCode = 1;
      return;
    }

    let fileKey = opts.file || '';
    let nodes = opts.nodes || '';
    if (opts.url) {
      const parsed = parseFigmaUrl(opts.url);
      fileKey = fileKey || parsed.fileKey;
      nodes = nodes || parsed.nodeId;
    }

    if (!fileKey) {
      log.err('Missing --file <key> or --url <figma-url>');
      process.exitCode = 1;
      return;
    }

    const nodeIds = String(nodes || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .map((id) => id.replace(/-/g, ':'));

    const query = [];
    if (nodeIds.length) {
      query.push(`ids=${encodeURIComponent(nodeIds.join(','))}`);
    }
    if (opts.depth != null && String(opts.depth).trim() !== '') {
      const depth = Number(opts.depth);
      if (!Number.isInteger(depth) || depth < 1) {
        log.err('--depth must be a positive integer');
        process.exitCode = 1;
        return;
      }
      query.push(`depth=${depth}`);
    }

    try {
      const apiPath = nodeIds.length
        ? `/files/${encodeURIComponent(fileKey)}/nodes${query.length ? `?${query.join('&')}` : ''}`
        : `/files/${encodeURIComponent(fileKey)}${query.length ? `?${query.join('&')}` : ''}`;
      log.info(
        nodeIds.length
          ? `Fetching ${nodeIds.length} node(s)${opts.depth ? ` (depth ${opts.depth})` : ''}…`
          : `Fetching full file${opts.depth ? ` (depth ${opts.depth})` : ''}…`
      );
      const { data, text } = await figmaApiGet(token, apiPath);
      const outPath = join(projectDir, opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      // Write API payload as-is — pretty-print of huge trees can throw "Invalid string length"
      writeFileSync(outPath, text.endsWith('\n') ? text : `${text}\n`);
      const nodeCount = data.nodes ? Object.keys(data.nodes).length : 0;
      log.ok(`Wrote ${opts.out}${nodeCount ? ` (${nodeCount} node key(s))` : ''}`);
    } catch (error) {
      log.err(`Figma API error: ${error.message}`);
      process.exitCode = 1;
    }
  });

program
  .command('memory-setup')
  .description('Install memory MCP launcher and rewrite Cursor/Amp configs to use an absolute MEMORY_FILE_PATH')
  .action(() => {
    const projectDir = process.cwd();
    log.title('agent-orchestrator memory-setup');
    refreshMemoryManagedFiles(projectDir);
    mergeGitignore(projectDir, GITIGNORE_LINES);
    ensureMemoryMcpEntry(projectDir);
    log.ok(`Memory file: ${resolve(projectDir, MEMORY_FILE_REL)}`);
    log.info('Restart Cursor / Amp after this change');
  });

function restoreKnowledge(projectDir, changeDir, nextRole) {
  const role = canonicalRole((nextRole || '').replace(/^(spec-architect|spec-reviewer|code-writer)\b/i,
    (alias) => alias.replace('-', ' ')));
  if (!CANONICAL_ROLE_TOKENS.includes(role)) return '';
  const entries = readKnowledge(projectDir, CANONICAL_ROLE_TOKENS);
  if (!entries?.length) return '';

  let tasks;
  try {
    tasks = readFileSync(join(changeDir, 'tasks.md'), 'utf8');
  } catch {
    return '';
  }
  let open = false;
  for (const line of tasks.split(/\r?\n/)) {
    if (!open) {
      open = /^\s*- \[ \]\s+/.test(line);
      continue;
    }
    if (/^\s*(?:- \[|#)/.test(line)) break;
    const files = /^\s*Files:\s*(.*)$/.exec(line);
    if (!files) continue;
    const paths = files[1].split(',').map((path) => path.trim().replace(/^new file:\s*/i, ''));
    return paths.every(validKnowledgePath) ? renderKnowledge(entries, role, paths) : '';
  }
  return '';
}

const knowledgeUsageError = 'Invalid knowledge arguments.';

// A standalone command keeps the fixed diagnostics local to knowledge.
const knowledgeCommand = new Command('knowledge')
  .description('Show advisory project knowledge for a role and one or more paths')
  .configureOutput({ outputError: () => console.error(knowledgeUsageError) })
  .allowExcessArguments(false)
  .requiredOption('--role <canonical-name>', CANONICAL_ROLE_TOKENS.join(' | '), (role, previous) => previous === undefined ? role : '')
  .requiredOption('--path <relative-path>', 'Project-relative path (repeatable)', (path, paths) => [...paths, path], [])
  .action(({ role, path: paths }) => {
    if (!CANONICAL_ROLE_TOKENS.includes(role) || !paths.length || !paths.every(validKnowledgePath)) {
      console.error(knowledgeUsageError);
      process.exitCode = 1;
      return;
    }
    const entries = readKnowledge(process.cwd(), CANONICAL_ROLE_TOKENS);
    if (!entries) {
      console.error('Invalid project knowledge registry.');
      process.exitCode = 1;
      return;
    }
    const advice = renderKnowledge(entries, role, paths);
    if (advice) console.log(advice);
  });

program.addCommand(knowledgeCommand);

// Only the explicit protected commands below can access the maintainer ledger.
// Handlers take ledger options as a parameter for tests; the CLI passes none, so the fixed ledger root and real uid apply.
const learningResult = (status, stdout = '', stderr = '') => ({ status, stdout, stderr });

function learningProjectError(command, project) {
  if (project === undefined) return `learning ${command} requires --project <slug>.`;
  if (!slug(project)) return 'learning project must be a lowercase slug';
  return null;
}

function learningInput(limit, stdin, oneLine = false) {
  let data;
  if (stdin !== undefined) data = Buffer.from(stdin);
  else {
    if (isatty(0)) throw Error('Provide JSON on stdin');
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const n = readSync(0, bytes, size, bytes.length - size);
      if (!n) break;
      size += n;
    }
    data = bytes.subarray(0, size);
  }
  if (!data.length || data.length > limit) throw Error('Invalid input size');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  if (oneLine && /[\r\n]/.test(text.replace(/\r?\n$/, ''))) throw Error('Expected a single correction');
  return JSON.parse(text);
}

async function learningCorrection(change, { json }, { cwd = process.cwd(), stdin } = {}) {
  const { recordCorrection, printLearning } = await import('./factory-learning.js');
  try {
    const result = recordCorrection(cwd, change, learningInput(4096, stdin, true));
    if (json) return learningResult(0, JSON.stringify(result));
    const lines = [result.recorded ? 'Recorded the correction.' : 'Already recorded this pattern in this change.'];
    printLearning(result, line => lines.push(line));
    return learningResult(0, lines.join('\n'));
  } catch {
    return learningResult(1, '', 'Correction refused. Check the Standard or Strict workflow, input and private cache.');
  }
}

async function learningAnswer(change, { json }, { cwd = process.cwd(), stdin } = {}) {
  const { answerLearning } = await import('./factory-learning.js');
  try {
    const result = answerLearning(cwd, change, learningInput(4096, stdin));
    if (json) return learningResult(0, JSON.stringify(result));
    return learningResult(0, 'Recorded ' + result.recorded + ', dropped ' + result.dropped + ', still asked ' + result.pending + '.');
  } catch {
    return learningResult(1, '', 'Answer refused. Nothing was changed. Check the finished Standard or Strict task, its held candidates and the answers.');
  }
}

async function learningExport(cwd = process.cwd()) {
  const { readLearningCache } = await import('./learning-store.js');
  const { observations } = readLearningCache(cwd);
  return learningResult(0, JSON.stringify({ version: 1, observations }));
}

async function learningScan({ project, json = false, evidenceStdin = false } = {}, { cwd = process.cwd(), ledger, stdin } = {}) {
  if (evidenceStdin && project === undefined) return learningResult(1, '', 'Evidence transfer requires a protected scan with --project.');
  if (project !== undefined && !slug(project)) return learningResult(1, '', 'learning project must be a lowercase slug');
  const { loadLearningInputs, scanLearning } = await import('./learning.js');
  const { formatLearningDraft } = await import('./factory-learning.js');
  const evidence = evidenceStdin ? learningInput(65536, stdin) : undefined;
  const inputs = loadLearningInputs(cwd, CANONICAL_ROLE_TOKENS, { project, evidence });
  if (inputs.error) return learningResult(1, '', `Invalid learning input: ${inputs.error}`);
  let state = { active: [], decided: [] };
  if (project !== undefined) {
    const { protectedState } = await import('./learning-ledger.js');
    const result = protectedState(project, ledger);
    if (!result.ok) return learningResult(1, '', `Learning ledger unavailable: ${result.error}`);
    state = result;
  }
  const mode = project === undefined ? 'draft-only' : 'protected';
  const drafts = scanLearning(inputs.incidents, inputs.knowledge, state);
  const { evidenceDigest } = inputs;
  if (json) return learningResult(0, JSON.stringify({ mode, drafts, evidenceDigest }, null, 2));
  const header = mode === 'draft-only'
    ? 'Draft-only scan: compared with pending drafts and the registry, not with ledger decisions.'
    : `Protected scan for ${project}: compared with pending drafts, active advice and the registry.`;
  const revision = evidenceDigest ? '\nEvidence digest — ' + evidenceDigest : '';
  const body = drafts.length ? drafts.map(formatLearningDraft).join('\n\n') : 'No learning drafts.';
  return learningResult(0, `${header}${revision}\n\n${body}`);
}

async function learningList({ project, json = false } = {}, { ledger } = {}) {
  const invalid = learningProjectError('list', project);
  if (invalid) return learningResult(1, '', invalid);
  const { listLedger } = await import('./learning-ledger.js');
  const result = listLedger(project, ledger);
  if (!result.ok) return learningResult(1, '', `Learning ledger unavailable: ${result.error}`);
  const { history, active } = result;
  if (json) return learningResult(0, JSON.stringify({ project, history, active }, null, 2));
  const lines = ['History:'];
  if (!history.length) lines.push('  none');
  for (const event of history) {
    const acks = event.acknowledgements.length ? ` ack ${event.acknowledgements.join(',')}` : '';
    lines.push(`  ${event.seq} ${event.action} ${event.digest} uid ${event.uid} ${event.time}${acks} — ${event.rationale}`);
  }
  lines.push('Active advice:');
  if (!active.length) lines.push('  none');
  for (const draft of active) lines.push(`  ${draft.digest} ${draft.role} ${draft.path} — ${draft.rule}`);
  return learningResult(0, lines.join('\n'));
}

async function learningDecide(action, digest, { project, reason, ack = [], evidenceStdin = false, evidenceDigest } = {},
  { cwd = process.cwd(), ledger, now, stdin } = {}) {
  const invalid = learningProjectError('decide', project);
  if (invalid) return learningResult(1, '', invalid);
  if ((evidenceStdin || evidenceDigest !== undefined) && !['approve', 'reject'].includes(action)) {
    return learningResult(1, '', 'Evidence is only used for approve or reject.');
  }
  const evidence = evidenceStdin ? learningInput(65536, stdin) : undefined;
  const { decide } = await import('./learning-ledger.js');
  const result = decide(action, digest, reason, ack, {
    ...ledger, project, projectRoot: cwd, roles: CANONICAL_ROLE_TOKENS, evidence, evidenceDigest, ...(now ? { now } : {}),
  });
  if (!result.ok) return learningResult(1, '', `Learning decision refused: ${result.error}`);
  return learningResult(0, `Recorded ${result.event.action} of ${result.event.digest} as event ${result.event.seq} for ${project}.`);
}

async function emitLearning(work) {
  try {
    const { status, stdout, stderr } = await work();
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    if (status) process.exitCode = status;
  } catch {
    console.error('Learning command failed.');
    process.exitCode = 1;
  }
}

const learningCommand = new Command('learning')
  .description('Inspect project learning suggestions and record protected maintainer decisions');
learningCommand
  .command('record-correction <change>').allowExcessArguments(false)
  .description('Record one explicit user correction as a seven-field JSON object on stdin')
  .option('--json', 'Print JSON')
  .action((change, opts) => emitLearning(() => learningCorrection(change, opts)));
learningCommand
  .command('answer <change>').allowExcessArguments(false)
  .description('Record the answers to the learning questions of a finished task as JSON on stdin')
  .option('--json', 'Print JSON')
  .action((change, opts) => emitLearning(() => learningAnswer(change, opts)));
learningCommand
  .command('export').allowExcessArguments(false)
  .description('Export local observations for human review and transfer to a trusted checkout')
  .requiredOption('--json', 'Emit a bounded evidence snapshot')
  .action(() => emitLearning(() => learningExport()));
learningCommand
  .command('scan')
  .description('Group local and curated incidents into drafts (draft-only without --project)')
  .option('--evidence-stdin', 'Use reviewed JSON from stdin in place of local observations with --project')
  .option('--project <slug>', 'Compare with the protected ledger of this project')
  .option('--json', 'Print JSON')
  .action((opts) => emitLearning(() => learningScan(opts)));
learningCommand
  .command('list')
  .description('Show decision history and active advice from the protected ledger')
  .option('--project <slug>', 'Project ledger slug (required)')
  .option('--json', 'Print JSON')
  .action((opts) => emitLearning(() => learningList(opts)));
learningCommand
  .command('decide <action> <digest>')
  .description('Record approve | reject | disable for an exact draft revision')
  .option('--project <slug>', 'Project ledger slug (required)')
  .option('--reason <text>', 'Decision rationale (required, 1-240 characters)')
  .option('--evidence-stdin', 'Use the same reviewed evidence JSON on stdin as in the protected scan')
  .option('--evidence-digest <hash>', 'Full evidence digest from the protected scan for approve or reject')
  .option('--ack <id>', 'Acknowledge an overlapping registry entry (repeatable)', (id, ids) => [...ids, id], [])
  .action((action, digest, opts) => emitLearning(() => learningDecide(action, digest, opts)));

program.addCommand(learningCommand);

// Rule modules load only for `rules`; `rules check` itself never loads the learning ledger.
async function emitRules(handler, ...args) {
  try {
    const rules = await import('./rules.js');
    const { status, stdout, stderr } = await rules[handler](...args);
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    if (status) process.exitCode = status;
  } catch {
    console.error('Rules command failed.');
    process.exitCode = 2;
  }
}

const rulesCommand = new Command('rules')
  .description('Observe, enforce and check registered rule bindings for approved learning advice');
rulesCommand
  .command('observe <digest>')
  .description('Bind active advice to a registered check in observe mode from a complete sample (maintainer clone)')
  .option('--project <slug>', 'Project slug (required)')
  .option('--check <id>', 'Registered check id (required)')
  .option('--base <sha>', 'Full base commit SHA to sample against HEAD (required)')
  .action((digest, opts) => emitRules('rulesObserve', digest, opts));
rulesCommand
  .command('enforce <digest>')
  .description('Promote an observed binding with this exact check id to enforce')
  .option('--project <slug>', 'Project slug (required)')
  .option('--check <id>', 'Registered check id (required)')
  .action((digest, opts) => emitRules('rulesEnforce', digest, opts));
rulesCommand
  .command('check')
  .description('Evaluate bound checks on staged changes or base..HEAD (exit 1 only for enforced findings)')
  .option('--project <slug>', 'Project slug (required)')
  .option('--staged', 'Compare HEAD to the index')
  .option('--base <sha>', 'Compare a full base commit SHA to HEAD')
  .option('--json', 'Print JSON')
  .action((opts) => emitRules('rulesCheck', opts));

program.addCommand(rulesCommand);

program
  .command('handoff [change-name]')
  .description('Persist or restore session handoff: write handoff.md, upsert Memory JSON, print the expanded next-thread prompt')
  .option('--restore', 'Print the restore briefing instead of persisting', false)
  .option('--closed-role <role>', 'Closed role for persist')
  .option('--next-command <command>', 'Next /opsx:* command')
  .option('--next-role <role>', 'Next role or subagent name')
  .option('--summary <text>', 'Persisted summary (also fills Done when Done is empty)')
  .option('--done <text>', 'Done section')
  .option('--decisions <text>', 'Decisions section')
  .option('--blocked <text>', 'Blocked section')
  .option('--attach <text>', 'Attach section')
  .option('--spawn <text>', 'Subagents to spawn')
  .option('--constraints <text>', 'Constraints section')
  .option('--status <status>', 'Change status observation')
  .option('--tasks <progress>', 'Task progress n/m')
  .option('--review <verdict>', 'Review verdict')
  .option('--session-count <n>', 'Handoff session_count')
  .option('--runtime <runtime>', 'Session runtime: local | cloud')
  .option('--agent-id <id>', 'Cloud agent identifier')
  .option('--cloud-check', 'Verify change artifacts are committed and pushed', false)
  .option('--started-at <iso>', 'Session start timestamp (overrides the pending marker from --restore)')
  .option('--model <name>', 'LLM product id recorded in metrics.json')
  .option('--platform <platform>', 'Session platform: cursor | claude | amp | codex')
  .option('--input-tokens <n>', 'Input tokens spent in this session')
  .option('--output-tokens <n>', 'Output tokens spent in this session')
  .option('--total-tokens <n>', 'Total tokens spent in this session (default: input + output)')
  .option('--cost-usd <usd>', 'Cost of this session in USD')
  .option('--no-metrics', 'Skip recording this session into metrics.json')
  .option('--collect', 'Additionally collect local spend adapters', false)
  .action(metricsWriter((changeName, opts) => {
    const projectDir = process.cwd();
    const resolved = resolveHandoffChange(projectDir, changeName);
    if (!resolved) {
      log.err('No active change found. Pass a name: npx agent-orchestrator-kit handoff <name>');
      process.exitCode = 1;
      return;
    }
    if (resolved.ambiguous) {
      log.err(`Multiple active changes: ${resolved.ambiguous.join(', ')}. Pass the change name argument.`);
      process.exitCode = 1;
      return;
    }

    const name = resolved;
    const orchestratorMeta = readOrchestratorMeta(projectDir);
    const language = storedLanguage(projectDir, name);
    const agentLanguage = language ?? orchestratorMeta.agentLanguage;
    const m = sessionMessages[language];
    orchestratorMeta.messages = m;
    const changeDir = join(projectDir, 'openspec', 'changes', name);

    if (opts.restore) {
      log.title(`handoff restore  ${name}`);
      let filePath = join(changeDir, 'handoff.md');
      let fields = null;
      let handoffReadError = '';
      try {
        ({ filePath, fields } = readHandoffFields(projectDir, name));
      } catch (error) {
        handoffReadError = String(error.message || error).split('\n')[0].slice(0, 80);
      }
      const memoryPath = resolve(projectDir, MEMORY_FILE_REL);
      const memoryItems = loadMemoryItems(memoryPath).filter(
        (item) => item.type === 'entity' && String(item.name || '').includes(name),
      );
      const unpersisted = collectUnpersistedSessionWarnings(changeDir, m);
      if (!fields && memoryItems.length === 0) {
        printUnpersistedWarnings(unpersisted, m);
        printRecoveryBriefing(projectDir, name, fields, unpersisted, m);
        if (handoffReadError) {
          log.warn(m ? `handoff.md: ${m.unreadable}. ${m.memory}` : `handoff.md unreadable (${handoffReadError}) — using Memory JSON only`);
        }
        log.err(m ? `${name}: ${m.missing} — handoff.md / Memory` : `No handoff.md or Memory entities for ${name}`);
        log.info(m ? filePath : `Expected: ${filePath}`);
        process.exitCode = 1;
        return;
      }
      if (fields) {
        log.ok(`handoff.md: ${filePath}`);
        console.log(`next_command: ${fields.nextCommand || `(${m?.missing ?? 'missing'})`}`);
        console.log(`next_role: ${fields.nextRole || `(${m?.missing ?? 'missing'})`}`);
        console.log(`closed_role: ${fields.closedRole || `(${m?.missing ?? 'missing'})`}`);
        console.log('');
        console.log(fields.done || '');
        console.log('');
        console.log('attach:');
        console.log(fields.attach || '');
      } else if (handoffReadError) {
        log.warn(m ? `handoff.md: ${m.unreadable}. ${m.memory}` : `handoff.md unreadable (${handoffReadError}) — using Memory JSON only`);
      } else {
        log.warn(m ? `handoff.md: ${m.missing}. ${m.memory}` : 'handoff.md missing — using Memory JSON only');
      }
      const decisionsPath = decisionsFilePath(projectDir, name);
      if (existsSync(decisionsPath)) {
        let entries = null;
        try {
          entries = parseDecisionsFileEntries(readFileSync(decisionsPath, 'utf-8'));
        } catch (error) {
          const reason = String(error.message || error).split('\n')[0].slice(0, 80);
          log.warn(m ? `decisions.md: ${m.unreadable}` : `decisions.md unreadable (${reason})`);
        }
        if (entries) {
          log.ok(`decisions.md: ${decisionsPath}`);
          // The reviewer needs the full history for consistency checks, but the
          // briefing is pasted into every session: print the newest entries and
          // point at the file for the rest.
          const older = Math.max(0, entries.length - RESTORE_DECISIONS_LIMIT);
          for (const entry of entries.slice(older)) {
            console.log(`- ${entry.date} ${entry.text}`);
          }
          if (older > 0) {
            console.log(`(${older} ${m?.older ?? 'older entries in'} openspec/changes/${name}/decisions.md)`);
          }
        }
      } else {
        console.log('decisions: none');
      }
      if (memoryItems.length) {
        log.ok(`Memory entities: ${memoryItems.length} (${memoryPath})`);
      } else {
        log.warn(`Memory JSON empty or missing at ${memoryPath}`);
      }
      printUnpersistedWarnings(unpersisted, m);
      printRecoveryBriefing(projectDir, name, fields, unpersisted, m);
      if (opts.metrics !== false && existsSync(changeDir)) {
        const client = resolveRestoreClient({
          env: process.env,
          cwd: projectDir,
          homedir: process.env.HOME,
          platform: opts.platform,
        });
        const metricsPath = metricsRecordSessionStart(projectDir, name, fields ? fields.nextRole : '', client);
        const clientLabel = client.platform
          ? `${client.platform}${client.threadId ? ` ${client.threadId}` : ''} (${client.source})`
          : m ? `${m.missing} — --platform` : 'unknown — pass --platform';
        log.ok(`metrics: ${m?.recorded ?? 'session start recorded'} (${metricsPath.replace(`${projectDir}/`, '')})`);
        log.info(`metrics: ${m?.client ?? 'client'} ${clientLabel}`);
      }
      const advice = restoreKnowledge(projectDir, changeDir, fields?.nextRole);
      if (advice) console.log(advice);
      return;
    }

    if (opts.cloudCheck) {
      const existingCheck = readHandoffFields(projectDir, name);
      const checkFields = existingCheck.fields || { changeName: name };
      if (!applyRuntimeToFields(checkFields, opts, process.env)) {
        process.exitCode = 1;
        return;
      }
      const findings = collectCloudCheckFindings(projectDir, name);
      if (!findings.length) {
        log.ok('cloud-check passed');
        return;
      }
      const emit = checkFields.runtime === 'cloud' ? log.err : log.warn;
      for (const finding of findings) emit(finding);
      if (checkFields.runtime === 'cloud') process.exitCode = 1;
      return;
    }

    console.error(pc.bold(pc.white(`\nhandoff persist  ${name}`)));
    if (!existsSync(changeDir)) {
      log.err(`change not found: ${name}`);
      process.exitCode = 1;
      return;
    }

    const existing = readHandoffFields(projectDir, name);
    const extra = {
      closedRole: opts.closedRole,
      nextCommand: opts.nextCommand,
      nextRole: opts.nextRole,
      summary: opts.summary,
      done: opts.done,
      decisions: opts.decisions,
      blocked: opts.blocked,
      attach: opts.attach,
      spawn: opts.spawn,
      constraints: opts.constraints,
      status: opts.status,
      tasks: opts.tasks,
      review: opts.review,
      sessionCount: opts.sessionCount,
    };
    const sections = existing.fields ? parseHandoffMarkdown(readFileSync(existing.filePath, 'utf-8')) : {};
    const fields = fieldsFromSections(name, sections, extra);
    const missing = missingHandoffFields(fields);
    if (missing.length) {
      log.err(m ? `handoff.md — ${m.missing}: ${missing.join(', ')}` : `handoff.md incomplete — missing: ${missing.join(', ')}`);
      log.err(m ? `${m.save} handoff.md / --closed-role, --done/--summary, --next-command` : 'Write the file sections or pass --closed-role, --done/--summary, and --next-command');
      process.exitCode = 1;
      return;
    }

    const progress = parseTasksProgress(changeDir);
    if (!fields.tasks && progress) fields.tasks = `${progress.done}/${progress.total}`;
    if (!fields.review) fields.review = parseReviewVerdict(changeDir) || '';
    if (!fields.status) {
      fields.status = fields.review && /^APPROVE/i.test(fields.review) ? 'spec-approved' : 'in-progress';
    }

    if (!applyRuntimeToFields(fields, opts, process.env)) {
      process.exitCode = 1;
      return;
    }

    const metricsPreview = loadMetricsFile(metricsFilePath(projectDir, name), name, nowUtcIso());
    const platformResult = resolvePlatform(opts, process.env, metricsPreview.pending);
    if (platformResult.error) {
      log.err(platformResult.error);
      process.exitCode = 1;
      return;
    }
    if (platformResult.warn) console.error(platformResult.warn);
    const resolvedModel = resolveModel(opts, process.env);

    // Green apply prints the archive command instead of a next-session prompt;
    // the Next command the agent wrote is replaced (with a stderr note when it differed).
    const greenApply = isGreenApplyExit(fields, progress);
    let prompt;
    if (greenApply) {
      const archiveLine = archiveCommandLine(name);
      if (firstLineCommand(fields.nextCommand) !== archiveLine) {
        console.error(`handoff: green apply — Next command replaced with the archive command (was: ${firstLineCommand(fields.nextCommand)})`);
      }
      fields.nextCommand = archiveLine;
      fields.nextRole = 'none';
      prompt = archiveLine;
    } else {
      prompt = buildNextSessionPrompt(fields, agentLanguage, orchestratorMeta).replace(/^\n+|\n+$/g, '');
    }
    fields.prompt = prompt;
    writeFileSync(existing.filePath, `${buildHandoffMarkdown(fields).trim()}\n`);
    console.error(pc.green('  ✓'), existing.filePath.replace(`${projectDir}/`, ''));

    appendDecisionsFromHandoff(projectDir, name, fields.decisions);
    const memoryPath = persistMemoryFromHandoff(projectDir, fields);
    console.error(pc.green('  ✓'), `Memory JSON upserted: ${memoryPath}`);

    if (opts.metrics !== false) {
      const metricsPath = metricsRecordSessionEnd(projectDir, fields, {
        startedAt: opts.startedAt,
        model: resolvedModel,
        platform: platformResult.value || null,
        inputTokens: opts.inputTokens,
        outputTokens: opts.outputTokens,
        totalTokens: opts.totalTokens,
        costUsd: opts.costUsd,
        collect: opts.collect === true,
        ampThreadId: (metricsPreview.pending && metricsPreview.pending.threadId) || ampThreadIdFromEnv(process.env) || null,
      });
      console.error(pc.green('  ✓'), `metrics.json updated: ${metricsPath.replace(`${projectDir}/`, '')}`);
    }

    if (fields.runtime === 'cloud') printCloudPersistNextSteps(name);

    console.error(
      pc.dim(
        m ? (greenApply ? m.merge : m.copy) : greenApply
          ? 'Run the line below in a terminal after the PR is merged — no new chat needed (/opsx:archive is the fallback).'
          : 'Copy the prompt below into the next chat as one fenced block. Do not include this line.',
      ),
    );
    process.stdout.write(`${prompt}\n`);
  }, opts => opts.metrics !== false));

program
  .command('checkpoint [change-name]')
  .description('Save mid-session progress to checkpoint.json without closing the session')
  .option('--task <id>', 'Task id in progress, like 2.1')
  .option('--role <role>', 'Current role')
  .option('--done <text>', 'What is done so far')
  .option('--blocked <text>', 'Current blocker')
  .option('--next <text>', 'Next step')
  .option('--decision <text>', 'Decision to hold (repeatable)', (value, previous) => [...previous, value], [])
  .action((changeName, opts) => {
    const projectDir = process.cwd();
    const resolved = resolveHandoffChange(projectDir, changeName);
    if (!resolved) {
      log.err('No active change found. Pass a name: npx agent-orchestrator-kit checkpoint <name>');
      process.exitCode = 1;
      return;
    }
    if (resolved.ambiguous) {
      log.err(`Multiple active changes: ${resolved.ambiguous.join(', ')}. Pass the change name argument.`);
      process.exitCode = 1;
      return;
    }
    const name = resolved;
    const changeDir = join(projectDir, 'openspec', 'changes', name);
    if (!existsSync(changeDir)) {
      log.err(`Change not found: ${name}`);
      process.exitCode = 1;
      return;
    }

    const validated = validateCheckpointInput(
      { task: opts.task, role: opts.role, done: opts.done, blocked: opts.blocked, next: opts.next, decisions: opts.decision },
      CANONICAL_ROLE_TOKENS,
    );
    if (!validated.ok) {
      log.err(validated.error);
      process.exitCode = 1;
      return;
    }
    const input = validated.value;

    const recordedKeys = new Set();
    const decisionsPath = decisionsFilePath(projectDir, name);
    if (existsSync(decisionsPath)) {
      try {
        for (const entry of parseDecisionsFileEntries(readFileSync(decisionsPath, 'utf-8'))) {
          recordedKeys.add(decisionKey(entry.text));
        }
      } catch (error) {
        recordedKeys.clear();
        console.error(`decisions.md unreadable (${String(error.message || error).slice(0, 80)}): all decisions kept`);
      }
    }

    const existing = readCheckpoint(changeDir, name);
    const previous = existing.state === 'valid' ? existing.record : null;
    const merged = mergeDecisions(previous ? previous.decisions : [], input.decisions, recordedKeys, CHECKPOINT_DECISIONS_TOTAL);
    if (!merged.ok) {
      log.err(merged.error);
      process.exitCode = 1;
      return;
    }
    rmSync(join(changeDir, CHECKPOINT_TMP), { force: true });

    if (existing.state === 'corrupt') {
      console.error(`checkpoint.json was unreadable (${existing.reason}): replaced; seq restarts at 1`);
    }
    const snapshot = buildSnapshot(projectDir, changeDir, {
      tasks: parseTasksProgress(changeDir),
      review: parseReviewVerdict(changeDir),
    });
    const seq = previous ? previous.seq + 1 : 1;
    const record = buildRecord({
      change: name,
      seq,
      savedAt: new Date().toISOString(),
      input,
      decisions: merged.decisions,
      snapshot,
    });

    if (previous && previous.contentDigest === record.contentDigest) {
      log.ok(`checkpoint unchanged (seq ${previous.seq})`);
    } else {
      try {
        saveCheckpoint(changeDir, record);
      } catch (error) {
        log.err(`checkpoint not saved: ${String(error.message || error)}; no other file was changed`);
        process.exitCode = 1;
        return;
      }
      log.ok(`checkpoint saved (seq ${seq}): openspec/changes/${name}/checkpoint.json`);
    }
    if (record.decisions.length) {
      log.info(
        `decisions held in checkpoint.json: ${record.decisions.length} (not in decisions.md; list them under ## Decisions at Session Exit)`,
      );
    }
  });

program
  .command('metrics [change-name]')
  .description('Show recorded session metrics for a change: time per phase, tokens, cost, roles, and models')
  .option('--json', 'Print raw metrics.json', false)
  .option('--summary-json', 'Print compact aggregate JSON for dashboards', false)
  .option('--migrate', 'Rewrite metrics.json using the current schema without recomputing numbers', false)
  .option('--collect', 'Backfill the last session from local spend adapters without adding a new session', false)
  .action(metricsWriter((changeName, opts) => {
    const projectDir = process.cwd();
    let name = changeName;
    let collectedAlready = false;
    if (!name) {
      const resolved = resolveHandoffChange(projectDir, changeName);
      if (!resolved) {
        log.err('No active change found. Pass a name: npx agent-orchestrator-kit metrics <name>');
        process.exitCode = 1;
        return;
      }
      if (resolved.ambiguous) {
        if (opts.collect) {
          let added = 0;
          for (const change of resolved.ambiguous) {
            const result = metricsBackfillLastSession(projectDir, change);
            added += result.added || 0;
          }
          collectedAlready = true;
          if (!opts.json) log.ok(`collect: ${added} new source(s) across ${resolved.ambiguous.length} changes`);
          if (opts.json) {
            process.stdout.write(`${JSON.stringify({ collected: added, changes: resolved.ambiguous }, null, 2)}\n`);
            return;
          }
          name = resolved.ambiguous[0];
        } else {
          log.err(`Multiple active changes: ${resolved.ambiguous.join(', ')}. Pass the change name argument.`);
          process.exitCode = 1;
          return;
        }
      } else {
        name = resolved;
      }
    }

    if (opts.collect && name && !collectedAlready) {
      const result = metricsBackfillLastSession(projectDir, name);
      if (result.missing) {
        log.err(`No metrics.json for ${name}`);
        process.exitCode = 1;
        return;
      }
      if (!opts.json && !opts.summaryJson) log.ok(`collect: ${result.added} new source(s) on last session`);
    }

    const { filePath, archived, missing } = resolveMetricsFile(projectDir, name);
    if (missing) {
      log.err(`No metrics.json for ${name}`);
      log.info(`Expected: ${filePath.replace(`${projectDir}/`, '')}`);
      log.info('Metrics are recorded by: handoff --restore (session start) and handoff <name> (session end)');
      process.exitCode = 1;
      return;
    }

    const metrics = loadMetricsFile(filePath, name, nowUtcIso());
    warnAttribution(projectDir, metrics, filePath);
    if (opts.migrate) {
      saveMetricsFile(filePath, metrics);
      if (!opts.json && !opts.summaryJson) {
        log.ok(`migrated: ${filePath.replace(`${projectDir}/`, '')}`);
        return;
      }
    }
    if (opts.summaryJson) {
      recomputeMetricsAggregates(metrics);
      const summary = {
        version: metrics.version,
        change: metrics.change,
        createdAt: metrics.createdAt,
        archivedAt: metrics.archivedAt,
        totals: metrics.totals,
        phases: metrics.phases,
        spend: metrics.spend,
        spendByPlatform: metrics.spendByPlatform,
        spendByModel: metrics.spendByModel,
      };
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      return;
    }
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(metrics, null, 2)}\n`);
      return;
    }

    log.title(`metrics  ${name}${archived ? '  (archived)' : ''}`);
    console.log(`file:      ${filePath.replace(`${projectDir}/`, '')}`);
    for (const line of renderMetricsSummary(metrics)) console.log(line);
  }, opts => opts.collect || opts.migrate));

function isDirectCliRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(entry) === fileURLToPath(import.meta.url);
  }
}

if (isDirectCliRun()) {
  program.parse();
}

export {
  parsePipelineConfig,
  splitSrcGlob,
  formatMetricsCostLine,
  resolveSessionSpend,
  canonicalRole,
  isCanonicalRole,
  CANONICAL_ROLE_TOKENS,
  metricsSessionInvariantIssues,
  metricsLedgerInvariantIssues,
  renderMetricsSummary,
  phaseForRole,
  recomputeMetricsAggregates,
  sessionSpendIsFrozen,
  attachLeftoverSources,
  runCollectSpend,
  normalizeMetricsV2,
  firstSpawnName,
  parseDeltaSpec,
  planSpecSync,
  buildNextSessionPrompt,
  readOrchestratorMeta,
  archiveReadinessBlockers,
  findArchivedMarker,
  archiveCommandLine,
  isGreenApplyExit,
  artifactBudgetFindings,
  checkReviewMd,
  buildAmpSubagentSkillContent,
  buildCodexAgentToml,
  codexAgentFileName,
  parseAmpSubagentSource,
  AMP_SUBAGENT_SKILL_PREFIX,
  buildOpsxSkillContent,
  parseOpsxCommandSource,
  OPSX_SKILL_PREFIX,
  EXPLICIT_SKILL_POLICY,
  learningScan,
  learningList,
  learningDecide,
};
