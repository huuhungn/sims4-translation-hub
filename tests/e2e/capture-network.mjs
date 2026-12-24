// NET-CHECK capture for the Phase 9 page splits (refactor ROADMAP W3-09; usage in docs/ops/scratch-stack.md).
//   --self-test   proves a missing or non-SCRATCH --base-url is refused before a browser starts
//   --page <workspace|prompts|ai-tasks> --base-url http://127.0.0.1:3100 [--check]
//                 records every /api/ request and an aria snapshot after each scripted step, normalized, then writes or
//                 (--check) compares tests/fixtures/network/<page>.json and <page>.aria.json.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRATCH_BASE_URL = 'http://127.0.0.1:3100';
const PAGE_FIXTURE_PROJECT_KEY = 'scratch-page-fixture'; // seed-scratch-project.ts
// A step ends once no request of its own has been seen for IDLE_MS. Then the page clock is paused, so no timer starts
// a poll, and the snapshot waits until nothing is in flight plus SETTLE_MS for the render (the save button's "saved"
// state, for one, resets after 1 s; a poll in flight disables a refresh button).
const IDLE_MS = 1500;
const SETTLE_MS = 1000;

// Only the SCRATCH web may be driven: the ops default (SIMS4_HUB_URL, then localhost:3000) is the live stack.
export function baseUrlRefusal(baseUrl) {
  if (!baseUrl) return `--base-url is required and must be ${SCRATCH_BASE_URL}`;
  if (baseUrl.replace(/\/+$/, '') !== SCRATCH_BASE_URL) return `base ${baseUrl} is not the SCRATCH web ${SCRATCH_BASE_URL}`;
  return null;
}

function argValue(argv, name) {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const TEXT_RULES = [
  [UUID, '<uuid>'],
  [/#\d+/g, '#<id>'],
  [/\b\d{6,}\b/g, '<n>'], // row ids and epoch-millisecond job ids; counts render with thousands separators
  [/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/g, '<time>'],
  [/\d{1,2}\/\d{1,2}\/\d{4}/g, '<date>'],
  [/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '<clock>'],
  // Letter-aware edges (`u` flag): `\b` treats Vietnamese letters as non-word, so `2 sẽ` would read as a duration.
  [/(?<![\p{L}\d])\d+ (giây|phút|giờ|ngày|tuần|tháng|năm) trước(?![\p{L}\d])/gu, '<ago>'],
  [/(?<![\p{L}\d])(vài giây trước|vừa xong)(?![\p{L}\d])/gu, '<ago>'],
  [/(?<![\p{L}\d])\d+(\.\d+)? ?(ms|giây|s)(?![\p{L}\d])/gu, '<duration>'],
  [/(Ms\\*"?: ?)\d+/g, '$1<duration>'], // `"totalMs": 5` in the job detail's JSON views
];

export function normalizeText(text) {
  return TEXT_RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const ID_KEY = /^(id|ids|cursor)$|Ids?$/;

function normalizeValue(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, normalizeValue(value[k], k)]));
  }
  if (ID_KEY.test(key) && (typeof value === 'number' || typeof value === 'string')) return '<id>';
  return typeof value === 'string' ? normalizeText(value) : value;
}

export function normalizeRequest(method, url, body) {
  const parsed = new URL(url);
  // Ids are whole digit segments, `target:<id>` or `semantic-remove-<id>-<id>`; digits inside a name (`lot51`) stay.
  const pathname = decodeURIComponent(parsed.pathname).replace(/(?<=[/:-])\d+(?=[/-]|$)/g, '<id>');
  const origin = parsed.origin === SCRATCH_BASE_URL ? '' : parsed.origin; // another host with the same path differs
  const query = [...parsed.searchParams].map(([k, v]) => `${k}=${ID_KEY.test(k) ? '<id>' : normalizeText(v)}`).sort();
  let normalizedBody = null;
  try {
    normalizedBody = body ? normalizeValue(JSON.parse(body)) : null;
  } catch {
    normalizedBody = normalizeText(body);
  }
  return { method, url: `${origin}${pathname}${query.length ? `?${query.join('&')}` : ''}`, body: normalizedBody };
}

// One entry per distinct request, sorted: requests a step fires concurrently have no stable order, and a retried or
// repeated GET is the same request.
function distinctSorted(requests) {
  const byKey = new Map(requests.map((r) => [JSON.stringify(r), r]));
  return [...byKey.keys()].sort().map((key) => byKey.get(key));
}

async function waitUntil(page, done, what) {
  const deadline = Date.now() + 60_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`${what} not reached after 60 s`);
    await page.waitForTimeout(100);
  }
}

