import assert from 'node:assert/strict';
import test from 'node:test';
import { Activity } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DocsPage from '../app/docs/page';
import { appendLog, type KnowledgeLog } from '../app/knowledge-base/logs';
import { AdminSearchInput } from '../components/admin/AdminSearchInput';
import { AdminStatCard } from '../components/admin/AdminStatCard';
import { CommunityTmImportCard } from '../components/CommunityTmImportCard';
import { ConverterPage } from '../components/converter/ConverterPage';
import { PromptTextFields } from '../components/prompts/PromptTextFields';

test('the search box keeps a focus ring when a page passes its own classes', () => {
  const html = renderToStaticMarkup(
    createElement(AdminSearchInput, { value: '', onChange: () => {}, placeholder: 'Find', className: 'custom-box' }),
  );
  assert.match(html, /<label class="custom-box [^"]*focus-within:ring-2/);
});

test('a stat value is not announced as a heading', () => {
  const html = renderToStaticMarkup(createElement(AdminStatCard, { title: 'Approved', value: '90%', icon: Activity }));
  assert.doesNotMatch(html, /<h[1-6]/);
  assert.match(html, />90%</);
});

test('status regions exist before there is anything to announce', () => {
  for (const component of [CommunityTmImportCard, ConverterPage]) {
    assert.match(renderToStaticMarkup(createElement(component)), /role="status"/);
  }
});

test('pages inside the shell add no second main landmark', () => {
  assert.doesNotMatch(renderToStaticMarkup(createElement(DocsPage)), /<main/);
});

test('a log row keeps its key when the 100-row window slides', () => {
  const entry = { msg: 'same', type: 'info' as const, time: '10:00:00' };
  let logs: KnowledgeLog[] = [];
  for (let i = 0; i < 150; i += 1) logs = appendLog(logs, entry);
  const next = appendLog(logs, entry);
  assert.equal(next.length, 100);
  assert.deepEqual(next.slice(0, -1).map((log) => log.id), logs.slice(1).map((log) => log.id));
  assert.equal(new Set(next.map((log) => log.id)).size, 100);
});

test('both prompt text fields take their name from the visible label', () => {
  const html = renderToStaticMarkup(
    createElement(PromptTextFields, { promptEditor: { evalPrompt: '', fallbackPrompt: '' } } as unknown as Parameters<typeof PromptTextFields>[0]),
  );
  const labels = [...html.matchAll(/<label for="([^"]+)"/g)].map((match) => match[1]);
  const fields = [...html.matchAll(/<textarea id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(fields.length, 2);
  assert.deepEqual(labels, fields);
});
