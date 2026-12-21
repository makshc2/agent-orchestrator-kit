import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, rmSync, rmdirSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { detectLanguage, storedLanguage } from './factory-language.mjs';
import { designMessages, fillDesign } from './factory-design-messages.mjs';
import { promptText } from './factory-messages.mjs';
import { planPrompt, promptAmount } from './factory-prompt-plan.mjs';
import { captureDesign, checkDesignPath, saveDesign, withDecisions, withFailure } from './factory-design.mjs';
import { ceilingAfter, runDesignAgent } from './factory-design-agent.mjs';
import { FigmaError } from '../bin/figma.js';
import { designChanged, hasActiveChange } from './factory.mjs';
import { statusMessages } from './factory-status-messages.mjs';
import { runAgents } from './factory-agents.mjs';
import { providerTimeout } from './factory-timeout.mjs';
import { preflight } from './factory-auth.mjs';
import { dispatchProvider } from './factory-providers.mjs';
import { recordQuickCall, workflow } from './factory-workflow.mjs';
import { INSTALLED_PREFIX, factoryStoreIssue, markRunning, readHold, validName } from './factory-status.mjs';
import { freeName } from './factory-task-name.mjs';
import { dollars, launchReport, quickEstimate, spending } from './factory-usd.mjs';
import { usdCeiling } from './factory-ceiling.mjs';
import { codexProjection, projectionText } from './factory-projection.mjs';
import { codexArgs, phaseCharge, phaseRow } from './factory-phase-models.mjs';

const info = path => lstatSync(path, { throwIfNoEntry: false });
const write = (file, data) => writeFileSync(file, JSON.stringify(data) + '\n', { mode: 0o600, flag: 'wx' });
const read = file => JSON.parse(readFileSync(file, 'utf8'));

function pathsFor(cwd, name, t) {
  if (!validName(name)) throw Error(t.bad);
  const store = join(cwd, '.agents/factory');
  const base = join(store, 'prompts');
  const dir = join(base, name);
  for (const path of [join(cwd, '.agents'), store, base, dir, join(store, 'agents'), join(store, 'workflows')]) {
    if (info(path)?.isDirectory() === false) throw Error(t.storage);
  }
  const files = {
    providers: join(dir, 'providers.json'), limits: join(dir, 'limits.json'), ticket: join(dir, 'ticket.json'),
    workflow: join(store, 'workflows', name + '.json'), agents: join(store, 'agents', name + '.json'),
  };
  if (Object.values(files).some(file => info(file)?.isFile() === false)) throw Error(t.storage);
  return { base, dir, ...files };
}

// What the agents could not check is information for the person: it never stops or changes anything.
function untestedBlock(output, t) {
  const items = Array.isArray(output.untested) ? output.untested.filter(item => typeof item === 'string' && item) : [];
  return output.phase === 'human-pr' && items.length
    ? ['', t.untestedTitle + ':', ...items.map((item, index) => (index + 1) + '. ' + item), t.untestedAsk].join('\n') : '';
}

// Held review findings become two questions each at human review. They never block, and nothing is recorded here.
function learningBlock(output, t) {
  const items = output.phase === 'human-pr' && Array.isArray(output.learningQuestions) ? output.learningQuestions : [];
  return items.length ? ['', t.learningTitle + ':',
    ...items.map((item, index) => (index + 1) + '. ' + item.topic + ' · ' + item.role + ' · ' + item.path + ' — ' + item.rule),
    t.learningAsk].join('\n') : '';
}

function guidance(output, t) {
  return guide(output, t) + untestedBlock(output, t) + learningBlock(output, t);
}

function guide(output, t) {
  // A refused ceiling raise or cost estimate changed nothing: its code, then what the task still needs.
  if (output.refusal) return '(' + output.refusal + ') ' + t.raiseRefused + (output.operator?.operatorAction ? ' ' + output.operator.operatorAction : '');
  if (output.phase.startsWith('synthesis-')) return output.next;
  if (output.reason === 'NO_ACTIVE_CHANGE') return output.next;
  if (output.analysis?.recovery && ['uncertain', 'planning-blocked'].includes(output.phase)) {
    return output.operator?.operatorAction ?? output.next;
  }
  // A paused task names its own decision, also when the spend is unknown.
  if (output.ceilingPause && output.operator?.operatorAction) return output.operator.operatorAction;
  if (output.usd?.spentUsd === null) {
    // A finished task still names its review, and a terminal budget stop says why it cannot go on.
    return t.unknown + ' ' + (output.phase === 'human-pr' ? output.next
      : output.phase === 'budget' && output.operator?.operatorAction || t.uncertain);
  }
  if (output.phase === 'uncertain') return t.uncertain;
  if (output.phase === 'budget') return t.budget;
  if (output.next === designChanged.message) return t.restoreDesign;
  if (['blocked', 'planning-blocked', 'held'].includes(output.phase)) {
    return output.operator?.operatorAction ?? t.uncertain;
  }
  return output.next;
}

