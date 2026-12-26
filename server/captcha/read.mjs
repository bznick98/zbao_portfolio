import { readFile } from 'node:fs/promises';
import jpeg from 'jpeg-js';
import * as ort from 'onnxruntime-web';

// Reads CEAC's CAPTCHA with the model from https://github.com/Andision/CEACStatusBot (GPL-3.0, see LICENSE here).
// The preparation and decoding follow its captcha/onnx.py.

const CHARACTERS = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const [WIDTH, HEIGHT] = [200, 50];
ort.env.wasm.numThreads = 1;
let session;

async function load() {
  // Written out in full so that Vercel's bundler finds both files.
  ort.env.wasm.wasmBinary = await readFile(new URL('../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url));
  return ort.InferenceSession.create(await readFile(new URL('./captcha.onnx', import.meta.url)));
}

/** Takes the JPEG CEAC serves and returns its characters. */
export async function readCaptcha(image) {
  const { width, height, data } = jpeg.decode(image, { useTArray: true, maxResolutionInMP: 1 });
  if (width !== WIDTH || height !== HEIGHT) throw Error(`Unexpected CAPTCHA size ${width}x${height}`);
  const size = WIDTH * HEIGHT;
  const input = new Float32Array(3 * size);
  for (let pixel = 0; pixel < size; pixel++)
    for (let channel = 0; channel < 3; channel++) input[channel * size + pixel] = data[pixel * 4 + channel] / 255;
  session ??= load().catch(error => { session = undefined; throw error; });
  const { output } = await (await session).run({ input: new ort.Tensor('float32', input, [1, 3, HEIGHT, WIDTH]) });
  const [steps, , classes] = output.dims;
  let text = '', previous = 0;
  for (let step = 0; step < steps; step++) {
    const scores = output.data.subarray(step * classes, (step + 1) * classes);
    const best = scores.indexOf(Math.max(...scores));
    if (best && best !== previous) text += CHARACTERS[best];
    previous = best;
  }
  return text;
}
