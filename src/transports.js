import { army_groups, army_reachable, army_strength, defending_strength } from './army_orders.js';
import { creature_stats } from './creatures.js';
import { pack_rations, receive_food, reconcile_food, valid_food_stores } from './diets.js';
import { justice_busy } from './justice.js';
import { MACHINES } from './machines.js';
import { water_component, water_path, water_waypoint } from './water_navigation.js';

// Military transport reuses an existing garrison, its land orders, and a real crewed
// coastal boat. A soldier aboard has voyage_id === transport.id and is listed exactly
// once in aboard_ids; everywhere else that already means "absent from the land world".
// Nothing here draws random numbers, so save/resume replays identically.
export const TRANSPORT = Object.freeze({ capacity: 8, minimum: 2, maximum: 40, speed: 3,
    adrift_speed: 0.8, plan_ticks: 40, retry_ticks: 20, targets: 8, boarding_reach: 2.5,
    unload_seconds: 0.5, assemble_seconds: 120, embark_seconds: 30, landing_wait: 10,
    landing_attempts: 3, campaign_seconds: 300, pickup_seconds: 90, raft_wait: 60, coast_radius: 24,
    dock_radius: 4, water_per_head: 3, food_per_second: 0.4, timber: 2 });
export const TRANSPORT_STAGES = Object.freeze({ assemble: 'Assembling', embark: 'Embarking troops',
    sail: 'Sailing to the enemy coast', land: 'Landing troops', attack: 'Supporting the landed force',
    return: 'Returning troops' });
export const TRANSPORT_REASONS = Object.freeze({
    planned: 'Soldiers gather at the boarding site while the vessel comes into harbor.',
    boarding: 'Soldiers board one at a time; provisions are already loaded.',
    under_way: 'Following a connected-water route to the landing coast.',
    landing: 'Putting soldiers ashore on safe, walkable ground.',
    landing_wait: 'The coast is unsafe right now; waiting briefly before trying elsewhere.',
    campaign: 'The landed soldiers follow land orders against the target town.',
    recalled: 'A recall was ordered; bringing the soldiers home.',
    war_over: 'The target is no longer an enemy town; bringing the soldiers home.',
    victory: 'The target town was captured; bringing the soldiers home.',
    landing_blocked: 'No safe landing coast remains; turning back.',
    route_blocked: 'The water route is blocked; turning back.',
    too_few: 'Too few soldiers remain for a campaign; turning back.',
    low_health: 'The landed soldiers are wounded; bringing them home.',
    low_food: 'Shared kingdom food is low; bringing the soldiers home.',
    campaign_over: 'The campaign lasted too long; bringing the soldiers home.',
    vessel_lost: 'The vessel was lost; survivors aboard row slowly for home.',
    awaiting_vessel: 'Soldiers ashore are waiting for another crewed vessel.',
    building_raft: 'No vessel came; soldiers ashore are building a raft to row home.',
    no_harbor: 'No friendly harbor can be reached by water; waiting for a route.'
});
export const TRANSPORT_BLOCKS = Object.freeze({
    too_small: 'Overseas campaign blocked: at least two fit soldiers are needed.',
    no_vessel: 'Overseas campaign blocked: no free, crewed and seaworthy boat.',
    no_boarding_site: 'Overseas campaign blocked: no friendly coast reachable by both soldiers and boat.',
    no_target_coast: 'Overseas campaign blocked: no enemy town has a coast reachable by water with a land route inland.',
    stronger_enemy: 'Overseas campaign blocked: the enemy towns within reach are too well defended.',
    no_supplies: 'Overseas campaign blocked: not enough suitable food or timber to provision the voyage.'
});
const KEYS = ['id', 'kingdom_id', 'home_id', 'target_id', 'boat_id', 'stage', 'reason', 'x', 'y',
    'port', 'coast', 'troop_ids', 'aboard_ids', 'provisions', 'timer', 'attempts', 'homeward', 'started_tick'];
const COASTAL = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const owner = site => site.kingdom_id || site.id;
const sites = world => [...world.villages.filter(site => site.alive), ...world.colonies];
const boat_of = (world, transport) => transport.boat_id === null ? null
    : world.machines.find(machine => machine.id === transport.boat_id) || null;
const crewed = (world, boat) => boat.crew_aboard
    && world.people.some(person => person.id === boat.crew_id && person.health > 0);
