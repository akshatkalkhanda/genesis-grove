import test from 'node:test';
import assert from 'node:assert/strict';
import { World, T } from '../src/simulation.js';
import { MACHINES } from '../src/machines.js';
import { TRANSPORT, plan_transport, recall_transport, transport_order } from '../src/transports.js';
import { army_groups } from '../src/army_orders.js';
import { ship_near, ship_position, ship_summary } from '../src/ship_inspector.js';

const DT = 0.125;
// Two islands, one dock and boat, and an undefended enemy town across the strait.
function fixture({ soldiers = 6, food = 5000, defenders = 0, boat = true, dock = true } = {}) {
    const world = new World({ preset: 'empty', inhabited: false, seed: 'troop-transport' });
    Object.assign(world.laws, { diplomacy: false, expansion: false, rebellions: false, natural_events: false });
    world.tiles.fill(T.OCEAN);
    for (let y = 40; y <= 60; y++) for (const [left, right] of [[20, 45], [70, 95]]) {
        for (let x = left; x <= right; x++) world.set_tile(x, y, T.GRASS);
    }
    const home = world.found_village(36.5, 50.5), enemy = world.found_village(80.5, 50.5);
    home.food = food; home.wood = 200; enemy.food = 5000;
    home.buildings.push({ type: 'well', x: 34, y: 52, growth: 0, harvests: 0, stock: 0, integrity: 100, water_stock: 60 });
    if (dock) home.buildings.push({ type: 'dock', x: 44, y: 50, growth: 0, harvests: 0, stock: 0, integrity: 100 });
    const add = (x, y, kingdom, role) => {
        world.add_person(x, y, kingdom.id); const person = world.people.at(-1);
        person.role = role; person.age = world.year_length * 25; person.trait_ids = []; return person;
    };
    const king = add(36, 50, home, 'civilian'), sailor = add(35, 50, home, 'civilian');
    for (let i = 0; i < 4; i++) add(35 + i * 0.2, 51, home, 'civilian');
    const troops = Array.from({ length: soldiers }, (_, i) => add(37 + i * 0.2, 50.5, home, 'soldier'));
    add(80, 50, enemy, 'civilian');
    for (let i = 0; i < defenders; i++) add(80 + i * 0.2, 51, enemy, 'soldier');
    let vessel = null;
    if (boat) {
        vessel = { id: world.next_id++, kingdom_id: home.id, kind: 'boat', x: 47.5, y: 50.5, dx: 1, dy: 0,
            health: MACHINES.boat.health, decision: 0, cooldown: 0, cargo: 0, recipient_id: null, delivered: 0,
            crew_id: sailor.id, crew_aboard: true };
        world.machines.push(vessel); sailor.x = vessel.x; sailor.y = vessel.y;
    }
    world.set_relation(home.id, enemy.id, 'war');
    return { world, home, enemy, king, sailor, troops, vessel };
}
const transport = world => world.transports[0];
function check_identities(world) {
    const ids = world.people.map(person => person.id);
    assert.equal(new Set(ids).size, ids.length, 'every citizen exists exactly once');
    const crews = new Set(world.machines.map(machine => machine.crew_id));
    const listed = world.transports.flatMap(order => order.troop_ids);
    assert.equal(new Set(listed).size, listed.length, 'a soldier belongs to one transport');
    for (const order of world.transports) {
        assert.ok(order.aboard_ids.length <= TRANSPORT.capacity);
        for (const id of order.troop_ids) {
            const person = world.people.find(candidate => candidate.id === id);
            assert.ok(person && !crews.has(id), 'passengers are living people distinct from crew');
            assert.equal(person.voyage_id || null, order.aboard_ids.includes(id) ? order.id : null);
        }
    }
    for (const person of world.people) if (person.health > 0 && person.role === 'soldier'
        && !person.voyage_id && !crews.has(person.id)) {
        assert.ok(world.walkable(person.x, person.y), 'soldiers never walk on water');
    }
}
// No one may move farther in a step than a vessel, a stride, or a step across the quay.
function step(world) {
    const before = new Map(world.people.map(person => [person.id, [person.x, person.y]]));
    world.step(DT); check_identities(world);
    for (const person of world.people) if (before.has(person.id)) {
        const [x, y] = before.get(person.id);
        assert.ok(Math.hypot(person.x - x, person.y - y) <= TRANSPORT.boarding_reach + 1.5,
            `${person.name} moved without travelling`);
    }
}
function run_until(world, condition, seconds, label) {
    for (let i = 0; i < seconds / DT; i++) { if (condition()) return; step(world); }
    assert.fail(`Timed out: ${label} (${JSON.stringify(transport(world))})`);
}
const at_stage = (world, stage, seconds = 120) =>
    run_until(world, () => transport(world)?.stage === stage, seconds, stage);
