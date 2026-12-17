import { describe, expect, it } from 'vitest';
import { asJpegName, fitWithin } from './reducePhoto';

describe('fitWithin', () => {
  it('reduz pelo lado maior, na mesma proporção, e nunca aumenta', () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 4000, 2000)).toEqual({ width: 1500, height: 2000 });
    expect(fitWithin(800, 600, 2000)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10_000, 1, 2000)).toEqual({ width: 2000, height: 1 });
  });
});

describe('asJpegName', () => {
  it('troca a extensão, e não deixa o nome vazio', () => {
    expect(asJpegName('IMG_1.HEIC')).toBe('IMG_1.jpg');
    expect(asJpegName('nota.fiscal.png')).toBe('nota.fiscal.jpg');
    expect(asJpegName('.png')).toBe('photo.jpg');
  });
});
