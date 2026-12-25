// Yearly population history. Pure data: no randomness and no effect on the simulation.
export const TRENDS = { samples: 240, kingdoms: 12 };

export function sample_trends(world) {
    const samples = world.trends, year = world.year;
    if (samples.length && samples.at(-1).year >= year) return;
    const populations = new Map();
    let soldiers = 0;
    for (const person of world.people) {
        populations.set(person.village_id, (populations.get(person.village_id) || 0) + 1);
        if (person.role === 'soldier') soldiers++;
    }
    const kingdoms = [...populations].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, TRENDS.kingdoms);
    samples.push({ year, population: world.people.length, soldiers, wildlife: world.animals.length, kingdoms });
    // Dropping every second sample keeps the first and newest years; older history becomes coarser.
    if (samples.length > TRENDS.samples) world.trends = samples.filter((_, index) => index % 2 === 0);
}

export function valid_trends(data, { max_people, max_animals }) {
    if (data.trends === undefined) return true;
    if (!Array.isArray(data.trends) || data.trends.length > TRENDS.samples) return false;
    const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    const known = new Set(data.villages.map(village => village.id));
    const current_year = Math.floor(data.time / (data.year_length || 20)) + 1;
    let previous = 0;
    for (const sample of data.trends) {
        if (!sample || typeof sample !== 'object' || !integer(sample.year, previous + 1, current_year)
            || !integer(sample.population, 0, max_people) || !integer(sample.soldiers, 0, sample.population)
            || !integer(sample.wildlife, 0, max_animals)
            || !Array.isArray(sample.kingdoms) || sample.kingdoms.length > TRENDS.kingdoms) return false;
        const seen = new Set();
        let total = 0;
        for (const entry of sample.kingdoms) {
            if (!Array.isArray(entry) || entry.length !== 2 || !known.has(entry[0]) || seen.has(entry[0])
                || !integer(entry[1], 1, sample.population)) return false;
            seen.add(entry[0]); total += entry[1];
        }
        if (total > sample.population) return false;
        previous = sample.year;
    }
    return true;
}

export function restore_trends(data) {
    return (data.trends || []).map(({ year, population, soldiers, wildlife, kingdoms }) =>
        ({ year, population, soldiers, wildlife, kingdoms: kingdoms.map(entry => [...entry]) }));
}

export function world_series(samples) {
    return [['population', 'Population'], ['soldiers', 'Soldiers'], ['wildlife', 'Wildlife']]
        .map(([id, name]) => ({ id, name, values: samples.map(sample => sample[id]) }));
}

// The largest kingdoms in the newest sample. Null marks a year before founding, or one
// where a kingdom fell outside the recorded largest group, so it is never drawn as zero.
export function kingdom_series(samples, villages, limit = 5) {
    const largest = (samples.at(-1)?.kingdoms || []).slice(0, limit);
    return largest.flatMap(([id]) => {
        const kingdom = villages.find(village => village.id === id);
        if (!kingdom) return [];
        const values = samples.map(sample => {
            const entry = sample.kingdoms.find(([kingdom_id]) => kingdom_id === id);
            if (entry) return entry[1];
            return sample.year < (kingdom.founded_year || 1) || sample.kingdoms.length >= TRENDS.kingdoms ? null : 0;
        });
        return [{ id, name: kingdom.name, color: kingdom.color, values }];
    });
}

export function axis_ticks(maximum) {
    const rough = Math.max(1, maximum) / 4, power = 10 ** Math.floor(Math.log10(rough));
    const step = Math.max(1, [1, 2, 5, 10].find(multiple => multiple * power >= rough) * power);
    return Array.from({ length: Math.ceil(Math.max(1, maximum) / step) + 1 }, (_, index) => index * step);
}

export function describe_series(samples, series) {
    if (!samples.length) return '';
    return series.map(({ name, values }) => {
        const start = values.findIndex(value => value !== null);
        const peak = Math.max(...values.filter(value => value !== null));
        const now = values.at(-1);
        const change = values[start] === now ? `steady at ${now}` : `${values[start]} to ${now}`;
        return `${name}: ${change} since year ${samples[start].year}, peak ${peak} in year ${samples[values.indexOf(peak)].year}.`;
    }).join(' ');
}
