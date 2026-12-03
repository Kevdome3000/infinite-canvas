/** Count-only correctness probe; timed benchmarks never install these wrappers. */
export async function collectPaintGeometryBuilds<T>(
  backend: 'core' | 'ecs',
  run: () => Promise<T>,
) {
  if (backend !== 'ecs') {
    throw new Error('Core is retired in this fork; paint probes require ECS');
  }
  const [mesh, stroke] = await Promise.all([
    import('../../../packages/ecs/src/drawcalls/Mesh'),
    import('../../../packages/ecs/src/drawcalls/SmoothPolyline'),
  ]);
  const counts = { mesh: 0, stroke: 0 };
  const restore: (() => void)[] = [];
  try {
    for (const [name, prototype] of [
      ['mesh', mesh.Mesh.prototype],
      ['stroke', stroke.SmoothPolyline.prototype],
    ] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(
        prototype,
        'createGeometry',
      )!;
      const original = descriptor.value;
      Object.defineProperty(prototype, 'createGeometry', {
        ...descriptor,
        value: function (...args: unknown[]) {
          counts[name]++;
          return original.apply(this, args);
        },
      });
      restore.push(() =>
        Object.defineProperty(prototype, 'createGeometry', descriptor),
      );
    }
    return { counts, result: await run() };
  } finally {
    restore.reverse().forEach((undo) => undo());
  }
}