function quickRun(plan, paths, options) {
  const { cwd } = options;
  const { name } = plan.request;
  const { description } = plan.ticket;
  const end = markRunning(cwd, name, 'run');
  try {
    if (readHold(cwd, name)) return { phase: 'held', next: INSTALLED_PREFIX + 'resume ' + name };
    // A single Quick session owns its own checks. A reservation is never replayed.
    const { phasePlan } = plan.preview;
    const row = phaseRow(phasePlan, 'Quick', 1);
    const workflow = read(paths.workflow);
    function finish(phase, reply) {
      const charge = row && reply && phaseCharge(row, reply);
      const costMicros = charge ? charge.costMicros : reply?.costMicros ?? null;
      const call = { phase: reply ? (costMicros === null || costMicros > plan.limits.costMicros ? 'budget' : 'quick') : phase,
        ...(row && { phaseDigest: phasePlan.digest, phaseCalls: charge ? [charge] : [] }),
        ...(reply && { usage: { tokens: reply.tokens, costMicros }, next: INSTALLED_PREFIX + 'resume ' + name }) };
      const estimate = row && quickEstimate({ ...workflow, quickCall: call });
      call.usd = spending(plan.limits, costMicros, estimate);
      recordQuickCall(paths.workflow, call);
      const { phaseDigest, phaseCalls, ...output } = call;
      // Keep the paid call in the ledger even if the session produced no change.
      if (call.phase === 'quick' && !hasActiveChange(cwd, name)) {
        Object.assign(output, { phase: 'blocked', reason: 'NO_ACTIVE_CHANGE', next: statusMessages[language].quickMissing });
      }
      return { ...output, ...(estimate && { codexEstimate: estimate }),
        ...(row && { codexProjection: codexProjection(phasePlan, plan.limits, { run: call, finished: true, unknown: !reply }) }) };
    }
    const { language } = plan.request;
    if (language !== plan.ticket.language || language !== workflow.triage?.language
        || language !== read(paths.ticket).language) throw Error(promptText(language).changed);
    finish('pending');
    const request = {
      language,
      identity: 'description:' + description, role: 'Quick', tier: 'Quick', name,
      changeDir: join(cwd, 'openspec/changes', name), previous: null,
      remaining: { repairs: 0, costMicros: plan.limits.initialCostMicros },
      ...codexArgs(row),
    };
    let reply;
    try {
      reply = dispatchProvider({ provider: plan.preview.executors.Quick }, request, { cwd, timeout: options.timeout });
    } catch (error) {
      const output = finish('uncertain');
      if (error.diagnostic) output.diagnostic = { provider: plan.preview.executors.Quick, role: 'Quick', ...error.diagnostic };
      return output;
    }
    return finish('quick', reply);
  } finally {
    end();
  }
}

function launch(name, paths, options) {
  const result = runAgents(['run', name, paths.providers, paths.limits], {
    ...options, providers: true, commandPrefix: INSTALLED_PREFIX,
    start: (args, internal) => workflow(args, { ...options, ...internal, commandPrefix: INSTALLED_PREFIX }),
  });
  if (result.phase === 'review') {
    result.next = '/opsx:review ' + name + ' → ' + INSTALLED_PREFIX + 'prompt --continue ' + name;
  }
  return result;
}

export function continuePrompt(name, options) {
  const t = promptText(storedLanguage(options.cwd, name) ?? detectLanguage('', options.cwd));
  const paths = pathsFor(options.cwd, name, t);
  if (!info(paths.agents) || !info(paths.ticket) || read(paths.ticket).tier === 'Quick') {
    throw Error(t.missing);
  }
  const output = launch(name, paths, options);
  return { ...output, name, message: guidance(output, t) };
}