const mass_at = (world, point) => world.landmass_labels()[world.index(point.x, point.y)];
const set = (transport, stage, reason) => Object.assign(transport, { stage, reason, timer: 0 });

export function transport_of(world, person_id) {
    return world.transports.find(transport => transport.troop_ids.includes(person_id)) || null;
}
export function vessel_transport(world, boat_id) {
    return world.transports.find(transport => transport.boat_id === boat_id) || null;
}
// Rations aboard replace shared kingdom stores for the length of a crossing.
export function transport_stores(world, person) {
    return person.voyage_id
        ? world.transports.find(transport => transport.id === person.voyage_id)?.provisions || null : null;
}

// Deterministic nearest shoreline: a walkable tile touching the vessel's own water.
function coast_site(world, center, radius, water, mass, avoid = null) {
    let best = null, nearest = Infinity;
    const cx = Math.floor(center.x), cy = Math.floor(center.y);
    for (let y = cy - radius; y <= cy + radius; y++) for (let x = cx - radius; x <= cx + radius; x++) {
        const gap = (x - cx) ** 2 + (y - cy) ** 2;
        if (gap >= nearest || !world.inside(x, y) || !world.walkable(x, y) || world.fire[world.index(x, y)] > 0
            || mass !== null && mass_at(world, { x, y }) !== mass
            || avoid && Math.hypot(x + 0.5 - avoid.x, y + 0.5 - avoid.y) < 3) continue;
        const side = COASTAL.find(([dx, dy]) => world.inside(x + dx, y + dy)
            && water_component(world, x + dx, y + dy) === water);
        if (!side) continue;
        nearest = gap;
        best = { x: x + 0.5, y: y + 0.5, water_x: x + side[0] + 0.5, water_y: y + side[1] + 0.5 };
    }
    return best;
}
const water_of = site => ({ x: site.water_x, y: site.water_y });
const site_open = (world, site, water, mass) => Boolean(site) && world.walkable(site.x, site.y)
    && water_component(world, site.water_x, site.water_y) === water && mass_at(world, site) === mass;
const burning = (world, site) => world.fire[world.index(site.x, site.y)] > 0;

function boarding_site(world, kingdom, home, water) {
    const mass = mass_at(world, home);
    const docks = (kingdom.buildings || []).filter(building => building.type === 'dock');
    for (const [center, radius] of [...docks.map(dock => [dock, TRANSPORT.dock_radius]), [home, TRANSPORT.coast_radius]]) {
        const site = coast_site(world, center, radius, water, mass);
        if (site && army_reachable(world, home, site)) return site;
    }
    return null;
}
function landing_site(world, target, water, avoid = null) {
    const site = coast_site(world, target, TRANSPORT.coast_radius, water, mass_at(world, target), avoid);
    return site && army_reachable(world, site, target) ? site : null;
}
const free_boats = (world, kingdom_id) => world.machines.filter(machine => machine.kind === 'boat'
    && machine.kingdom_id === kingdom_id && machine.health >= MACHINES.boat.health * 0.5
    && !machine.cargo && crewed(world, machine) && !vessel_transport(world, machine.id));
const enemy_site = (world, transport) => sites(world).find(site => site.id === transport.target_id
    && world.relation_status(transport.kingdom_id, owner(site)) === 'war') || null;

// Changes nothing until every requirement holds, so a blocked plan costs nothing.
export function plan_transport(world, group) {
    const kingdom = world.villages.find(site => site.id === group.kingdom_id && site.alive);
    const mass = mass_at(world, group.home);
    const fit = group.members.filter(person => person.id !== kingdom.king_id && !justice_busy(world, person)
        && person.age / world.year_length >= 18 && mass_at(world, person) === mass
        && person.health >= creature_stats(person, world.year_length).max_health * 0.6)
        .sort((a, b) => a.id - b.id).slice(0, TRANSPORT.capacity);
    if (fit.length < TRANSPORT.minimum) return { blocked: 'too_small' };
    const boats = free_boats(world, kingdom.id);
    if (!boats.length) return { blocked: 'no_vessel' };
    const enemies = sites(world).filter(site => world.relation_status(kingdom.id, owner(site)) === 'war')
        .sort((a, b) => distance(group.home, a) - distance(group.home, b) || a.id - b.id).slice(0, TRANSPORT.targets);
    const power = army_strength(world, fit);
    let blocked = 'no_boarding_site';
    for (const boat of boats) {
        const water = water_component(world, boat.x, boat.y);
        const port = water && boarding_site(world, kingdom, group.home, water);
        if (!port) continue;
        for (const target of enemies) {
            const coast = mass_at(world, target) >= 0 && landing_site(world, target, water);
            if (!coast) { if (blocked === 'no_boarding_site') blocked = 'no_target_coast'; continue; }
            if (power < defending_strength(world, target) * 1.1) { blocked = 'stronger_enemy'; continue; }
            // Enough for both crossings plus time at each coast.
            const crossing = water_path(world, water_of(port), water_of(coast)).length / TRANSPORT.speed;
            const per_head = (crossing * 2 + 20) * TRANSPORT.food_per_second;
            if (kingdom.wood < TRANSPORT.timber
                || kingdom.food < per_head * fit.length + Math.max(14, fit.length * 5)) { blocked = 'no_supplies'; continue; }
            return { boat, port, coast, target, troops: fit, per_head };
        }
    }
    return { blocked };
}

