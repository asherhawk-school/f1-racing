# Progress

The plan is in [f1-racing-plan.md](f1-racing-plan.md).

Play it at https://asherhawk-school.github.io/f1-racing/. Every push to `main` tests, builds and publishes it.

## Run it

    npm install
    npm run dev      # play, at the address it prints
    npm test         # automatic tests
    npm run build    # finished version in dist/
    npm run practice # teach the AI Pinewood again, about 8 minutes on a busy 8-core Mac
    npm run practice -- --race   # the same for the driver used in races
    npm run practice -- --wet --track harbor   # in the rain, on another track
    npm run races    # 20 automatic races. --track, --laps and --weather choose others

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
| Improves its first clean lap by at least 10% | Pass, 22.1%: from 1:06.152 to 0:51.517 |
| 20 clean laps in a row | Pass, at the highest level |
| Beats your best time at its highest level | **Needs a time from you.** Its best is 0:51.517 |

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
| Its first clean lap, 70% of the grip | 1:06.152 |
| No practice: the smoothest line and the highest single grip share that stays on the road (88%) | 0:55.175 |
| After 5,010 laps, level 5 | 0:51.517 |
| Level 4, 3, 2, 1 | 0:53.267, 0:55.648, 0:58.432, 1:02.496 |

The 22.1% starts from a careful first lap. Against the best lap that needs no practice, what it learned is worth
3.7 seconds, or 6.6%.

These are from a second round of practice, made during stage 4. The first driver pressed the throttle too lightly
below about 190 km/h, because the code took full power to be available at any speed. It drove the same car, only
slower than it could: 0:52.890 at best.

### Choices worth knowing
- The AI has every driving help switched off. It only turns the wheel and presses the pedals.
- The same seed always teaches the same driver, whatever the number of cores. Checked with 2, 3 and 6.
- Change the track or the physics and the driver must practice again. A changed track is noticed: a test fails
  and the learning screen says so. Changed physics makes a test fail if the lap no longer matches.

## Stage 4: racing other cars (built, one item needs a person)

| Done when | State |
|---|---|
| 20 automatic races, under 2 big crashes each on average | Pass: none in 20 races |
| Position changes in every race | Pass: 14 to 28 per race, 21 on average |
| 12 cars at 60 fps | **Not confirmed.** A frame costs 12.5 to 15 ms, and 60 fps allows 16.7. The slowest tenth took up to 17.7 |

The 20 races had 12 cars, 5 laps, level 3 and a shuffled grid. A big crash is a hit of 25 km/h or more between cars
or into a wall, or a car that had to be put back on the road. A pass counts if it lasts 3 seconds, and the first
10 seconds after the start do not count. Lighter touches averaged 5.8 a race.

| Cars | Races | Big crashes | Passes per race | Races without a pass |
|---|---|---|---|---|
| 4 | 4 of 3 laps | 0 | 1.0 | 2 |
| 8 | 6 of 3 laps | 0 | 8.2 | 0 |
| 12 | 20 of 5 laps | 0 | 20.8 | 0 |

### Built
- Slipstream, dirty air and contact in the shared physics, with sliders for all of it
- Race screen, key N: 4, 8 or 12 cars, 3, 5 or 12 laps, seven speeds, and a start from the front, middle or back
- Grid, five start lights, positions, gaps, passes, a warning for a car beside you, and results
- Eleven made-up rivals in six made-up teams, using the plan's five personalities
- `npm run races`. Options after `--`: `--races 20 --cars 12 --laps 5 --level 3 --seed 1 --details`,
  and `--set traffic.dragCut=0.6` to try other numbers

### How the AI races
1. It has its own practiced driver, which may never put a wheel on grass or gravel. Alone it laps in 0:55.66 at level 5,
   4.1 seconds slower than the hot-lap driver. The hot-lap line drops a wheel on the grass while braking, and a race car
   that braked a little differently there spun.
2. Twelve times a second it imagines a handful of paths about 2.5 seconds ahead, works out how fast each can be driven
   and where the others will be, and takes the best one. Passing, following and leaving space all come out of that.
3. It learns how closely each car follows the racing line, so it leaves room for people who do not.
4. A defender covers the inside once per corner. A mistake is braking a little late, and the physics decides the rest.

### Choices worth knowing
- AI cars get the same physics and numbers as you. In races they use slide help, which you have too, and nothing else.
- Nobody slows down to wait for you. Rookie and Easy use less of the grip than level 1.
- R in a race puts you back at the edge of the road once there is a gap.
- Race settings are saved in the browser. The game now runs on port 5191, because another project used the old one.

## Stage 5: strategy (done)

| Done when | State |
|---|---|
| Two different strategies finish within 5 seconds of each other in test races | Pass on all three tracks, see below |

One 12-lap dry race with 12 cars on each track, level 3. S, M: soft and medium. The number is the lap of the stop.

| Track | Winner | Other strategies close behind |
|---|---|---|
| Pinewood | S, lap 6, S | M, lap 7, S at +3.4 s and M, lap 7, M at +4.3 s |
| Harbor Street | S, lap 6, M | M, lap 6, M at +2.8 s |
| Redstone | S, lap 4, M | M, lap 3, M at +4.6 s |

### Built
- Tire temperature and wear per wheel, five kinds of tire, and a sharp drop once a tire is past its laps
- Pit lanes with a speed limit, a box and crew per car, and stops of 2 to 4 seconds
- AI teams that weigh every plan each lap, cover rivals who stop, and have their own taste in tires
- Radio messages, and a tire panel with temperatures, wear and forecast. B calls a stop, X picks the tires