// What would refuse the launch after the user confirms is checked at every step before it, without writing anything:
// a name that an existing task or change already uses, and Factory state that Git tracks or cannot hold.
function projectBlock(plan, cwd) {
  if (plan.phase === 'unavailable' || !plan.request) return;
  const { name, language } = plan.request;
  const t = promptText(language);
  const block = (reason, message, extra) => ({ phase: 'project-blocked', reason, request: plan.request,
    message: message + ' ' + t.notStarted + (extra?.next ? '\n' + extra.next : ''), ...extra });
  const issue = factoryStoreIssue(cwd);
  if (issue === 'NO_GIT') return block(issue, t.noGit);
  if (issue === 'STATE_LINKED') return block(issue, t.stateLinked);
  if (issue === 'STATE_TRACKED') {
    return block(issue, t.stateTracked, { next: 'git rm -r --cached .agents/factory && git commit -m "Stop tracking Factory state"' });
  }
  if (validName(name) && exists(cwd, name)) {
    const suggestedName = freeName(cwd, name);
    const free = validName(suggestedName) ? ' ' + t.freeName + ' ' + suggestedName + '.' : '';
    return block('NAME_TAKEN', t.nameTaken + ' ' + name + '.' + free, validName(suggestedName) ? { suggestedName } : {});
  }
}

export function promptStep(input, options) {
  const { cwd, prepareStore } = options;
  const plan = planPrompt(input, cwd);
  const project = projectBlock(plan, cwd);
  if (project) return project;
  if (!plan.preview) return plan;
  const t = promptText(plan.request.language);
  const { ticket, limits, confirmation, binaryDigest, ...publicPlan } = plan;
  if (plan.phase === 'over-budget') return publicPlan;
  if (input.confirm !== confirmation || (input.analysisDecision && !plan.request.analysisDecision)) {
    if (input.confirm !== undefined) publicPlan.message = t.changed + '\n' + plan.message;
    return { ...publicPlan, confirmation };
  }
  const { name } = plan.request;
  if (ticket.design) checkDesignPath(cwd, ticket.language);
  const paths = freshPaths(cwd, name, t);
  if (ticket.design && readHold(cwd, name)) return { name, phase: 'held', message: INSTALLED_PREFIX + 'resume ' + name };
  providerTimeout(options.timeout);
  const blocked = checkAccess(plan, cwd);
  if (blocked) return blocked;
  prepareStore(cwd);
  execFileSync('git', ['check-ignore', '--quiet', '--', paths.ticket], { cwd, stdio: 'ignore' });
  if (ticket.design) return withDesign(plan, options);
  return startApproved(plan, paths, options);
}

function checkAccess(plan, cwd) {
  const routes = Object.fromEntries(Object.entries(plan.preview.executors).map(([role, provider]) => [role, { provider }]));
  return preflight(routes, cwd, plan.request.language);
}

function exists(cwd, name) {
  const store = join(cwd, '.agents/factory');
  return [join(store, 'prompts', name), join(store, 'workflows', name + '.json'), join(store, 'agents', name + '.json'),
    join(cwd, 'openspec/changes', name)].some(path => info(path));
}

function freshPaths(cwd, name, t) {
  const paths = pathsFor(cwd, name, t);
  if (exists(cwd, name)) throw Error(t.exists + ' factory status ' + name);
  return paths;
}

async function withDesign(plan, options) {
  const { cwd } = options;
  const { name } = plan.request;
  const t = promptText(plan.request.language);
  const end = markRunning(cwd, name, 'run');
  let capture;
  try {
    capture = await captureDesign(plan.ticket.design, name, { ...options, language: plan.request.language });
  } catch (error) {
    const reason = error instanceof FigmaError ? error.message : t.designFailed;
    return { phase: 'design-blocked', request: plan.request, message: reason + ' ' + t.blocked };
  } finally { end(); }
  // The model, limits, source image or approval may have changed during I/O.
  const refreshed = planPrompt(plan.request, cwd);
  if (refreshed.confirmation !== plan.confirmation) return promptStep(plan.request, options);
  if (readHold(cwd, name)) return { name, phase: 'held', message: INSTALLED_PREFIX + 'resume ' + name };
  return checkAccess(refreshed, cwd) ?? startApproved(refreshed, freshPaths(cwd, name, t), options, capture);
}

