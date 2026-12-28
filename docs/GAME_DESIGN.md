# Car Sumo Arena — Game Design

## Overview

A casual 3D multiplayer browser game where players
drive cars on a circular platform and attempt
to push each other off the edge.

## Target Platform

- Desktop web browsers
- Keyboard controls
- 2–8 players per room
- No installation or registration required

## Game Loop

1. Enter a nickname.
2. Create or join a room using a room code.
3. Select a car.
4. Mark yourself as ready.
5. Host starts the match.
6. Players spawn around the arena.
7. A three-second countdown begins.
8. Players fight until one remains.
9. Display the winner.
10. Return to the lobby for another match.

## Arena

- Circular elevated platform.
- Initial radius: 25 meters.
- No walls or barriers.
- Falling below the arena eliminates a player.
- Players spawn facing the center.
- Arena shrinking is optional after MVP.
- Practice lets the driver pick any of the three cars; the other two
  appear as targets.
- Selectable surface, from most to least grip: Rubber, Concrete (default),
  Wet, Ice. Slippery surfaces accelerate and brake more weakly. Cars drift
  wider in turns, and pushed cars glide farther. The host picks the surface
  in the lobby; practice can switch it at any time.

## Controls

- W / Up: accelerate
- S / Down: brake and reverse
- A / Left: steer left
- D / Right: steer right
- Space: handbrake
- Tap either Shift for a 0.6 s forward boost, then wait 4 s to recharge. Braking cancels the burst.

## Cars

Three initial vehicle classes:

| Property       | Compact | Niva | Heavy SUV |
|----------------|---------|------|-----------|
| Mass (kg)      | 900     | 1300 | 2200      |
| Max speed m/s  | 22      | 18   | 15        |
| Engine force N | 6500    | 8500 | 11000     |
| Steering      | High    | Med  | Low       |

Values are initial tuning parameters, not realistic
vehicle specifications.

All cars must be viable in combat.

## Physics

Use arcade-style vehicle physics.

- Acceleration and braking.
- Steering dependent on movement.
- Lateral grip and controlled sliding.
- Momentum-based collisions.
- Gravity and falling.
- No realistic engine or transmission simulation.
- No detailed suspension simulation.
- Decorative wheels are sufficient for MVP.

## Camera

- Third-person perspective.
- Positioned above and behind the local vehicle.
- Smooth position and rotation transitions.
- Spectator camera after elimination.

## Visual Style

- Stylized low-poly 3D.
- Simple materials and lighting.
- Distinct vehicle colors.
- Readable arena boundaries.
- Minimal HUD.

## HUD

- Player nickname.
- Remaining players.
- Round timer.
- Speed indicator.
- Countdown.
- Winner or elimination message.

## MVP Exclusions

- Accounts and databases.
- Public matchmaking.
- Rankings.
- Chat.
- Vehicle damage.
- Realistic suspension.
- Mobile controls.
- Power-ups.
- Multiple maps.

## Solo vs bots

Select **Play vs bots**, choose a car and a surface, then press **Start match**.
One driver faces three bots in a private free-for-all. Push all three off to
win. Falling ends your run immediately. If everyone falls on the same tick,
the round is a draw. **Play again** keeps the car and surface.
