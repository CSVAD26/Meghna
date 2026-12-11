# Animation DSL v0.1

A **script** is JSON. It names *what* happens and *which principles* shape it. The compiler (`web/js/compile.js`) lowers it to flat tracks, and `sample(compiled, t)` turns tracks + time into a pose per object. fabric.js renders the pose. Presets and (later) LLM output are the same data structure.

```
script (JSON) --compile(twin geometry)--> tracks --sample(t)--> pose --fabric--> pixels
```

## Script

```jsonc
{
  "name": "hop", "title": "Hop", "target": "pawn",      // default object for steps without "target"
  "settings": {                                          // global principle controls (the A/B switches)
    "exaggeration": 1,            // 0..2, scales amplitudes (never distance travelled)
    "weight": "medium",           // light | medium | heavy
    "anticipation": true, "follow_through": true, "squash_stretch": true, "secondary": true
  },
  "steps": [ /* see below */ ]
}
```

## Units
Distances are in **body-heights** of the target (1 = the object's cutout height), angles in degrees, time in seconds. That makes a preset portable across objects of different sizes. `"dy": "floor"` resolves to the distance to the bottom of the image at compile time.

## Step

| field | meaning |
|---|---|
| `id` | unique string |
| `target` | object id (default: script target) |
| `motion` | one of the primitives below |
| `duration` | seconds (before weight scaling) |
| `ease` | `linear`, `easeIn/Out/InOut` × `Quad/Cubic/Sine`, `easeOutBack` |
| `at` | `{"after": id, "offset": s}` (starts when that step's main motion ends) or `{"with": id, "offset": s}` (starts when it starts). Default: after the previous step |
| `anticipation` | `{amount, duration}` counter-motion + crouch before the main motion |
| `follow_through` | `{overshoot, damping, duration}` damped spring after the main motion |
| `secondary` | `["shadow"]` (`dust`, `tint_pulse` reserved) |
| `label` | plain-language text shown in the UI |

## Motion primitives

| motion | params | principles it shows |
|---|---|---|
| `translate_arc` | `dx, dy, arc, tilt` | arcs, slow in/out |
| `rotate` | `deg` (about the pivot) | arcs, slow in/out |
| `roll` | `dx` (rotation derived from radius) | arcs, slow in/out |
| `squash_stretch` | `amount` (+ stretch, − squash), `axis`, `anchor` (pivot/base/center/top), `peak` | squash & stretch (volume-preserving) |
| `elastic` | `amount` (size of the first stretch), `axis`, `anchor`, `pull` (fraction of the duration spent being pulled, default 0.2), `cycles`, `damping` | squash & stretch, follow-through (pull, release, then a bounce that dies out) |
| `wobble` | `amp_deg, amp_px, freq, decay, seed` (noise-driven, not keyframed) | straight-ahead, secondary |
| `swing` | `deg, cycles, damping` (damped pendulum about pivot) | arcs, follow-through |
| `fade` | `to` | staging |
| `hold` | `duration` | timing |

## Fixed order of application (so stacked principles don't fight)
1. **weight** scales durations / squash depth / overshoot / anticipation length
2. **exaggeration** scales amplitudes
3. **toggles** remove disabled principles (squash steps keep their time slot, so A/B compares like with like)
4. **anticipation** is prepended; the main motion starts from the wound-up pose
5. **follow-through** is appended as a damped spring
6. **timeline** is resolved from `at`

Ranges are clamped in the compiler.

## Worked examples: how the editable script works

In the app, the **Script** box (bottom right) shows the DSL for the animation that is loaded. You can edit it and press **Apply**: the script is checked (`validate`), compiled and played from the start. If something is wrong, a red message names the step, for example `steps[1] (b): unknown motion "jump"`.

These three examples go from a ready-made preset to a script you write yourself, and show what each field does. All three run on the **chess pawn**, and the GIFs were exported with the app's own **Export GIF** button. To try one: choose **Chess pawn**, click in the Script box, select all, paste the script and press **Apply**.

### 1. A preset: Hop

![The pawn crouches, hops to the right and settles, squashing on landing](gifs/hop.gif)

```json
{
  "name": "hop",
  "title": "Hop",
  "description": "Crouch, spring along an arc, squash on landing, settle.",
  "principles": [
    "anticipation",
    "squash_stretch",
    "arcs",
    "follow_through",
    "secondary_action"
  ],
  "applies_to": {
    "kinds": [
      "rigid"
    ],
    "not_twins": [
      "peaches"
    ]
  },
  "steps": [
    {
      "id": "s1",
      "motion": "translate_arc",
      "label": "Hop along an arc",
      "dx": 1.1,
      "dy": 0,
      "arc": 0.9,
      "tilt": 10,
      "duration": 0.55,
      "ease": "easeInOutSine",
      "anticipation": {
        "amount": 0.18,
        "duration": 0.28
      },
      "follow_through": {
        "overshoot": 0.12,
        "damping": 5,
        "duration": 0.45
      },
      "secondary": [
        "shadow"
      ]
    },
    {
      "id": "s2",
      "motion": "squash_stretch",
      "label": "Stretch in the air",
      "amount": 0.18,
      "axis": "y",
      "anchor": "center",
      "peak": 0.4,
      "duration": 0.55,
      "at": {
        "with": "s1"
      }
    },
    {
      "id": "s3",
      "motion": "squash_stretch",
      "label": "Squash on landing",
      "amount": -0.24,
      "axis": "y",
      "anchor": "base",
      "peak": 0.35,
      "duration": 0.24,
      "at": {
        "after": "s1",
        "offset": -0.04
      }
    }
  ],
  "target": "pawn",
  "settings": {
    "exaggeration": 1,
    "weight": "medium",
    "anticipation": true,
    "follow_through": true,
    "squash_stretch": true,
    "secondary": true
  }
}
```

Read it from top to bottom:

| Part | What it does |
|---|---|
| `name`, `title`, `description`, `principles`, `applies_to` | **Preset metadata.** The app uses it for the preset card (title, description, principle chips) and to decide which images offer this preset (`rigid` objects only, never the peaches). The engine ignores it, so a script you write yourself does not need it. `name` is also used in the GIF file name. |
| `steps` | **The animation itself.** |
| `target`, `settings` (at the bottom) | **Added by the app** when it loads the preset: `target` comes from the *Choose object* dropdown, and `settings` are the switches and sliders (every preset starts with the defaults). Editing them here works too. |

The three steps:

| Step | What it does | Time (s) |
|---|---|---|
| `s1` Hop along an arc | A `translate_arc`: moves 1.1 body-heights to the right (`dx`), up and over an arc 0.9 body-heights high, leaning 10° (`tilt`), over 0.55 s with `easeInOutSine`. It carries three modifiers: `anticipation` (a 0.28 s step back and crouch first), `follow_through` (a 0.45 s damped overshoot after landing) and `secondary: ["shadow"]`. | 0.00 to 1.28: wind-up 0.00 to 0.28, jump 0.28 to 0.83, settle 0.83 to 1.28 |
| `s2` Stretch in the air | A `squash_stretch` with `amount: 0.18` (positive = stretch), anchored at the `center`, strongest 40% of the way through (`peak`). `"at": {"with": "s1"}` starts it together with the jump. | 0.28 to 0.83 |
| `s3` Squash on landing | `amount: -0.24` (negative = squash), anchored at the `base` so the pawn presses down into the board. `"at": {"after": "s1", "offset": -0.04}` starts it 0.04 s *before* the jump ends. | 0.79 to 1.03 |

One step carries the **movement** and its **modifiers**, and extra steps (`s2`, `s3`) are layered on top of it with `at`. This script shows anticipation, arcs, slow in / slow out, squash & stretch, follow-through and secondary action.

### 2. A script you write: Double hop

![The pawn hops to the right, then hops back over a higher arc and settles](gifs/double_hop.gif)

```json
{
  "name": "double_hop",
  "target": "pawn",

  "settings": {
    "weight": "light",
    "exaggeration": 1.2
  },

  "steps": [
    {
      "id": "a",
      "label": "Small hop right",
      "motion": "translate_arc",
      "dx": 0.8,
      "arc": 0.7,
      "duration": 0.45,
      "secondary": ["shadow"]
    },
    {
      "id": "b",
      "label": "Big hop back",
      "motion": "translate_arc",
      "dx": -0.8,
      "arc": 1.4,
      "duration": 0.55,
      "follow_through": {
        "overshoot": 0.1,
        "duration": 0.4
      },
      "secondary": ["shadow"]
    }
  ]
}
```

What is different from a preset:

- **It is much smaller.** There is no preset metadata, just `name`, `target`, `settings` and `steps`.
- **`settings` only lists two things.** Everything you leave out takes its default (`medium` weight, exaggeration 1, all four principle switches on). Here `"weight": "light"` makes every duration 0.8 times as long (the first hop's 0.45 s becomes 0.36 s) and the follow-through bouncier, and `"exaggeration": 1.2` makes the arcs 20% taller.
- **There is no `at`**, so each step starts when the previous one's jump ends: `a` runs 0.00 to 0.36 s, and `b` starts at 0.36 s.
- **Two hops, one idea.** Both are `translate_arc` steps with opposite `dx` (+0.8 then -0.8). The second has a taller arc (1.4 against 0.7) and a `follow_through` that settles it (the whole script ends at 1.12 s).
- **No `ease` is given**, so both use the default, `easeInOutQuad`.

This script shows arcs, slow in / slow out, follow-through and secondary action (the shadow). It has no wind-up and no step that changes the pawn's shape, so the pawn moves along the right path but never squashes or stretches.

| Step | Time (s) |
|---|---|
| `a` Small hop right | 0.00 to 0.36 |
| `b` Big hop back | 0.36 to 1.12 (jump 0.36 to 0.80, settle 0.80 to 1.12) |

### 3. The same hops with more principles

![The pawn crouches, hops right, then hops back, stretching on takeoff, squashing at the top, stretching on the way down and squashing on landing](gifs/double_hop_squash_stretch.gif)

```json
{
  "name": "double_hop_squash_stretch",
  "target": "pawn",
  "settings": {
    "exaggeration": 1.2,
    "weight": "light",
    "anticipation": true,
    "follow_through": true,
    "squash_stretch": true,
    "secondary": true
  },
  "steps": [
    {
      "id": "a",
      "motion": "translate_arc",
      "label": "Small hop right",
      "dx": 0.8,
      "arc": 0.7,
      "duration": 0.45,
      "anticipation": {
        "amount": 0.25,
        "duration": 0.3
      },
      "secondary": [
        "shadow"
      ]
    },
    {
      "id": "b",
      "motion": "translate_arc",
      "label": "Big hop back",
      "dx": -0.8,
      "arc": 1.4,
      "duration": 0.55,
      "follow_through": {
        "overshoot": 0.1,
        "duration": 0.4
      },
      "secondary": [
        "shadow"
      ]
    },
    {
      "id": "c",
      "motion": "squash_stretch",
      "label": "Big stretch on takeoff",
      "amount": 0.4,
      "axis": "y",
      "anchor": "base",
      "peak": 0.5,
      "duration": 0.25,
      "at": {
        "with": "b"
      }
    },
    {
      "id": "d",
      "motion": "squash_stretch",
      "label": "Squash at the top",
      "amount": -0.25,
      "axis": "y",
      "anchor": "center",
      "peak": 0.5,
      "duration": 0.2,
      "at": {
        "with": "b",
        "offset": 0.14
      }
    },
    {
      "id": "e",
      "motion": "squash_stretch",
      "label": "Stretch coming down",
      "amount": 0.3,
      "axis": "y",
      "anchor": "center",
      "peak": 0.5,
      "duration": 0.2,
      "at": {
        "with": "b",
        "offset": 0.28
      }
    },
    {
      "id": "f",
      "motion": "squash_stretch",
      "label": "Squash on landing",
      "amount": -0.3,
      "axis": "y",
      "anchor": "base",
      "peak": 0.35,
      "duration": 0.25,
      "at": {
        "after": "b",
        "offset": -0.05
      }
    }
  ]
}
```

This is Example 2 with two additions:

| Added | Where | What it does |
|---|---|---|
| `anticipation` (`amount 0.25`, `duration 0.3`) | step `a` | A wind-up before the small hop: a step back and a crouch. With weight `light` it lasts 0.19 s, so the first jump now runs 0.19 to 0.55 s. |
| Four `squash_stretch` steps, `c` to `f` | after `b` in the list | They **do not move the pawn**. They only change its shape while `b` plays. |
| The four switches written out | `settings` | These are the defaults (all `true`) and match the checkboxes in the UI. Writing them out is optional. |

Steps `c` to `f` are timed against `b` (the big hop, whose jump runs 0.55 to 0.99 s):

| Step | What it does | `at` | Time (s) |
|---|---|---|---|
| `c` Big stretch on takeoff | `amount 0.4` (stretch), `anchor: base` so the feet stay on the board | `with b` | 0.55 to 0.75 |
| `d` Squash at the top | `amount -0.25`, `anchor: center` | `with b`, `offset 0.14` | 0.69 to 0.85 |
| `e` Stretch coming down | `amount 0.3`, `anchor: center` | `with b`, `offset 0.28` | 0.83 to 0.99 |
| `f` Squash on landing | `amount -0.3`, `anchor: base` | `after b`, `offset -0.05` | 0.94 to 1.14 |

How the timing works:

- **`with` and `after`.** `with b` starts a step when `b`'s jump starts. `after b` starts it when `b`'s jump ends. The `offset` (in seconds, negative = earlier) nudges it from there. Step `d` is placed so it is strongest at the top of the hop, and step `f` starts just before the landing so the squash meets the board.
- **Effects add up.** The engine adds up every step that is active at a given moment, so the stretch, squash, stretch, squash pattern is layered on top of the hop's path. That is why `c` to `f` can overlap `b`.
- **Offsets are in seconds and are not scaled by `weight`.** These offsets were tuned for `"weight": "light"`. If you change the weight, the hop gets shorter or longer but the offsets stay the same, so you will need to retime them.

The same comparison with the switches: load Example 3, untick **Squash & stretch** (steps `c` to `f` fade out in the step list, and the crouch in the wind-up goes), and untick **Anticipation** (the wind-up goes). With both off you are back to Example 2. The script text is the same, only the switches changed.

### Things to try

- Change `dx` or `arc` in Example 2 and press **Apply** to see the path change.
- Add a `follow_through` to step `a`, or take the one on `b` out.
- Change `f`'s `anchor` from `base` to `center`. The pawn now squashes toward its middle instead of into the board, and floats a little.
- Add `"ease": "linear"` to a hop and watch the sideways movement lose its slow-in and slow-out (it moves at a constant speed).
- Set `"weight": "heavy"` in Example 3 and notice that the squash timing no longer lines up with the hop (see the note on offsets).

## Principle coverage (2D cutout)
Implemented: squash & stretch, anticipation, staging (fade; spotlight/dim reserved), straight-ahead (wobble), pose-to-pose (the keyframed steps), follow-through, slow in/out, arcs, secondary action (shadow), timing (weight), exaggeration. Partial / out of scope: overlapping action (needs mesh warp or parts), solid drawing (no depth), appeal (a design criterion).

## Open questions
- Should targets of steps be *behaviours* ("nudge B") rather than per-object steps, so multi-object scenes need less repetition?
- `at` references are a minimal graph; is a real timeline/dependency model worth it?
- Where should the pivot live: in the twin (as now) or in the script?
