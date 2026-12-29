import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { assertFailed, buildEnvironment, createSandbox, readLines, runScript, toBashPath } from './sandbox.mjs';

const curlStandInPath = fileURLToPath(new URL('stand-ins/curl', import.meta.url));

const machines = {
  'linux-x64': { os: 'Linux', architecture: 'X64', archiveName: 'bell-linux-x64.tar.gz' },
  'linux-arm64': { os: 'Linux', architecture: 'ARM64', archiveName: 'bell-linux-arm64.tar.gz' },
  'darwin-x64': { os: 'macOS', architecture: 'X64', archiveName: 'bell-macos-x64.tar.gz' },
  'darwin-arm64': { os: 'macOS', architecture: 'ARM64', archiveName: 'bell-macos-arm64.tar.gz' },
  'win32-x64': { os: 'Windows', architecture: 'X64', archiveName: 'bell-windows-x64.zip' },
};
const machine = machines[`${process.platform}-${process.arch}`];
const isWindows = process.platform === 'win32';

const manifestUrl = 'https://registry.npmjs.org/rattlebell/0.12.0';
const releaseUrl = 'https://github.com/rattlebell/rattlebell/releases/download/cli-v0.12.0';
const checksumsUrl = `${releaseUrl}/SHA256SUMS`;
const archiveUrl = `${releaseUrl}/${machine.archiveName}`;
const wrongChecksum = '0'.repeat(64);

// A full commit, since a branch or a tag could move to another script.
const installScriptPattern = new RegExp(
  `^https://raw\\.githubusercontent\\.com/rattlebell/rattlebell/[0-9a-f]{40}/apps/cli/install\\.${isWindows ? 'ps1' : 'sh'}$`,
);

const createInstallSandbox = (testContext) => {
  const sandbox = createSandbox(testContext);
  const curlPath = path.join(sandbox.commandsPath, 'curl');
  copyFileSync(curlStandInPath, curlPath);
  chmodSync(curlPath, 0o755);

  return { ...sandbox, routesPath: path.join(sandbox.folderPath, 'routes') };
};

const writeRoute = (sandbox, url, { status = 200, body = '', failure }) => {
  const routePath = path.join(sandbox.routesPath, url.replace(/[^A-Za-z0-9.-]/g, '_'));
  mkdirSync(routePath, { recursive: true });
  writeFileSync(path.join(routePath, 'status'), String(status));
  writeFileSync(path.join(routePath, 'body'), body);

  if (failure) {
    writeFileSync(path.join(routePath, 'failure'), failure);
  }
};

const writeManifest = (sandbox, url, manifest) => writeRoute(sandbox, url, { body: JSON.stringify(manifest) });

