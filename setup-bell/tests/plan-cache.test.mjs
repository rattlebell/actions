import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { assertFailed, assertWarned, createSandbox, readActionValues, runScript, toBashPath } from './sandbox.mjs';

const isWindows = process.platform === 'win32';

const baseLockfile = JSON.parse(readFileSync(new URL('project/rattlebell.lock', import.meta.url), 'utf8'));
const otherPackages = { bell_example_shout: { source: 'registry', version: '0.2.0' } };
const otherToolchain = { compiler: { distribution: 'rattle-foundation', version: '0.2.0' } };

const storeOutputs = ['store-path', 'store-key', 'store-restore-key'];
const toolchainOutputs = ['toolchain-path', 'toolchain-key'];

const planCache = (
  testContext,
  { lockfile = JSON.stringify(baseLockfile), projectFolder = '.', environment = {} } = {},
) => {
  const sandbox = createSandbox(testContext);
  const projectFolderPath = path.join(sandbox.workspacePath, projectFolder);
  mkdirSync(projectFolderPath, { recursive: true });

  if (lockfile !== null) {
    writeFileSync(path.join(projectFolderPath, 'rattlebell.lock'), lockfile);
  }

  return runScript(sandbox, 'plan-cache.sh', {
    SETUP_BELL_CACHE: 'true',
    SETUP_BELL_CACHE_TOOLCHAIN: 'true',
    SETUP_BELL_WORKING_DIRECTORY: projectFolder,
    RUNNER_OS: 'Linux',
    RUNNER_ARCH: 'X64',
    ...environment,
  });
};

const planOutputs = (testContext, options) => {
  const run = planCache(testContext, options);
  assert.equal(run.status, 0, run.errorLog);
  assert.equal(run.errorLog, '');

  return run.outputs;
};

const normalizePath = (writtenPath) =>
  path.posix.normalize(writtenPath.replaceAll('\\', '/')).replace(/\/$/, '').toLowerCase();

for (const { name, environment, homePath, skip = false } of [
  {
    name: 'the default home on Linux',
    environment: { HOME: '/home/runner' },
    homePath: '/home/runner/.rattlebell',
    skip: isWindows && 'Git Bash rewrites HOME',
  },
  {
    name: 'the default home on Windows',
    environment: { RUNNER_OS: 'Windows', USERPROFILE: 'C:\\Users\\runneradmin' },
    homePath: 'C:/Users/runneradmin/.rattlebell',
  },
  {
    name: 'an absolute RATTLEBELL_HOME',
    environment: { RATTLEBELL_HOME: '/opt/bell' },
    homePath: '/opt/bell',
  },
  {
    name: 'a RATTLEBELL_HOME with a space',
    environment: { RATTLEBELL_HOME: '/opt/bell home' },
    homePath: '/opt/bell home',
  },
  {
    name: 'a RATTLEBELL_HOME with a trailing slash',
    environment: { RATTLEBELL_HOME: '/opt/bell/' },
    homePath: '/opt/bell',
  },
  {
    name: 'a RATTLEBELL_HOME with a drive and backslashes',
    environment: { RUNNER_OS: 'Windows', RATTLEBELL_HOME: 'D:\\bell home\\' },
    homePath: 'D:/bell home',
  },
]) {
  test(`no cached path ever covers credentials.json: ${name}`, { skip }, (testContext) => {
    const outputs = planOutputs(testContext, { environment });
    const cachedPaths = Object.entries(outputs)
      .filter(([outputName]) => outputName.endsWith('-path'))
      .map(([, cachedPath]) => cachedPath);

    assert.deepEqual(
      cachedPaths.map(normalizePath),
      [`${homePath}/store`, `${homePath}/compilers`].map(normalizePath),
    );
  });
}

test('no cached path ever covers credentials.json: action.yml caches the planned paths alone', () => {
  assert.equal(readActionValues('uses').length, 2);
  assert.deepEqual(readActionValues('path'), [
    '${{ steps.cache-plan.outputs.store-path }}',
    '${{ steps.cache-plan.outputs.toolchain-path }}',
  ]);
});

