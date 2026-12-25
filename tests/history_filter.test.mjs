import test from 'node:test';
import assert from 'node:assert/strict';
import { filter_events, kingdom_matcher } from '../src/history_filter.js';
import { count_label } from '../src/labels.js';

const names = ['Human Amberwick', 'Human Amberwick 2', 'Elf Rosehaven'];
const events = [
    { year: 9, kind: 'village', text: 'Human Amberwick 2 builds a granary.' },
    { year: 8, kind: 'disaster', text: 'Human Amberwick and Elf Rosehaven declare war.' },
    { year: 7, kind: 'village', text: 'Human Amberwick establishes Human Amberwick 1.' },
    { year: 6, kind: 'village', text: 'Human Amberwick 2 sends 4 wood to Human Amberwick by caravan.' },
    { year: 5, kind: 'creation', text: 'A new world awakens.' }
];
const years = options => filter_events(events, { names, ...options }).map(event => event.year);

test('kingdom filter does not confuse names that extend one another', () => {
    assert.deepEqual(years({ kingdom: 'Human Amberwick' }), [8, 7, 6]);
    assert.deepEqual(years({ kingdom: 'Human Amberwick 2' }), [9, 6]);
    assert.deepEqual(years({ kingdom: 'Elf Rosehaven' }), [8]);
});

test('matching respects word boundaries, possessives and special characters', () => {
    const match = kingdom_matcher([...names, 'Odd (A+B)']);
    assert.deepEqual([...match('Human Amberwicks gather')], []);
    assert.deepEqual([...match('Human Amberwick 25 falls')], ['Human Amberwick']);
    assert.deepEqual([...match("Human Amberwick 2's king")], ['Human Amberwick 2']);
    assert.deepEqual([...match('Odd (A+B) wakes')], ['Odd (A+B)']);
    assert.equal(kingdom_matcher([])('anything').size, 0);
});

test('search needs every word, ignores case and combines with other filters', () => {
    assert.deepEqual(years({}), [9, 8, 7, 6, 5]);
    assert.deepEqual(years({ query: '  GRANARY builds ' }), [9]);
    assert.deepEqual(years({ query: 'year 7' }), [7]);
    assert.deepEqual(years({ query: '(' }), []);
    assert.deepEqual(years({ query: 'amberwick', kind: 'village', kingdom: 'Human Amberwick' }), [7, 6]);
    assert.deepEqual(years({ query: 'granary', kingdom: 'Elf Rosehaven' }), []);
});

test('counts use the singular only for one', () => {
    assert.equal(count_label(1, 'town'), '1 town');
    assert.equal(count_label(0, 'garrison'), '0 garrisons');
    assert.equal(count_label(1, 'person', 'people'), '1 person');
    assert.equal(count_label(2, 'person', 'people'), '2 people');
});
