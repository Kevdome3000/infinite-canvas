import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

async function source(path) {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL(path, import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    },
  );
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
  );
}
const { documentValueEqual: equal } = await source(
  '../../packages/ecs/src/document.ts',
);

test('ECS compares nested JSON values independently of insertion order and detects unversioned mutations', () => {
  const live = {
    version: 1,
    fills: [{ value: 'red', type: 'solid' }],
    transform: { x: 3, y: 4 },
    children: [null, false, 0, ''],
  };
  const owned = structuredClone(live);
  const reordered = {
    children: [null, false, 0, ''],
    transform: { y: 4, x: 3 },
    fills: [{ type: 'solid', value: 'red' }],
    version: 1,
  };
  assert.equal(equal(owned, reordered), true);
  live.fills[0].value = 'blue';
  assert.equal(equal(owned, live), false);
  assert.equal(owned.fills[0].value, 'red');
  assert.equal(live.version, owned.version);
  assert.equal(equal(owned, owned), true);
});

test('ECS distinguishes types, own missing keys, array indices and enumerable array properties', () => {
  for (const [a, b] of [
    [null, {}],
    [0, false],
    ['', 0],
    [[], {}],
    [
      [1, 2],
      [2, 1],
    ],
    [{ x: undefined }, {}],
    [{ a: undefined }, { b: undefined }],
    [new Array(2), [undefined, undefined]],
  ]) {
    assert.equal(equal(a, b), false);
    assert.equal(equal(b, a), false);
  }
  assert.equal(equal(-0, 0), true);
  assert.equal(equal(NaN, NaN), false);
  const a = Object.assign([1, 2], { label: 'a' }),
    b = Object.assign([1, 2], { label: 'a' });
  assert.equal(equal(a, b), true);
  b.label = 'b';
  assert.equal(equal(a, b), false);
});

test('ECS handles null prototypes, shadowed membership methods and own __proto__ keys without mutation', () => {
  const a = Object.assign(
    Object.create(null),
    JSON.parse('{"__proto__":{"x":1},"hasOwnProperty":0,"x":2}'),
  );
  const b = JSON.parse('{"x":2,"hasOwnProperty":0,"__proto__":{"x":1}}');
  assert.equal(equal(a, b), true);
  const inherited = Object.create({ x: 2 });
  assert.equal(equal({ x: 2 }, inherited), false);
  assert.equal(equal(inherited, {}), true);
  assert.equal(Object.getPrototypeOf(a), null);
  assert.equal(Object.getPrototypeOf(b), Object.prototype);
  assert.equal(Object.prototype.x, undefined);
});

test('ECS preserves own-key getter order, early exit and original errors', () => {
  const calls = [];
  const failure = new Error('unread');
  const a = {
    get x() {
      calls.push('ax');
      return 1;
    },
    get y() {
      throw failure;
    },
  };
  const b = {
    get x() {
      calls.push('bx');
      return 2;
    },
    get y() {
      throw failure;
    },
  };
  assert.equal(equal(a, b), false);
  assert.deepEqual(calls, ['ax', 'bx']);
  assert.throws(
    () =>
      equal(
        {
          get x() {
            throw failure;
          },
        },
        { x: 1 },
      ),
    (e) => e === failure,
  );
  const hidden = Object.defineProperty({ x: 1 }, 'secret', {
    enumerable: false,
    value: 2,
  });
  hidden[Symbol('ignored')] = 3;
  assert.equal(equal(hidden, { x: 1 }), true);
});

test('ECS reads matching primitive/shared values once and keeps later membership checks live', () => {
  for (const value of [undefined, null, false, 0, -0, '', 'same', {}, [], NaN]) {
    const calls = [];
    const a = {
      get value() {
        calls.push('a');
        return value;
      },
    };
    const b = {
      get value() {
        calls.push('b');
        return value;
      },
    };
    assert.equal(equal(a, b), !Number.isNaN(value));
    assert.deepEqual(calls, ['a', 'b']);
  }
  const b = { first: 1, later: undefined };
  const a = {
    get first() {
      delete b.later;
      return 1;
    },
    later: undefined,
  };
  assert.equal(equal(a, b), false);
});