function launch(world, group, plan) {
    const kingdom = world.villages.find(site => site.id === group.kingdom_id);
    const rations = pack_rations(kingdom, plan.troops, plan.per_head);
    if (!rations) return 'no_supplies';
    kingdom.wood -= TRANSPORT.timber;
    world.transports.push({ id: world.next_id++, kingdom_id: kingdom.id, home_id: group.home_id,
        target_id: plan.target.id, boat_id: plan.boat.id, stage: 'assemble', reason: 'planned',
        x: plan.boat.x, y: plan.boat.y, port: plan.port, coast: plan.coast,
        troop_ids: plan.troops.map(person => person.id), aboard_ids: [],
        provisions: { ...rations, water: plan.troops.length * TRANSPORT.water_per_head },
        timer: 0, attempts: 0, homeward: false, started_tick: world.tick });
    world.log(`${kingdom.name} assembles ${plan.troops.length} soldiers to sail against ${plan.target.name}.`, 'disaster', plan.port);
    return null;
}

// Repairs references after deaths, captures and destroyed vessels. Idempotent, and it
// never moves anyone: position only changes by walking, boarding, sailing or stepping ashore.
export function reconcile_transports(world) {
    if (!world.transports.length) return;
    const people = new Map(world.people.map(person => [person.id, person]));
    const all_sites = sites(world);
    world.transports = world.transports.filter(transport => {
        const boat = boat_of(world, transport);
        if (transport.boat_id !== null && (!boat || boat.health <= 0 || boat.kingdom_id !== transport.kingdom_id)) {
            transport.boat_id = null;
        }
        const home = all_sites.find(site => site.id === transport.home_id);
        if (!home || owner(home) !== transport.kingdom_id) { transport.home_id = transport.kingdom_id; transport.port = null; }
        const crews = new Set(world.machines.map(machine => machine.crew_id));
        transport.troop_ids = transport.troop_ids.filter(id => {
            const person = people.get(id);
            return person && person.health > 0 && person.village_id === transport.kingdom_id
                && person.role === 'soldier' && !person.prisoner_of && !crews.has(id)
                && (person.voyage_id || null) === (transport.aboard_ids.includes(id) ? transport.id : null);
        });
        transport.aboard_ids = transport.aboard_ids.filter(id => transport.troop_ids.includes(id));
        return world.villages.some(kingdom => kingdom.id === transport.kingdom_id && kingdom.alive);
    });
    const carried = new Set(world.transports.flatMap(transport => transport.aboard_ids));
    const voyages = new Set(world.voyages.map(voyage => voyage.id));
    for (const person of world.people) if (person.voyage_id && !voyages.has(person.voyage_id)
        && !carried.has(person.id)) person.voyage_id = null;
}

function board(world, transport, person) {
    person.voyage_id = transport.id; person.x = transport.x; person.y = transport.y;
    person.task = 'Aboard troop transport';
    delete person.work_target;
    if (person.needs) person.needs.intent = null;
    transport.aboard_ids.push(person.id);
}
function put_ashore(world, transport, site, limit = 1) {
    for (const id of transport.aboard_ids.splice(0, limit)) {
        const person = world.people.find(candidate => candidate.id === id);
        person.voyage_id = null; person.x = site.x; person.y = site.y; person.task = 'Disembarking';
    }
}

