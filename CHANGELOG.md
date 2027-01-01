# Changelog

## 1.0.4

- **Seating someone into an unlinked vehicle token sticks.** When the token's world vehicle already had that person in the
  same seat, the seat was reported taken but the token stayed empty (and a chase found no driver). Any change to an
  unlinked token now gives it its own seats, and the person leaves the world vehicle's seat as they take the token's.

## 1.0.3

Checked from a player's seat.

- Items a player may only look at can't be dragged off the vehicle any more. Dragging the picture of one onto their own sheet gave them a copy.
- A gunner, or a co-pilot while someone else is at the wheel, can no longer drag the vehicle's token. Their seat lends them the vehicle to fire its guns, not to drive it.
- Players are told when the GM has been asked about a seat. Asking again before the answer says so, instead of "The GM said no".
- If the GM goes offline before answering, the player hears at once.
- Crew on loan can mark damage to glass, but mending it is for the vehicle's owner and the GM.
- A player who owns a vehicle can't delete a seat someone else's character sits in, or an occupied one while the crew is locked.
- Choosing the Neon Vehicles sheet makes an actor a vehicle only when the GM does it. A player trying it on their own character turned them into one.
- A vehicle that's hidden from a player can't be boarded through a macro.
- The chat line to everyone leaves out hidden NPCs and hidden vehicles (the GM still gets it), and uses NPCs' token names.
- The vehicle's sheet closes when getting out takes away the right to see it. It stayed open and warned at every change.
- The effect of a seat comes back when a player deletes it from their character, as its text says.

## 1.0.2

- Switching a mounted gun to Autofire puts the autofire range table on the vehicle's token, and switching back puts the normal one back. The switch was written where nothing read it, so the ruler kept showing single-fire DVs.
- Checked against Foundry 13.351's and Cyberpunk RED 0.93.3's own code.

## 1.0.1

- SP shows on vehicles whose armor was never fitted from a sheet, such as Neon Hub's armored rides.
- Upgrades loaded or converted without being mounted are marked as not mounted, so other modules don't count them.
- On a vehicle with a weapon mount where only the driver's seat fires, guns go to the driver's seat and the driver fires them. The Weapons tab says so.

## 1.0.0

First release, for Foundry V13 and Cyberpunk RED - CORE 0.93.

- Vehicle sheet with crew, weapons, cargo, upgrades, condition and description.
- Seats with places, Skills, stat changes, MOVE and REF links and bulletproof glass. Seat templates.
- Access lent by seats and returned on leaving. Players ask the GM, get in at once, or are seated by the GM.
- Skill rolls and weapon attacks from a seat, with the person's own Skill and LUCK.
- ACPA suits, repairs, and 17 vehicle classes to start from.
- Conversion of older vehicle data, with a dry run, a report and undo.
- An API and hooks for other modules.
