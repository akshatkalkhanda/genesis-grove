import { axis_ticks, describe_series, kingdom_series, world_series } from './trends.js';
import { count_label } from './labels.js';

const SVG = 'http://www.w3.org/2000/svg';
const WORLD_COLORS = { population: '#85a336', soldiers: '#c65a8f', wildlife: '#3f95cf' };
const DASHES = ['', '9 4', '2 4', '12 4 2 4', '5 3'];
const HEIGHT = 230, MARGIN = { top: 12, right: 14, bottom: 26, left: 40 };

function svg(tag, attributes = {}, text = '') {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.textContent = text;
    return node;
}
function element(tag, class_name, text = '') {
    const node = document.createElement(tag); node.className = class_name; node.textContent = text;
    return node;
}
function line_path(values, x, y) {
    let path = '', drawing = false;
    for (const [index, value] of values.entries()) {
        if (value === null) { drawing = false; continue; }
        path += `${drawing ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
        drawing = true;
    }
    return path;
}

export function bind_trends_ui({ get_world }) {
    const $ = id => document.getElementById(id);
    const dialog = $('trends-dialog'), body = $('trends-body');
    const buttons = [...document.querySelectorAll('[data-trend]')];
    let view = 'world';

    function draw(selected = null) {
        const world = get_world(), samples = world.trends;
        for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.trend === view));
        body.replaceChildren();
        const series = view === 'world'
            ? world_series(samples).map(item => ({ ...item, color: WORLD_COLORS[item.id] }))
            : kingdom_series(samples, world.villages);
        if (samples.length < 2 || !series.length) {
            body.append(element('p', 'trend-empty', samples.length < 2
                ? 'Trends need at least two recorded years. Let time run, then come back to see how your world is changing.'
                : 'No kingdoms are alive to compare. Place people on land to begin one.'));
            return;
        }
        const width = Math.max(260, Math.round(body.clientWidth));
        const first = samples[0].year, last = samples.at(-1).year;
        const ticks = axis_ticks(Math.max(...series.flatMap(item => item.values)));
        const right = width - MARGIN.right, bottom = HEIGHT - MARGIN.bottom;
        const x = index => MARGIN.left + (samples[index].year - first) / (last - first) * (right - MARGIN.left);
        const y = value => bottom - value / ticks.at(-1) * (bottom - MARGIN.top);
        const chart = svg('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, width, height: HEIGHT,
            role: 'slider', tabindex: 0, 'aria-label': 'Year shown in the readout',
            'aria-describedby': 'trend-summary', 'aria-valuemin': first, 'aria-valuemax': last });
        for (const tick of ticks) {
            chart.append(svg('line', { class: 'trend-grid', x1: MARGIN.left, x2: right, y1: y(tick), y2: y(tick) }),
                svg('text', { class: 'trend-axis', x: MARGIN.left - 7, y: y(tick) + 4, 'text-anchor': 'end' }, tick.toLocaleString()));
        }
        chart.append(svg('text', { class: 'trend-axis', x: MARGIN.left, y: HEIGHT - 6 }, `Year ${first}`),
            svg('text', { class: 'trend-axis', x: right, y: HEIGHT - 6, 'text-anchor': 'end' }, `Year ${last}`));
        const cursor = svg('line', { class: 'trend-cursor', y1: MARGIN.top, y2: bottom });
        chart.append(cursor);
        const legend = element('ul', 'trend-legend');
        const marks = series.map((item, position) => {
            const stroke = { stroke: item.color, 'stroke-dasharray': DASHES[position] };
            chart.append(svg('path', { class: 'trend-line', d: line_path(item.values, x, y), ...stroke }));
            const dot = svg('circle', { class: 'trend-dot', r: 4.5, fill: item.color });
            const row = document.createElement('li'), key = svg('svg', { width: 30, height: 10, 'aria-hidden': 'true' });
            key.append(svg('line', { class: 'trend-line', x1: 1, x2: 29, y1: 5, y2: 5, ...stroke }));
            const value = document.createElement('b');
            row.append(key, element('span', 'trend-name', item.name), value); legend.append(row);
            return { dot, value, item };
        });
        chart.append(...marks.map(mark => mark.dot));
        const readout = element('p', 'trend-readout');
        let current = samples.length - 1;
        const show = index => {
            current = Math.max(0, Math.min(samples.length - 1, index));
            readout.textContent = `Year ${samples[current].year}`;
            cursor.setAttribute('x1', x(current)); cursor.setAttribute('x2', x(current));
            for (const { dot, value, item } of marks) {
                const amount = item.values[current];
                value.textContent = amount === null ? '—' : amount.toLocaleString();
                dot.setAttribute('visibility', amount === null ? 'hidden' : 'visible');
                if (amount !== null) { dot.setAttribute('cx', x(current)); dot.setAttribute('cy', y(amount)); }
            }
            chart.setAttribute('aria-valuenow', samples[current].year);
            chart.setAttribute('aria-valuetext', `Year ${samples[current].year}. ${marks.map(({ item }) =>
                `${item.name}: ${item.values[current] ?? 'no record'}`).join(', ')}`);
        };
        const follow_pointer = event => {
            const bounds = chart.getBoundingClientRect();
            const at = (event.clientX - bounds.left) * width / bounds.width;
            let nearest = 0;
            for (let index = 1; index < samples.length; index++) {
                if (Math.abs(x(index) - at) < Math.abs(x(nearest) - at)) nearest = index;
            }
            show(nearest);
        };
        chart.onpointermove = chart.onpointerdown = follow_pointer;
        chart.onkeydown = event => {
            const target = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1, ArrowUp: current + 1,
                PageDown: current - 10, PageUp: current + 10, Home: 0, End: samples.length - 1 }[event.key];
            if (target === undefined) return;
            event.preventDefault(); show(target);
        };
        const summary = element('p', 'trend-summary', describe_series(samples, series)); summary.id = 'trend-summary';
        const note = element('p', 'muted', `${count_label(samples.length, 'sample')} from year ${first} to ${last}, taken as each year begins. ${view === 'kingdoms'
            ? 'Shows the five largest kingdoms today; a dash means the kingdom was not founded or not recorded that year.'
            : 'Longer histories keep fewer points per year.'}`);
        body.append(readout, chart, legend, summary, note);
        show(selected ?? current);
        return () => current;
    }
    let position = null;
    const redraw = (keep = false) => { position = draw(keep ? position?.() : null); };
    for (const button of buttons) button.onclick = () => { view = button.dataset.trend; redraw(true); };
    $('open-trends').onclick = () => { dialog.showModal(); redraw(); };
    window.addEventListener('resize', () => { if (dialog.open) redraw(true); });
}
