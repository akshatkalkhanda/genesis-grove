# Troop transport

Kingdoms at war carry real soldiers overseas (issue #1). Ship-to-ship combat, new
ship classes and fleets are not included.

## When a kingdom sails

A garrison is considered only when its land order is `unreachable`: it is at war,
and no enemy town has a land route. Every 5 simulation seconds the planner checks, in order:

1. at least 2 fit adult soldiers at home (the ruler stays); at most 8 embark;
2. a free, crewed coastal boat at half health or better, with no catch aboard;
3. a friendly coast that both the garrison and that boat can reach;
4. an enemy town with a coast on the same water and a land route inland;
5. at least 1.1 times the defenders' strength around that town;
6. food each soldier can eat, for both crossings, and 2 timber.

A blocked plan spends nothing. The army inspector shows the reason after time runs.

## Stages

| Stage | What happens |
| --- | --- |
| Assemble | Soldiers walk to the boarding site while the boat comes into harbor. |
| Embark | One soldier boards per step. After 30 seconds latecomers stay home. |
| Sail | The boat follows connected water tiles. Soldiers eat the rations aboard. |
| Land | The coast is checked again, then one soldier steps ashore every half second. |
| Attack | Landed soldiers use ordinary land orders and sieges. The boat waits. |
| Return | Soldiers walk back, board and sail home. Unused food is returned. |

The campaign ends on capture, peace, a change of target owner, heavy wounds, low
food, a blocked coast, five minutes ashore, or **Recall** in the ship inspector.

## When things go wrong

- **Coast blocked:** a burning coast is given 10 seconds, then up to three other landing sites are tried.
- **Crew lost:** a passenger takes the helm and stops counting as a passenger.
- **Vessel lost:** soldiers aboard row home slowly in a lifeboat. Those ashore wait for another
  boat. If none comes within 60 seconds they build a raft on a reachable coast, take food from
  shared stores and row home at lifeboat speed. A raft holds eight and needs a friendly harbor on the same water.
- **Home town captured:** the order moves to the kingdom's capital, or to the new owner after a surrender.
- **No friendly harbor:** once rations or the vessel are gone, survivors land on the nearest coast and wait.

Soldiers aboard take damage from powers that hit the vessel. The boat's own sailor
does not survive its sinking, as before.

## Saves

`transports` is an optional save field. Older saves load with none. An aboard
soldier's `voyage_id` is the transport's id, and each soldier appears in one
transport only. Imports with duplicate soldiers, crew listed as passengers, more
than eight soldiers, invalid points or unknown stages are rejected. A missing boat or
dead soldier is dropped safely. No random numbers are drawn, so a resumed save replays identically.
