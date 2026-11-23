/** Count-only diagnostic; normal rendering has no SDF method wrappers. */
export async function collectSDFUpdates<T>(
  backend: 'ecs',
  run: () => Promise<T>,
) {
  // Reject stale callers explicitly; never certify a Core request using ECS.
  if (backend !== 'ecs')
    throw new Error(
      'Unsupported renderer: Core is retired in the Tolaria fork.',
    );
  const { SDF } = await import('../../../packages/ecs/src/drawcalls/SDF');
  return collectSDFUpdatesForPrototype(SDF.prototype, run);
}

/** Instrument the real prototype and restore even after partial setup/failure. */
export async function collectSDFUpdatesForPrototype<T>(
  target: object,
  run: () => Promise<T>,
) {
  const counts = { geometryBuilds: 0, packedRows: 0 };
  const restore: (() => void)[] = [];
  try {
    for (const [method, counter] of [
      ['createGeometry', 'geometryBuilds'],
      ['generateBuffer', 'packedRows'],
    ] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(target, method);
      if (!descriptor || typeof descriptor.value !== 'function')
        throw new Error(`Missing SDF diagnostic method: ${method}`);
      const original = descriptor.value;
      Object.defineProperty(target, method, {
        ...descriptor,
        value: function (this: { instanced: boolean }, ...args: unknown[]) {
          if (this.instanced) counts[counter]++;
          return Reflect.apply(original, this, args);
        },
      });
      restore.push(() => Object.defineProperty(target, method, descriptor));
    }
    return { counts, result: await run() };
  } finally {
    restore.reverse().forEach((undo) => undo());
  }
}