// The design agent adds its decisions to the brief that was just saved, before intake freezes the design, and what it
// cost comes off the run ceiling. Whatever it does or fails to do, the run starts: the brief as captured is enough.
function designAgent(plan, saved, capture, options) {
  const { cwd } = options;
  const { name } = plan.request;
  const { language } = plan.ticket;
  const end = markRunning(cwd, name, 'run');
  let made;
  try {
    made = runDesignAgent(plan, { cwd, timeout: options.timeout, name });
  } catch {
    // A help that breaks is a warning, not the end of a task the person already approved and paid the capture for.
    made = { reason: 'INTERNAL_ERROR', spent: 0 };
  } finally { end(); }
  let warnings;
  if (made.decisions) {
    const next = withDecisions(capture, name, language, made.decisions);
    writeFileSync(join(cwd, 'openspec/changes', name, 'design-brief.md'), next.brief, { mode: 0o600 });
    warnings = next.warnings;
  } else warnings = withFailure(capture, language, made.reason).warnings;
  const { limits, takenMicros } = ceilingAfter(plan.limits, made.spent);
  const known = made.usage && (made.usage.tokens !== null || made.usage.costMicros !== null || takenMicros > 0);
  return { design: { ...saved, warnings, ...(known && { agent: { ...made.usage, takenMicros } }) }, limits };
}

function agentLine(agent, limits, language) {
  return fillDesign(designMessages[language].agentSpent, agent.tokens ?? '?',
    agent.costMicros === null ? '?' : dollars(agent.costMicros), dollars(limits.costMicros));
}

function startApproved(plan, paths, options, capture) {
  const { cwd } = options;
  const { ticket, request: { name } } = plan;
  let { limits } = plan;
  const t = promptText(ticket.language);
  mkdirSync(paths.base, { recursive: true, mode: 0o700 });
  mkdirSync(paths.dir, { mode: 0o700 });
  let design;
  if (capture) {
    try { design = { source: ticket.design.source, ...saveDesign(cwd, name, capture, ticket.language) }; }
    catch (error) {
      rmdirSync(paths.dir);
      throw error;
    }
    try { ({ design, limits } = designAgent(plan, design, capture, options)); }
    catch (error) {
      // Nothing of this task exists yet except the brief just saved: take it back so the same name can be used again.
      rmSync(join(cwd, 'openspec/changes', name), { recursive: true, force: true });
      rmdirSync(paths.dir);
      throw error;
    }
  }
  write(paths.ticket, ticket);
  write(paths.limits, limits);
  write(paths.providers, Object.fromEntries(Object.entries(plan.preview.executors).map(([role, provider]) => [role, { provider }])));
  const { analysisDecision } = plan.request;
  const enhanced = analysisDecision?.answer === 'yes';
  const { phasePlan } = plan.preview;
  const cycle = plan.preview.cycle;
  const prompt = phasePlan || enhanced || cycle
    ? { limits, ...(cycle && { cycle, binaryDigest: plan.binaryDigest, automation: plan.preview.automation }), ...(phasePlan && { phasePlan }), ...(analysisDecision && { analysisDecision }) } : limits;
  const intake = workflow(['intake', name, paths.ticket], { cwd, commandPrefix: INSTALLED_PREFIX, prompt, design });
  if (intake.tier !== ticket.tier || intake.failed) throw Error(t.changed);
  const result = ticket.tier === 'Quick' ? quickRun({ ...plan, limits }, paths, options)
    : launch(name, paths, { ...options, prechecked: true, confirmedPlan: phasePlan,
      ...(enhanced && { confirmedAnalysis: analysisDecision }) });
  const message = design ? [t.saved + ' ' + design.brief, ...design.warnings,
    ...(design.agent ? [agentLine(design.agent, limits, ticket.language)] : []), guidance(result, t)].join('\n') : guidance(result, t);
  return { ...result, name, message, ...(design && { design }) };
}

function action(line, keys, t) {
  const value = line.normalize('NFC').toLowerCase();
  return keys.find(key => key.toLowerCase() === value || t[key]?.toLowerCase() === value
    || (['yes', 'no', 'cancel'].includes(key) && promptText('uk')[key] === value));
}

function answer(step, line, t) {
  const { choices, suggested, field } = step;
  if (!line && suggested !== undefined) return suggested;
  if (choices) {
    const choice = action(line, choices, t) ?? (/^[1-9]\d*$/.test(line) ? choices[Number(line) - 1] : undefined);
    if (choice === undefined) throw Error(t.badChoice);
    return choice;
  }
  if (field === 'ceilingUsd') return usdCeiling(promptAmount(line, t)).ceilingUsd;
  if (field === 'designSource') return action(line, ['project', 'none'], designMessages[step.request.language]) ?? line;
  if (!/^\d+$/.test(line)) throw Error(t.integer);
  return Number(line);
}

