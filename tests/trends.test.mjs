import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/simulation.js';
import { TRENDS, axis_ticks, describe_series, kingdom_series, sample_trends, world_series } from '../src/trends.js';

function settled_world() {
    const world = new World({ preset: 'empty', inhabited: false });
    world.apply('grass', 40, 40, 8);
    world.apply('human', 40, 40, 1);
    world.apply('sheep', 42, 40, 1);
    return world;
}

test('stepping samples once per year without using simulation randomness', () => {
    const world = settled_world();
    world.step(0.125);
    assert.equal(world.trends.length, 1);
    assert.deepEqual(world.trends[0], { year: 1, population: 3, soldiers: 0, wildlife: 1,
        kingdoms: [[world.villages[0].id, 3]] });
    world.step(0.125);
    assert.equal(world.trends.length, 1);
    while (world.year < 3) world.step(0.125);
    assert.deepEqual(world.trends.map(sample => sample.year), [1, 2, 3]);
    const rng = world.rng;
    world.time += world.year_length; sample_trends(world);
    assert.equal(world.trends.length, 4);
    assert.equal(world.rng, rng);
});

test('long histories stay bounded, ordered and keep their first and newest years', () => {
    const world = settled_world();
    for (let year = 1; year <= 2000; year++) {
        world.time = (year - 1) * world.year_length; sample_trends(world);
        assert.ok(world.trends.length <= TRENDS.samples);
        assert.equal(world.trends.at(-1).year, year);
    }
    assert.equal(world.trends[0].year, 1);
    assert.ok(world.trends.length > TRENDS.samples / 2);
    assert.ok(world.trends.every((sample, index) => index === 0 || sample.year > world.trends[index - 1].year));
    assert.deepEqual(World.deserialize(world.serialize()).trends, world.trends);
});

test('saves round-trip trends, detach copies, and accept worlds without the field', () => {
    const world = settled_world(); world.step(0.125);
    const data = world.serialize(), restored = World.deserialize(JSON.parse(JSON.stringify(data)));
    assert.deepEqual(restored.trends, world.trends);
    data.trends[0].kingdoms[0][1] = 1;
    assert.equal(world.trends[0].kingdoms[0][1], 3);
    delete data.trends;
    const legacy = World.deserialize(data);
    assert.deepEqual(legacy.trends, []);
    legacy.step(0.125);
    assert.equal(legacy.trends.length, 1);
});

test('malformed trends are rejected', () => {
    const world = settled_world(); world.step(0.125);
    const id = world.villages[0].id;
    const cases = [
        null, {}, 'no', [null], [[]],
        { year: 0 }, { year: 2 }, { year: 1.5 }, { year: '1' },
        { population: -1 }, { population: 1201 }, { population: NaN }, { soldiers: 4 }, { wildlife: 351 }, { wildlife: undefined },
        { kingdoms: null }, { kingdoms: [[id]] }, { kingdoms: [[id, 0]] }, { kingdoms: [[id, 4]] }, { kingdoms: [[id, '3']] },
        { kingdoms: [[999, 1]] }, { kingdoms: [[id, 1], [id, 1]] }, { kingdoms: [null] }
    ];
    for (const change of cases) {
        const data = world.serialize();
        data.trends = change && !Array.isArray(change) && typeof change === 'object' && Object.keys(change).length
            ? [{ ...data.trends[0], ...change }] : change;
        assert.throws(() => World.deserialize(data), /not a valid/, JSON.stringify(change));
    }
    const repeated = world.serialize(); repeated.trends.push(repeated.trends[0]);
    assert.throws(() => World.deserialize(repeated), /not a valid/);
    const oversized = world.serialize(); oversized.time = 1e6;
    oversized.trends = Array.from({ length: TRENDS.samples + 1 }, (_, index) => ({ ...world.trends[0], year: index + 1 }));
    assert.throws(() => World.deserialize(oversized), /not a valid/);
    oversized.trends.pop();
    assert.equal(World.deserialize(oversized).trends.length, TRENDS.samples);
});

test('kingdom series separate unknown years from an empty kingdom', () => {
    const full = Array.from({ length: TRENDS.kingdoms }, (_, index) => [index + 10, 5]);
    const samples = [
        { year: 1, kingdoms: [[1, 9]] }, { year: 2, kingdoms: [[1, 8]] },
        { year: 3, kingdoms: full }, { year: 4, kingdoms: [[2, 6], [1, 4]] }
    ];
    const villages = [{ id: 1, name: 'Old', color: '#ff0000' }, { id: 2, name: 'New', color: '#00ff00', founded_year: 2 }];
    const series = kingdom_series(samples, villages);
    assert.deepEqual(series.map(item => [item.name, item.color, item.values]),
        [['New', '#00ff00', [null, 0, null, 6]], ['Old', '#ff0000', [9, 8, null, 4]]]);
    assert.equal(kingdom_series(samples, villages, 1).length, 1);
    assert.deepEqual(kingdom_series([], villages), []);
    assert.match(describe_series(samples, series), /^New: 0 to 6 since year 2, peak 6 in year 4\. Old: 9 to 4 since year 1, peak 9 in year 1\.$/);
});

test('axis ticks are whole, start at zero and cover the maximum', () => {
    for (const maximum of [0, 1, 3, 7, 62, 249, 1200]) {
        const ticks = axis_ticks(maximum);
        assert.equal(ticks[0], 0);
        assert.ok(ticks.at(-1) >= maximum && ticks.length >= 2 && ticks.length <= 6, `${maximum}: ${ticks}`);
        assert.ok(ticks.every(Number.isInteger));
    }
    assert.deepEqual(world_series([{ population: 3, soldiers: 1, wildlife: 2 }]).map(item => item.values), [[3], [1], [2]]);
});
