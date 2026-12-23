# Progress

The plan is in [f1-racing-plan.md](f1-racing-plan.md).

## Run it

    npm install
    npm run dev      # play, at the address it prints
    npm test         # automatic tests
    npm run build    # finished version in dist/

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

## Next
Stage 2: the track builder, then Pinewood. Not started.

## Known gaps
- No gears yet. Power goes straight to the wheels, so "automatic gears" help waits for them.
- No reverse. Press R to go back to the start.
- No engine sound until stage 8, only tires.
- Steering wheels are not supported yet, only standard gamepads.
- The gamepad was tested with a simulated one, not a real one.
- The tire sound has not been judged by ear.
- With traction control off, full throttle on a keyboard spins the car easily. That is the real behavior of 750 kW.

## Where things are
| Folder | What |
|---|---|
| `src/config.ts` | Every tuning number |
| `src/sim/` | Physics, clock and test driver. No graphics, runs in Node |
| `src/input/` | Keyboard and gamepad |
| `src/render/` | Test pad, car, camera, marks and smoke |
| `src/ui/`, `src/audio/` | Graphs, readouts, developer menu, tire squeal |
| `tests/` | Automatic tests |