test('the store key changes with the lockfile, and its restore key is its prefix', (testContext) => {
  const outputs = planOutputs(testContext);
  const changed = planOutputs(testContext, { lockfile: JSON.stringify({ ...baseLockfile, packages: otherPackages }) });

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
    const changed = planOutputs(testContext, { environment });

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
    const changed = planOutputs(testContext, { lockfile: JSON.stringify({ ...baseLockfile, ...change }) });

    assert.notEqual(outputs['toolchain-key'], '');
    assert.equal(changed['toolchain-key'] === outputs['toolchain-key'], isSameKey);
  });
}

test('the toolchain cache has no restore key', (testContext) => {
  assert.deepEqual(Object.keys(planOutputs(testContext)), [...storeOutputs, ...toolchainOutputs]);
  assert.deepEqual(readActionValues('restore-keys'), ['${{ steps.cache-plan.outputs.store-restore-key }}']);
});

for (const { cache, cacheToolchain, outputNames } of [
  { cache: 'true', cacheToolchain: 'false', outputNames: storeOutputs },
  { cache: 'false', cacheToolchain: 'true', outputNames: toolchainOutputs },
  { cache: 'false', cacheToolchain: 'false', outputNames: [] },
]) {
  test(`cache ${cache} and cache-toolchain ${cacheToolchain} plan [${outputNames.join(', ')}]`, (testContext) => {
    const outputs = planOutputs(testContext, {
      environment: { SETUP_BELL_CACHE: cache, SETUP_BELL_CACHE_TOOLCHAIN: cacheToolchain },
    });

    assert.deepEqual(Object.keys(outputs), outputNames);
  });
}

test('plans for the lockfile of the working directory', (testContext) => {
  // The default home differs with each sandbox, and with it the paths.
  const environment = { RATTLEBELL_HOME: '/opt/bell' };

  assert.deepEqual(
    planOutputs(testContext, { projectFolder: 'my project', environment }),
    planOutputs(testContext, { environment }),
  );
});

test('makes the store and the compilers that stand writable for a restore, and nothing beside them', (testContext) => {
  const homePath = path.join(createSandbox(testContext).folderPath, 'bell home');
  const versionFolderPaths = ['store', 'compilers'].map((name) => path.join(homePath, name, 'example', '0.1.1'));
  const filePaths = versionFolderPaths.map((folderPath) => path.join(folderPath, 'file'));
  const credentialsPath = path.join(homePath, 'credentials.json');

  for (const folderPath of versionFolderPaths) {
    mkdirSync(folderPath, { recursive: true });
  }

  for (const filePath of [...filePaths, credentialsPath]) {
    writeFileSync(filePath, '');
    chmodSync(filePath, 0o444);
  }

  for (const folderPath of versionFolderPaths) {
    chmodSync(folderPath, 0o555);
  }

  const credentialsMode = statSync(credentialsPath).mode;

  planOutputs(testContext, {
    environment: { RATTLEBELL_HOME: toBashPath(homePath), RUNNER_OS: isWindows ? 'Windows' : 'Linux' },
  });

  // The mode of a folder says nothing on Windows.
  for (const writablePath of isWindows ? filePaths : [...versionFolderPaths, ...filePaths]) {
    assert.notEqual(statSync(writablePath).mode & 0o200, 0, `${writablePath} is read-only`);
  }

  assert.equal(statSync(credentialsPath).mode, credentialsMode);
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
    const run = planCache(testContext, options);

    assertWarned(run, messagePart);
    assert.match(run.errorLog, /^[^\r\n]+\n$/);
    assert.deepEqual(run.outputs, {});
  });
}

for (const { name, lockfile } of [
  { name: 'names no toolchain', lockfile: JSON.stringify({ formatVersion: 2, packages: {} }) },
  { name: 'is no JSON', lockfile: '<<<<<<< HEAD\n' },
]) {
  test(`plans the store alone and warns when the lockfile ${name}`, (testContext) => {
    const run = planCache(testContext, { lockfile });

    assertWarned(run, 'toolchain');
    assert.deepEqual(Object.keys(run.outputs), storeOutputs);
  });
}

for (const { inputName, variableName } of [
  { inputName: 'cache', variableName: 'SETUP_BELL_CACHE' },
  { inputName: 'cache-toolchain', variableName: 'SETUP_BELL_CACHE_TOOLCHAIN' },
]) {
  for (const value of ['yes', 'True', '']) {
    test(`refuses the value "${value}" for ${inputName} and names the input`, (testContext) => {
      const run = planCache(testContext, { environment: { [variableName]: value } });

      assertFailed(run, `input ${inputName} `);
    });
  }
}