// Sail toward a coast site along water tiles only. Without a boat, survivors row.
function sail(world, transport, site, dt) {
    const boat = boat_of(world, transport), goal = water_of(site);
    let travel = dt * (boat && crewed(world, boat) ? TRANSPORT.speed : TRANSPORT.adrift_speed);
    let state = 'sailing';
    for (let step = 0; step < world.tiles.length && travel > 0; step++) {
        if (distance(transport, goal) <= 0.05) { state = 'arrived'; break; }
        const waypoint = water_waypoint(world, transport, goal);
        if (!waypoint) { state = 'blocked'; break; }
        const gap = distance(transport, waypoint);
        if (!gap) break;
        const amount = Math.min(gap, travel);
        const dx = (waypoint.x - transport.x) / gap, dy = (waypoint.y - transport.y) / gap;
        transport.x += dx * amount; transport.y += dy * amount; travel -= amount;
        if (boat) { boat.dx = Math.max(-1, Math.min(1, dx)); boat.dy = Math.max(-1, Math.min(1, dy)); }
    }
    if (boat) { boat.x = transport.x; boat.y = transport.y; }
    for (const person of world.people) if (person.voyage_id === transport.id) {
        person.x = transport.x; person.y = transport.y;
    }
    return state;
}

// A passenger takes the helm if the crew dies: one identity moves from troop to crew.
function replace_helm(world, transport) {
    const boat = boat_of(world, transport);
    if (!boat || !transport.aboard_ids.length || crewed(world, boat)) return;
    const person = world.people.find(candidate => transport.aboard_ids.includes(candidate.id)
        && candidate.age / world.year_length >= 18);
    if (!person) return;
    transport.troop_ids = transport.troop_ids.filter(id => id !== person.id);
    transport.aboard_ids = transport.aboard_ids.filter(id => id !== person.id);
    person.voyage_id = null; person.x = boat.x; person.y = boat.y;
    boat.crew_id = person.id; boat.crew_aboard = true;
}

function finish(world, transport) {
    const kingdom = world.villages.find(site => site.id === transport.kingdom_id);
    const stores = transport.provisions;
    if (stores) {
        reconcile_food(stores);
        const food_stores = Object.fromEntries(Object.entries(stores.food_stores).filter(([, amount]) => amount > 0));
        // Refuse to finish rather than lose finite food when kingdom stores are at their cap.
        if (stores.food > 0 && !receive_food(kingdom, { amount: stores.food, food_stores })) return false;
    }
    const boat = boat_of(world, transport);
    const helm = boat && world.people.find(person => person.id === boat.crew_id && person.role === 'soldier');
    if (helm && transport.port && distance(boat, water_of(transport.port)) <= 0.2) {
        helm.x = transport.port.x; helm.y = transport.port.y;
        boat.crew_id = null; boat.crew_aboard = false;
    }
    return true;
}

function gather(world, transport, dt) {
    const boat = boat_of(world, transport), target = enemy_site(world, transport);
    const home = sites(world).find(site => site.id === transport.home_id);
    const water = boat && water_component(world, boat.x, boat.y);
    const valid = boat && home && target && transport.port && mass_at(world, home) >= 0
        && site_open(world, transport.port, water, mass_at(world, home))
        && site_open(world, transport.coast, water, mass_at(world, target))
        && transport.troop_ids.length >= TRANSPORT.minimum;
    const threatened = home && world.people.some(person => person.health > 0 && person.role === 'soldier'
        && !person.prisoner_of && !person.voyage_id && distance(person, home) < 12
        && world.relation_status(person.village_id, transport.kingdom_id) === 'war');
    const expired = transport.timer > (transport.stage === 'assemble' ? TRANSPORT.assemble_seconds : TRANSPORT.embark_seconds);
    if (!valid || threatened || (transport.stage === 'assemble' && expired)) {
        // Interrupted: anyone aboard is still in harbor and steps back onto the quay.
        if (transport.aboard_ids.length) {
            const quay = transport.port && world.walkable(transport.port.x, transport.port.y);
            if (!quay) { set(transport, 'return', boat ? 'recalled' : 'vessel_lost'); return true; }
            put_ashore(world, transport, transport.port, Infinity);
        }
        return !finish(world, transport);
    }
    const waiting = transport.troop_ids.map(id => world.people.find(person => person.id === id))
        .filter(person => !person.voyage_id);
    const near = waiting.filter(person => distance(person, transport.port) <= TRANSPORT.boarding_reach);
    const docked = sail(world, transport, transport.port, crewed(world, boat) ? dt : 0) === 'arrived'
        || distance(transport, water_of(transport.port)) <= 0.05;
    if (!docked) return true;
    if (transport.stage === 'assemble') {
        if (!near.length) return true;
        set(transport, 'embark', 'boarding');
    }
    if (near.length && !burning(world, transport.port)) board(world, transport, near[0]);
    if (transport.aboard_ids.length === transport.troop_ids.length || expired) {
        // Latecomers stay in the home garrison instead of holding the ship.
        transport.troop_ids = [...transport.aboard_ids];
        if (transport.troop_ids.length >= TRANSPORT.minimum && crewed(world, boat)) set(transport, 'sail', 'under_way');
        else if (expired) { put_ashore(world, transport, transport.port, Infinity); return !finish(world, transport); }
    }
    return true;
}