async function interactive(description, options) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity });
  const lines = rl[Symbol.asyncIterator]();
  async function ask(text) {
    process.stdout.write(text + ' ');
    const { value, done } = await lines.next();
    return done ? 'cancel' : value.trim();
  }
  let t = promptText(detectLanguage('', options.cwd));
  const cancel = line => action(line, ['cancel'], t);
  try {
    const task = description ?? await ask(t.describe);
    const language = detectLanguage(task, options.cwd);
    t = promptText(language);
    if (cancel(task)) return { cancelled: t.cancelled };
    let request = { description: task, language };
    while (true) {
      const step = await promptStep(request, options);
      if (['unavailable', 'auth-blocked', 'project-blocked'].includes(step.phase)) return step;
      request = step.request;
      if (step.phase === 'question') {
        const choices = step.choices?.map((item, i) => (i + 1) + ') ' + (t[item] ?? item)).join('  ') ?? '';
        const line = await ask([step.message, choices, step.suggested === undefined ? '' : '[' + (t[step.suggested] ?? step.suggested) + ']'].filter(Boolean).join(' '));
        if (cancel(line)) return { cancelled: t.cancelled };
        try {
          const value = answer(step, line, t);
          const updated = { ...request, answers: { ...request.answers, [step.field]: value } };
          planPrompt(updated, options.cwd);
          request = updated;
        } catch (error) { console.error(error.message); }
        continue;
      }
      const choosingAnalysis = step.phase === 'analysis-decision';
      const commands = ['ceiling', 'source', 'edit', 'scope', 'cancel'];
      const menu = commands.map(key => t[key] + ' (' + (key === 'ceiling' ? 'usd' : key) + ')').join(', ');
      const prompt = choosingAnalysis ? step.message : step.message + '\n'
        + (step.confirmation ? t.run + ' (' + t.yes + ')? ' : '') + menu;
      const raw = await ask(prompt);
      const line = action(raw, [...commands, 'yes', 'no'], t) ?? raw.toLowerCase();
      if (cancel(line)) return { cancelled: t.cancelled };
      if (line === 'scope') {
        const description = await ask(t.clarify);
        if (cancel(description)) return { cancelled: t.cancelled };
        request = { name: request.name, language: request.language, description, answers: { mode: request.answers.mode, ceilingUsd: request.answers.ceilingUsd } };
        continue;
      }
      if (choosingAnalysis) {
        if (['yes', 'no'].includes(line)) {
          request.analysisDecision = { offerDigest: step.offer.offerDigest, answer: line };
        }
        continue;
      }
      if (step.phase === 'over-budget' && request.analysisDecision?.answer === 'yes' && line === 'no') {
        request.analysisDecision.answer = 'no';
        continue;
      }
      if (['no', ''].includes(line)) return { cancelled: t.cancelled };
      if (step.confirmation && line === 'yes') {
        const result = await promptStep({ ...request, confirm: step.confirmation }, options);
        if (!result.request || result.phase === 'project-blocked') return result;
        request = result.request;
        if (result.phase === 'design-blocked') {
          const keys = ['retry', 'source', 'cancel'];
          const next = action(await ask(result.message + '\n' + keys.map(k => t[k] + ' (' + k + ')').join(', ')), keys, t);
          if (!['source', 'retry'].includes(next)) return { cancelled: t.cancelled };
          delete request.analysisDecision;
          if (next === 'source') request.answers.designSource = '';
          continue;
        }
        console.log(t.changed);
      } else if (line === 'source') {
        request.answers.designSource = '';
        if (request.answers.tier === 'Quick') delete request.answers.tier;
        delete request.analysisDecision;
      } else if (line === 'usd' || line === 'ceiling') {
        const amount = await ask(t.cap);
        if (cancel(amount)) return { cancelled: t.cancelled };
        try {
          request.answers.ceilingUsd = usdCeiling(promptAmount(amount, t)).ceilingUsd;
          delete request.analysisDecision;
        } catch (error) { console.error(error.message); }
      } else if (line === 'edit') {
        request.answers = { mode: 'guided' };
        delete request.analysisDecision;
      }
    }
  } finally { rl.close(); }
}

