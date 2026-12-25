const escape_pattern = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Numbered realms extend another name ("Human Amberwick 2"), so the longest match wins.
// Numbered towns without a kingdom of that name still belong to the shorter one.
export function kingdom_matcher(names) {
    const ordered = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
    if (!ordered.length) return () => new Set();
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ordered.map(escape_pattern).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
    return text => new Set(text.match(pattern) || []);
}

export function filter_events(events, { kind = 'all', query = '', kingdom = '', names = [] } = {}) {
    const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const mentioned = kingdom ? kingdom_matcher([...names, kingdom]) : null;
    return events.filter(event => {
        if (kind !== 'all' && event.kind !== kind) return false;
        const text = `year ${event.year} ${event.text}`.toLocaleLowerCase();
        return terms.every(term => text.includes(term)) && (!mentioned || mentioned(event.text).has(kingdom));
    });
}