function cross(world, transport, dt) {
    const target = enemy_site(world, transport);
    if (transport.boat_id === null) { set(transport, 'return', 'vessel_lost'); return; }
    if (!target) { set(transport, 'return', 'war_over'); return; }
    if (transport.troop_ids.length < TRANSPORT.minimum) { set(transport, 'return', 'too_few'); return; }
    const water = water_component(world, transport.x, transport.y);
    const open = site_open(world, transport.coast, water, mass_at(world, target))
        && army_reachable(world, transport.coast, target);
    if (!open || transport.timer > TRANSPORT.landing_wait && transport.reason === 'landing_wait') {
        const next = transport.attempts < TRANSPORT.landing_attempts && mass_at(world, target) >= 0
            && landing_site(world, target, water, transport.coast);
        // Soldiers already ashore keep their coast; the return stage collects them.
        if (!next || transport.aboard_ids.length < transport.troop_ids.length) {
            set(transport, 'return', 'landing_blocked'); return;
        }
        transport.coast = next; transport.attempts++; set(transport, 'sail', 'under_way');
        return;
    }
    if (transport.stage === 'sail') {
        const state = sail(world, transport, transport.coast, dt);
        if (state === 'blocked') set(transport, 'return', 'route_blocked');
        else if (state === 'arrived') set(transport, 'land', 'landing');
        return;
    }
    if (burning(world, transport.coast)) {
        if (transport.reason !== 'landing_wait') set(transport, 'land', 'landing_wait');
        return;
    }
    if (transport.reason === 'landing_wait') set(transport, 'land', 'landing');
    if (transport.timer < TRANSPORT.unload_seconds) return;
    transport.timer = 0;
    put_ashore(world, transport, transport.coast);
    if (!transport.aboard_ids.length) {
        set(transport, 'attack', 'campaign');
        const kingdom = world.villages.find(site => site.id === transport.kingdom_id);
        world.log(`${kingdom.name} lands ${transport.troop_ids.length} soldiers near ${target.name}.`, 'disaster', transport.coast);
    }
}

function campaign(world, transport) {
    const target = enemy_site(world, transport);
    const kingdom = world.villages.find(site => site.id === transport.kingdom_id);
    const troops = transport.troop_ids.map(id => world.people.find(person => person.id === id));
    if (!target) {
        const site = sites(world).find(candidate => candidate.id === transport.target_id);
        // A surrendered capital becomes a new colony record that remembers its old id.
        const won = site ? owner(site) === kingdom.id : world.colonies.some(colony =>
            colony.former_capital_id === transport.target_id && colony.kingdom_id === kingdom.id);
        set(transport, 'return', won ? 'victory' : 'war_over'); return;
    }
    const health = troops.reduce((sum, person) => sum + person.health
        / creature_stats(person, world.year_length).max_health, 0) / (troops.length || 1);
    const reason = troops.length < TRANSPORT.minimum ? 'too_few' : health < 0.45 ? 'low_health'
        : kingdom.food < Math.max(10, troops.length * 3.4) ? 'low_food'
            : transport.timer > TRANSPORT.campaign_seconds ? 'campaign_over' : null;
    if (reason) set(transport, 'return', reason);
}

function friendly_port(world, transport, water) {
    const kingdom = world.villages.find(site => site.id === transport.kingdom_id);
    const home = sites(world).find(site => site.id === transport.home_id);
    if (!home || mass_at(world, home) < 0) return null;
    if (transport.port && site_open(world, transport.port, water, mass_at(world, home))) return transport.port;
    return world.tick % TRANSPORT.retry_ticks ? null : boarding_site(world, kingdom, home, water);
}