## Stage 6: weather (done)

| Done when | State |
|---|---|
| The right moment to change tires can win a race, a bad one can lose it | Pass, tested automatically |

In the test race a shower comes on lap 2 of 5. The car that changes to wet tires as soon as the road is wet wins.
The same car two laps later finishes last of four, 24 seconds slower. Never changing costs the same.

### Built
- Water on every piece of road, rain that fills it, and a line that dries where cars drive
- Rain, spray, a wet road and darker sky. Intermediate and wet tires
- Forecasts that are honest percentages: 70% means it stays dry 3 times in 10
- AI drivers that practiced on a soaked road, used by the AI cars when it is wet

### Choices worth knowing
- In a short shower, staying out on dry tires can be as fast as two stops. That is meant to be a gamble.
- Pit driving brakes for the grip there is. Without that, a shower on a 12-lap race made the whole field slide past
  their boxes and block the pits for good. `tests/rainStops.test.ts` sends all 12 cars in at once on every track.

## Stage 7: full weekend (done)

| Done when | State |
|---|---|
| A full championship can be played from menu to trophy | Pass, played through in the browser with 3-lap races |

### Built
- Harbor Street and Redstone, each with a hot-lap driver, a race driver and a rain driver
- Qualifying: out lap and two timed laps, or skip it and start last
- Penalties: track limits after 3 warnings, false starts, causing a crash, speeding in the pits, no tire change
- Championship over three weekends with points, standings, fastest laps and a podium. Saved between visits
- Main menu with a live race behind it

| Track | First clean lap | Best after 5,000 laps |
|---|---|---|
| Pinewood | 1:06.152 | 0:51.517 |
| Harbor Street | 1:15.1 | 0:59.6 |
| Redstone | 1:13.007 | 1:00.966 |

## Stage 8: feel and polish (built, two items need a person)

| Done when | State |
|---|---|
| A friend who has never played can finish a race with help on | **Needs a friend.** A simulated beginner who never brakes and reacts a quarter of a second late finishes 3 laps on all three tracks |
| You can race with it all off | **Needs you.** The hot-lap AI drives with all help off, and gears by hand work |

### Built
- Four views: behind the car, cockpit, inside the helmet, above the engine. A working wheel display and mirrors
- Engine sound that follows engine speed, gear changes, wind, rain, tires, crowd, and other cars passing by
- Eight gears, automatic or by hand, and reverse: hold the brake when stopped
- Replays (Y) with trackside, chase and onboard cameras, at any speed, from any car
- Settings for picture, controls, sound and driving help. Keys can be changed, and steering wheels can be set up
- Automatic quality that lowers the resolution when the game is not smooth

### Choices worth knowing
- **Steering help is new, not in the plan.** Braking help alone was not enough: the simulated beginner still slid off in
  Pinewood's quick bends. With it on, left and right move the car across the road and the car follows the bends, so
  holding the throttle is enough to get round. It is only on in "New driver", and adds no grip.
- Automatic gears always give full power. Shifting by hand is never faster.

## Last check of everything, 2026-12-23
- All 180 tests pass, and the finished version builds and runs.
- 20 automatic dry races on Pinewood, 12 cars, 5 laps, level 3: no big crashes, 2.5 light touches and 10 to 27 passes
  per race. The car that started first won 11 of them, down from 17 in stage 4.
- One 8-lap race with showers on each track: no big crashes, and nobody stuck in the pits.

## Known gaps
- **A steady 60 fps on screen has not been seen.** The browser window was hidden and the computer busy during every
  check. Automatic quality should help. Press G to see the live frame rate.
- **Real controllers and steering wheels have not been tried**, only simulated ones.
- **Nobody has listened to the sounds.** They were rendered and measured: the engine note follows engine speed and nothing clips.
- The car always stays on the ground. It gets light over crests but cannot jump.
- With only 4 cars, some races have few passes.
- A test player who weaved across the road and braked very early took hard hits now and then.
- The hot-lap AI puts two wheels on the grass on some straights. Track limits allow it.
- With traction control off, full throttle on a keyboard spins the car easily. That is the real behavior of 750 kW.
- Cars pass through each other inside the pit lane, where the crews keep them apart.

## Where things are
| Folder | What |
|---|---|
| `src/config.ts` | Every tuning number |
| `src/sim/` | Physics, clock and test driver. No graphics, runs in Node |
| `src/input/` | Keyboard, gamepad and steering wheel |
| `src/track/`, `src/tracks/` | Track builder, land and trees, and the three tracks |
| `src/session/` | What happens on the test pad, in hot laps, qualifying and races |
| `src/menu/`, `src/weekend/` | Main menu, championship pages and the podium |
| `src/replay/` | Recording a drive and watching it again |
| `src/settings.ts` | What the player chose, saved between visits |
| `src/render/` | Test pad, tracks, cars, cameras, cockpit, weather, marks and smoke |
| `src/ai/`, `scripts/practice.js` | The AI driver, how it learns, and the practice program |
| `src/race/`, `scripts/races.js` | Race rules, drivers and teams, and the automatic races |
| `src/learn/` | The "watch it learn" screen |
| `src/records.ts` | Saving best laps |
| `src/ui/`, `src/audio/` | Graphs, readouts, timing, map, settings, developer menu, and all sounds |
| `tests/` | Automatic tests |