const createArchive = (sandbox, bellScript) => {
  const sourcePath = path.join(sandbox.folderPath, 'archive');
  const otherFileNames = isWindows ? ['b.cmd', 'rattlebell.cmd'] : ['b', 'rattlebell'];
  mkdirSync(sourcePath);
  writeFileSync(path.join(sourcePath, 'bell'), bellScript, { mode: 0o755 });

  for (const fileName of otherFileNames) {
    const filePath = path.join(sourcePath, fileName);

    if (isWindows) {
      writeFileSync(filePath, '@"%~dp0bell.exe" %*\r\n');
    } else {
      symlinkSync('bell', filePath);
    }
  }

  // The tar of Windows writes a zip, the one of Git does not.
  const [command, options] = isWindows
    ? [path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf']]
    : ['tar', ['-czf']];
  const commandArguments = [...options, machine.archiveName, '-C', 'archive', 'bell', ...otherFileNames];
  const result = spawnSync(command, commandArguments, { cwd: sandbox.folderPath, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);

  return readFileSync(path.join(sandbox.folderPath, machine.archiveName));
};

const writeRelease = (sandbox, { bellScript = '#!/bin/sh\necho 0.12.0\n', checksum } = {}) => {
  const archive = createArchive(sandbox, bellScript);
  const listedChecksum = checksum ?? createHash('sha256').update(archive).digest('hex');
  writeManifest(sandbox, manifestUrl, { name: 'rattlebell', version: '0.12.0' });
  writeRoute(sandbox, archiveUrl, { body: archive });
  writeRoute(sandbox, checksumsUrl, {
    body: `${wrongChecksum}  bell-other-system.tar.gz\n${listedChecksum}  ${machine.archiveName}\n`,
  });
};

const runInstall = (
  sandbox,
  { version = '0.12.0', os = machine.os, architecture = machine.architecture, environment = {} } = {},
) => {
  const requestsPath = path.join(sandbox.folderPath, 'requests');
  writeFileSync(requestsPath, '');

  const run = runScript(sandbox, 'install.sh', {
    SETUP_BELL_VERSION: version,
    RUNNER_OS: os,
    RUNNER_ARCH: architecture,
    CURL_ROUTES_FOLDER: toBashPath(sandbox.routesPath),
    CURL_REQUESTS_FILE: toBashPath(requestsPath),
    ...environment,
  });

  return { ...run, requests: readLines(requestsPath) };
};

for (const { version, requestedManifestUrl } of [
  { version: '0.12.0', requestedManifestUrl: manifestUrl },
  { version: 'latest', requestedManifestUrl: 'https://registry.npmjs.org/rattlebell/latest' },
]) {
  test(`installs the binary of the release for the version ${version} without a request to api.github.com`, (testContext) => {
    const sandbox = createInstallSandbox(testContext);
    writeRelease(sandbox);
    writeManifest(sandbox, requestedManifestUrl, { name: 'rattlebell', version: '0.12.0' });

    const run = runInstall(sandbox, { version });

    assert.equal(run.status, 0, run.errorLog);
    assert.deepEqual(run.requests, [requestedManifestUrl, checksumsUrl, archiveUrl]);
    assert.deepEqual(run.outputs, { version: '0.12.0' });
    assert.equal(run.pathLines.length, 1);

    const [binFolderPath] = run.pathLines;
    assert.match(binFolderPath, isWindows ? /^[A-Za-z]:\\/ : /^\//);

    for (const commandName of ['bell', 'b', 'rattlebell']) {
      const command = spawnSync('bash', ['-c', `${commandName} --version`], {
        encoding: 'utf8',
        env: buildEnvironment(binFolderPath),
      });
      assert.equal(command.stdout, '0.12.0\n', command.stderr);
    }
  });
}

for (const { name, checksums, reason } of [
  {
    name: 'lists no archive of this system',
    checksums: { body: `${wrongChecksum}  bell-other-system.tar.gz\n` },
    reason: `since its release holds no ${machine.archiveName}`,
  },
  { name: 'does not exist', checksums: { status: 404 }, reason: 'since its release holds no binaries' },
]) {
  test(`turns to the npm package and says why when SHA256SUMS ${name}`, (testContext) => {
    const sandbox = createInstallSandbox(testContext);
    writeRelease(sandbox);
    writeRoute(sandbox, checksumsUrl, checksums);

    const run = runInstall(sandbox);

    assert.deepEqual(run.requests.slice(0, -1), [manifestUrl, checksumsUrl]);
    assert.match(run.requests.at(-1), installScriptPattern);
    assert.ok(run.log.includes(reason), run.log);
    // No route holds the pinned script, so the install cannot go further than its request.
    assertFailed(run, run.requests.at(-1));
  });
}

test('refuses an install script with other bytes than the pinned ones and never runs it', (testContext) => {
  const sandbox = createInstallSandbox(testContext);
  const tracePath = path.join(sandbox.folderPath, 'trace');
  writeManifest(sandbox, manifestUrl, { name: 'rattlebell', version: '0.12.0' });
  const installScriptUrl = runInstall(sandbox).requests.at(-1);
  assert.match(installScriptUrl, installScriptPattern);
  writeRoute(sandbox, installScriptUrl, {
    body: isWindows ? `Set-Content -LiteralPath '${tracePath}' -Value ran\n` : `echo ran >'${tracePath}'\n`,
  });

  const run = runInstall(sandbox);

  assert.equal(existsSync(tracePath), false, 'the install script ran');
  assertFailed(run, 'SHA-256');
});

test('refuses an archive with another checksum than SHA256SUMS lists', (testContext) => {
  const sandbox = createInstallSandbox(testContext);
  writeRelease(sandbox, { checksum: wrongChecksum });

  const run = runInstall(sandbox);

  assertFailed(run, archiveUrl);
  assert.deepEqual(run.requests, [manifestUrl, checksumsUrl, archiveUrl]);
});

const curlFailure = 'curl: (6) Could not resolve host';

for (const { name, answer } of [
  { name: 'answers 503', answer: { status: 503, body: 'Service Unavailable' } },
  { name: 'cannot be reached', answer: { failure: `${curlFailure}\n` } },
]) {
  for (const { file, url, requests } of [
    { file: 'the manifest of npm', url: manifestUrl, requests: [manifestUrl] },
    { file: 'SHA256SUMS', url: checksumsUrl, requests: [manifestUrl, checksumsUrl] },
    { file: 'the archive', url: archiveUrl, requests: [manifestUrl, checksumsUrl, archiveUrl] },
  ]) {
    test(`fails with the address and turns to no other source when ${file} ${name}`, (testContext) => {
      const sandbox = createInstallSandbox(testContext);
      writeRelease(sandbox);
      writeRoute(sandbox, url, answer);

      const run = runInstall(sandbox);

      assertFailed(run, url);
      assert.deepEqual(run.requests, requests);
      assert.equal(run.errorLog.includes(curlFailure), Boolean(answer.failure));
    });
  }
}

test('names a version npm does not have', (testContext) => {
  const run = runInstall(createInstallSandbox(testContext), { version: '0.99.0' });

  assertFailed(run, '0.99.0');
  assert.deepEqual(run.requests, ['https://registry.npmjs.org/rattlebell/0.99.0']);
});

for (const version of [
  'v0.12.0',
  '^0.12.0',
  '0.12',
  '',
  '0.12.0/../x',
  '0.12.0; touch x',
  '0.12.0\n::warning::injected',
  '0.12.0\r::warning::injected',
]) {
  test(`refuses the version ${JSON.stringify(version)} in one line before any request`, (testContext) => {
    const sandbox = createInstallSandbox(testContext);

    const run = runInstall(sandbox, { version });

    assertFailed(run, 'no exact version');
    assert.match(run.errorLog, /^[^\r\n]+\n$/);
    assert.deepEqual(run.requests, []);
    assert.deepEqual(readdirSync(sandbox.workspacePath), []);
  });
}

test('escapes a percent sign, so the runner decodes no line break from a refused version', (testContext) => {
  const run = runInstall(createInstallSandbox(testContext), { version: '0.12.0%0A::warning::x' });

  assertFailed(run, '0.12.0%250A::warning::x');
});

for (const body of [
  '{"version":"../../x"}',
  '{"version":"v0.12.0"}',
  '{"version":"0.12.0\\n::warning::x"}',
  '{}',
  '<!doctype html><title>Proxy</title>',
]) {
  test(`refuses the answer ${body} of npm before it reaches an address`, (testContext) => {
    const sandbox = createInstallSandbox(testContext);
    writeRoute(sandbox, manifestUrl, { body });

    const run = runInstall(sandbox);

    assertFailed(run, `The download of ${manifestUrl} failed, since the answer names no version of bell.`);
    assert.deepEqual(run.requests, [manifestUrl]);
  });
}

for (const { os, architecture, systemName } of [
  { os: 'Windows', architecture: 'ARM64', systemName: 'windows-arm64' },
  { os: 'Linux', architecture: 'ARM', systemName: 'linux-arm' },
  { os: 'Linux', architecture: 'X86', systemName: 'linux-x86' },
]) {
  test(`names ${systemName} as a system without a build before any request`, (testContext) => {
    const run = runInstall(createInstallSandbox(testContext), { os, architecture });

    assertFailed(run, `this runner, ${systemName}.`);
    assert.deepEqual(run.requests, []);
  });
}

test(
  'names jq as the command the runner lacks, before any request',
  { skip: isWindows && 'a symlink takes a right of its own on Windows' },
  (testContext) => {
    const sandbox = createInstallSandbox(testContext);
    writeRelease(sandbox);

    for (const commandName of ['bash', 'cat', 'dirname', 'mkdir', 'mktemp', 'tr']) {
      const commandLookup = spawnSync('bash', ['-c', 'command -v "$0"', commandName], { encoding: 'utf8' });
      symlinkSync(commandLookup.stdout.trim(), path.join(sandbox.commandsPath, commandName));
    }

    const run = runInstall(sandbox, { environment: { PATH: sandbox.commandsPath } });

    assertFailed(run, 'lacks jq');
    assert.deepEqual(run.requests, []);
  },
);

for (const { name, bellScript, messagePart } of [
  { name: 'prints another version', bellScript: '#!/bin/sh\necho 0.11.0\n', messagePart: '0.11.0' },
  { name: 'does not start', bellScript: '#!/bin/sh\necho 0.12.0\nexit 3\n', messagePart: 'does not start' },
]) {
  test(`puts nothing on the PATH when the installed bell ${name}`, (testContext) => {
    const sandbox = createInstallSandbox(testContext);
    writeRelease(sandbox, { bellScript });

    assertFailed(runInstall(sandbox), messagePart);
  });
}
