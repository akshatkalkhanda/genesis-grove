# Sound

Open **Sound** in the running game or on the main menu, enable it and use Preview.
Effects and ambience have separate volume controls. Sound starts disabled on a
fresh profile. Preferences persist on this device, separately from saved worlds,
and take effect after a user interaction.

The game never speaks. Spoken feedback, added in 0.25.0, was removed in 0.37.0;
old voice preferences are ignored.

## Action sounds

| Action | Sound family |
| --- | --- |
| Menus, tools, layers and settings | Short UI/selection tones |
| Terrain, water and plants | Earth, water or planting effect |
| People and wildlife | Placement effect |
| Fire, lightning, meteor and explosion | Distinct noise and pitch envelopes |
| Rain, storm, blizzard, drought and tsunami | Rain, thunder, wind or wave effect |
| Zoom, Fit and camera movement | Quiet camera cues |
| Pause and speed | Down/up tones |
| Inspect citizens, wildlife and armies | Inspection cue |
| Save, load and failures | Confirmation or alert cue |
| New major world events | Coronation, war, peace, research, construction or disaster cue |

The synthesized effects are original. There are no downloaded sound clips or
extracted WorldBox assets.

## Keeping it quiet and current

At most six effects play simultaneously and repeated actions have cooldowns.
Major world events are limited to one cue per five seconds. Master mute fades
effects and ambience to silence, and hidden pages are silent. Loading a world
resets the event cursor, so old history does not sound like new events.

Audio reads presentation actions and new history entries. It does not advance
time, change the random generator, alter entities or write world-save data.

## Verification

Policy tests cover safe settings, rate and concurrency limits, mute/background
handling, historical replay and that no source file uses speech synthesis.
`npm run smoke:audio` renders every effect with real Web Audio, checks distinct,
non-silent, unclipped PCM, exercises the controls and compares exact paused world
snapshots. Its window is muted.

## Event cue correction, 0.25.1

Event matching now uses complete words and action phrases. A Dwarf village no
longer sounds like a war, and a village name no longer triggers an age discovery.
Rain, blizzard, drought, falling stars and the nuclear flash use their respective
effect families. Automatic world announcements still have a five-second real-time
limit: suppressed events are dropped and never replayed as a backlog at high speed.
New regression checks cover bursts.

Forestry (0.29.0): visible nearby cuts play throttled chop effects; a depleted tree
plays a creak/thud. There is no delayed
replay after pause, mute or offscreen activity. See [forestry](forestry.md).
