# Fork handoff

State of this fork as of 2026-12-09, for whoever picks it up next (a person or a new Claude session).

## Why this fork exists

A personal fork of [Murmelbahn](https://github.com/lfrancke/murmelbahn), run locally on a Windows PC for Ander, who builds GraviTrax courses from printouts.
He owns the **Power Starter Set XXL** (`data/sets/power_starter_xxl.json`) and worked through the courses in its manual quickly.
The goals:

1. **Printed instructions as clear as the official manuals**, with pieces that look like the real ones.
2. **A long list of interesting courses** he can build: a generator that uses the Power pieces as cleverly as the official courses do, with enough variety that courses don't feel the same.
3. Later, **more sets**: as Ander gets new sets, the renderer and generator should support them.

## Where things stand

All work is on the branch `ander-print-and-generator` (pushed to `origin`, not yet merged into `main`).

### Running locally (Windows, no Docker)

- Rust (rustup, stable), PostgreSQL 18 (Windows service, starts with the PC), Node 24.
- Database `murmelbahn` with one table, created by hand (the repo has no migrations):
  `CREATE TABLE courses (code text PRIMARY KEY, serialized_bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now());`
- The superuser password is in `.envrc` (git-ignored) as `PGPASSWORD_SUPERUSER=...`.
- `powershell -ExecutionPolicy Bypass -File dev.ps1` starts the API (:8080) and the dev server (:5173).
- The local database starts empty and fills as course codes are looked up (fetched from Ravensburger's API).

### Printed instructions (done)

- Print pages for saved courses (`/course/<code>/print`) and generated ones (`/generate/print?p=...&s=<n>`), sharing `PrintSheet.svelte`.
- Settings kept in the address: pieces per step `per=3..12`, or automatic when absent (the default: `autoStepSize` in `steps.ts`, about 4 plus one per 20 tiles, 4 to 12, so small courses get small steps and big ones don't run to dozens of steps), steps per page `pp=2` (portrait, the default: saves paper) or `pp=1` (landscape, bigger pictures for big courses), laid out for US Letter. Up to 12 pieces per step fit both layouts; more spill over on busy courses.
- A step also ends once it holds too many different kinds of piece (`maxKinds` in `steps.ts`: 3 for small steps, 6 at 8 pieces, at most 7), so its parts list stays short: more steps rather than crowded ones. Examples: Ander's Power course comes out at 8 steps on 5 portrait pages, the 298-piece `GDZJZA3J3T` at 18 steps on 10.
- Each printed step: the title, the step's parts (picture and count) in a column on the left as in the manuals, and the picture beside them, drawn in the shape of that space. Steps with more than 8 kinds of part get a compact list. The original top-down plan view was dropped from the printout (it is still on the course pages).
- Steps (`src/lib/scene/steps.ts`): base plates, then **every column on the plates at once** with stacker badges, then pieces level by level. Each step's parts list carries a picture key (`PartCount.icon`).
- **New renderer for the pictures**, `src/lib/manual/`:
  - `style.ts`: colours matched to the sets and the manuals.
  - `pieces.ts`: piece models. Tiles are white hex blocks whose top is a height map with rounded channels along every marble path (from `scene.grooves` and `scene.exits`); special shapes for the Power pieces; stackers, plates, clear layers, rails.
  - `stage.ts`: cel shading (3 tones) plus outlines from a second drawing of depth, surface direction and part id; channel rims get lines through vertex colours. Fixed orthographic front view, framed on the pieces. Earlier steps paler. An occlusion check draws whatever hides more than a sliver of a new piece see-through. Only the columns step has badges. Part pictures come from the same stage.
- The interactive 3D view on course pages still uses the **old** models (`src/lib/scene/render.ts`).

## Decisions and preferences

- **Clarity first, then looking like the manual.** White pieces, cel shading, crisp dark outlines, grey large / dark small stackers, lime green Power parts, grey plates with white and green hex cells.
- **No number badges on pieces.** The paler earlier steps show what is new; the parts list with pictures says what to take. Only stacker columns get badges. The numbered "Put down" list was removed and can come back if Ander needs it.
- **Nothing important hidden.** New pieces must be visible; the renderer makes blockers see-through rather than move the camera.
- **Generator first, skill later.** The user is open to improving the generator, or to Claude using a course-design skill plus a validate-and-fix engine. Pick whichever gives the most varied, reliably buildable courses, and say why.
- **Variety through themes.** For a given set of boxes, a course should make clever use of a couple of standout components rather than a random mix.
- **Commit and push as you go**, on a branch, not `main`.
- **Manuals stay local.** PDFs in `docs/manuals/` are git-ignored (copyrighted); `docs/manuals/README.txt` (the inventory with download URLs) is tracked.

## Findings worth knowing

- **How Ander's Power pieces really work** (XXL manual pp. 5–14 and Ravensburger's POWER FAQ, researched 2026-12-10):
  - *Senders* (red, green or blue): the Controller (remote), the Trigger (works both ways) and the Finish Trigger (one way, arrows towards the Finish Arena, which must follow it directly; too slow or too fast a marble fails, p. 10).
  - *Receivers* (set to red, green or blue, or off): the Dome Starter (holds up to 7 marbles and lets one go per signal or per press of its button) and the Dropdown Switch (enters 2 large stackers up, leaves at 0; a signal flips its flap, pp. 7 and 13). Each receiver needs a sender on its own colour; receivers can't be chained.
  - *Lever*: white = automatic (lifts each marble that arrives), or red/green/blue = waits for that colour (p. 6: 1 press white, 2 red, 3 green, 4 blue, 5 off). It hands the marble to a piece 4 large stackers up, which must carry it straight on (p. 8; on a curve the marble flies off).
  - *Elevator*: automatic only (1 press = on, white). In at the bottom, out 7 large stackers up (p. 9). Not in bright sunlight (its sensor).
  - *Queue*: a passive tile where marbles from several directions wait in line; recommended before a Lever or Elevator.
  - All Power pieces go to sleep after 10 minutes unused.
- **What the generator and simulator do with them:**
  - The Lever and Elevator are lifts that work on their own, which is right for their white setting, and generated courses now save them as Automatic (`build.rs`, `power_mode`). Printouts tell Ander how to set the Lever, Elevator and Dome Starter (`steps.powerTips` in `messages.ts`).
  - Fixed on 2026-12-10: the Lever now hands over exactly 8 small stackers up (it was 9, read off saved courses) to a piece that runs straight on or is the finish (`LEVER_LIFT`, `Builder::straight_on`, test `a_lever_hands_over_straight_on_four_stackers_up`). The simulator no longer treats the Finish Trigger as a finish (`flow.rs` `is_finish`).
  - Still missing: the Trigger, Queue and Finish Trigger can't be placed ("cannot place this piece yet"), so nothing sends signals. The simulator has no signals (Dome Starter releases are taken as button presses), and the Dropdown Switch always takes one way. No course can include both the Elevator and the Lever.
- **Public course corpus.** The live site's index (`https://murmelbahn.fly.dev/api/courses/index`) has 914 courses, 240 of them with Power pieces: good examples of how people use triggers and levers. Only one fits Ander's set as it is, but 88 are within three parts, and 69 of those only lack the classic Starter, which his Dome Starter might replace.
- **Official course codes** for the set's courses A–F couldn't be found online.
- **Windows quirks:** see `CLAUDE.md`.

## Next session: the Power generator

Agreed with the user on 2026-12-09: after this handoff, the next piece of work is the Power-aware generator (to-do item 1). A starting plan:

1. **Learn how people use Power pieces.** (How each piece works is now written up under Findings.) Download the 240 Power courses from the public index (`https://murmelbahn.fly.dev/api/courses/index`, field `power: true`; course bytes from `/api/course/<code>/raw` on the live site or a local run) and tally which piece sends to which, which colours, and common patterns. Decode with the existing parser: `power_signal_mode` on each tile (`lib/src/app/layer.rs`, enum `PowerSignalMode`: Off, Red, Green, Blue, Automatic). The scene sent to the browser (`lib/src/app/scene.rs`) does not carry it yet.
2. **Model signals in the simulator** (`lib/src/generate/flow.rs`, which follows marbles with `roll`, `routes`, `marble_sequence`): a marble passing a Trigger or reaching a Finish Trigger sends its colour; Levers, Elevators, Dome Starters, Dropdown Switches and Queues set to that colour react. The flow model is untimed but event-driven, which suits signals.
3. **Let the generator place them** (`lib/src/generate/v6.rs` `generate_with`, placement rules in `build.rs`, where `can_place_v6` decides what may be required; and `check_required` in `generate.rs` gives the "cannot place this piece yet" error). Fix Elevator plus Lever in one course.
4. **Patterns and themes:** build courses around a couple of standout pieces (for example, a trigger firing a lever, the finish releasing the next marble from the dome, a trigger flipping a dropdown switch), so courses differ from each other.
5. **Write the colours** into the `.course` file (`lib/src/app/write.rs` already writes `power_signal_mode`; `build.rs` and `placement.rs` set it to `None` today) and into the scene, so the printouts can show each piece's colour setting.
6. **Decide generator versus skill** once the shape of the work is clear: improving the generator, or a course-design skill for Claude with a validate-and-fix engine built on the simulator. The user is open to either; pick what gives the most varied, reliably buildable courses, and explain why.

Useful for testing:

- Generate through the API: `POST /api/generate` with `{"inventory":{"sets":{"power_starter_xxl":1},"corrections":{}},"required":["Elevator"],"seed":7,"size":"medium","engine":6}`. The print page for it is `/generate/print?p=<that JSON in base64url>&s=1`. The generator rate-limits requests; wait a moment between bursts.
- Rust tests: `~/.cargo/bin/cargo test -p murmelbahn-lib` (the generator's own tests include `every_action_piece_can_be_required` in `v6.rs`); examples in `lib/examples/` (`generate.rs`, `scene.rs`, `flow_score.rs`).
- The servers may not be running in a new session: start them with `dev.ps1`.

## To-do

In rough priority order.

1. **Power-aware generator**
   - Model colour signals in the simulator (`lib/src/generate/flow.rs`): Triggers and the Finish Trigger send a colour, and the Lever, Elevator, Dome Starter, Dropdown Switch and Queue react to their colour.
   - Make the Trigger, Queue and Finish Trigger placeable; fix Elevator plus Lever.
   - Patterns like the manual's courses: a trigger fires a lever; the finish releases the next marble from the dome (the course runs by itself); a trigger flips a dropdown switch so each marble takes a different route.
   - Write the colour settings into the `.course` file and into the scene for the instructions.
   - **Themes for variety:** pick a couple of standout pieces per course and build around them.
   - Decide generator improvements versus a design skill plus validate-and-fix engine (see Decisions).
2. **Instructions**
   - Show Power colour settings, the marbles to load, and close-up callouts on the last picture, as the manual does.
   - Check the per-step zoom on very big courses (wider than ~110 world units).
   - Pictures in the overall parts list on the first page.
   - Switch the interactive 3D view to the new models.
   - Detailed models for pieces outside Ander's set (Loop, Hammer, Cannon, Spinner, Volcano, Zipline, walls, SkyTrax and so on); they currently fall back to plain shapes.
3. **A course library for Ander now:** saved courses that fit his set, including ones that only need the Dome Starter in place of the classic Starter.
4. **More sets** in the renderer and generator, focusing first on the sets we recommend Ander gets next. Recommend them together with the user, judged by what they add to the Power Starter Set XXL. Candidates to discuss (data in `data/sets/`, several manuals in `docs/manuals/`):
   - Power expansions: `power_ext_interaction` (POWER Interaction, manual 26188), `power_action_trigger`, `power_action_switchtrigger`, `power_action_lever`, `power_action_elevator`, `power_action_starterfinish`, `power_action_controller`.
   - Other Power starters: `power_starter_switch`, `power_starter_launch`.
   - Classic expansions for more track, height and variety: Trax, Building, Bridges, Lift, Tunnels, Twirl (manuals in `docs/manuals/Expansions/`).
   For each new set: models for its pieces, generator placement and simulation, and checks with the set's own manual.
5. **Course-design skill** for special requests ("use the elevator twice, four levels high"), on top of the generator and simulator.
6. **Housekeeping**
   - Merge `ander-print-and-generator` into `main` when the user is happy.
   - `docs/manuals/Gravitrax Power Starter Set XXL User Manual (664401).pdf` is an exact duplicate of `docs/manuals/Starter_Sets/POWER_Starter_Set_XXL_27014.pdf`.
   - Dev mode logs a harmless 404 for `/favicon.ico`.

## How to check work

- `cd frontend`, then: `npm run check`, `npx eslint .`, `npm run test:unit -- --run`, `npm run build`, then `npm run e2e` with `CHROME_PATH` set (64 browser tests, including PDF page counts for both layouts). Run them one after another, not at the same time: the unit tests fail spuriously while a build is rewriting `.svelte-kit`.
- **Look at the pictures.** `node scripts/snap-print.mjs "<print URL>" <folder> [steps]` saves each step picture, each printed section and the PDF, and reports the page count. Good test courses: the generated course in the e2e fixtures, `GDZJZA3J3T` (298 pieces, 20 steps), and a generated Power course from `power_starter_xxl` with the Elevator required.
- The Rust side: `cargo test --workspace` (from the repo root; uses `~/.cargo/bin/cargo` on this PC).
