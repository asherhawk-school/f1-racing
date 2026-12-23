# Progress

The plan is in [f1-racing-plan.md](f1-racing-plan.md).

## Run it

    npm install
    npm run dev      # play, at the address it prints
    npm test         # automatic tests
    npm run build    # finished version in dist/
    npm run practice # teach the AI Pinewood again, about 8 minutes on a busy 8-core Mac

## Stage 1: one car on a test pad (done)

| Done when | State |
|---|---|
| Speed tests pass, within 10% | Pass |
| Results match at 30 and 144 fps | Pass, exactly equal, also at 60, 120, 240 and stuttering |
| Fun for five minutes in an empty parking lot | Pass, confirmed by playing it on 2026-12-22 |

Measured with the test driver and all help off:

| Test | Plan | Car |
|---|---|---|
| 30 m corner | 88 km/h | 86 km/h |
| 50 m corner | 123 km/h | 119 km/h |
| 100 m corner | 225 km/h | 209 km/h |
| 175 m corner | flat out | flat out, 313 km/h |
| Top speed | up to 347 km/h | 340 km/h |

The car comes in a little under the plan because the plan's numbers leave out losses: tire drag
in corners, and rear grip spent on pushing the car forward. In practice corners are flat out from
about 135 m, because the engine runs out of push before the tires run out of grip.

### Built
- Physics: four wheels, weight shift, downforce, grip that peaks then falls, shared braking and turning grip
- Keyboard with smooth ramps, gamepad with rumble
- Help: traction control (off, low, high), brake help, slide help
- Test pad: 30, 50, 100 and 175 m circles, a 4 km straight, a parking lot
- Live graphs of speed, grip and wheel weight. Pause and point at a graph to read any moment
- Developer menu: sliders for every number, saved between visits, plus a test driver to watch
- Chase camera with shake, skid marks, smoke, tire squeal

### Choices worth knowing
- **Slide help is new, not in the plan.** Without it a half-second flick at 100 km/h spun the car
  even on full opposite lock. It only turns the front wheels, and adds no grip.
- Each 1/120 s step is split into 4 parts inside the physics, to keep the tires steady at walking pace.
- Key presses carry the time they happened, so they land on the same step at any frame rate.
  Gamepads are read once per frame, because browsers give no exact times for them.
- The tests use the numbers in `src/config.ts`. Slider changes stay in the browser until copied there.

## Stage 2: first track (built)

| Done when | State |
|---|---|
| You want to beat your own ghost | Not confirmed. The go-ahead for stage 3 was given on 2026-12-22 without saying |

Pinewood is 3.45 km, 13 corners, with 50 m between its lowest and highest points. Checked by automatic drivers:

| Driver | Clean laps |
|---|---|
| Smooth test driver, all help off, 70% to 90% effort | 1:15.7 down to 1:04.5 |
| On-off keyboard keys, traction control high, 60% to 80% effort | 1:24.6 down to 1:09.9 |

They drive down the middle of the road, so a person using the whole width can be faster.

### Built
- Track builder: corners in, road, banking, hills, curbs, grass, gravel and walls out
- Physics on slopes, with different grip on tarmac, curbs, grass and gravel. Flat ground drives exactly as in stage 1
- Walls that stop or scrape the car without damage
- Lap and three sector times, measured between steps so frame rate does not matter
- Track limits: all four wheels off the road, and the lap does not count
- Ghost of the best lap with a live gap, saved in the browser
- Map, brake boards, grandstand, and a forest of about 12,000 trees with baked shadows, drawn simply when far away
- Sounds for curbs, gravel and wall hits

### Changing a corner
Edit `src/tracks/pinewood.ts`. Each corner is a point with a radius and a height, and everything else follows.
If two corners do not fit, the error names them. A changed track starts with a fresh best lap.

### Choices worth knowing
- Every attempt begins with a rolling start out of the last corner, so there is no slow first lap.
- R puts the car back on the road, stopped, and that lap does not count.
- Changing physics numbers in the developer menu gives you a separate best lap for those numbers.
- The car always stays on the ground. It gets light over crests but cannot jump.
- The stage 1 test pad is still there: press L.

## Stage 3: AI learning (built, one item needs a person)

