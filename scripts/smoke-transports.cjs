const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const import_src = name => import(pathToFileURL(path.join(__dirname, '..', 'src', name)).href);
app.commandLine.appendSwitch('disable-gpu');
app.setPath('userData', path.join(app.getPath('temp'), `genesis-transport-smoke-${process.pid}`));

async function build_world() {
    const { World, T } = await import_src('simulation.js');
    const { MACHINES } = await import_src('machines.js');
    const world = new World({ preset: 'empty', inhabited: false, seed: 'transport-native', name: 'Across the strait' });
    Object.assign(world.laws, { diplomacy: false, expansion: false, rebellions: false, natural_events: false });
    for (let y = 40; y <= 85; y++) for (const [left, right] of [[45, 80], [112, 147]]) {
        for (let x = left; x <= right; x++) world.set_tile(x, y, T.GRASS);
    }
    const home = world.found_village(70.5, 62.5), enemy = world.found_village(122.5, 62.5);
    home.food = 5000; home.wood = 200;
    home.buildings.push({ type: 'dock', x: 79, y: 62, growth: 0, harvests: 0, stock: 0, integrity: 100 });
    for (let i = 0; i < 11; i++) {
        world.add_person(69 + i * 0.3, 62.5, home.id);
        const person = world.people.at(-1); person.age = world.year_length * 25;
        if (i > 4) person.role = 'soldier';
    }
    world.add_person(123, 62, enemy.id);
    const sailor = world.people[1]; sailor.x = 82.5; sailor.y = 62.5;
    world.machines.push({ id: world.next_id++, kingdom_id: home.id, kind: 'boat', x: 82.5, y: 62.5,
        dx: 1, dy: 0, health: MACHINES.boat.health, decision: 0, cooldown: 0, cargo: 0,
        recipient_id: null, delivered: 0, crew_id: sailor.id, crew_aboard: true });
    world.set_relation(home.id, enemy.id, 'war');
    for (let i = 0; i < 2000 && world.transports[0]?.stage !== 'sail'; i++) world.step(0.125);
    for (let i = 0; i < 40; i++) world.step(0.125);
    assert.equal(world.transports[0].stage, 'sail');
    return world;
}

app.whenReady().then(async () => {
    const artifacts = path.join(__dirname, '..', 'artifacts', 'transports');
    await fs.mkdir(artifacts, { recursive: true });
    const win = new BrowserWindow({ width: 1366, height: 768, show: false,
        webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    const errors = [], checks = [];
    win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
    const js = code => win.webContents.executeJavaScript(code, true);
    const wait_for = async (condition, label) => {
        for (let i = 0; i < 100; i++) { if (await js(condition)) return; await delay(100); }
        assert.fail(`Timed out: ${label}`);
    };
    const click = async point => {
        const p = { x: Math.round(point.x), y: Math.round(point.y), button: 'left', clickCount: 1 };
        win.webContents.sendInputEvent({ type: 'mouseDown', ...p });
        win.webContents.sendInputEvent({ type: 'mouseUp', ...p }); await delay(200);
    };
    const click_element = async selector => click(await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});
        e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
    const boat_point = () => js(`(()=>{const w=genesis.snapshot(),c=genesis.camera(),b=w.machines[0],
        r=document.querySelector('#world').getBoundingClientRect();
        return{x:r.x+c.origin.x+b.x*6*c.base*c.zoom,y:r.y+c.origin.y+b.y*6*c.base*c.zoom}})()`);
    const screenshot = async name => fs.writeFile(path.join(artifacts, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    try {
        const save = (await build_world()).serialize();
        await win.loadFile(process.env.GENESIS_SMOKE_INDEX || path.join(__dirname, '..', 'index.html'));
        await win.webContents.insertCSS('* {transition:none!important;animation:none!important}');
        await js('document.querySelector("#menu-load").click()');
        await js(`(()=>{const input=document.querySelector('#import'),dt=new DataTransfer();
            dt.items.add(new File([${JSON.stringify(JSON.stringify(save))}],'transport.json',{type:'application/json'}));
            input.files=dt.files;input.dispatchEvent(new Event('change'))})()`);
        await wait_for(`genesis.snapshot().name===${JSON.stringify(save.name)}&&!document.querySelector('#load-dialog').open`, 'import');
        if (!await js('document.querySelector("#start-screen").hidden')) await js('document.querySelector("#menu-paint").click()');
        await js('document.querySelector("#observe").click()');
        await delay(3500);
        for (const width of [1366, 1024]) {
            win.setSize(width, 768); await delay(250);
            await js('document.querySelector("#zoom-reset").click()'); await delay(250);
            const before = await js('JSON.stringify(genesis.snapshot())');
            await click(await boat_point());
            const text = await js('document.querySelector("#entity-card").innerText');
            assert.match(text, /Troop transport/); assert.match(text, /Sailing to the enemy coast/);
            assert.match(text, /6 \/ 8/); assert.match(text, /\d+ food · \d+ water/);
            const box = await js(`(()=>{const r=document.querySelector('#entity-card').getBoundingClientRect();
                return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:innerWidth,h:innerHeight}})()`);
            assert.ok(box.left >= 0 && box.right <= box.w && box.top >= 0 && box.bottom <= box.h, 'card stays on screen');
            assert.equal(await js('JSON.stringify(genesis.snapshot())'), before, 'inspection never changes the world');
            await screenshot(`inspector-${width}`);
            await click_element('[data-action="close-ship"]');
            checks.push(`Paused transport inspection fits ${width}px and changes nothing`);
        }
        await js('document.querySelector("[name=map-layer][value=routes]").click()'); await delay(200);
        assert.match(await js('document.querySelector("#layer-legend").textContent'), /1 troop transport/);
        await screenshot('routes-layer');
        checks.push('Routes layer lists the transport');
        await click(await boat_point());
        await click_element('[data-action="recall-transport"]');
        assert.equal(await js('genesis.snapshot().transports[0].reason'), 'recalled');
        assert.equal(await js('document.querySelector("[data-action=recall-transport]")===null'), true);
        checks.push('Recall works from native input');
        await js('document.querySelector("[data-speed=\\"20\\"]").click()');
        await wait_for('genesis.snapshot().transports.length===0', 'soldiers return at 20x');
        const world = await js('genesis.snapshot()');
        const soldiers = world.people.filter(person => person.role === 'soldier');
        assert.equal(soldiers.length, 6); assert.ok(soldiers.every(person => !person.voyage_id && person.x < 81));
        checks.push('All six soldiers return home at 20x');
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ checks, errors }, null, 2)); app.exit(0);
    } catch (error) {
        await screenshot('failure').catch(() => {});
        console.error(error, errors); app.exit(1);
    }
});