export async function promptCommand(description, opts, options) {
  if (description !== undefined && (opts.continue !== undefined || opts.json)) {
    throw Error(promptText(detectLanguage(description, options.cwd)).bad + ' · --json / --continue NAME');
  }
  if (opts.progress && opts.json) {
    // The cycle is synchronous. Keep pipe failures local to the optional journal observer.
    options = { ...options, progress: line => writeSync(2, line + '\n') };
  }
  if (opts.resumeSynthesis) {
    if (!opts.continue || !opts.json || opts.adaptive || opts.reviewBaseline) {
      throw Error('Use --resume-synthesis with --continue NAME --json');
    }
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => !['reconciliation', 'confirm'].includes(key))
        || (input.confirm !== undefined && (typeof input.confirm !== 'string' || !/^[a-f0-9]{64}$/.test(input.confirm)))) {
      throw Error('Invalid synthesis continuation');
    }
    options = { ...options, resumeSynthesis: input };
  }
  if (opts.reviewBaseline) {
    if (!opts.continue || opts.adaptive) throw Error('Use --review-baseline with --continue NAME');
    options = { ...options, reviewBaseline: opts.reviewBaseline };
  }
  if (opts.raiseCeiling !== undefined) {
    if (opts.continue === undefined || opts.adaptive || opts.resumeSynthesis || opts.reviewBaseline || opts.unmeasuredCost !== undefined) {
      throw Error('Use --raise-ceiling with --continue NAME only');
    }
    const t = promptText(storedLanguage(options.cwd, opts.continue) ?? detectLanguage('', options.cwd));
    options = { ...options, raiseCeiling: promptAmount(opts.raiseCeiling, t) };
  }
  if (opts.unmeasuredCost !== undefined) {
    if (opts.continue === undefined || opts.adaptive || opts.resumeSynthesis || opts.reviewBaseline) {
      throw Error('Use --unmeasured-cost with --continue NAME only');
    }
    // The estimate of one call is an amount in USD; "unlimited" is a ceiling, never a cost.
    const t = promptText(storedLanguage(options.cwd, opts.continue) ?? detectLanguage('', options.cwd));
    if (opts.unmeasuredCost === 'unlimited') throw Error(t.amount);
    options = { ...options, unmeasuredCost: promptAmount(opts.unmeasuredCost, t) };
  }
  if (opts.adaptive) {
    if (!opts.continue || !opts.json) throw Error('Use --adaptive with --continue NAME --json');
    const extension = JSON.parse(readFileSync(0, 'utf8'));
    if (!extension || typeof extension.feedback !== 'string' || !extension.feedback.trim()
        || extension.feedback.length > 4096 || !Number.isFinite(extension.ceilingUsd)) throw Error('Invalid adaptive continuation');
    options = { ...options, extension };
  }
  let input;
  if (opts.json && opts.continue === undefined) {
    try { input = JSON.parse(readFileSync(0, 'utf8')); }
    catch { throw Error(promptText(detectLanguage('', options.cwd)).bad + ' · JSON'); }
  }
  const result = opts.continue !== undefined ? continuePrompt(opts.continue, options) : opts.json
    ? await promptStep(input, options)
    : await interactive(description, options);
  if (result.cancelled) return console.log(result.cancelled);
  if (opts.json) console.log(JSON.stringify(launchReport(result, options.cwd)));
  else {
    const language = result.request?.language ?? storedLanguage(options.cwd, result.name) ?? detectLanguage(description, options.cwd);
    const t = promptText(language);
    if (result.name) console.log(result.name);
    console.log(result.message);
    if (result.diagnostic) {
      const { provider, role, reason, exitCode, deniedTools } = result.diagnostic;
      console.log([provider, role, reason, exitCode, deniedTools?.join(',')].filter(value => value != null).join(' · '));
    }
    if (result.usd) console.log(t.spent + ' ' + (result.usd.spentUsd === null ? t.unknown : '$' + result.usd.spentUsd)
      + ', ' + t.ceiling + ' ' + (result.usd.ceilingUsd === 'unlimited' ? 'unlimited' : '$' + result.usd.ceilingUsd) + '.');
    if (result.codexProjection) console.log(projectionText(result.codexProjection, language));
    if (result.usd?.codexEstimatedUsd != null) {
      console.log('Codex · ' + t.estimate + ' $' + result.usd.codexEstimatedUsd + '.');
    }
    if (result.learningSuggestion || result.learningWarning) {
      const { printLearning } = await import('../bin/factory-learning.js');
      printLearning(result, console.log);
    }
  }
  if (result.refusal || !['question', 'analysis-decision', 'preview', 'over-budget', 'quick', 'review', 'verify', 'human-pr',
    'synthesis-preview', 'synthesis-reconciliation'].includes(result.phase)) process.exitCode = 1;
}
