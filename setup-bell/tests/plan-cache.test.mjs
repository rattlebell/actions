import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { createSandbox, readActionFile, runScript } from './sandbox.mjs';

const baseLockfile = {
  formatVersion: 2,
  packages: { bell_example_shout: { source: 'registry', version: '0.1.1' } },
  toolchain: { compiler: { distribution: 'rattle-foundation', version: '0.1.0', target: 'x86_64-linux' } },
  macToolchain: { compiler: { distribution: 'rattle-foundation', version: '0.1.0', target: 'arm64-macos' } },
};
const otherPackages = { bell_example_shout: { source: 'registry', version: '0.2.0' } };
const otherToolchain = { compiler: { distribution: 'rattle-foundation', version: '0.2.0' } };

const storeOutputs = ['store-path', 'store-key', 'store-restore-key'];
const toolchainOutputs = ['toolchain-path', 'toolchain-key'];

const planCache = (testContext, { lockfile = JSON.stringify(baseLockfile), environment = {} } = {}) => {
  const sandbox = createSandbox(testContext);

  if (lockfile !== null) {
    writeFileSync(path.join(sandbox.workspacePath, 'rattlebell.lock'), lockfile);
  }

  const run = runScript(sandbox, 'plan-cache.sh', {
    SETUP_BELL_CACHE: 'true',
    SETUP_BELL_CACHE_TOOLCHAIN: 'true',
    SETUP_BELL_WORKING_DIRECTORY: '.',
    RUNNER_OS: 'Linux',
    RUNNER_ARCH: 'X64',
    ...environment,
  });
  const outputs = Object.fromEntries(
    run.outputLines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

  return { ...run, outputs };
};

const planOutputs = (testContext, options) => {
  const run = planCache(testContext, options);
  assert.equal(run.status, 0, run.errorLog);
  assert.equal(run.errorLog, '');

  return run.outputs;
};

const assertWarned = (run, messagePart) => {
  assert.equal(run.status, 0, run.errorLog);
  assert.match(run.errorLog, /^::warning title=setup-bell::[^\r\n]+\n$/);
  assert.ok(run.errorLog.includes(messagePart), run.errorLog);
};

const normalizePath = (writtenPath) =>
  path.posix.normalize(writtenPath.replaceAll('\\', '/')).replace(/\/$/, '').toLowerCase();

const coversPath = (folderPath, filePath) =>
  normalizePath(filePath) === normalizePath(folderPath) ||
  normalizePath(filePath).startsWith(`${normalizePath(folderPath)}/`);

for (const { name, environment, credentialsPath, storePath, compilersPath, skip = false } of [
  {
    name: 'the default home on Linux',
    environment: { HOME: '/home/runner' },
    credentialsPath: '/home/runner/.rattlebell/credentials.json',
    storePath: '/home/runner/.rattlebell/store',
    compilersPath: '/home/runner/.rattlebell/compilers',
    skip: process.platform === 'win32' && 'Git Bash rewrites HOME',
  },
  {
    name: 'the default home on Windows',
    environment: { RUNNER_OS: 'Windows', USERPROFILE: 'C:\\Users\\runneradmin' },
    credentialsPath: 'C:/Users/runneradmin/.rattlebell/credentials.json',
    storePath: 'C:/Users/runneradmin/.rattlebell/store',
    compilersPath: 'C:/Users/runneradmin/.rattlebell/compilers',
  },
  {
    name: 'an absolute RATTLEBELL_HOME',
    environment: { RATTLEBELL_HOME: '/opt/bell' },
    credentialsPath: '/opt/bell/credentials.json',
    storePath: '/opt/bell/store',
    compilersPath: '/opt/bell/compilers',
  },
  {
    name: 'a RATTLEBELL_HOME with a space',
    environment: { RATTLEBELL_HOME: '/opt/bell home' },
    credentialsPath: '/opt/bell home/credentials.json',
    storePath: '/opt/bell home/store',
    compilersPath: '/opt/bell home/compilers',
  },
  {
    name: 'a RATTLEBELL_HOME with a trailing slash',
    environment: { RATTLEBELL_HOME: '/opt/bell/' },
    credentialsPath: '/opt/bell/credentials.json',
    storePath: '/opt/bell/store',
    compilersPath: '/opt/bell/compilers',
  },
  {
    name: 'a RATTLEBELL_HOME with a drive and backslashes',
    environment: { RUNNER_OS: 'Windows', RATTLEBELL_HOME: 'D:\\bell home\\' },
    credentialsPath: 'D:/bell home/credentials.json',
    storePath: 'D:/bell home/store',
    compilersPath: 'D:/bell home/compilers',
  },
]) {
  test(`no cached path ever covers credentials.json: ${name}`, { skip }, (testContext) => {
    const outputs = planOutputs(testContext,{ environment });
    const cachedPaths = Object.entries(outputs)
      .filter(([outputName]) => outputName.endsWith('-path'))
      .map(([, cachedPath]) => cachedPath);

    for (const cachedPath of cachedPaths) {
      assert.equal(coversPath(cachedPath, credentialsPath), false, `${cachedPath} covers ${credentialsPath}`);
    }

    assert.deepEqual(cachedPaths.map(normalizePath), [storePath, compilersPath].map(normalizePath));
  });
}

test('no cached path ever covers credentials.json: action.yml caches the planned paths alone', () => {
  const action = readActionFile('action.yml');

  assert.equal(action.match(/uses: actions\/cache/g).length, 2);
  assert.deepEqual(
    [...action.matchAll(/^\s*path:(.*)$/gm)].map(([, value]) => value.trim()),
    ['${{ steps.cache-plan.outputs.store-path }}', '${{ steps.cache-plan.outputs.toolchain-path }}'],
  );
});

test('the store key changes with the lockfile, and its restore key is its prefix', (testContext) => {
  const outputs = planOutputs(testContext);
  const changed = planOutputs(testContext,{ lockfile: JSON.stringify({ ...baseLockfile, packages: otherPackages }) });

  assert.notEqual(changed['store-key'], outputs['store-key']);
  assert.equal(changed['store-restore-key'], outputs['store-restore-key']);

  for (const plan of [outputs, changed]) {
    assert.notEqual(plan['store-restore-key'], '');
    assert.notEqual(plan['store-restore-key'], plan['store-key']);
    assert.ok(plan['store-key'].startsWith(plan['store-restore-key']));
  }
});

for (const { name, environment } of [
  { name: 'system', environment: { RUNNER_OS: 'macOS' } },
  { name: 'architecture', environment: { RUNNER_ARCH: 'ARM64' } },
]) {
  test(`no cache is shared with another ${name}`, (testContext) => {
    const outputs = planOutputs(testContext);
    const changed = planOutputs(testContext,{ environment });

    assert.notEqual(changed['store-key'], outputs['store-key']);
    assert.notEqual(changed['toolchain-key'], outputs['toolchain-key']);
    assert.equal(changed['store-key'].startsWith(outputs['store-restore-key']), false);
  });
}

for (const { name, change, isSameKey } of [
  { name: 'stays when only the packages change', change: { packages: otherPackages }, isSameKey: true },
  { name: 'changes with toolchain', change: { toolchain: otherToolchain }, isSameKey: false },
  { name: 'changes with macToolchain', change: { macToolchain: otherToolchain }, isSameKey: false },
]) {
  test(`the toolchain key ${name}`, (testContext) => {
    const outputs = planOutputs(testContext);
    const changed = planOutputs(testContext,{ lockfile: JSON.stringify({ ...baseLockfile, ...change }) });

    assert.notEqual(outputs['toolchain-key'], '');
    assert.equal(changed['toolchain-key'] === outputs['toolchain-key'], isSameKey);
  });
}

test('the toolchain cache has no restore key', (testContext) => {
  assert.deepEqual(Object.keys(planOutputs(testContext)), [...storeOutputs, ...toolchainOutputs]);
  assert.deepEqual(
    [...readActionFile('action.yml').matchAll(/^\s*restore-keys:(.*)$/gm)].map(([, value]) => value.trim()),
    ['${{ steps.cache-plan.outputs.store-restore-key }}'],
  );
});

for (const { cache, cacheToolchain, outputNames } of [
  { cache: 'true', cacheToolchain: 'false', outputNames: storeOutputs },
  { cache: 'false', cacheToolchain: 'true', outputNames: toolchainOutputs },
  { cache: 'false', cacheToolchain: 'false', outputNames: [] },
]) {
  test(`cache ${cache} and cache-toolchain ${cacheToolchain} plan [${outputNames.join(', ')}]`, (testContext) => {
    const outputs = planOutputs(testContext,{
      environment: { SETUP_BELL_CACHE: cache, SETUP_BELL_CACHE_TOOLCHAIN: cacheToolchain },
    });

    assert.deepEqual(Object.keys(outputs), outputNames);
  });
}

test('plans for the lockfile of the working directory', (testContext) => {
  const sandbox = createSandbox(testContext);
  mkdirSync(path.join(sandbox.workspacePath, 'my project'));
  writeFileSync(path.join(sandbox.workspacePath, 'my project', 'rattlebell.lock'), JSON.stringify(baseLockfile));

  const run = runScript(sandbox, 'plan-cache.sh', {
    SETUP_BELL_CACHE: 'true',
    SETUP_BELL_CACHE_TOOLCHAIN: 'false',
    SETUP_BELL_WORKING_DIRECTORY: 'my project',
    RUNNER_OS: 'Linux',
    RUNNER_ARCH: 'X64',
  });

  assert.equal(run.status, 0, run.errorLog);
  assert.equal(run.outputLines.length, 3);
});

for (const { name, options, messagePart } of [
  { name: 'there is no lockfile', options: { lockfile: null }, messagePart: 'rattlebell.lock' },
  {
    name: 'the working directory does not exist',
    options: { environment: { SETUP_BELL_WORKING_DIRECTORY: 'missing' } },
    messagePart: '"missing"',
  },
  ...[
    { name: 'relative', home: 'bell/home' },
    { name: 'empty', home: '' },
    { name: 'relative to a drive', home: 'D:bell', os: 'Windows' },
    { name: 'without a drive', home: '\\bell', os: 'Windows' },
    { name: 'with the glob character *', home: '/opt/bell*' },
    { name: 'with the glob character ?', home: '/opt/bell?' },
    { name: 'with the glob character [', home: '/opt/[bell]' },
    { name: 'with .. inside', home: '/opt/../bell' },
    { name: 'with .. at its end', home: '/opt/bell/..' },
    { name: 'with .. on Windows', home: 'D:\\opt\\..\\bell', os: 'Windows' },
    { name: 'with a line break', home: '/opt/bell\n/opt/other' },
    { name: 'with a line break at its end', home: '/opt/bell\n' },
  ].map(({ name: homeName, home, os = 'Linux' }) => ({
    name: `RATTLEBELL_HOME is ${homeName}`,
    options: { environment: { RATTLEBELL_HOME: home, RUNNER_OS: os } },
    messagePart: 'RATTLEBELL_HOME',
  })),
]) {
  test(`warns and caches nothing when ${name}`, (testContext) => {
    const run = planCache(testContext,options);

    assertWarned(run, messagePart);
    assert.deepEqual(run.outputLines, []);
  });
}

for (const { name, lockfile } of [
  { name: 'names no toolchain', lockfile: JSON.stringify({ formatVersion: 2, packages: {} }) },
  { name: 'is no JSON', lockfile: '<<<<<<< HEAD\n' },
]) {
  test(`plans the store alone and warns when the lockfile ${name}`, (testContext) => {
    const run = planCache(testContext,{ lockfile });

    assert.equal(run.status, 0, run.errorLog);
    assert.match(run.errorLog, /^::warning title=setup-bell::.*toolchain/m);
    assert.deepEqual(Object.keys(run.outputs), storeOutputs);
  });
}

for (const { inputName, variableName } of [
  { inputName: 'cache', variableName: 'SETUP_BELL_CACHE' },
  { inputName: 'cache-toolchain', variableName: 'SETUP_BELL_CACHE_TOOLCHAIN' },
]) {
  for (const value of ['yes', 'True', '']) {
    test(`refuses the value "${value}" for ${inputName} and names the input`, (testContext) => {
      const run = planCache(testContext,{ environment: { [variableName]: value } });

      assert.equal(run.status, 1);
      assert.match(run.errorLog, /^::error title=setup-bell::[^\r\n]+\n$/);
      assert.ok(run.errorLog.includes(`input ${inputName} `), run.errorLog);
      assert.deepEqual(run.outputLines, []);
    });
  }
}
