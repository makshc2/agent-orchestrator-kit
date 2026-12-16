import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { planPrompt } from './factory-prompt-plan.mjs';
import { captureDesign, checkDesignPath, saveDesign } from './factory-design.mjs';
import { FigmaError } from '../bin/figma.js';
import { runAgents } from './factory-agents.mjs';
import { dispatchProvider } from './factory-providers.mjs';
import { recordQuickCall, workflow } from './factory-workflow.mjs';
import { INSTALLED_PREFIX, markRunning, readHold, validName } from './factory-status.mjs';
import { spending, usdMicros } from './factory-usd.mjs';
import { codexCostMicros } from '../bin/openai-cost-estimate.js';

const info = path => lstatSync(path, { throwIfNoEntry: false });
const write = (file, data) => writeFileSync(file, JSON.stringify(data) + '\n', { mode: 0o600, flag: 'wx' });
const read = file => JSON.parse(readFileSync(file, 'utf8'));

function pathsFor(cwd, name) {
  if (!validName(name)) throw Error('Некоректна назва задачі.');
  const store = join(cwd, '.agents/factory');
  const base = join(store, 'prompts');
  const dir = join(base, name);
  for (const path of [join(cwd, '.agents'), store, base, dir, join(store, 'agents'), join(store, 'workflows')]) {
    if (info(path)?.isDirectory() === false) throw Error('Перевірте каталоги Factory.');
  }
  const files = {
    providers: join(dir, 'providers.json'), limits: join(dir, 'limits.json'), ticket: join(dir, 'ticket.json'),
    workflow: join(store, 'workflows', name + '.json'), agents: join(store, 'agents', name + '.json'),
  };
  if (Object.values(files).some(file => info(file)?.isFile() === false)) throw Error('Некоректний файл Factory.');
  return { base, dir, ...files };
}

function guidance(output) {
  if (output.usd?.spentUsd === null) {
    return 'Вартість виклику невідома. Перевірте результат і витрати у провайдера. Наступний виклик зупинено. Як діяти далі?';
  }
  if (output.phase === 'uncertain') return 'Витрати записано, але результат не підтверджено. Перевірте його без повторного запуску.';
  if (output.phase === 'budget') {
    return output.usd?.remainingUsd === 0
      ? 'Вичерпано стелю витрат. Подальші виклики зупинено. Як діяти далі?'
      : 'Вичерпано ліміт спроб. Перевірте результат перед продовженням.';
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
    const pricing = plan.preview.codexPricing;
    const pendingEstimate = pricing && { ...pricing, roles: ['Quick'], estimatedMicros: null };
    const pending = { usd: spending(plan.limits, null, pendingEstimate),
      ...(pendingEstimate && { codexEstimate: pendingEstimate }) };
    recordQuickCall(paths.workflow, { phase: 'pending', ...pending });
    const request = {
      identity: 'description:' + description, role: 'Quick', tier: 'Quick', name,
      changeDir: join(cwd, 'openspec/changes', name), previous: null,
      remaining: { repairs: 0, costMicros: plan.limits.initialCostMicros },
      ...(pricing && { codexModel: pricing.model }),
    };
    let output;
    try {
      const reply = dispatchProvider({ provider: plan.preview.executors.Quick }, request, { cwd });
      const { tokens } = reply;
      const estimate = pricing && { ...pendingEstimate, estimatedMicros: codexCostMicros(reply, pricing) };
      const costMicros = reply.costMicros ?? estimate?.estimatedMicros ?? null;
      const phase = costMicros === null || costMicros > plan.limits.costMicros ? 'budget' : 'quick';
      output = { phase, usage: { tokens, costMicros }, usd: spending(plan.limits, costMicros, estimate),
        ...(estimate && { codexEstimate: estimate }), next: INSTALLED_PREFIX + 'resume ' + name };
    } catch {
      output = { phase: 'uncertain', ...pending };
    }
    recordQuickCall(paths.workflow, output);
    return output;
  } finally {
    end();
  }
}

function launch(name, paths, options) {
  const result = runAgents(['run', name, paths.providers, paths.limits], {
    ...options, providers: true, commandPrefix: INSTALLED_PREFIX,
    start: args => workflow(args, { ...options, commandPrefix: INSTALLED_PREFIX }),
  });
  if (result.phase === 'review') {
    result.next = '/opsx:review ' + name + ' → ' + INSTALLED_PREFIX + 'prompt --continue ' + name;
  }
  return result;
}

