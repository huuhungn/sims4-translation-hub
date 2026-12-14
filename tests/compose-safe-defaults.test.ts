// W1-02: the tracked docker-compose.yml, resolved by `docker compose config` alone (no override), publishes only on
// loopback, needs ADMIN_PASSWORD, and starts neither init-db nor the tunnel by default. `config` only reads files;
// the copy lives in a temp folder with its own project name and env file, so the repo `.env` is never loaded.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

type Service = { ports?: { host_ip?: string }[]; depends_on?: Record<string, unknown>; build?: unknown; image?: string };

const hasCompose = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0;

function config(envFile: string, ...profiles: string[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 's4hub-compose-'));
  try {
    copyFileSync('docker-compose.yml', path.join(dir, 'docker-compose.yml'));
    writeFileSync(path.join(dir, '.env'), envFile);
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key === 'ADMIN_PASSWORD' || key.startsWith('COMPOSE_')) delete env[key];
    const args = ['compose', '-p', 's4hub-compose-test', '--project-directory', dir, '-f', path.join(dir, 'docker-compose.yml'),
      '--env-file', path.join(dir, '.env'), ...profiles.flatMap((p) => ['--profile', p]), 'config', '--format', 'json'];
    const run = spawnSync('docker', args, { encoding: 'utf8', env });
    const services = run.status === 0 ? (JSON.parse(run.stdout).services as Record<string, Service>) : undefined;
    return { status: run.status, stderr: run.stderr, services };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// CI runners have Docker; a PC without it skips instead of failing.
const skip = !hasCompose && !process.env.CI ? 'docker compose is not available' : false;

test('compose refuses to resolve without ADMIN_PASSWORD (no default admin password)', { skip }, () => {
  const run = config('NODE_ENV=production\n');
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes('ADMIN_PASSWORD'), run.stderr);
});

test('an unedited copy of .env.example does not start web and worker (empty ADMIN_PASSWORD)', { skip }, () => {
  const run = config(readFileSync('.env.example', 'utf8'));
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes('ADMIN_PASSWORD'), run.stderr);
});

test('default services publish on 127.0.0.1 only and never depend on init-db', { skip }, () => {
  const { status, stderr, services } = config('ADMIN_PASSWORD=compose-test\n');
  assert.equal(status, 0, stderr);
  assert.deepEqual(Object.keys(services!).sort(), ['db', 'redis', 'web', 'worker']);
  const hostIps = Object.values(services!).flatMap((s) => (s.ports ?? []).map((p) => p.host_ip));
  assert.deepEqual(hostIps, ['127.0.0.1', '127.0.0.1', '127.0.0.1']);
  for (const [name, service] of Object.entries(services!)) {
    assert.equal(Object.hasOwn(service.depends_on ?? {}, 'init-db'), false, `${name} depends on init-db`);
  }
  // `up --build` and `build` still build the shared app image without the setup profile.
  assert.equal(services!.web.build !== undefined && services!.web.image, 'sims4-translation-hub:local');
});

test('init-db and the tunnel start only with their profiles', { skip }, () => {
  assert.ok(config('ADMIN_PASSWORD=compose-test\n', 'setup').services?.['init-db']);
  assert.ok(config('ADMIN_PASSWORD=compose-test\n', 'tunnel').services?.tunnel);
});