async function runSession(browser, pageName, password) {
  const context = await browser.newContext({ baseURL: SCRATCH_BASE_URL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1600, height: 1000 } });
  const login = await context.request.post('/api/auth/login', { data: { username: 'admin', password, remember: false } });
  assert.equal(login.status(), 200, 'scratch admin login');
  const page = await context.newPage();
  await page.clock.install(); // time runs as usual until a step pauses it for the snapshot
  // `requests` collects across step boundaries: one that starts after a snapshot counts in the next step, not nowhere.
  const tracker = { inflight: 0, lastActivity: Date.now(), requests: [], steps: [], polled: new Set() };
  const isApi = (request) => new URL(request.url()).pathname.startsWith('/api/');
  const isPolled = (request) => SESSIONS[pageName].polled.some((pattern) => pattern.test(request.url().replace(SCRATCH_BASE_URL, '')));
  const settle = (request) => {
    tracker.inflight -= 1;
    if (!isPolled(request)) tracker.lastActivity = Date.now();
  };
  page.on('request', (request) => {
    if (!isApi(request)) return;
    tracker.inflight += 1;
    const entry = normalizeRequest(request.method(), request.url(), request.postData());
    if (isPolled(request)) return void tracker.polled.add(`${entry.method} ${entry.url}`);
    tracker.lastActivity = Date.now();
    tracker.requests.push(entry);
  });
  page.on('requestfinished', (request) => isApi(request) && settle(request));
  page.on('requestfailed', (request) => isApi(request) && settle(request));

  const step = async (name, action) => {
    await action();
    await waitUntil(page, () => Date.now() - tracker.lastActivity >= IDLE_MS, 'step network idle');
    // pauseAt only moves forward; 500 ms covers the evaluate round trip. Timers due in that jump fire once.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
    await waitUntil(page, () => tracker.inflight === 0, 'no request in flight');
    await page.waitForTimeout(SETTLE_MS);
    await waitUntil(page, () => tracker.inflight === 0, 'no request in flight after the render wait');
    const snapshot = await page.locator('body').ariaSnapshot();
    const requests = tracker.requests.splice(0);
    await page.clock.resume();
    tracker.steps.push({ step: name, requests: distinctSorted(requests), aria: normalizeText(snapshot).split('\n') });
    console.log(`  ${name}: ${requests.length} requests`);
  };
  await SESSIONS[pageName].run({ page, context, step });
  await page.waitForTimeout(IDLE_MS);
  await context.close();
  if (tracker.requests.length) throw new Error(`requests after the last step: ${JSON.stringify(tracker.requests)}`);
  return {
    network: { page: pageName, polled: [...tracker.polled].sort(), steps: tracker.steps.map(({ step: s, requests }) => ({ step: s, requests })) },
    aria: { page: pageName, steps: tracker.steps.map(({ step: s, aria }) => ({ step: s, aria })) },
  };
}

const rowButton = (page, row) => page.getByRole('button', { name: `Mở dòng 0x5C4A7C41000000${String(row).padStart(2, '0')}` });

