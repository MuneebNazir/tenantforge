import { describe, expect, it } from '@jest/globals';
import { axisTicks } from '@/lib/chart-scale';

describe('axisTicks', () => {
  it.each([
    [0, [0, 1]],
    [1, [0, 1]],
    [4, [0, 1, 2, 3, 4]],
    [7, [0, 2, 4, 6, 8]],
    [30, [0, 10, 20, 30]],
    [31, [0, 10, 20, 30, 40]],
    [100, [0, 20, 40, 60, 80, 100]],
    [1234, [0, 500, 1000, 1500]],
  ])('covers %d', (max, ticks) => expect(axisTicks(max)).toEqual(ticks));
});
