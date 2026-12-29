import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const actionFolderPath = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const readActionValues = (key) => {
  const action = readFileSync(path.join(actionFolderPath, 'action.yml'), 'utf8');

  return [...action.matchAll(new RegExp(`^\\s*(?:- )?${key}:(.*)$`, 'gm'))].map(([, value]) => value.trim());
};

// Git Bash reads a Windows path with forward slashes.
export const toBashPath = (nativePath) => nativePath.replaceAll(path.sep, '/');

export const readLines = (filePath) => readFileSync(filePath, 'utf8').split('\n').filter((line) => line !== '');

const readOutputs = (filePath) =>
  Object.fromEntries(
    readLines(filePath).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

// Windows holds Path and PATH as one variable, so the inherited spelling has to go before PATH is set.
export const buildEnvironment = (firstCommandsFolderPath) => {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !/^(path|bash_env|cdpath|(setup_bell|rattlebell|github|runner)_.*)$/i.test(name),
  );

  return {
    ...Object.fromEntries(inherited),
    PATH: [firstCommandsFolderPath, process.env.PATH].join(path.delimiter),
  };
};

// The space in the name holds the scripts to quoting each path.
export const createSandbox = (testContext) => {
  const folderPath = mkdtempSync(path.join(tmpdir(), 'setup-bell specs-'));
  testContext.after(() => rmSync(folderPath, { recursive: true, force: true, maxRetries: 5 }));

  const sandbox = {
    folderPath,
    workspacePath: path.join(folderPath, 'workspace'),
    commandsPath: path.join(folderPath, 'commands'),
    runnerTempPath: path.join(folderPath, 'runner temp'),
  };
  mkdirSync(sandbox.workspacePath);
  mkdirSync(sandbox.commandsPath);
  mkdirSync(sandbox.runnerTempPath);

  return sandbox;
};

export const runScript = (sandbox, scriptName, environment) => {
  const outputFilePath = path.join(sandbox.folderPath, 'github-output');
  const pathFilePath = path.join(sandbox.folderPath, 'github-path');
  const startFilePath = path.join(sandbox.folderPath, 'bash-start.sh');
  writeFileSync(outputFilePath, '');
  writeFileSync(pathFilePath, '');
  // bash.exe of Git for Windows puts its own folders, one with a curl, before the PATH it gets. bash reads this file
  // after that.
  writeFileSync(startFilePath, `PATH="$(cd '${toBashPath(sandbox.commandsPath)}' && pwd):$PATH"\n`);

  const result = spawnSync('bash', [toBashPath(path.join(actionFolderPath, scriptName))], {
    cwd: sandbox.workspacePath,
    encoding: 'utf8',
    env: {
      ...buildEnvironment(sandbox.commandsPath),
      BASH_ENV: toBashPath(startFilePath),
      HOME: sandbox.folderPath,
      USERPROFILE: sandbox.folderPath,
      RUNNER_TEMP: sandbox.runnerTempPath,
      GITHUB_OUTPUT: outputFilePath,
      GITHUB_PATH: pathFilePath,
      ...environment,
    },
  });

  if (result.error) {
    throw result.error;
  }

  return {
    status: result.status,
    log: result.stdout,
    errorLog: result.stderr,
    outputs: readOutputs(outputFilePath),
    pathLines: readLines(pathFilePath),
  };
};

const assertAnnotatedOnce = (run, level, messagePart) => {
  const annotations = run.errorLog.split('\n').filter((line) => line.startsWith('::'));
  assert.equal(annotations.length, 1, run.errorLog);

  const [annotation] = annotations;
  assert.ok(annotation.startsWith(`::${level} title=setup-bell::`), annotation);
  assert.ok(annotation.includes(messagePart), `${annotation} does not name ${messagePart}`);
};

export const assertFailed = (run, messagePart) => {
  assert.equal(run.status, 1, run.errorLog);
  assertAnnotatedOnce(run, 'error', messagePart);
  assert.deepEqual(run.pathLines, []);
  assert.deepEqual(run.outputs, {});
};

export const assertWarned = (run, messagePart) => {
  assert.equal(run.status, 0, run.errorLog);
  assertAnnotatedOnce(run, 'warning', messagePart);
};
