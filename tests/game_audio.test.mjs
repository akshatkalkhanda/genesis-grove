import test from 'node:test';
import assert from 'node:assert/strict';
import { GameAudio, audio_settings, AUDIO_DEFAULTS, tool_sound, event_sound } from '../src/game_audio.js';

function fixture(saved = null) {
    let now = 0;
    const effects = [], writes = [];
    const node = () => ({ connect() {}, start() {}, frequency: {}, gain: { setTargetAtTime() {} } });
    const context = { state: 'running', get currentTime() { return now / 1000; },
        destination: {}, createGain: node, createOscillator: node, async resume() {} };
    const audio = new GameAudio({ context: () => context,
        now: () => now, storage: { getItem: () => saved, setItem: (...v) => writes.push(v) },
        render: (_c, _d, kind, pan) => { effects.push({ kind, pan }); return .5; } });
    return { audio, effects, writes, advance: ms => { now += ms; } };
}

test('audio defaults are quiet, malformed preferences are bounded and storage failure is harmless', async () => {
    assert.deepEqual(audio_settings(), AUDIO_DEFAULTS);
    const bad = audio_settings({ enabled: 'yes', effects: 9, ambience: NaN, voice: 1, narration: true, voice_uri: 'old' });
    assert.equal(bad.enabled, false); assert.equal(bad.effects, 1); assert.equal(bad.ambience, .18);
    assert.deepEqual(Object.keys(bad), ['enabled', 'effects', 'ambience'], 'old voice preferences are dropped');
    const f = fixture('{invalid');
    assert.equal(f.audio.play('ui'), false);
    f.audio.storage.setItem = () => { throw Error('Full'); };
    await f.audio.configure({ enabled: true }); assert.ok(f.audio.context);
});

test('rapid effects are throttled and simultaneous sounds have a hard bound', async () => {
    const f = fixture(); await f.audio.configure({ enabled: true });
    for (let i = 0; i < 100; i++) f.audio.play('paint');
    assert.equal(f.effects.length, 1);
    for (let i = 0; i < 20; i++) f.audio.play('ui', { key: 'button-' + i });
    assert.equal(f.effects.length, 6);
    f.advance(600); assert.equal(f.audio.play('meteor'), true);
    await f.audio.configure({ effects: 0 }); assert.equal(f.audio.play('ui'), false);
});

test('mute and backgrounding silence effects and foregrounding restores them', async () => {
    const f = fixture(); await f.audio.configure({ enabled: true });
    f.audio.suspend(true); assert.equal(f.audio.play('ui'), false);
    f.audio.suspend(false); assert.equal(f.audio.play('ui'), true);
    await f.audio.configure({ enabled: false }); f.advance(2000); assert.equal(f.audio.play('ui'), false);
});

test('the game never speaks', async () => {
    const { readFile, readdir } = await import('node:fs/promises');
    const src = new URL('../src/', import.meta.url);
    for (const name of await readdir(src)) {
        if (name.endsWith('.js')) assert.doesNotMatch(await readFile(new URL(name, src), 'utf8'), /speechSynthesis|SpeechSynthesis/, name);
    }
});

test('loading and re-rendering history do not replay old events', async () => {
    const f = fixture(); await f.audio.configure({ enabled: true });
    const old = { text: 'A king was crowned', kind: 'village' };
    f.audio.reset_events([old]); f.audio.observe_events([old]); assert.equal(f.effects.length, 0);
    const coronation = { text: 'Rowan is crowned King', kind: 'village' };
    f.audio.observe_events([coronation, old]); f.audio.observe_events([coronation, old]);
    assert.deepEqual(f.effects.map(e => e.kind), ['coronation']);
    f.advance(6000);
    f.audio.observe_events([{ kind: 'disaster', text: 'A tsunami reaches the coast' },coronation,old]);
    assert.equal(f.effects.at(-1).kind, 'tsunami');
});

test('tools and major events use appropriate distinct sound families', () => {
    assert.equal(tool_sound('nuke'), 'explosion'); assert.equal(tool_sound('lightning'), 'lightning');
    assert.equal(tool_sound('tsunami'), 'tsunami'); assert.equal(tool_sound('forest'), 'plant');
    assert.equal(tool_sound('human'), 'life'); assert.equal(tool_sound('raincloud'), 'rain');
    assert.equal(event_sound({ text: 'Two kingdoms declare war', kind: 'village' }), 'war');
    assert.equal(event_sound({ text: 'Kingdoms agree on peace', kind: 'village' }), 'peace');
});


test('event cues distinguish actual actions from fragments inside kingdom names', () => {
    for (const text of ['Dwarf village is founded.', 'A village establishes a colony.',
        'Sage Hollow builds a barracks.']) {
        assert.equal(event_sound({ text, kind: 'village' }), 'build', text);
    }
    for (const [text, sound] of [
        ['Thunderstorm begins.', 'lightning'], ['Rain cloud begins.', 'rain'],
        ['Blizzard begins.', 'wind'], ['Drought begins.', 'wind'],
        ['A star falls. The earth will remember.', 'meteor'],
        ['A terrible flash reshapes the land.', 'explosion'],
        ['Dwarf Hollow enters the Iron Age. Their forges can now craft swords.', 'research'],
        ['Dwarf Hollow captures Willowmere.', 'war'],
        ['Willowmere surrenders. Its wars end.', 'peace']
    ]) assert.equal(event_sound({ text, kind: 'disaster' }), sound, text);
});

test('fast-play event bursts drop throttled cues without replaying later', async () => {
    const f = fixture(); await f.audio.configure({ enabled: true });
    const old = { text: 'A village is founded', kind: 'village' };
    let events = [old]; f.audio.reset_events(events);
    for (let i = 0; i < 100; i++) {
        events = [{ text: `Thunderstorm ${i} begins`, kind: 'disaster' }, ...events];
        f.audio.observe_events(events); f.advance(25);
    }
    assert.equal(f.effects.length, 1);
    f.advance(6000); f.audio.observe_events(events);
    assert.equal(f.effects.length, 1, 'Suppressed events must never replay later');
    events = [{ text: 'A tsunami begins', kind: 'disaster' }, ...events];
    f.audio.observe_events(events);
    assert.equal(f.effects.length, 2); assert.equal(f.effects.at(-1).kind, 'tsunami');
});
