// Run from the repository root with dependencies installed. Only the disposable clone is edited.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { captureDiff } from '../bin/rule-diff.js';
import { CHECK_IDS, runCheck } from '../bin/rule-checks.js';
import { scopeIds } from '../bin/hooks/adapters/shared.js';
import { bindSession } from '../bin/hooks/binding.js';
import { runVerification } from '../bin/hooks/workflow/evidence.js';

const cwd = mkdtempSync(join(tmpdir(), 'kit-pilot-'));
const git = (...args) => execFileSync('git', args, {cwd, encoding:'utf8'}).trim();
const cli = (...args) => execFileSync(process.execPath, [resolve('bin/agent-orchestrator.js'), ...args], {cwd, encoding:'utf8'});
try {
  git('clone','--quiet','--no-local','--no-checkout',process.cwd(),'.');
  symlinkSync(resolve('node_modules'), join(cwd,'node_modules'));
  const totals = { filesV1: 0, filesV2: 0, hitsV1: 0, hitsV2: 0, js: 0 };
  for (const [rev, scopes] of [
    ['9827ffd',['bin','test']], ['6c05103',['bin','test']], ['e923e3a',['bin','test']],
    ['cf7c167',['bin','test']], ['7554d4e',['openspec/changes']], ['72b5dc1',['.agents']],
  ]) {
    git('checkout','-q','--detach',rev);
    const base = git('rev-parse','HEAD^');
    for (const scopePath of scopes) {
      const { candidates, gaps } = await captureDiff({cwd,scopePath,base});
      assert.deepEqual(gaps, [], rev);
      const checks = CHECK_IDS.map(id => runCheck(id, candidates));
      const v1 = checks.find(c => c.check === 'trailing-space-v1');
      const v2 = checks.find(c => c.check === 'trailing-space-v2');
      console.log(rev, scopePath, checks);
      totals.filesV1 += v1.eligibleFiles;
      totals.filesV2 += v2.eligibleFiles;
      totals.hitsV1 += v1.findings;
      totals.hitsV2 += v2.findings;
      const js = candidates.filter(c => c.path.endsWith('.js'));
      for (const { check } of [v1, v2]) {
        assert.equal(runCheck(check, js).eligibleFiles, js.length);
      }
      totals.js += js.length;
    }
  }
  console.log(totals);
  assert.equal(totals.hitsV1, 23);
  assert.equal(totals.hitsV2, 0);
  assert.equal(totals.js, 29);
  git('checkout','-q','--detach','cf7c167');
  const registry = 'openspec/knowledge.json';
  copyFileSync(resolve(registry), join(cwd, registry));
  const knowledge = path => cli('knowledge','--role','Implementer','--path',path);
  assert.match(knowledge('bin/agent-orchestrator.js'), /cli-error-isolation/);
  const ledger = knowledge('bin/learning-ledger.js');
  const rules = knowledge('bin/rule-checks.js');
  for (const id of ['ledger-ancestor-ownership', 'ledger-snapshot-validation']) {
    assert.ok(ledger.includes(id) && !rules.includes(id), id);
  }
  // Review lines 29 and 31 respectively. Summaries and grouping are manual.
  const incidents = [
    ['artifact-mutation-evals','review-29','grep prints zero matches but exits with status one.'],
    ['add-rule-enforcement','review-31','Malformed input and missing baselines need distinct exit codes.'],
  ].map(([source,ref,example]) => ({
    source,ref,example,kind:'review',topic:'cli-exit-status',role:'Architect',path:'openspec/changes',
    rule:'Specify both output and exit status in CLI acceptance criteria.',
    reason:'Output alone does not determine shell success.',benefit:'Avoid ambiguous verification steps.',
  }));
  const file = join(cwd,'openspec/learning.json');
  for (const count of [1,2]) {
    writeFileSync(file,JSON.stringify({version:1,incidents:incidents.slice(0,count)}));
    const scan = JSON.parse(cli('learning','scan','--json'));
    console.log(count,'incidents',scan.drafts.length,'drafts');
    assert.equal(scan.drafts.length,count-1);
  }
  rmSync(file);
  git('restore','--',registry);
  const change = 'add-controlled-learning-loop';
  const session = 'pilot-1';
  git('checkout','-q','--detach','6c05103');
  git('checkout','e923e3a','--','test/learning-ledger.test.js');
  const config = join(cwd,'.agents/orchestrator.yaml');
  mkdirSync(join(cwd,'.agents'),{recursive:true});
  writeFileSync(config,'hooks:\n  enabled: true\n  policies:\n    verification:\n      enabled: true\n      mode: observe\n      options: {"timeoutMs":60000}\nverifier:\n  test_command: node --test test/learning-ledger.test.js\n');
  const ids = scopeIds(cwd);
  await bindSession({projectDir:cwd,ids,change,role:'implementer',task:'1.1',session});
  const report = expected => {
    const statuses = JSON.parse(cli('hooks','report','--change',change,'--json')).checks.map(c=>c.status);
    console.log(statuses);
    assert.deepEqual(statuses,[expected]);
  };
  async function verify(expected,reused=false) {
    const result = await runVerification({projectDir:cwd,ids,changeId:change,sessionId:session,agentId:null,taskId:'1.1'});
    console.log('reused',result.reused);
    assert.equal(result.reused,reused);
    report(expected);
  }
  report('UNAVAILABLE');
  await verify('FAIL');
  git('checkout','e923e3a','--','bin/learning-ledger.js','bin/learning.js','bin/project-knowledge.js','bin/agent-orchestrator.js');
  report('STALE');
  await verify('PASS');
  await verify('PASS',true);
} finally {
  rmSync(cwd,{recursive:true,force:true});
}
