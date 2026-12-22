import { spawn, spawnSync } from 'node:child_process';

const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';

// Los contratos deben compilarse antes de iniciar API y web.
function buildContracts() {
  const result = spawnSync(npm, ['run', 'build', '-w', '@rrhh/contracts'], {
    stdio: 'inherit',
    shell: isWindows,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

buildContracts();

const children = [
  spawn(npm, ['run', 'dev', '-w', 'api'], { stdio: 'inherit', shell: isWindows }),
  spawn(npm, ['run', 'start', '-w', 'web'], { stdio: 'inherit', shell: isWindows }),
];

let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.pid && !child.killed) {
      child.kill();
    }
  }
  process.exit(code);
}

for (const child of children) {
  child.on('exit', (code) => {
    if (code && code !== 0) {
      shutdown(code);
    }
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