// A crossing may be far longer by raft, so top up from the stores soldiers already eat from.
function provision_raft(world, transport) {
    const kingdom = world.villages.find(site => site.id === transport.kingdom_id);
    const aboard = world.people.filter(person => transport.aboard_ids.includes(person.id));
    const stores = transport.provisions;
    const tiles = water_path(world, transport, water_of(transport.port)).length;
    const per_head = (tiles / TRANSPORT.adrift_speed + 20) * TRANSPORT.food_per_second;
    stores.water = Math.max(stores.water, aboard.length * TRANSPORT.water_per_head);
    const rations = stores.food < per_head * aboard.length ? pack_rations(kingdom, aboard, per_head) : null;
    if (!rations) return;
    reconcile_food(stores);
    for (const [source, amount] of Object.entries(rations.food_stores)) {
        stores.food_stores[source] = (stores.food_stores[source] || 0) + amount;
    }
    stores.food = Object.values(stores.food_stores).reduce((sum, amount) => sum + amount, 0);
}
// Stranded soldiers launch from the water where their vessel was lost, toward a known harbor.
function plan_raft(world, transport, person) {
    const water = water_component(world, transport.x, transport.y);
    const port = water && friendly_port(world, transport, water);
    const coast = port && coast_site(world, person, TRANSPORT.coast_radius, water, mass_at(world, person));
    if (!coast || !army_reachable(world, person, coast)) return;
    Object.assign(transport, { port, coast, x: coast.water_x, y: coast.water_y, timer: 0, reason: 'building_raft' });
}
function load_raft(world, transport, ashore) {
    const { coast } = transport, wait = () => Object.assign(transport, { reason: 'awaiting_vessel', timer: 0 });
    const water = water_component(world, transport.x, transport.y);
    if (!water || !coast || !site_open(world, coast, water, mass_at(world, coast))) {
        if (transport.aboard_ids.length) transport.reason = 'vessel_lost'; else wait();
        return;
    }
    const near = !burning(world, coast) && transport.aboard_ids.length < TRANSPORT.capacity
        && ashore.find(person => distance(person, coast) <= TRANSPORT.boarding_reach);
    if (near) board(world, transport, near);
    const coming = ashore.some(person => !person.voyage_id && army_reachable(world, person, coast));
    if (transport.aboard_ids.length && (!coming || transport.timer > TRANSPORT.pickup_seconds)) {
        if (transport.port) provision_raft(world, transport);
        transport.reason = 'vessel_lost'; transport.timer = 0;
    } else if (!transport.aboard_ids.length && transport.timer > TRANSPORT.pickup_seconds) wait();
}

