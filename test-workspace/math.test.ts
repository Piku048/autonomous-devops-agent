import { describe, it, expect } from 'vitest';
import { add, multiply, subtract } from './math.js';

describe('Math Operations', () => {
  it('should correctly add two numbers', () => {
    expect(add(2, 3)).toBe(5);
  });

  it('should correctly multiply two numbers', () => {
    expect(multiply(3, 4)).toBe(12);
  });

  it('should correctly subtract two numbers', () => {
    expect(subtract(10, 4)).toBe(6);
  });
});
