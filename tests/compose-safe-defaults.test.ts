// W1-02: the tracked docker-compose.yml, resolved by `docker compose config` alone (no override), publishes only on
// loopback, needs ADMIN_PASSWORD and ADMIN_SESSION_SECRET, and starts neither init-db nor the tunnel by default. `config` only reads files;
// the copy lives in a temp folder with its own project name and env file, so the repo `.env` is never loaded.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DEFAULT_TEST_REDIS_URL } from '../scripts/run-tests.mjs';

type Service = {
  ports?: { host_ip?: string }[];
  depends_on?: Record<string, unknown>;
  build?: unknown;
  image?: string;
  command?: string[];
  environment?: Record<string, string>;
  healthcheck?: { test?: string[] };
};

const hasCompose = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0;

function config(envFile: string, profiles: string[] = [], file = 'docker-compose.yml') {
  const dir = mkdtempSync(path.join(tmpdir(), 's4hub-compose-'));
  try {
    copyFileSync(file, path.join(dir, 'docker-compose.yml'));
    writeFileSync(path.join(dir, '.env'), envFile);
    writeFileSync(path.join(dir, '.env.scratch'), ''); // the scratch file's env_file must exist
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/(PASSWORD|SECRET)$/.test(key) || key.startsWith('COMPOSE_')) delete env[key];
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

const SECRET = 'ADMIN_SESSION_SECRET=compose-test\n';
// The example with the session secret filled in, so the refusal tests below reach the password they are about.
const example = readFileSync('.env.example', 'utf8').replace(/^ADMIN_SESSION_SECRET=.*\n/m, SECRET);

// Each refusal test leaves exactly one required key empty: some compose versions report only the first missing key.
test('compose refuses to resolve without ADMIN_PASSWORD (no default admin password)', { skip }, () => {
  const run = config(`NODE_ENV=production\nREDIS_PASSWORD=compose-test\n${SECRET}`);
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes('ADMIN_PASSWORD'), run.stderr);
});

test('an unedited copy of .env.example does not start web and worker (empty ADMIN_PASSWORD)', { skip }, () => {
  const run = config(example.replace(/^REDIS_PASSWORD=.*$/m, 'REDIS_PASSWORD=compose-test'));
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes('ADMIN_PASSWORD'), run.stderr);
});

test('default services publish on 127.0.0.1 only and never depend on init-db', { skip }, () => {
  const { status, stderr, services } = config(`ADMIN_PASSWORD=compose-test\nREDIS_PASSWORD=compose-test\n${SECRET}`);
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
  assert.ok(config(`ADMIN_PASSWORD=compose-test\nREDIS_PASSWORD=compose-test\n${SECRET}`, ['setup']).services?.['init-db']);
  assert.ok(config(`ADMIN_PASSWORD=compose-test\nREDIS_PASSWORD=compose-test\n${SECRET}`, ['tunnel']).services?.tunnel);
});

test('compose refuses to resolve without ADMIN_SESSION_SECRET', { skip }, () => {
  const run = config('ADMIN_PASSWORD=compose-test\nREDIS_PASSWORD=compose-test\n');
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes('ADMIN_SESSION_SECRET'), run.stderr);
});

// W1-03: Redis runs with --requirepass in all three compose files, its healthcheck authenticates, and web and worker
// connect with the same password.
test('compose refuses to resolve without REDIS_PASSWORD, also from an unedited .env.example', { skip }, () => {
  const exampleWithAdmin = example.replace(/^ADMIN_PASSWORD=.*$/m, 'ADMIN_PASSWORD=compose-test');
  for (const envFile of [`ADMIN_PASSWORD=compose-test\n${SECRET}`, exampleWithAdmin]) {
    const run = config(envFile);
    assert.notEqual(run.status, 0);
    assert.ok(run.stderr.includes('REDIS_PASSWORD'), run.stderr);
  }
});

test('redis requires a password in the tracked, SCRATCH and TEST compose files', { skip }, () => {
  const stacks: [string, Record<string, Service> | undefined, string][] = [
    ['docker-compose.yml', config(`ADMIN_PASSWORD=compose-test\nREDIS_PASSWORD=pw-live\n${SECRET}`).services, 'pw-live'],
    ['docker-compose.scratch.yml', config('SCRATCH_DB_PASSWORD=db\nSCRATCH_REDIS_PASSWORD=pw-scratch\n', [], 'docker-compose.scratch.yml').services, 'pw-scratch'],
    ['docker-compose.test.yml', config('', [], 'docker-compose.test.yml').services, new URL(DEFAULT_TEST_REDIS_URL).password],
  ];
  assert.equal(stacks[2][2], 's4hub-test');
  for (const [file, services, password] of stacks) {
    assert.ok(services, file);
    const redis = services.redis;
    assert.deepEqual(redis.command?.slice(-2), ['--requirepass', password], file);
    assert.equal(redis.environment?.REDIS_PASSWORD, password, file);
    assert.match((redis.healthcheck?.test ?? []).join(' '), /REDISCLI_AUTH=.*REDIS_PASSWORD.* redis-cli ping \| grep -q PONG/, file);
    for (const name of ['web', 'worker'].filter((n) => services[n])) {
      assert.equal(services[name].environment?.REDIS_URL, `redis://:${password}@redis:6379`, `${file} ${name}`);
    }
  }
});
