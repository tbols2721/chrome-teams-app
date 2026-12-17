import { describe, expect, it } from 'vitest';
import { emit, on } from '../../src/sidepanel/state';

describe('the events of the side panel', () => {
  it('run the listeners of an event in the order of subscription, and only theirs', () => {
    const calls: string[] = [];
    on('lines', () => calls.push('first'));
    on('lines', () => calls.push('second'));
    on('model', () => calls.push('model'));
    emit('lines');
    expect(calls).toEqual(['first', 'second']);
    emit('library');
    expect(calls).toEqual(['first', 'second']);
  });
});