| Done when | State |
|---|---|
| Improves its first clean lap by at least 10% | Pass, 20.8%: from 1:06.746 to 0:52.890 |
| 20 clean laps in a row | Pass, at the highest level |
| Beats your best time at its highest level | **Needs a time from you.** Its best is 0:52.890 |

### Built
- Practice program: `npm run practice`. The same physics with no graphics, on several cores at low priority.
  Options after `--`: `--laps 5000 --seed 1 --cores 8`. It leaves two cores free unless told otherwise
- A driver that learned Pinewood in the dry, saved in `src/ai/learned/pinewood.json`
- Watch it learn, key V: its first lap next to any later one, both driven live, with the learning curve below
- Five levels, to watch in the developer menu (T). A level is how much of the learned grip it uses, and nothing else

### How it learns
1. It starts with the smoothest line through the track, using a careful 70% of the grip.
2. For that line it works out corner speeds, then braking backward, then acceleration forward.
3. Each round, 48 laps each try one small random change to the line or to how hard it corners, brakes or accelerates.
4. Changes that helped are driven twice more, nudged off line a little, to throw out flukes.
5. The survivors from different parts of the lap are combined, and kept if the whole lap is faster and still clean.

Leaving the track with all four wheels or touching a wall makes a lap worthless, so it cannot learn shortcuts.

### Results
| Driver | Lap |
|---|---|
| Its first clean lap, 70% of the grip | 1:06.746 |
| No practice: the smoothest line and the highest single grip share that stays on the road (88%) | 0:55.548 |
| After 5,044 laps, level 5 | 0:52.890 |
| Level 4, 3, 2, 1 | 0:54.864, 0:57.607, 1:00.832, 1:05.675 |

The 20.8% starts from a careful first lap. Against the best lap that needs no practice, what it learned is worth
2.7 seconds, or 4.8%. Most of the gain came in the first 3,000 laps.

### Choices worth knowing
- The AI has every driving help switched off. It only turns the wheel and presses the pedals.
- The same seed always teaches the same driver, whatever the number of cores. Checked with 2, 3 and 6.
- Change the track or the physics and the driver must practice again. A changed track is noticed: a test fails
  and the learning screen says so. Changed physics makes a test fail if the lap no longer matches.

## Next
Stage 4: racing other cars. Not started.

## Known gaps
- No gears yet. Power goes straight to the wheels, so "automatic gears" help waits for them.
- No reverse. Press R to get back on the road.
- No engine sound until stage 8, only tires, curbs, gravel and walls.
- Steering wheels are not supported yet, only standard gamepads.
- The gamepad was tested with a simulated one, not a real one.
- The sounds have not been judged by ear.
- A steady 60 fps on Pinewood has not been confirmed. The test computer was busy and in low power mode each time.
  Before far trees were simplified, a frame cost about 8 ms, and 12 ms at the worst spot; 60 fps allows 16.7.
  Press G to see the live frame rate. Stage 4 needs 12 cars at 60 fps, so measure again on a quiet computer first.
- The AI puts two wheels on the grass on some straights and corner exits. Track limits allow it, since the other two stay on the road.
- The AI has only practiced alone. Traffic comes in stage 4, and rain in stage 6.
- With traction control low, the on-off keyboard driver slid off Pinewood when pushing. High is the easiest way to start.
- With traction control off, full throttle on a keyboard spins the car easily. That is the real behavior of 750 kW.

## Where things are
| Folder | What |
|---|---|
| `src/config.ts` | Every tuning number |
| `src/sim/` | Physics, clock and test driver. No graphics, runs in Node |
| `src/input/` | Keyboard and gamepad |
| `src/track/`, `src/tracks/` | Track builder, land and trees, and Pinewood itself |
| `src/session/` | What happens on the test pad and on a track |
| `src/render/` | Test pad, track, car, camera, marks and smoke |
| `src/ai/`, `scripts/practice.js` | The AI driver, how it learns, and the practice program |
| `src/learn/` | The "watch it learn" screen |
| `src/records.ts` | Saving best laps |
| `src/ui/`, `src/audio/` | Graphs, readouts, timing, map, developer menu, ground sounds |
| `tests/` | Automatic tests |
