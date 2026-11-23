import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(
  '__tests__/browser/fixtures/sdf-update-probe.ts',
  'utf8',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
});
const probe = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

function prototype() {
  return {
    createGeometry(value) {
      return this.offset + value;
    },
    generateBuffer(value) {
      return this.offset * value;
    },
  };
}

test('SDF diagnostics preserve receiver, arguments, return values and descriptors', async () => {
  const target = prototype();
  const before = Object.getOwnPropertyDescriptors(target);
  const instance = Object.assign(Object.create(target), {
    instanced: true,
    offset: 7,
  });
  const ordinary = Object.assign(Object.create(target), {
    instanced: false,
    offset: 2,
  });
  const result = await probe.collectSDFUpdatesForPrototype(target, async () => {
    assert.equal(instance.createGeometry(3), 10);
    assert.equal(instance.generateBuffer(3), 21);
    assert.equal(ordinary.createGeometry(3), 5);
    assert.equal(ordinary.generateBuffer(3), 6);
    return 'complete';
  });
  assert.deepEqual(result, {
    counts: { geometryBuilds: 1, packedRows: 1 },
    result: 'complete',
  });
  assert.deepEqual(Object.getOwnPropertyDescriptors(target), before);
});

test('SDF diagnostics restore original methods when the observed operation fails', async () => {
  const target = prototype();
  const before = Object.getOwnPropertyDescriptors(target);
  await assert.rejects(
    probe.collectSDFUpdatesForPrototype(target, async () => {
      throw new Error('observed failure');
    }),
    /observed failure/,
  );
  assert.deepEqual(Object.getOwnPropertyDescriptors(target), before);
});

test('SDF diagnostics fail closed and undo partial setup for a missing method', async () => {
  const target = { createGeometry() {} };
  const before = Object.getOwnPropertyDescriptors(target);
  let ran = false;
  await assert.rejects(
    probe.collectSDFUpdatesForPrototype(target, async () => {
      ran = true;
    }),
    /generateBuffer/,
  );
  assert.equal(ran, false);
  assert.deepEqual(Object.getOwnPropertyDescriptors(target), before);
});

test('retired Core diagnostic requests reject before importing a renderer or running work', async () => {
  let ran = false;
  await assert.rejects(
    probe.collectSDFUpdates('core', async () => {
      ran = true;
    }),
    /Core is retired/,
  );
  assert.equal(ran, false);
  assert.doesNotMatch(source, /packages\/core/);
});