function come_home(world, transport, dt) {
    const home = sites(world).find(site => site.id === transport.home_id);
    const home_mass = mass_at(world, home);
    // Anyone already on the home landmass simply rejoins the garrison.
    transport.troop_ids = transport.troop_ids.filter(id => {
        const person = world.people.find(candidate => candidate.id === id);
        return person.voyage_id || home_mass < 0 || mass_at(world, person) !== home_mass;
    });
    const ashore = transport.troop_ids.map(id => world.people.find(person => person.id === id))
        .filter(person => !person.voyage_id);
    const retry = world.tick % TRANSPORT.retry_ticks === 0;
    if (!transport.boat_id && !transport.aboard_ids.length) {
        if (!ashore.length) return !finish(world, transport);
        transport.homeward = false;
        if (!['awaiting_vessel', 'building_raft'].includes(transport.reason)) {
            transport.reason = 'awaiting_vessel'; transport.timer = 0;
        }
        const building = transport.reason === 'building_raft';
        if (building) load_raft(world, transport, ashore);
        if (!retry || transport.aboard_ids.length) return true;
        const first = ashore[transport.attempts % ashore.length];
        transport.attempts = (transport.attempts + 1) % TRANSPORT.capacity;
        for (const boat of free_boats(world, transport.kingdom_id)) {
            const water = water_component(world, boat.x, boat.y);
            const port = friendly_port(world, transport, water);
            const coast = port && coast_site(world, first, TRANSPORT.coast_radius, water, mass_at(world, first));
            if (!coast || !army_reachable(world, first, coast)) continue;
            Object.assign(transport, { boat_id: boat.id, x: boat.x, y: boat.y, port, coast, timer: 0, reason: 'awaiting_vessel' });
            return true;
        }
        if (!building && transport.timer > TRANSPORT.raft_wait) plan_raft(world, transport, first);
        return true;
    }
    if (!transport.boat_id && transport.reason === 'building_raft') { load_raft(world, transport, ashore); return true; }
    const water = water_component(world, transport.x, transport.y);
    const port = friendly_port(world, transport, water);
    if (port) transport.port = port;
    if (!port) {
        if (!ashore.length && !transport.aboard_ids.length) return !finish(world, transport);
        if (!retry && !transport.port) return true;
        // No way home: with no food left (or no vessel) any reachable shore beats starving at sea.
        if (transport.aboard_ids.length && (!transport.boat_id || !(transport.provisions?.food > 1))) {
            const refuge = coast_site(world, transport, TRANSPORT.coast_radius * 2, water, null);
            if (refuge) { transport.port = null; transport.coast = refuge;
                if (sail(world, transport, refuge, dt * TRANSPORT.retry_ticks) === 'arrived') put_ashore(world, transport, refuge, Infinity); }
        } else if (retry) { transport.port = null; transport.reason = 'no_harbor'; }
        return true;
    }
    if (transport.boat_id && ashore.length && !transport.homeward && transport.aboard_ids.length < TRANSPORT.capacity) {
        const first = ashore[transport.attempts % ashore.length];
        if (!site_open(world, transport.coast, water, mass_at(world, first)) || !army_reachable(world, first, transport.coast)) {
            transport.coast = null;
            if (retry) {
                const coast = coast_site(world, first, TRANSPORT.coast_radius, water, mass_at(world, first));
                transport.coast = coast && army_reachable(world, first, coast) ? coast : null;
                transport.timer = 0;
                if (!transport.coast) {
                    transport.attempts = (transport.attempts + 1) % TRANSPORT.capacity;
                    if (transport.aboard_ids.length) transport.homeward = true;
                }
            }
            return true;
        }
        if (sail(world, transport, transport.coast, dt) !== 'arrived') { transport.timer = 0; return true; }
        const near = ashore.find(person => distance(person, transport.coast) <= TRANSPORT.boarding_reach);
        if (near) { board(world, transport, near); transport.timer = 0; }
        else if (transport.timer > TRANSPORT.pickup_seconds) {
            // Take whoever is aboard home, then come back for the others.
            transport.timer = 0; transport.attempts = (transport.attempts + 1) % TRANSPORT.capacity;
            if (transport.aboard_ids.length) transport.homeward = true; else transport.coast = null;
        }
        return true;
    }
    if (sail(world, transport, port, dt) !== 'arrived') { transport.timer = 0; return true; }
    if (transport.aboard_ids.length) {
        if (transport.timer >= TRANSPORT.unload_seconds && !burning(world, port)) {
            transport.timer = 0; put_ashore(world, transport, port);
        }
        return true;
    }
    transport.homeward = false;
    return ashore.length ? true : !finish(world, transport);
}

export function advance_transports(world, dt) {
    reconcile_transports(world);
    world.transports = world.transports.filter(transport => {
        transport.timer = Math.min(1e6, transport.timer + dt);
        const boat = boat_of(world, transport);
        if (boat) { transport.x = boat.x; transport.y = boat.y; }
        if (['sail', 'land', 'return'].includes(transport.stage)) replace_helm(world, transport);
        // Terrain raised under a lost vessel: survivors are already standing on land.
        if (!boat && transport.aboard_ids.length && world.walkable(transport.x, transport.y)) {
            put_ashore(world, transport, { x: transport.x, y: transport.y }, Infinity);
            set(transport, 'return', 'vessel_lost');
        }
        if (['assemble', 'embark'].includes(transport.stage)) return gather(world, transport, dt);
        if (['sail', 'land'].includes(transport.stage)) cross(world, transport, dt);
        else if (transport.stage === 'attack') campaign(world, transport);
        else return come_home(world, transport, dt);
        return true;
    });
    if (world.tick % TRANSPORT.plan_ticks) return;
    world._transport_blocks = new Map();
    const waiting = world.army_orders.filter(order => order.reason === 'unreachable');
    if (!waiting.length) return;
    const groups = army_groups(world);
    for (const order of waiting) {
        const group = groups.get(order.id);
        if (!group || world.transports.length >= TRANSPORT.maximum
            || world.transports.some(transport => transport.home_id === order.home_id)) continue;
        const plan = plan_transport(world, group);
        const blocked = plan.blocked || launch(world, group, plan);
        if (blocked) world._transport_blocks.set(order.id, blocked);
    }
}

// A deliberate player order. Troops still have to board and sail back.
export function recall_transport(world, id) {
    const transport = world.transports.find(candidate => candidate.id === id);
    if (!transport || transport.stage === 'return') return false;
    set(transport, 'return', 'recalled');
    world.revision++;
    return true;
}