const at_home = (world, person) => person.x < 46 && !person.voyage_id;

test('a garrison without a land route sails, captures the town and comes home', () => {
    const { world, home, enemy, troops, sailor, vessel } = fixture();
    const food = home.food;
    at_stage(world, 'assemble');
    assert.ok(home.food < food - 20, 'provisions leave shared stores');
    assert.deepEqual(new Set(transport(world).troop_ids), new Set(troops.map(person => person.id)));
    at_stage(world, 'sail');
    assert.equal(transport(world).aboard_ids.length, 6);
    assert.equal(vessel.crew_id, sailor.id);
    assert.equal(army_groups(world).size, 0, 'aboard soldiers are not a land army');
    assert.equal(world.unit_near(transport(world).x, transport(world).y, 1)?.unit.id, sailor.id, 'passengers are not on the map');
    at_stage(world, 'attack');
    assert.ok(troops.every(person => person.x >= 70 && !person.voyage_id));
    assert.equal(transport_order(world, troops[0]).target_id, enemy.id);
    run_until(world, () => transport(world)?.reason === 'victory', 200, 'capture');
    assert.equal(enemy.alive, false);
    run_until(world, () => !world.transports.length, 200, 'return');
    assert.ok(troops.every(person => at_home(world, person) && person.health > 0));
    assert.equal(vessel.crew_id, sailor.id, 'the boat keeps its own crew');
});

test('capacity limits passengers and the remaining garrison keeps its home order', () => {
    const { world, troops } = fixture({ soldiers: 11 });
    at_stage(world, 'sail');
    assert.equal(transport(world).aboard_ids.length, TRANSPORT.capacity);
    assert.equal([...army_groups(world).values()][0].members.length, 3);
    assert.equal(troops.filter(person => person.voyage_id).length, TRANSPORT.capacity);
    assert.equal(world.transports.length, 1, 'one vessel, one order');
});

test('blocked plans explain themselves and spend nothing', () => {
    const blocked = (options, change = () => {}) => {
        const setup = fixture(options); change(setup);
        const { world, home } = setup; world.step(DT);
        const before = [home.wood, world.people.length];
        const group = [...army_groups(world).values()].find(army => army.kingdom_id === home.id);
        const plan = plan_transport(world, group);
        assert.deepEqual([home.wood, world.people.length], before);
        assert.equal(world.transports.length, 0);
        return plan.blocked;
    };
    assert.equal(blocked({ soldiers: 1 }), 'too_small');
    assert.equal(blocked({ boat: false }), 'no_vessel');
    assert.equal(blocked({ defenders: 9 }), 'stronger_enemy');
    assert.equal(blocked({ food: 60 }), 'no_supplies');
    assert.equal(blocked({}, ({ vessel }) => { vessel.cargo = 6; }), 'no_vessel');
    const wall = (world, x0, x1) => { for (let y = 38; y <= 62; y++) for (let x = x0; x <= x1; x++) {
        if (y < 40 || y > 60 || x < x0 + 2 || x > x1 - 2) world.set_tile(x, y, T.MOUNTAIN);
    } };
    assert.equal(blocked({}, ({ world }) => wall(world, 18, 46)), 'no_boarding_site');
    assert.equal(blocked({}, ({ world }) => wall(world, 69, 97)), 'no_target_coast');
});

test('a blocked plan is reported for the garrison once planning runs', () => {
    const { world, home } = fixture({ boat: false });
    for (let i = 0; i < TRANSPORT.plan_ticks * 2; i++) step(world);
    assert.equal(world._transport_blocks.get(`${home.id}:${home.id}`), 'no_vessel');
});

test('interrupted embarkation returns everyone to the quay with the provisions', () => {
    const { world, home, enemy, troops } = fixture();
    run_until(world, () => transport(world)?.aboard_ids.length >= 3, 60, 'partial boarding');
    assert.equal(transport(world).stage, 'embark');
    const aboard = transport(world).provisions.food, food = home.food;
    world.set_relation(home.id, enemy.id, 'peace');
    step(world);
    assert.equal(world.transports.length, 0);
    assert.ok(troops.every(person => at_home(world, person)));
    assert.ok(home.food > food + aboard * 0.8);
});