export function continuePrompt(name, options) {
  const paths = pathsFor(options.cwd, name);
  if (!info(paths.agents) || !info(paths.ticket) || read(paths.ticket).tier === 'Quick') {
    throw Error('Немає збереженого запуску Standard або Strict.');
  }
  const output = launch(name, paths, options);
  return { ...output, name, message: guidance(output) };
}

export function promptStep(input, options) {
  const { cwd, prepareStore } = options;
  const plan = planPrompt(input, cwd);
  if (!plan.preview) return plan;
  const { ticket, limits, confirmation, ...publicPlan } = plan;
  if (plan.phase === 'over-budget') return publicPlan;
  if (input.confirm !== confirmation) {
    if (input.confirm !== undefined) publicPlan.message = 'Налаштування змінилися. Підтвердьте новий план.\n' + plan.message;
    return { ...publicPlan, confirmation };
  }
  const { name } = plan.request;
  if (ticket.design) checkDesignPath(cwd);
  const paths = freshPaths(cwd, name);
  if (ticket.design && readHold(cwd, name)) return { name, phase: 'held', message: INSTALLED_PREFIX + 'resume ' + name };
  prepareStore(cwd);
  execFileSync('git', ['check-ignore', '--quiet', '--', paths.ticket], { cwd, stdio: 'ignore' });
  if (ticket.design) return withDesign(plan, options);
  return startApproved(plan, paths, options);
}

function freshPaths(cwd, name) {
  const paths = pathsFor(cwd, name);
  if ([paths.dir, paths.workflow, paths.agents, join(cwd, 'openspec/changes', name)].some(path => info(path))) {
    throw Error('Задача вже існує. Перевірте factory status ' + name + '. Повторного запуску не було.');
  }
  return paths;
}

async function withDesign(plan, options) {
  const { cwd } = options;
  const { name } = plan.request;
  const end = markRunning(cwd, name, 'run');
  let capture;
  try {
    capture = await captureDesign(plan.ticket.design, name, options);
  } catch (error) {
    const reason = error instanceof FigmaError ? error.message : 'Не вдалося отримати макет. Перевірте з’єднання, права доступу та джерело.';
    return { phase: 'design-blocked', request: plan.request, message: reason + ' Виклики агентів не розпочато. Оновіть план або виберіть інше джерело.' };
  } finally { end(); }
  // The model, limits, source image or approval may have changed during I/O.
  const refreshed = planPrompt(plan.request, cwd);
  if (refreshed.confirmation !== plan.confirmation) return promptStep(plan.request, options);
  if (readHold(cwd, name)) return { name, phase: 'held', message: INSTALLED_PREFIX + 'resume ' + name };
  return startApproved(refreshed, freshPaths(cwd, name), options, capture);
}

function startApproved(plan, paths, options, capture) {
  const { cwd } = options;
  const { ticket, limits, request: { name } } = plan;
  mkdirSync(paths.base, { recursive: true, mode: 0o700 });
  mkdirSync(paths.dir, { mode: 0o700 });
  let design;
  if (capture) {
    try { design = { source: ticket.design.source, ...saveDesign(cwd, name, capture) }; }
    catch (error) {
      rmdirSync(paths.dir);
      throw error;
    }
  }
  write(paths.ticket, ticket);
  write(paths.limits, limits);
  write(paths.providers, Object.fromEntries(Object.entries(plan.preview.executors).map(([role, provider]) => [role, { provider }])));
  const { analysisDecision } = plan.request;
  const enhanced = analysisDecision?.answer === 'yes';
  const prompt = enhanced ? { limits, analysisDecision } : limits;
  const intake = workflow(['intake', name, paths.ticket], { cwd, commandPrefix: INSTALLED_PREFIX, prompt, design });
  if (intake.tier !== ticket.tier || intake.failed) throw Error('План змінився під час підготовки. Запуск зупинено.');
  const result = ticket.tier === 'Quick' ? quickRun(plan, paths, options)
    : launch(name, paths, { ...options, confirmedPricing: plan.preview.codexPricing,
      ...(enhanced && { confirmedAnalysis: analysisDecision }) });
  const message = design ? ['Дизайн збережено в ' + design.brief, ...design.warnings, guidance(result)].join('\n') : guidance(result);
  return { ...result, name, message, ...(design && { design }) };
}

