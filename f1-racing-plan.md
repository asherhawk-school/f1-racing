# F1 racing game: build plan

**Goal:** A 3D browser racing game with realistic-feeling handling, three original tracks, strategy, weather, and AI drivers that learned by practicing.
**Type:** Single player.

**First prompt for Claude Code:**
> Read f1-racing-plan.md. Build stage 1 only. Run the tests, commit, tell me how to drive it, then stop.

## Rules for building
- One stage at a time. Do not start the next until every "Done when" item passes.
- Commit after each working feature. Keep a `PROGRESS.md` with what is done, what is next, and known bugs.
- The AI cars must use exactly the same physics as the player. No secret speed boosts.
- Use made-up teams, drivers, tracks, and logos, so the game can be shared publicly.
- Put all tuning numbers in one config file, with sliders in a developer menu.

## Tech
| Part | Choice |
|---|---|
| Language and build | TypeScript, Vite |
| Graphics | Three.js |
| Car physics | Written by hand, 120 fixed steps per second |
| AI practice | The same physics running in Node with no graphics, on every CPU core |
| Input | Keyboard, gamepad, and steering wheel through the Gamepad API |
| Sound | Web Audio |
| Tests | Vitest |

Physics must not depend on frame rate. The same inputs always give the same lap.

## Core design

### Car physics
Model four wheels, each with its own grip. Every step:
1. Work out how much weight is on each wheel. Braking moves it forward, turning moves it outward.
2. Add downforce, which grows with the square of speed.
3. Work out how much each tire is slipping.
4. Turn slip into force. Grip rises to a peak, then falls off, which is what makes a slide feel like a slide.
5. Braking and turning share the same grip, so doing both at full strength is impossible.

**Starting values**
| Setting | Value |
|---|---|
| Weight | 800 kg |
| Power | 750 kW |
| Tire grip | 1.7 |
| Downforce area (Cl x A) | 4.5 m² |
| Drag area (Cd x A) | 1.4 m² |
| Air density | 1.2 kg/m³ |

**Speeds to check against.** These come from the values above on a flat corner, before other losses:
| Test | Expected |
|---|---|
| Corner, 30 m radius | about 88 km/h |
| Corner, 50 m radius | about 123 km/h |
| Corner, 100 m radius | about 225 km/h |
| Corner, over about 175 m radius | flat out |
| Top speed | up to about 347 km/h |

Use these as automatic tests, within 10%. If they pass and the car still feels bad, the problem is steering, camera, or sound, not the physics.

### Making it drivable
- Steering that gets gentler with speed
- Optional help: traction control, brake help, racing line, automatic gears
- Keyboard steering that ramps smoothly instead of snapping
- Feedback through tire squeal, camera shake, and controller rumble

### Tires
| Tire | Grip | Good for about | Best in |
|---|---|---|---|
| Soft | 100% | 5 laps | Dry |
| Medium | 98% | 8 laps | Dry |
| Hard | 96% | 12 laps | Dry |
| Intermediate | 90% dry | 10 laps | Damp |
| Wet | 82% dry | 12 laps | Heavy rain |

Tires have temperature and wear. Cold tires slide. Overheated tires wear faster. After the "good for" number, grip drops quickly.

### Slipstream and dirty air
Following closely on a straight cuts drag, so you go faster. In corners, the same dirty air cuts downforce, so you slide wide. That trade-off makes passing interesting.

### Weather
- Each piece of track has its own wetness.
- Rain adds water. Cars dry the line they drive on, so a dry line appears.
- Off the dry line is slippery, which makes passing risky.
- The forecast is a percent chance and is sometimes wrong.

### Tracks
| Track | Style | What it tests |
|---|---|---|
| Harbor Street | Tight city track with walls | Precision, slow corners |
| Redstone | Fast desert track with long straights | Slipstream, top speed |
| Pinewood | Hilly forest track with quick direction changes | Rhythm, weather |

Each track is one smooth curve with width, height, banking, curbs, and run-off. Build the road mesh from that data, so changing a corner takes minutes.

