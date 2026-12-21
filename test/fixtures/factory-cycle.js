import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { holdFactory } from '../../scripts/factory-status.mjs';
import { readPlan } from '../../scripts/factory.mjs';

// Exercise pause at the plan boundary so tests can inspect or tamper with
// the approved launch before the independent Reviewer gets a turn.
export function pausedPlan(cwd, name) {
  const dir = join(cwd, 'openspec/changes', name);
  mkdirSync(join(dir, 'specs', 'demo'), { recursive: true });
  for (const file of ['proposal.md', 'design.md', 'specs/demo/spec.md']) writeFileSync(join(dir, file), 'Example');
  writeFileSync(join(dir, 'tasks.md'), '- [ ] 1.1 Implement\n- [ ] 1.2 [factory-verify] Verify');
  holdFactory(cwd, name, 'pause');
  return { status: 0, stdout: '{"pass":true,"errors":[]}' };
}

const evidence = name => ({ change: name, scope: 'full', key: 'a'.repeat(16), evidenceId: 'b'.repeat(64), reused: false });

export function verification(cwd) {
  return {
    checkPlan: pausedPlan,
    execute([action, name]) {
      const { digest } = readPlan(join(cwd, 'openspec/changes', name));
      const record = { digest, startedAt: 1, attempts: 0 };
      if (action === 'verify') Object.assign(record, { attempts: 1, passed: true, planDrift: false, evidence: evidence(name) });
      writeFileSync(join(cwd, '.agents/factory', name + '.json'), JSON.stringify(record));
      return record;
    },
    report: name => ({ change: name, checks: [{ ...evidence(name), status: 'PASS' }] }),
  };
}

export const actions = `
  const spec = req.operation === 'spec-review';
  if (req.role === 'Quick' && !fs.existsSync('empty-quick')) {
    fs.mkdirSync(req.changeDir, { recursive: true });
    fs.writeFileSync(req.changeDir + '/tasks.md', '- [x] 1.1 Fix typo');
  }
  const summary = spec ? '1.1 | ✓ | complete\\n1.2 | ✓ | verified' : 'ok';
  if (req.role === 'Implementer') {
    const tasks = req.changeDir + '/tasks.md';
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace('- [ ] 1.1', '- [x] 1.1'));
  }
`;

export function browserReport(file = 'cart.spec.ts') {
  const error = { message: '\x1b[31m  Error: expect(actual).toBe(expected) PRIVATE_LOG', location: { file, line: 42 } };
  const test = { expectedStatus: 'passed', status: 'unexpected', results: [{ retry: 0, status: 'failed', errors: [error] }] };
  return {
    config: { rootDir: 'tests', globalTimeout: 0, projects: [{ timeout: 30000 }] }, errors: [], stats: { expected: 0, unexpected: 1, skipped: 0, flaky: 0 },
    suites: [{ specs: [], suites: [{ specs: [{ file, tests: [test] }] }] }],
  };
}
