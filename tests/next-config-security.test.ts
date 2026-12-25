// The image optimizer is reachable without a login (proxy.ts leaves /_next/image out), so next.config.ts must not let
// it fetch remote hosts. Images are then only shown with `unoptimized`, because any other remote src gets a 400.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { NextConfig } from 'next';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { ImageOptimizerCache } from 'next/dist/server/image-optimizer';
import { imageConfigDefault } from 'next/dist/shared/lib/image-config';
import ts from 'typescript';
import nextConfig from '../next.config';
import { readSources } from './_lib/module-source';

const ROOT = join(__dirname, '..');

function optimizerError(url: string, images: NextConfig['images']): string | null {
  const result = ImageOptimizerCache.validateParams(
    { headers: {} } as Parameters<typeof ImageOptimizerCache.validateParams>[0],
    { url, w: '640', q: '75' },
    { images: { ...imageConfigDefault, ...images } } as Parameters<typeof ImageOptimizerCache.validateParams>[2],
    false,
  );
  return 'errorMessage' in result ? result.errorMessage : null;
}

test('the image optimizer refuses every remote host', () => {
  const before: NextConfig['images'] = {
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
      { protocol: 'http', hostname: '**' },
    ],
  };
  for (const url of ['https://example.com/a.png', 'http://example.com/a.png']) {
    assert.equal(optimizerError(url, before), null);
    assert.equal(optimizerError(url, nextConfig.images), '"url" parameter is not allowed');
  }
});

test('pages, API routes and static files get the security headers', async () => {
  for (const path of ['/', '/login', '/api/packs', '/_next/static/chunks/a.js']) {
    const response = await unstable_getResponseFromNextConfig({ url: `http://hub.test${path}`, nextConfig });
    assert.equal(response.headers.get('x-frame-options'), 'DENY', path);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(response.headers.get('referrer-policy'), 'same-origin', path);
  }
});

test('every next/image element is unoptimized', () => {
  const missing: string[] = [];
  let found = 0;
  for (const dir of ['app', 'components']) {
    for (const file of readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.tsx')) continue;
      const source = ts.createSourceFile(file, readSources(`${dir}/${file}`), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const imported = source.statements.flatMap((node) =>
        ts.isImportDeclaration(node) && (node.moduleSpecifier as ts.StringLiteral).text === 'next/image' && node.importClause?.name
          ? [node.importClause.name.text]
          : []);
      if (imported.length === 0) continue;
      const visit = (node: ts.Node): void => {
        if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && imported.includes(node.tagName.getText())) {
          found += 1;
          const names = node.attributes.properties.map((attribute) => attribute.name?.getText());
          if (!names.includes('unoptimized')) {
            missing.push(`${dir}/${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  assert.ok(found >= 3, `expected the known next/image elements, found ${found}`);
  assert.deepEqual(missing, []);
});