### AI drivers
**Learning (done once, ahead of time, then shipped with the game):**
1. Start with the smoothest line through the track.
2. Work out the fastest possible speed at each point: corner limits first, then braking backward and accelerating forward.
3. Drive it with the real physics.
4. Make small random changes to the line and braking points.
5. Keep changes that lower the lap time without leaving the track.
6. Repeat for thousands of laps per track, for dry and wet.

Save a replay every few hundred laps. A "watch it learn" screen can show lap 1 next to lap 5,000.

**Personalities**
| Driver type | Behavior |
|---|---|
| Attacker | Brakes late, takes gaps, wears tires faster |
| Careful | Leaves space, few mistakes, long tire life |
| Rain expert | Average when dry, excellent when wet |
| Defender | Slow to pass, very hard to get past |
| Wild card | Fastest on a good lap, makes the most mistakes |

Mistakes should be real ones, such as braking slightly late, so the physics decides what happens.

**Difficulty** comes from how close to the limit the AI drives, never from slowing down to wait for you.

### Race weekend
- **Qualifying:** out lap, two timed laps, best one counts
- **Race:** 12 laps, 12 cars, and at least one tire change in dry conditions
- **Pit stops:** speed limit, choose tires, 2 to 4 second stop, plus time lost in the pit lane
- **Rules:** track limits, false starts, unsafe contact, time penalties

## Stages

### Stage 1: One car on a test pad
- Physics, chase camera, keyboard and gamepad
- A flat area with marked circles for the corner tests
- Live graphs of speed, grip, and wheel weight

**Done when:** the speed tests pass, results match at 30 and 144 fps, and you have fun sliding around an empty parking lot for five minutes.

Spend real time here. If the car is not fun alone, nothing later will fix it.

### Stage 2: First track
- The track builder, then Pinewood
- Curbs, grass, gravel, walls, and damage-free crashes
- Lap and sector timing, track limits, reset button
- Ghost of your best lap, saved between visits

**Done when:** you want to beat your own ghost.

### Stage 3: AI learning
- Headless practice program
- One driver learns Pinewood in the dry
- Then the "watch it learn" replays

**Done when:** the AI improves its first clean lap by at least 10%, drives 20 clean laps in a row, and beats your best time at its highest level.

### Stage 4: Racing other cars
- 4 cars, then 8, then 12
- Contact, slipstream, dirty air
- AI passing, defending, leaving space, and avoiding crashes
- Grid start, positions, gaps, results

**Done when:** 20 automatic races have under 2 big crashes each on average, position changes happen in every race, and 12 cars run at 60 fps.

### Stage 5: Strategy
- Tire temperature and wear, all dry tires
- Pit lane and stops
- AI strategies that react to yours
- Simple radio messages, such as "Tires are going, box next lap"

**Done when:** at least two different strategies finish within 5 seconds of each other in test races.

### Stage 6: Weather
- Track wetness, rain, dry line, spray, both wet tires
- AI trained for wet conditions
- Forecasts

**Done when:** choosing the right moment to change tires can win a race, and choosing badly can lose one.

### Stage 7: Full weekend
- Harbor Street and Redstone, with AI trained on both
- Qualifying, penalties, full race
- A championship across the three tracks

**Done when:** you can play a full championship from menu to trophy.

### Stage 8: Feel and polish
- Cockpit camera with a working steering wheel display, mirrors, and helmet view
- Engine sound that follows engine speed, wind, tires, crowd
- Replays with TV-style cameras
- Settings for graphics quality, controls, and driving help

**Done when:** a friend who has never played can finish a race with help on, and you can race with it all off.

## Risks
| Risk | Plan |
|---|---|
| Car feels bad | A whole stage only for handling, with live graphs |
| AI crashes into everyone | Add cars slowly and test with automatic races |
| AI finds a track-cutting trick | Laps that break track limits do not count in practice |
| Slow frame rate | Simple models for far cars, a budget for each part, quality settings |
| Too big to finish | Every stage leaves a playable game |

## If you run short on usage
Stages 1 to 4 make a real racing game with one track. Do stage 5 next, then 7, 6, and 8.
