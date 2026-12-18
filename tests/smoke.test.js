import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import * as esm from 'pagehold';
import { lockPageScroll as originalLegacy } from '../index.js';

const cjs = createRequire(import.meta.url)('pagehold');

test('ESM and CJS expose the same functions without accessing the DOM', () => {
  for (const api of [esm, cjs]) {
    assert.deepEqual(Object.keys(api).sort(), ['createScrollLock', 'lockPageScroll']);
    assert.equal(typeof api.createScrollLock, 'function');
    assert.equal(typeof api.lockPageScroll, 'function');
  }
});

test('fresh ESM and CJS imports are SSR-safe', () => {
  const script = `
    import { createRequire } from 'node:module';
    if ('document' in globalThis || 'window' in globalThis) throw new Error('Expected Node');
    await import('pagehold');
    createRequire(import.meta.url)('pagehold');
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd() });
});

test('invalid documents are rejected without installing browser globals', () => {
  for (const value of [undefined, null, {}, 1, 'document', { documentElement: {} }]) {
    assert.throws(() => esm.createScrollLock(value), TypeError);
  }
  assert.equal('document' in globalThis, false);
});

test('all declared runtime, declaration and source-map files exist', async () => {
  for (const name of [
    'index.js',
    'index.cjs',
    'index.d.ts',
    'index.d.cts',
    'index.d.ts.map',
    'index.d.cts.map',
    'index.js.map',
    'index.cjs.map',
  ]) {
    assert.ok((await stat(new URL(`../dist/${name}`, import.meta.url))).size > 0);
  }
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(manifest.dependencies ?? {}).length, 0);
});

test('every emitted sourceMappingURL resolves to a packaged map', async () => {
  for (const name of ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts']) {
    const url = new URL(`../dist/${name}`, import.meta.url);
    const code = await readFile(url, 'utf8');
    const reference = code.match(/\/\/# sourceMappingURL=(.+)/);
    assert.ok(reference, `${name} has a source map`);
    const map = JSON.parse(await readFile(new URL(reference[1].trim(), url), 'utf8'));
    assert.equal(map.version, 3);
    assert.ok(map.sources.length > 0);
  }
});

function legacyTrace(lock) {
  const properties = new Map([
    ['overflow-x', ['clip', '']],
    ['overflow-y', ['scroll', 'important']],
    ['color', ['red', '']],
  ]);
  const calls = [];
  const style = {
    getPropertyValue: (name) => properties.get(name)?.[0] ?? '',
    getPropertyPriority: (name) => properties.get(name)?.[1] ?? '',
    setProperty(name, value, priority = '') {
      calls.push([name, value, priority]);
      for (const property of name === 'overflow' ? ['overflow-x', 'overflow-y'] : [name]) {
        if (value) properties.set(property, [value, priority]);
        else properties.delete(property);
      }
    },
  };
  globalThis.document = { documentElement: { style } };
  try {
    const first = lock();
    const second = lock();
    second();
    assert.deepEqual(properties.get('overflow-y'), ['hidden', 'important']);
    first();
    assert.deepEqual(properties.get('overflow-x'), ['clip', '']);
    assert.deepEqual(properties.get('overflow-y'), ['scroll', 'important']);
    assert.deepEqual(properties.get('color'), ['red', '']);
    first();
    return calls;
  } finally {
    delete globalThis.document;
  }
}

test('legacy ESM and CJS match the unchanged 0.0.1 source, including LIFO restoration', () => {
  const expected = legacyTrace(originalLegacy);
  assert.deepEqual(legacyTrace(esm.lockPageScroll), expected);
  assert.deepEqual(legacyTrace(cjs.lockPageScroll), expected);
});