async function pageFixtureProjectId(context) {
  const data = (await (await context.request.get('/api/projects')).json()).data;
  const project = (Array.isArray(data) ? data : data.projects).find((p) => p.key === PAGE_FIXTURE_PROJECT_KEY);
  if (!project) throw new Error(`project ${PAGE_FIXTURE_PROJECT_KEY} not found; run seed-scratch-project.ts --page-fixture first.`);
  return project.id;
}

// `polled`: URLs the page refreshes on a timer. They are kept once per session, not per step, because how many fall
// inside a step depends on timing.
const SESSIONS = {
  workspace: {
    polled: [/^\/api\/workspace\/queue-status/],
    run: async ({ page, context, step }) => {
      const projectId = await pageFixtureProjectId(context);
      const status = page.getByRole('combobox', { name: 'Trạng thái' });
      await step('open', async () => {
        await page.goto(`/workspace?kind=mod&projectId=${projectId}`);
        await rowButton(page, 1).waitFor();
      });
      await step('filter-ai-suggested', async () => {
        await status.selectOption({ label: 'AI gợi ý' });
        await rowButton(page, 1).waitFor({ state: 'detached' });
      });
      await step('select-row-08', () => rowButton(page, 8).click());
      await step('edit-draft', () => page.getByRole('textbox', { name: 'Soạn gợi ý bản dịch mới tại đây…' }).fill('Bản nháp thử trang 08'));
      await step('save-draft', () => page.getByRole('button', { name: 'Lưu', exact: true }).click());
      await step('approve', async () => {
        await page.getByRole('button', { name: 'Duyệt', exact: true }).first().click(); // the saved draft is listed first
        await page.getByRole('button', { name: 'Bỏ duyệt' }).first().waitFor();
      });
      await step('unapprove', async () => {
        await page.getByRole('button', { name: 'Bỏ duyệt' }).first().click();
        await page.getByRole('button', { name: 'Bỏ duyệt' }).first().waitFor({ state: 'detached' });
      });
      await step('bulk-approve-3', async () => {
        const boxes = page.getByRole('region', { name: 'Danh sách chuỗi' }).getByRole('checkbox');
        for (const index of [0, 1, 2]) await boxes.nth(index).check();
        await page.getByRole('button', { name: 'Tự động duyệt' }).click();
        await page.getByRole('button', { name: 'Hoàn tác (3 dòng)' }).waitFor();
      });
      await step('bulk-undo', async () => {
        await page.getByRole('button', { name: 'Hoàn tác (3 dòng)' }).click();
        await page.getByRole('button', { name: 'Hoàn tác (3 dòng)' }).waitFor({ state: 'detached' });
      });
      await step('filter-all', async () => {
        await status.selectOption({ label: 'Mọi trạng thái' });
        await rowButton(page, 1).waitFor();
      });
      await step('sort-visibility', async () => {
        await page.getByRole('button', { name: 'Thứ tự gốc' }).click();
        await page.getByRole('button', { name: 'Người chơi thấy nhiều nhất trước' }).click();
      });
      await step('page-size-10', async () => {
        const size = page.getByRole('spinbutton', { name: 'Số dòng' });
        await size.fill('10');
        await size.press('Enter');
      });
      await step('next-page', () => page.getByRole('button', { name: 'Đến trang tiếp' }).click());
    },
  },
  prompts: {
    polled: [],
    run: async ({ page, step }) => {
      await step('open', async () => {
        await page.goto('/prompts');
        await page.getByRole('button', { name: 'gemma4:e4b' }).waitFor();
      });
      await step('switch-prompt-model', () => page.getByRole('button', { name: 'gemma4:e4b' }).click());
      await step('reset-dialog-open', async () => {
        await page.getByRole('button', { name: 'Mở hộp xác nhận đặt lại toàn bộ vector từ điển' }).click();
        await page.getByRole('dialog').waitFor();
      });
      await step('reset-dialog-cancel', async () => {
        await page.getByRole('dialog').getByRole('button', { name: 'Hủy' }).click();
        await page.getByRole('dialog').waitFor({ state: 'detached' });
      });
    },
  },
  'ai-tasks': {
    polled: [/^\/api\/ops\/jobs\?limit=/, /^\/api\/workspace\/full-translate$/, /^\/api\/ai\/rag-health$/],
    run: async ({ page, context, step }) => {
      // The list shows the semantic-index jobs the workspace session queued; wait until the worker has finished them.
      for (let tries = 0; ; tries += 1) {
        const { jobs } = (await (await context.request.get('/api/ops/jobs?limit=200')).json()).data;
        if (jobs.length > 0 && jobs.every((job) => job.status === 'completed' || job.status === 'failed')) break;
        if (tries >= 60) throw new Error(`jobs not settled (${jobs.length}); run --page workspace first on this restore.`);
        await page.waitForTimeout(1000);
      }
      await step('open-list', async () => {
        await page.goto('/ai-tasks');
        await page.getByRole('table').waitFor();
      });
      await step('open-run', async () => {
        await page.getByRole('button', { name: 'Chi tiết' }).first().click();
        await page.getByRole('button', { name: 'JSON thô' }).waitFor(); // the detail has loaded
      });
    },
  },
};

