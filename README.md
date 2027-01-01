# Neon Vehicles

Vehicles, crews and ACPA suits for the **Cyberpunk RED - CORE** system (0.93) on **Foundry VTT V13**.

- **Seats, not guesswork.** Each seat says how many it holds, whether it drives, fires or moves the token, which Skills it offers, and what it does to stats.
- **Access that comes back.** A player who takes the wheel gets access to the vehicle, and loses exactly that when they get out.
- **Guns fired by people.** The gunner's own Skill and LUCK, the vehicle's gun and ammo, Cyberpunk RED's own roll cards.
- **Plating, bulletproof glass, cargo, upgrades and repairs** on one sheet, with the DVs and times beside the buttons.
- **Suits**: a pilot, onboard guns, and the critical that costs the pilot 5 HP.

## Start

1. As GM, open the Actors sidebar and press **New vehicle**. Pick a class; its SDP, MOVE and seats are filled in.
2. Put its token on a scene.
3. Drag someone onto a seat. Or select their token and press **Seat selected tokens**. Players can right-click the vehicle's token to get in, and by default you're asked first.

Any mook or character can become a vehicle: choose the Neon Vehicles sheet for it.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Players taking seats | Ask the GM | Ask, at once, or GM only |
| Access lent by seats | Owner for drivers and gunners, Observer for the rest | Or Observer for everyone, or nothing |
| Chat line when crew change | Off | To the GM, or to everyone |
| Reach to board | 0 (don't check) | How near a player's token has to be |
| Seat templates | | Your own seats, to use on any vehicle |
| Convert old vehicles | | See below |

A GM must be online for players to get in and out: their client makes the changes.

Drivers and gunners have full access to the vehicle while seated. The sheet offers them only what crew should do, and a gunner can't drag the token, but Foundry can't lend half an ownership, so they could edit the vehicle by other means. If that matters at your table, choose Observer for everyone.

## Vehicles from an older vehicle sheet

The GM is offered a conversion at start-up, and can open it later from the settings. **Dry run** shows what would happen and writes nothing. **Convert** needs the older module turned off. It copies seats, guns, glass and crew; the old data stays where it is, and **Undo** goes back to it.

## With the other Neon modules

All optional. Neon Combat Manager can hide who's aboard, Neon At Home gives cargo weight and gear condition, and Neon Hub applies the upgrades of its 2070 vehicles.

For module authors: [docs/API.md](docs/API.md).

## Development

`npm install`, then `npm test` and `npm run check`. Neither needs Foundry. The module itself has no build step.

## Licence

MIT, see [LICENSE](LICENSE). The Tektur font is under the SIL Open Font License, see `fonts/Tektur-OFL.txt`. Unofficial: not affiliated with R. Talsorian Games.