function answer(step, line) {
  const { choices, suggested, field } = step;
  if (!line && suggested !== undefined) return suggested;
  if (choices) {
    const choice = choices.find(item => item.toLowerCase() === line.toLowerCase()) ?? choices[Number(line) - 1];
    if (choice === undefined) throw Error('Виберіть один з варіантів.');
    return choice;
  }
  if (field === 'ceilingUsd') return usdMicros(line) / 1e6;
  if (field === 'designSource') return line;
  if (!/^\d+$/.test(line)) throw Error('Введіть ціле число.');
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
  const cancel = line => ['cancel', 'скасувати'].includes(line.toLowerCase());
  try {
    const task = description ?? await ask('Опишіть задачу.');
    if (cancel(task)) return null;
    let request = { description: task };
    while (true) {
      const step = await promptStep(request, options);
      if (step.phase === 'unavailable') return step;
      request = step.request;
      if (step.phase === 'question') {
        const choices = step.choices?.map((item, i) => (i + 1) + ') ' + item).join('  ') ?? '';
        const line = await ask([step.message, choices, step.suggested === undefined ? '' : '[' + step.suggested + ']'].filter(Boolean).join(' '));
        if (cancel(line)) return null;
        try {
          const value = answer(step, line);
          const updated = { ...request, answers: { ...request.answers, [step.field]: value } };
          planPrompt(updated, options.cwd);
          request = updated;
        } catch (error) { console.error(error.message); }
        continue;
      }
      const choosingAnalysis = step.phase === 'analysis-decision';
      const prompt = choosingAnalysis ? step.message : step.message + '\n' + (step.confirmation ? 'Запустити (так)? ' : '')
        + 'Стеля (usd), джерело дизайну (source), налаштування (edit), опис (scope) або скасувати (cancel).';
      const line = (await ask(prompt)).toLowerCase();
      if (cancel(line)) return null;
      if (line === 'scope') {
        const description = await ask('Уточніть опис задачі.');
        if (cancel(description)) return null;
        request = { name: request.name, description, answers: { mode: request.answers.mode, ceilingUsd: request.answers.ceilingUsd } };
        continue;
      }
      if (choosingAnalysis) {
        if (['так', 'yes', 'ні', 'no'].includes(line)) {
          request.analysisDecision = { offerDigest: step.offer.offerDigest, answer: ['так', 'yes'].includes(line) ? 'yes' : 'no' };
        }
        continue;
      }
      if (step.phase === 'over-budget' && request.analysisDecision?.answer === 'yes' && ['ні', 'no'].includes(line)) {
        request.analysisDecision.answer = 'no';
        continue;
      }
      if (['no', 'ні', ''].includes(line)) return null;
      if (step.confirmation && ['так', 'yes'].includes(line)) {
        const result = await promptStep({ ...request, confirm: step.confirmation }, options);
        if (!result.request) return result;
        request = result.request;
        if (result.phase === 'design-blocked') {
          const next = await ask(result.message + '\nОновити план (retry), інше джерело (source) або скасувати (cancel).');
          if (!['source', 'retry'].includes(next)) return null;
          delete request.analysisDecision;
          if (next === 'source') request.answers.designSource = '';
          continue;
        }
        console.log('План змінився. Перевірте його ще раз.');
      } else if (line === 'source') {
        request.answers.designSource = '';
        if (request.answers.tier === 'Quick') delete request.answers.tier;
        delete request.analysisDecision;
      } else if (line === 'usd') {
        const amount = await ask('Нова стеля в доларах лише для цієї задачі?');
        if (cancel(amount)) return null;
        try {
          request.answers.ceilingUsd = usdMicros(amount) / 1e6;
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
    throw Error('Використовуйте окремо опис, --json (stdin) або --continue NAME.');
  }
  const result = opts.continue !== undefined ? continuePrompt(opts.continue, options) : opts.json
    ? await promptStep(JSON.parse(readFileSync(0, 'utf8')), options)
    : await interactive(description, options);
  if (!result) return console.log('Скасовано.');
  if (opts.json) console.log(JSON.stringify(result));
  else {
    if (result.name) console.log(result.name);
    console.log(result.message);
    if (result.usd) console.log('Враховано ' + (result.usd.spentUsd === null ? 'невідомо' : '$' + result.usd.spentUsd)
      + ', стеля $' + result.usd.ceilingUsd + '.');
    if (result.usd?.codexEstimatedUsd != null) {
      console.log('З них оцінка Codex (' + result.codexEstimate.model + ') за токенами — $' + result.usd.codexEstimatedUsd + '.');
    }
    if (result.learningSuggestion || result.learningWarning) {
      const { printLearning } = await import('../bin/factory-learning.js');
      printLearning(result, console.log);
    }
  }
  if (!['question', 'analysis-decision', 'preview', 'over-budget', 'quick', 'review', 'verify'].includes(result.phase)) process.exitCode = 1;
}
