import { imageDataToColorPencilProcessed } from '../../packages/plugin-filter/src/utils/color-pencil';
import { pencilDrawing } from '../../packages/plugin-filter/src/utils/color-pencil/pencilDrawing';

jest.mock(
  '../../packages/plugin-filter/src/utils/color-pencil/pencilDrawing',
  () => ({
    pencilDrawing: jest.fn(),
    imageDataToPencilTexture: jest.fn(),
  }),
);

const originalImageData = Object.getOwnPropertyDescriptor(
  globalThis,
  'ImageData',
);
class StrictImageData {
  readonly colorSpace = 'srgb';
  constructor(
    readonly data: Uint8ClampedArray<ArrayBuffer>,
    readonly width: number,
    readonly height: number,
  ) {
    if (Object.prototype.toString.call(data.buffer) !== '[object ArrayBuffer]')
      throw new TypeError('ImageData needs ArrayBuffer');
    if (data.byteLength !== width * height * 4)
      throw new RangeError('RGBA dimensions');
  }
}
beforeEach(() => {
  Object.defineProperty(globalThis, 'ImageData', {
    configurable: true,
    value: StrictImageData,
  });
});
afterEach(() => {
  jest.resetAllMocks();
  if (originalImageData)
    Object.defineProperty(globalThis, 'ImageData', originalImageData);
  else Reflect.deleteProperty(globalThis, 'ImageData');
});

for (const kind of ['ordinary', 'shared'] as const) {
  test(`color pencil owns an exact RGBA copy of an offset ${kind} kernel view`, () => {
    const buffer =
      kind === 'shared' ? new SharedArrayBuffer(12) : new ArrayBuffer(12);
    const pixels = new Uint8ClampedArray(buffer, 4, 4);
    pixels.set([11, 22, 33, 255]);
    jest.mocked(pencilDrawing).mockReturnValue(pixels);
    const input = new StrictImageData(
      new Uint8ClampedArray([1, 2, 3, 255]),
      1,
      1,
    );
    const output = imageDataToColorPencilProcessed(
      input,
      {},
      { gray: new Float32Array([0.5]), width: 1, height: 1 },
    );
    expect(Array.from(output.data)).toEqual([11, 22, 33, 255]);
    expect(output.width).toBe(1);
    expect(output.height).toBe(1);
    expect(output.data.byteOffset).toBe(0);
    expect(Object.prototype.toString.call(output.data.buffer)).toBe('[object ArrayBuffer]');
    expect(output.data.buffer).not.toBe(buffer);
    pixels.fill(0);
    expect(Array.from(output.data)).toEqual([11, 22, 33, 255]);
  });
}
