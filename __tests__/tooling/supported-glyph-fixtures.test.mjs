import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const fixtureRoot = path.resolve('__tests__/browser/fixtures');

// Resolve the actual fixture imports, including the glyph entry's shared scene.
// A renderer switch at runtime cannot rescue an unresolved static Core import.
for (const entry of ['glyph-atlas.ts', 'mixed-renderer.ts']) {
  test(`${entry} loads a complete supported fixture graph without retired Core`, () => {
    const seen = new Set();
    function visit(file) {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, 'utf8');
      for (const item of ts.preProcessFile(source, true).importedFiles) {
        const specifier = item.fileName.split('?')[0];
        if (!specifier.startsWith('.')) continue;
        const base = path.resolve(path.dirname(file), specifier);
        assert(
          !base.includes('/packages/core/'),
          `retired Core import in ${file}`,
        );
        const target = [base, `${base}.ts`, path.join(base, 'index.ts')].find(
          existsSync,
        );
        assert(target, `unresolved fixture import ${specifier} from ${file}`);
        if (target.startsWith(fixtureRoot) && target.endsWith('.ts'))
          visit(target);
      }
    }
    visit(path.join(fixtureRoot, entry));
  });
}

for (const config of [
  'playwright.browser.config.ts',
  'playwright.webkit.config.ts',
]) {
  test(`${config} discovers every supported glyph scene and excludes retired Core lifetime`, async () => {
    const { execFileSync } = await import('node:child_process');
    const report = JSON.parse(
      execFileSync(
        process.execPath,
        [
          require.resolve('@playwright/test/cli'),
          'test',
          '-c',
          config,
          'glyph-atlas.spec.ts',
          'glyph-sharing.spec.ts',
          'mixed-renderer.spec.ts',
          'core-text-lifetime.spec.ts',
          '--list',
          '--reporter=json',
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PLAYWRIGHT_WEBKIT_GROUP: 'all',
            PLAYWRIGHT_JSON_OUTPUT_FILE: '',
          },
        },
      ),
    );
    const titles = [];
    function visit(suite) {
      for (const spec of suite.specs ?? []) titles.push(spec.title);
      for (const child of suite.suites ?? []) visit(child);
    }
    for (const suite of report.suites) visit(suite);
    assert.equal(titles.length, 4);
    assert(titles.every((title) => title.startsWith('ecs ')));
    assert(titles.some((title) => title.includes('requested glyphs')));
    assert(titles.some((title) => title.includes('shared snapshots')));
    assert(titles.some((title) => title.includes('mixed benchmark')));
  });
}