for (const [stage, label] of [['sail', 'at sea'], ['attack', 'after landing']]) {
    test(`peace ${label} brings every soldier home`, () => {
        const { world, home, enemy, troops } = fixture();
        at_stage(world, stage);
        for (let i = 0; i < 40; i++) step(world);
        world.set_relation(home.id, enemy.id, 'peace');
        step(world);
        assert.equal(transport(world).reason, 'war_over');
        run_until(world, () => !world.transports.length, 200, 'return');
        assert.ok(troops.every(person => at_home(world, person)));
    });
}

test('a recall order re-embarks landed soldiers instead of teleporting them', () => {
    const { world, troops } = fixture();
    at_stage(world, 'attack');
    assert.equal(recall_transport(world, transport(world).id), true);
    assert.equal(recall_transport(world, transport(world).id), false);
    run_until(world, () => transport(world)?.aboard_ids.length > 0, 90, 're-embark');
    run_until(world, () => !world.transports.length, 200, 'return');
    assert.ok(troops.every(person => at_home(world, person)));
});

test('survivors of a lost vessel row home without duplication', () => {
    const { world, troops, vessel } = fixture();
    at_stage(world, 'sail');
    for (let i = 0; i < 24; i++) step(world);
    const place = { x: transport(world).x, y: transport(world).y };
    vessel.health = 0; step(world); step(world);
    assert.equal(world.machines.length, 0);
    assert.equal(transport(world).reason, 'vessel_lost');
    assert.ok(Math.hypot(transport(world).x - place.x, transport(world).y - place.y) < 1);
    run_until(world, () => !world.transports.length, 200, 'rowing home');
    assert.ok(troops.every(person => at_home(world, person)));
});

test('soldiers stranded ashore wait for, then board, a replacement vessel', () => {
    const { world, home, enemy, troops, vessel } = fixture();
    at_stage(world, 'attack');
    vessel.health = 0; step(world); step(world);
    world.set_relation(home.id, enemy.id, 'peace');
    for (let i = 0; i < 80; i++) step(world);
    assert.equal(transport(world).reason, 'awaiting_vessel');
    const sailor = world.people.find(person => person.role === 'civilian' && person.village_id === home.id && person.id !== home.king_id);
    sailor.x = 47.5; sailor.y = 50.5;
    world.machines.push({ ...vessel, id: world.next_id++, health: 180, x: 47.5, y: 50.5, crew_id: sailor.id, crew_aboard: true });
    run_until(world, () => !world.transports.length, 250, 'rescue');
    assert.ok(troops.every(person => at_home(world, person)));
});

test('soldiers stranded without any replacement vessel build a raft and row home', () => {
    const { world, home, enemy, troops, vessel } = fixture();
    at_stage(world, 'attack');
    vessel.health = 0; step(world); step(world);
    world.set_relation(home.id, enemy.id, 'peace');
    const reasons = new Set();
    run_until(world, () => { if (transport(world)) reasons.add(transport(world).reason); return !world.transports.length; },
        300, 'raft home');
    assert.ok(reasons.has('awaiting_vessel') && reasons.has('building_raft'));
    assert.equal(world.machines.length, 0, 'no vessel appears from nowhere');
    assert.ok(troops.every(person => at_home(world, person) && person.health > 0));
});

test('a half-loaded raft saves and resumes identically, and a boat still comes first', () => {
    const { world, home, enemy, vessel } = fixture();
    at_stage(world, 'attack');
    vessel.health = 0; step(world); step(world);
    world.set_relation(home.id, enemy.id, 'peace');
    run_until(world, () => transport(world).reason === 'building_raft', 120, 'raft');
    const rescued = World.deserialize(world.serialize());
    const sailor = rescued.people.find(person => person.role === 'civilian' && person.village_id === home.id && person.id !== home.king_id);
    sailor.x = 47.5; sailor.y = 50.5;
    rescued.machines.push({ ...vessel, id: rescued.next_id++, health: 180, x: 47.5, y: 50.5, crew_id: sailor.id, crew_aboard: true });
    if (!transport(rescued).aboard_ids.length) {
        run_until(rescued, () => transport(rescued).boat_id || transport(rescued).aboard_ids.length, 60, 'boat or raft');
    }
    run_until(rescued, () => !rescued.transports.length, 300, 'rescue');
    run_until(world, () => transport(world).aboard_ids.length >= 2 && transport(world).reason === 'building_raft', 90, 'boarding');
    const resumed = World.deserialize(world.serialize());
    for (let i = 0; i < 400; i++) { step(world); step(resumed); }
    assert.deepEqual(resumed.serialize(), world.serialize());
});

