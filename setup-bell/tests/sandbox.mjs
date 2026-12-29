import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const actionFolderPath = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const readActionFile = (name) => readFileSync(path.join(actionFolderPath, name), 'utf8');

// Git Bash reads a Windows path with forward slashes.
export const toBashPath = (nativePath) => nativePath.replaceAll(path.sep, '/');

const readLines = (filePath) => readFileSync(filePath, 'utf8').split('\n').filter((line) => line !== '');

// Windows holds Path and PATH as one variable, so the inherited spelling has to go before PATH is set.
export const createEnvironment = (firstCommandsFolderPath) => {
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
      ...createEnvironment(sandbox.commandsPath),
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
    outputLines: readLines(outputFilePath),
    pathLines: readLines(pathFilePath),
  };
};