async function capture(argv, launch) {
  const pageName = argValue(argv, '--page');
  if (!(pageName in SESSIONS)) throw new Error(`--page must be one of ${Object.keys(SESSIONS).join(', ')}`);
  const refusal = baseUrlRefusal(argValue(argv, '--base-url'));
  if (refusal) throw new Error(`[capture-network] refused: ${refusal}.`);
  const password = /^ADMIN_PASSWORD=(.+)$/m.exec(readFileSync(path.join(ROOT, '.env.scratch'), 'utf8'))?.[1]?.trim();
  if (!password) throw new Error('.env.scratch has no ADMIN_PASSWORD; run scripts/ops/scratch-stack.ps1 init.');

  const browser = await launch();
  let result;
  try {
    result = await runSession(browser, pageName, password);
  } finally {
    await browser.close();
  }
  const files = { network: `${pageName}.json`, aria: `${pageName}.aria.json` };
  if (!argv.includes('--check')) {
    for (const [kind, file] of Object.entries(files)) {
      writeFileSync(path.join(ROOT, 'tests/fixtures/network', file), `${JSON.stringify(result[kind], null, 2)}\n`);
    }
    console.log(`[capture-network] wrote tests/fixtures/network/${files.network} and ${files.aria} (${result.network.steps.length} steps)`);
    return;
  }
  for (const [kind, file] of Object.entries(files)) {
    try {
      assert.deepStrictEqual(result[kind], JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/network', file), 'utf8')));
    } catch (error) {
      console.log(`DIFF tests/fixtures/network/${file}\n${error.message}`);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log(`[capture-network] ${pageName}: requests and aria snapshots equal the baseline`);
}

async function selfTest() {
  let launches = 0;
  const launch = async () => {
    launches += 1;
    throw new Error('self-test: no browser may start');
  };
  const cases = [['--page', 'workspace'], ['--page', 'workspace', '--base-url', 'http://127.0.0.1:3000'],
    ['--page', 'prompts', '--base-url', 'http://localhost:3000'], ['--page', 'ai-tasks', '--base-url', 'http://127.0.0.1:3100.evil'],
    ['--page', 'workspace', '--base-url']];
  for (const argv of cases) {
    await assert.rejects(capture(argv, launch), /refused/);
    console.log(`[self-test] refused ${JSON.stringify(argv)}: ${baseUrlRefusal(argValue(argv, '--base-url'))}`);
  }
  assert.equal(baseUrlRefusal(`${SCRATCH_BASE_URL}/`), null);
  assert.equal(launches, 0);
  console.log('[self-test] OK: every non-SCRATCH base refused, no browser started');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const run = argv.includes('--self-test')
    ? selfTest()
    : capture(argv, async () => (await import('playwright')).chromium.launch());
  run.catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