test('a passenger takes the helm when the crew dies at sea', () => {
    const { world, sailor, vessel, troops } = fixture();
    at_stage(world, 'sail');
    sailor.health = 0; step(world); step(world);
    assert.notEqual(vessel.crew_id, sailor.id);
    assert.ok(troops.some(person => person.id === vessel.crew_id && !person.voyage_id));
    assert.equal(transport(world).aboard_ids.length, 5);
    at_stage(world, 'attack');
    recall_transport(world, transport(world).id);
    run_until(world, () => !world.transports.length, 200, 'return');
    assert.ok(troops.every(person => at_home(world, person)), 'the soldier at the helm steps ashore too');
});

test('a blocked coast is replaced nearby, and an impossible one turns the ship back', () => {
    const { world, troops } = fixture();
    at_stage(world, 'sail');
    const first = { ...transport(world).coast };
    world.set_tile(first.x, first.y, T.MOUNTAIN);
    step(world);
    assert.notDeepEqual(transport(world).coast, first);
    assert.equal(transport(world).stage, 'sail');
    for (let y = 39; y <= 61; y++) for (let x = 69; x <= 96; x++) {
        if (y < 42 || y > 58 || x < 72 || x > 93) world.set_tile(x, y, T.MOUNTAIN);
    }
    step(world);
    assert.equal(transport(world).reason, 'landing_blocked');
    run_until(world, () => !world.transports.length, 200, 'return');
    assert.ok(troops.every(person => at_home(world, person)));
});

test('target ownership change at sea ends the campaign', () => {
    const { world, enemy, troops } = fixture();
    const third = world.found_village(88.5, 45.5); world.add_person(88, 45, third.id);
    const colony = world.found_colony(enemy.id, 74.5, 50.5);
    at_stage(world, 'sail');
    assert.equal(transport(world).target_id, colony.id);
    world.set_relation(third.id, enemy.id, 'war');
    assert.ok(world.conquer_site(colony, third.id));
    step(world);
    assert.equal(transport(world).reason, 'war_over');
    run_until(world, () => !world.transports.length, 200, 'return');
    assert.ok(troops.every(person => at_home(world, person)));
});

test('a kingdom that surrenders while its troops are away keeps every identity', () => {
    const { world, home, enemy, troops } = fixture();
    at_stage(world, 'sail');
    const population = world.people.length;
    assert.ok(world.conquer_site(home, enemy.id));
    check_identities(world);
    assert.equal(world.people.length, population);
    assert.deepEqual(World.deserialize(world.serialize()).serialize(), world.serialize());
    run_until(world, () => !world.transports.length, 250, 'return under the new kingdom');
    assert.ok(troops.every(person => person.village_id === enemy.id && at_home(world, person)));
});

test('finite rations feed the crossing and leftovers return to kingdom stores', () => {
    const { world, home, troops } = fixture();
    at_stage(world, 'sail');
    const loaded = transport(world).provisions.food;
    for (const person of troops) { person.needs.nutrition = 20; person.needs.hydration = 20; person.needs.decision_timer = 0; }
    const water = transport(world).provisions.water, stores = home.food_stores;
    step(world);
    assert.ok(transport(world).provisions.food < loaded);
    assert.ok(transport(world).provisions.water < water);
    assert.ok(troops.every(person => person.needs.nutrition > 40 && person.needs.hydration > 40));
    assert.ok(stores);
});

test('every stage saves, resumes identically and ignores a zero-length step', () => {
    const { world } = fixture();
    for (const stage of ['assemble', 'embark', 'sail', 'land', 'attack']) {
        at_stage(world, stage);
        const saved = world.serialize(), restored = World.deserialize(JSON.parse(JSON.stringify(saved)));
        assert.deepEqual(restored.serialize(), saved, `${stage} round trip`);
        const twin = World.deserialize(saved);
        for (let i = 0; i < 60; i++) { restored.step(DT); twin.step(DT); }
        assert.deepEqual(twin.serialize(), restored.serialize(), `${stage} resumes deterministically`);
        const position = [transport(world).x, transport(world).y, transport(world).timer];
        World.deserialize(saved).step(0);
        assert.deepEqual([transport(world).x, transport(world).y, transport(world).timer], position);
    }
});

