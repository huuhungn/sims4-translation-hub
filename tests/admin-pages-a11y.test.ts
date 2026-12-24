import assert from 'node:assert/strict';
import test from 'node:test';
import { Activity } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DocsPage from '../app/docs/page';
import { AdminSearchInput } from '../components/admin/AdminSearchInput';
import { AdminStatCard } from '../components/admin/AdminStatCard';
import { CommunityTmImportCard } from '../components/CommunityTmImportCard';
import { ConverterPage } from '../components/converter/ConverterPage';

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