// Walking to or waiting beside the vessel. Survival needs still take priority in step().
export function transport_intent(world, person) {
    const transport = transport_of(world, person.id);
    if (!transport || person.voyage_id || ['sail', 'attack'].includes(transport.stage)) return null;
    if (transport.stage === 'land') return { action: 'Forming up ashore', reason: TRANSPORT_REASONS.landing, target: null, holding: true };
    const gathering = ['assemble', 'embark'].includes(transport.stage);
    const site = gathering ? transport.port
        : transport.boat_id || transport.reason === 'building_raft' ? transport.coast : null;
    const reachable = site && army_reachable(world, person, site);
    return { action: gathering ? 'Embarking' : 'Returning to ship', reason: TRANSPORT_REASONS[transport.reason],
        target: reachable ? { x: site.x, y: site.y, route: true, army: true } : null,
        holding: !reachable || distance(person, site) <= 1 };
}

// Landed troops use the ordinary land campaign path with their own target.
export function transport_order(world, person) {
    const transport = transport_of(world, person.id);
    if (!transport || transport.stage !== 'attack') return null;
    const target = sites(world).find(site => site.id === transport.target_id);
    if (!target) return null;
    const attacking = distance(person, target) <= 6;
    return { state: attacking ? 'attack' : 'march', reason: attacking ? 'attack' : 'campaign',
        target_id: target.id, target_x: target.x, target_y: target.y };
}

export function valid_transports(data, width, height) {
    if (data.transports === undefined) return true;
    if (!Array.isArray(data.transports) || data.transports.length > TRANSPORT.maximum) return false;
    const number = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
    const id = value => Number.isInteger(value) && value > 0 && value < data.next_id;
    const point = (x, y) => number(x, width - 0.00001) && number(y, height - 0.00001);
    const site = value => value === null || value && Object.keys(value).length === 4
        && point(value.x, value.y) && point(value.water_x, value.water_y);
    const people = new Map(data.people.map(person => [person.id, person]));
    const kingdoms = new Set(data.villages.map(kingdom => kingdom.id));
    const crews = new Set((data.machines || []).map(machine => machine.crew_id));
    const troops = new Set(), boats = new Set();
    return data.transports.every(transport => {
        if (!transport || typeof transport !== 'object' || Object.keys(transport).length !== KEYS.length
            || !KEYS.every(key => Object.hasOwn(transport, key))) return false;
        if (!id(transport.id) || !kingdoms.has(transport.kingdom_id) || !id(transport.home_id) || !id(transport.target_id)
            || !Object.hasOwn(TRANSPORT_STAGES, transport.stage) || !Object.hasOwn(TRANSPORT_REASONS, transport.reason)
            || !point(transport.x, transport.y) || !site(transport.port) || !site(transport.coast)
            || !number(transport.timer, 1e6) || !Number.isInteger(transport.attempts)
            || !number(transport.attempts, TRANSPORT.capacity) || typeof transport.homeward !== 'boolean'
            || !Number.isInteger(transport.started_tick) || !number(transport.started_tick, data.tick)) return false;
        if (transport.boat_id !== null) {
            const boat = (data.machines || []).find(machine => machine.id === transport.boat_id);
            if (!id(transport.boat_id) || boats.has(transport.boat_id) || boat && boat.kind !== 'boat') return false;
            boats.add(transport.boat_id);
        }
        const { troop_ids, aboard_ids, provisions } = transport;
        if (!Array.isArray(troop_ids) || !Array.isArray(aboard_ids) || troop_ids.length > TRANSPORT.capacity
            || new Set(aboard_ids).size !== aboard_ids.length || !aboard_ids.every(value => troop_ids.includes(value))) return false;
        for (const troop of troop_ids) {
            if (!id(troop) || troops.has(troop) || crews.has(troop)) return false;
            troops.add(troop);
            // Someone who died or was lost is tolerated and dropped; a living soldier must agree.
            const person = people.get(troop);
            if (person && (person.voyage_id || null) !== (aboard_ids.includes(troop) ? transport.id : null)) return false;
        }
        return provisions !== null && typeof provisions === 'object' && Object.keys(provisions).length === 3
            && number(provisions.water, TRANSPORT.capacity * TRANSPORT.water_per_head) && valid_food_stores(provisions)
            && provisions.food_stores !== undefined;
    });
}