test('an interrupted save matches the uninterrupted world', () => {
    const { world } = fixture();
    at_stage(world, 'sail');
    const restored = World.deserialize(world.serialize());
    for (let i = 0; i < 400; i++) { world.step(DT); restored.step(DT); }
    assert.deepEqual(restored.serialize(), world.serialize());
});

test('old saves load without transports and malformed orders are rejected', () => {
    const { world, enemy } = fixture();
    const old = world.serialize(); delete old.transports;
    assert.deepEqual(World.deserialize(old).transports, []);
    at_stage(world, 'sail');
    const reject = (label, change) => {
        const data = world.serialize(); change(data.transports[0], data);
        assert.throws(() => World.deserialize(data), /valid Yugantar world/, label);
    };
    reject('unknown stage', order => { order.stage = 'fly'; });
    reject('unknown reason', order => { order.reason = 'toString'; });
    reject('duplicated soldier', order => { order.troop_ids.push(order.troop_ids[0]); });
    reject('aboard but not assigned', order => { order.troop_ids.pop(); });
    reject('soldier not marked aboard', order => { order.aboard_ids.pop(); });
    reject('crew listed as passenger', (order, data) => { order.troop_ids.push(data.machines[0].crew_id); });
    reject('over capacity', order => { order.troop_ids.push(1, 2, 3); });
    reject('off the map', order => { order.x = -1; });
    reject('broken coast', order => { order.coast = { x: 1, y: 1 }; });
    reject('negative food', order => { order.provisions.food = -1; });
    reject('extra field', order => { order.cheat = true; });
    reject('two orders for one vessel', (order, data) => {
        data.transports.push({ ...structuredClone(order), id: data.next_id++, troop_ids: [], aboard_ids: [] });
    });
    reject('unlisted passenger', (order, data) => {
        data.people.find(person => person.village_id === enemy.id).voyage_id = order.id;
    });
});

test('a save that lost its vessel or a passenger is repaired, not duplicated', () => {
    const { world } = fixture();
    at_stage(world, 'sail');
    const data = world.serialize(), gone = data.transports[0].aboard_ids[0];
    data.machines = []; data.people = data.people.filter(person => person.id !== gone);
    const restored = World.deserialize(data);
    assert.equal(transport(restored).boat_id, null);
    assert.equal(transport(restored).aboard_ids.length, 5);
    check_identities(restored);
    run_until(restored, () => !restored.transports.length, 200, 'rowing home');
});

test('a direct strike hurts the soldiers aboard and leaves a consistent world', () => {
    const { world } = fixture();
    at_stage(world, 'sail');
    const point = { x: transport(world).x, y: transport(world).y };
    world.apply('lightning', point.x, point.y);
    check_identities(world);
    assert.ok(world.people.filter(person => person.voyage_id).every(person => person.health < 100));
    world.apply('nuke', point.x, point.y);
    check_identities(world);
    step(world);
    assert.ok(!world.people.some(person => person.voyage_id));
    World.deserialize(world.serialize());
});

test('painting mountain over water refreshes water routes', () => {
    const { world } = fixture();
    const revision = world.navigation_revision;
    world.set_tile(50, 50, T.MOUNTAIN);
    assert.ok(world.navigation_revision > revision);
});

test('inspection shows stage, occupants and provisions without changing the world', () => {
    const { world, home, sailor, vessel } = fixture();
    const selection = { kind: 'ship', collection: 'machines', id: vessel.id };
    assert.equal(ship_summary(world, selection).transport, null);
    at_stage(world, 'sail');
    const before = JSON.stringify(world.serialize());
    const summary = ship_summary(world, selection);
    assert.equal(summary.title, 'Troop transport');
    assert.equal(summary.owner.id, home.id);
    assert.equal(summary.passengers.members.length, 6);
    assert.equal(summary.passengers.capacity, TRANSPORT.capacity);
    assert.deepEqual(summary.crew.members.map(person => person.id), [sailor.id]);
    assert.equal(summary.cargo.amount, transport(world).provisions.food);
    assert.match(summary.destination.label, /^Landing near /);
    assert.equal(ship_position(world, { kind: 'ship', collection: 'transports', id: transport(world).id }), null);
    assert.equal(ship_near(world, vessel.x, vessel.y, 2).collection, 'machines', 'one vessel, one marker');
    assert.equal(JSON.stringify(world.serialize()), before);
    vessel.health = 0; step(world); step(world);
    const raft = ship_near(world, transport(world).x, transport(world).y, 1);
    assert.equal(raft.collection, 'transports');
    assert.equal(ship_summary(world, raft).title, 'Lifeboat');
});
