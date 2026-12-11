# Principles of Animation -  Motion: a DSL for expressive animation of objects in still images

## Materials

- **Presentation:** [Principled Motion slides on Canva](https://canva.link/5whs1nbja7fwi1b)
- **Video demo:** link coming soon <!-- TODO: paste the video link here once it is recorded -->

## Description

I wanted to create a tool where a user animates objects inside still images, using motion that follows the 12 principles of animation (squash & stretch, anticipation, arcs, follow-through, and so on). The high-level tech stack is esstially:

- **Front end:** a static web page. It draws the scene with **fabric.js** and its controls are plain HTML. The look (colors, Courier New) is borrowed from my Project 2 p5.js sketch.
- **Back end:** Python scripts that run once offline to prepare the images (segmentation and inpainting).

## Why fabric.js

[fabric.js](http://fabricjs.com/) is a JavaScript library for the HTML `<canvas>` that **keeps a list of the objects in the scene**. Each object (an image, a shape) remembers its own `left`, `top`, `angle`, `scaleX`, `scaleY`, `opacity` and origin point. fabric.js was used for:
- objects being moved, rotated, scaled and faded independently.
- rotating and squashing objects around a pivot.
- layering objects in order.
- interaction with pivot points.
- exporting.
- NOT for animation. I did not use frabric.js' animation heler functions. `compile.js` is the animation engine that computes the whole pose as a function of time and fabric only draws it.

## Predefined Digital Twins + Preset Animations

To create this tool, I chose to go with the **predefined digital twins + preset animations** approach.

- **Predefined digital twins.** Each image comes pre-segmented into a *digital twin*: the object cutout plus a clean background layer with the object removed.
- **Preset animations.** The user picks from a library of presets. Each preset is a short script written in my **DSL** (see below). It is turned into motion **at runtime**, not pre-rendered.

I wanted to focus on **how to design a DSL**: a small, readable language for describing animation, where the 12 principles are things you can switch on and off and tune. This emoves the harder computer-vision and LLM problems (segmenting arbitrary images, parsing free-form text) that I was initially planning on doing, so the project can be about the language itself. So that is why there is no LLM for now. The user picks presets, and the DSL is what an LLM could later generate.

## The workflow, end to end

```
PART 1: OFFLINE (Python, run once per image)

 Images/*.jpeg ──┐
                 ├─► tools/segment.py ──► web/twins/<id>/
 tools/           │     1. SAM2 cuts out each object        ├─ <object>.png   cutout (transparent)
 twins_config.json┘     2. LaMa paints over missing part    ├─ background.png clean plate
   (where each object   3. writes the geometry              └─ twin.json      sizes, positions, pivots
    is, pivot, kind)

PART 2: IN THE BROWSER (JavaScript, runs live)

 web/presets/*.json ──► dsl.js ────► compile.js ────► stage.js ────► the canvas
   (scripts in the DSL)  checks the     turns the script   draws the pose    (what you see)
                         script is      into timed tracks  at time t with
                         valid          and computes the   fabric.js
                                        pose at time t
                              ▲                                ▲
                              └────────────── app.js ──────────┘
                              the page: preset list, switches, sliders,
                              play / scrub, step list, JSON editor
```

1. **Prepare (once).** `segment.py` reads a photo and `twins_config.json`, cuts the objects out, fills in the background behind them and writes a **twin** folder.
2. **Pick.** In the page the user picks a twin (an image) and a preset (a DSL script).
3. **Check.** `dsl.js` validates the script.
4. **Compile.** `compile.js` lowers the script into simple timed *tracks*, applying the principles in a fixed order.
5. **Draw.** Every frame, `compile.js` says where each object is at time `t`, and `stage.js` moves the fabric.js images to that pose.
6. **Play.** `app.js` runs the clock and the controls. Toggling a principle recompiles the script and redraws, so the user can compare with and without it.

Because the pose is a function of time (`sample(compiled, t)`), **play, scrub and the GIF export all use the same drawing path.**

## How to use the UI

Pick an image, pick a preset, press play. Then use the switches and the Script box to see how each principle changes the motion.

![The app: presets on the left, the stage and play controls in the middle, principle switches, steps and the script on the right](docs/images/ui.png)

### Top bar

- **Image** (top right): which photo to load: Chess pawn, Dice, Hanging apple, Hanging phone or Peaches on table. Each one is a digital twin. Switching images goes back to 0.00 s.

### Left: presets

- Each card is one animation from the library: its name, a one-line description and **chips** for the principles it shows (Anticipation, Squash & stretch, Arcs, ...).
- **Click a card** to load that animation. It plays from the start. The selected card has a **gold border**.
- Only the presets that make sense for the image are listed. A pawn can hop, but an apple hanging from a branch cannot, so it gets presets like *Stretch bounce* and *Pendulum swing* instead.
- **Choose object** is which object the preset animates. It only matters when an image has more than one object (the peaches have `peach_left` and `peach_right`). Changing it restarts the preset on the new object.

### Middle: the stage and the controls

- **The stage** is the picture. The cutouts move over the clean background.
- **The orange dot** is the object's **pivot**: the point it rotates and squashes around. It shows while the animation is paused and is hidden while it plays (and in exported GIFs). At 0.00 s you can **drag it** to a new spot, and the animation is rebuilt around it. Reloading the page puts it back.

| Control | What it does |
|---|---|
| **▶ / ❚❚** | Play or pause (the **space bar** does the same). Pressing play at the end starts over. |
| **↺** | Replay: jump back to 0.00 s and wait there, paused. |
| **Slider** | Scrub through the animation. Dragging it pauses and jumps to that time. |
| **0.28 / 1.28s** | The current time / the total length of the animation. |
| **loop** | Start again automatically when it reaches the end. |
| **pivots** | Show or hide the orange dots while paused. |
| **Export GIF** | Download the animation as a GIF (see below). |

### Right: principles

These are the **A/B switches**. They don't edit the script, they tell the engine which principles to leave out, so you can see the same motion with and without each one.

- **Anticipation, Follow-through, Squash & stretch, Secondary action** (the shadow): untick one to remove it, tick it to put it back. Changing a switch does not restart the animation, so press **↺** then **▶** to compare from the beginning.
- **Exaggeration** (0 to 2): how big the principles look. 1 is as written, 0 is flat and 2 is double (taller arcs, deeper squash, a bigger wind-up and overshoot). It does not change how far the object travels.
- **Weight** (light, medium, heavy): how heavy the object feels. Light is faster, bouncier and squashes less. Heavy is slower, squashes deeper, has a longer wind-up and barely bounces back. For example, the pawn's hop takes about 0.98 s light, 1.28 s medium and 1.80 s heavy.

### Right: steps

The list of steps in the current animation, in order. Each one shows its name, its start and end time, and the principles it uses (hover to see their names).

- A **green border** means that step is happening at the current time.
- A **faded** step is switched off (for example the squash steps when *Squash & stretch* is unticked).
- **↑ / ↓** move a step earlier or later and **✕** deletes it. This rewrites the script, and any timing link (`at`) that would now point to a later step is dropped.
- The end time includes the follow-through, so *Hop along an arc* runs 0.00 to 1.28 s even though the jump itself is shorter.

### Right: script

The DSL for the current animation, in an editable box. This is what you would write by hand to make a new animation (see [The DSL](#the-dsl)).

- Edit the JSON and press **Apply**. The script is checked first. If it is fine, it plays from the start. If not, the problems are listed in **red** under the box, for example `steps[1] (b): unknown motion "jump"`. **Grey** text is a warning or a message (the script still runs).
- The box updates when you use the switches, the sliders or the step buttons. It is never overwritten while you are typing in it.
- **Export GIF** uses whatever is in this box, even if you did not press Apply (it checks it first and stops with the error if it is broken).

### Export GIF

Plays the animation from 0 to its end and downloads it as `<image>_<script name>.gif` (for example `chess_pawn_hop.gif`). The button counts the frames while it works. The GIF is at most 480 px on the long side, 25 frames per second, loops forever and has no pivot dots. It needs internet the first time (the GIF encoder loads from a CDN).

## The DSL

A **script** is a small piece of JSON describing an animation. Here is the `hop` preset, shortened:

```json
{
  "name": "hop",
  "steps": [
    { "id": "s1", "motion": "translate_arc", "dx": 1.1, "arc": 0.9, "duration": 0.55,
      "anticipation": { "amount": 0.18, "duration": 0.28 },
      "follow_through": { "overshoot": 0.12, "duration": 0.45 },
      "secondary": ["shadow"] },
    { "id": "s2", "motion": "squash_stretch", "amount": 0.18, "at": { "with": "s1" } },
    { "id": "s3", "motion": "squash_stretch", "amount": -0.24, "anchor": "base",
      "at": { "after": "s1", "offset": -0.04 } }
  ]
}
```

It has three kinds of ideas:

- **Motions** (what the step does): `translate_arc`, `rotate`, `roll`, `squash_stretch`, `elastic`, `wobble`, `swing`, `fade`, `hold`.
- **Modifiers** (principles attached to a motion): `anticipation`, `follow_through`, `secondary`.
- **Timeline** (when it happens): by default each step starts after the previous one. `"at": {"with": "s1"}` starts it together with `s1`, and `"at": {"after": "s1", "offset": -0.04}` starts it just before `s1` ends.

Distances are in **body-heights** (`"dx": 1.1` = move 1.1 times the object's height), so one preset works on objects of any size. `"dy": "floor"` means "fall until you reach the floor".

**Global settings** apply to the whole script: `exaggeration` (0 to 2), `weight` (light, medium, heavy) and an on/off switch for each of anticipation, follow-through, squash & stretch and secondary action. The page's A/B switches change these.

### The fixed order of application

When several principles are on at once they could conflict with each other, so the compiler always applies them in the same order:

1. **weight** (scales durations, squash depth, overshoot, anticipation length)
2. **exaggeration** (scales amplitudes, not how far the object travels)
3. **toggles** (removes the principles the user switched off)
4. **anticipation** (added before the main motion)
5. **follow-through** (added after the main motion)
6. **timeline** (works out the start time of every step)

The full spec is in [docs/DSL.md](docs/DSL.md). It also walks through three example scripts, with GIFs: the `hop` preset, a double hop written by hand, and the same double hop with anticipation and squash & stretch added.

### Where each of the 12 principles lives

| Principle | How the DSL shows it |
|---|---|
| Squash & stretch | `squash_stretch` and `elastic` (a pull, release and bounce that dies out) motions; keeps volume (taller means thinner), anchored at pivot / base / center / top |
| Anticipation | `anticipation` modifier: a small move the opposite way, plus a crouch, before the main motion |
| Staging | `fade` motion (spotlight / dimming reserved for later) |
| Straight-ahead action | `wobble` motion: procedural noise, not keyframed |
| Pose-to-pose | the keyframed steps of a script |
| Follow-through | `follow_through` modifier (a damped spring after the motion stops) and the `swing` motion (damped pendulum) |
| Slow in / slow out | the `ease` of each step (`easeInOutSine`, `easeOutQuad`, ...), using Robert Penner's easing equations (see [References](#references)) |
| Arcs | `translate_arc` (`arc` height, `tilt`), `rotate`, `roll`, `swing` all move along curves |
| Secondary action | `secondary: ["shadow"]`: a shadow that shrinks as the object lifts |
| Timing | `duration`, `hold`, and `weight` (heavy objects are slower) |
| Exaggeration | the global `exaggeration` slider |
| Solid drawing, Appeal | out of scope (no depth in a 2D cutout; appeal is subjective) |

Partial: *overlapping action* needs the object split into parts or a mesh warp. Cutouts are rigid, so follow-through is spring-based instead.

## What each file does

### Python side (offline)

**`tools/twins_config.json`: the input.** One entry per source image, hand-written. For each object it holds:

- `rect`: a loose box `[x0, y0, x1, y1]` around the object, in source-image pixels. It tells SAM2 *which* object to cut out.
- `pivot`: `[x, y]` from 0 to 1 inside the object. This is the point it rotates and squashes around, for example `[0.5, 1]` = bottom centre (a pawn tips around its base), `[0.5, 0]` = top centre (a phone swings from its cord).
- `kind`: `rigid` or `hanging`. Presets use this to decide what applies (hanging objects swing and get no floor shadow).
- Optional tuning: `points` (extra click hints for SAM2), `convex` (fill the cutout to its convex hull), `grow` (how far to enlarge the removal mask so halos and drop shadows are also erased from the background).

**`tools/segment.py`: builds the twins.** For each image in the config:

1. **Segment:** SAM2 is prompted with the object's `rect` and returns a mask. The mask is cleaned (keep the largest blob, fill holes, smooth the edge). If the SAM2 checkpoint is missing, it falls back to GrabCut from OpenCV.
2. **Cut out:** the object is saved as a transparent PNG cropped to its bounding box.
3. **Inpaint:** the mask is grown by `grow` pixels and **LaMa** fills that area using the surrounding image. This gives the clean background (`--telea` uses a faster OpenCV fill instead).
4. **Write `twin.json`:** records where each cutout sits in the original image, plus its pivot and kind.

Here is what that looks like for the hanging apple: one photo goes in, and a clean background plus a segmented object come out.

<table>
  <tr>
    <td align="center">
      <img src="Images/hanging_apple.jpeg" alt="The original photo: a red apple hanging from a branch against a blue sky" height="360"><br>
      <b>original image</b><br><code>Images/hanging_apple.jpeg</code><br>736 × 1308 px
    </td>
    <td align="center"><b>→</b></td>
    <td align="center">
      <img src="web/twins/hanging_apple/background.png" alt="The same photo with the apple removed and the sky filled in" height="360"><br>
      <b>background</b><br><code>background.png</code><br>apple removed by LaMa
    </td>
    <td align="center"><b>+</b></td>
    <td align="center">
      <img src="web/twins/hanging_apple/apple.png" alt="The apple cut out with a transparent background" height="110"><br>
      <b>segmented object</b><br><code>apple.png</code><br>219 × 216 px, transparent
    </td>
  </tr>
</table>

`twin.json` then says where the cutout goes back: `"x": 254, "y": 531, "w": 219, "h": 216`, with the pivot `[0.5, 0]` (top centre, where the apple hangs from its stem) and `"kind": "hanging"`. Drawn at that spot over the background, the scene looks exactly like the original photo, and the apple is now free to move on its own.

### JavaScript side (in the browser), in the order data flows

**`web/js/dsl.js`: the vocabulary and the checker.** It lists every motion, easing, anchor, weight and principle the language knows, and the default settings. `validate(script, twin)` checks a script against it and returns a list of errors and warnings (unknown motion, a `rotate` with no `deg`, an `at` that points to a later step, ...). It only describes the language and checks scripts: it does not use the web page or fabric.js, so it would work the same without a browser. If I add a new motion to the language, this is the first file I change.

**`web/js/compile.js`: the engine.** It does two jobs:

1. `compile(script, twin)` turns the high-level script into a flat list of simple **tracks** (`move`, `rotate`, `squash`, `elastic`, `wobble`, `swing`, `settle`, `fade`, `hold`), each with a start time and duration. This is where the fixed order of application happens: weight, exaggeration, toggles, anticipation, follow-through, then timeline. It also builds the per-step info the UI shows.
2. `sample(compiled, t)` answers "where is every object at time `t`?" by adding up all the tracks that have started. Pure math.

The easing curves (`EASE`) are Robert Penner's easing equations, written in a shorter form that takes only `u` (how far through the step, 0 to 1).

**`web/js/stage.js`: the picture.** A `Stage` is a fabric.js canvas. `load()` puts the background plate, then one image per object (plus a shadow ellipse and a draggable pivot dot). `render(compiled, t)` calls `sample` and moves each image to its pose. It draws only; it never decides *what* the motion is.

**`web/js/app.js`: the page.** It loads `twins/index.json` and the presets, fills the dropdowns and the preset list, runs the `requestAnimationFrame` clock (play, scrub, loop), and connects the switches, sliders, step list (reorder or delete steps) and JSON editor to `validate` → `compile` → `stage.render`.

**`web/js/export.js`: the GIF export.** When the user presses **Export GIF**, `makeGif()` plays the animation from 0 to its end in steps of 1/25 second. For each step it calls `stage.render(compiled, t)` (the same function the page uses to play), copies the pixels with `stage.captureFrame()` (pivot dots hidden, scaled down to at most 480 px) and gives them to the `gifenc` library. The result is downloaded as `<twin>_<script name>.gif` and loops forever. It exports whatever is in the **Script** box: if you edited the JSON and did not press Apply, the button checks it first (the same checks as Apply) and exports that script. If the JSON is broken, it shows the error and exports nothing.

Here are GIFs exported from the app for the **hanging apple**, one for each preset it offers. They are named the way the button names them (`<image>_<script name>.gif`) and live in [`docs/gifs/`](docs/gifs/).

<table>
  <tr>
    <td align="center" valign="top">
      <img src="docs/gifs/hanging_apple_nervous_wobble.gif" alt="The apple hanging from the branch, jittering in small random movements" height="300"><br>
      <b>Nervous wobble</b><br>noise-driven jitter that builds and fades<br>1.76 s
    </td>
    <td align="center" valign="top">
      <img src="docs/gifs/hanging_apple_stretch_bounce.gif" alt="The apple pulled down and stretched, then bouncing between stretch and squash while still hanging from its stem, with a small swing at the end" height="300"><br>
      <b>Stretch bounce</b><br>pulled, let go, stretch and squash shrink each time, then a little swing<br>3.20 s
    </td>
    <td align="center" valign="top">
      <img src="docs/gifs/hanging_apple_pendulum_swing.gif" alt="The apple swinging like a pendulum from its stem, each swing smaller than the last" height="300"><br>
      <b>Pendulum swing</b><br>a damped swing about the pivot<br>3.60 s
    </td>
    <td align="center" valign="top">
      <img src="docs/gifs/hanging_apple_fall_bounce.gif" alt="The apple trembles, drops with a stretch, squashes on the floor and bounces" height="300"><br>
      <b>Fall and bounce</b><br>tremble, drop with a stretch, squash on the floor, bounce<br>1.65 s
    </td>
  </tr>
</table>

### Data files

**`web/presets/*.json`: the animation library.** Each file is one DSL script plus a little metadata:

- `name`, `title`, `description` and `principles` (the chips shown in the UI).
- `applies_to` says where it makes sense: `kinds` (needs a `rigid` or `hanging` object), `twins` (only these images) or `not_twins` (never these).
- `steps`: the script itself.

`presets/index.json` lists which files to load. The current presets are `hop`, `heavy_drop`, `nervous_wobble`, `lean_recoil`, `stretch_bounce`, `pendulum_swing`, `fall_bounce`, `roll` and `nudge`. Adding an animation means adding a JSON file here; no code changes.

**`web/twins/<id>/twin.json`: the digital twin's geometry.** Generated by `segment.py`. It is what lets the engine animate the right pixels:

```json
{ "id": "dice", "size": [736, 552], "background": "background.png",
  "objects": [ { "id": "die_front", "src": "die_front.png",
                 "x": 428, "y": 318, "w": 153, "h": 141,
                 "pivot": [0.5, 0.95], "kind": "rigid" } ] }
```

- `size`: the original image size, so the stage can scale it to fit.
- `x, y, w, h`: where the cutout sits in the original image. `h` is the "body-height" that all distances in a script are measured in.
- `pivot` and `kind`: copied from the config. Dragging a pivot dot in the page changes the pivot at runtime.

`web/twins/index.json` lists the twins for the dropdown.

**`web/twins/<id>/background.png`: the clean plate.** The original photo with the object(s) removed and the hole filled in by LaMa. It never moves. It is what shows through when the object moves away.

**`web/twins/<id>/<object>.png`: the cutouts.** One transparent PNG per object (`pawn.png`, `die_front.png`, `peach_left.png`, ...). Fabric draws each as its own image on top of the plate. Because each is a separate image, the engine can move, rotate, scale and fade it independently.

Put together: **background + cutout(s) + `twin.json` = a digital twin.** `twin.json` says where to put the cutouts back so that, at rest, the scene looks exactly like the original photo.

## Known limitations

- LaMa backgrounds still show faint shading (weird shadows under the dice, a slightly smudged tile on the chess board).
- SAM2 cutouts keep a thin dark edge halo on some objects (the peaches, the phone).
- Rigid cutouts: no real overlapping action; follow-through is spring-based.
- GIF export is 480 px on the long side at 25 fps, and it needs internet the first time you press the button (the GIF encoder `gifenc` loads from a CDN). There is no PNG or video export.
- Preset numbers (durations, overshoot, squash depth) are first guesses and not yet tuned by eye.

## References

### Animation

**The 12 principles of animation.** Frank Thomas and Ollie Johnston, *The Illusion of Life: Disney Animation* (1981). This is where the principles the DSL is built around (squash & stretch, anticipation, follow-through, slow in / slow out, arcs, ...) were first written down.

**Easing curves: Robert Penner's easing equations.** The 11 eases a step can use (`linear`, `easeInQuad` ... `easeOutBack`) and their formulas in `web/js/compile.js` come from Robert Penner's easing equations. He shared them on his website in 2001 and published them in *Programming Macromedia Flash MX* (2002), Chapter 7, "Motion, Tweening, and Easing". The same equations are used by CSS animation tools, jQuery, GSAP and [easings.net](https://easings.net/).

The two sources I used for the formulas:

- Robert Penner's original equations (ActionScript): [robertpenner.com/scripts/easing_equations.txt](https://robertpenner.com/scripts/easing_equations.txt)
- A version of the equations by xanathar on GitHub Gist: [gist.github.com/xanathar/735e17ac129a72a277ee](https://gist.github.com/xanathar/735e17ac129a72a277ee)

- Penner's functions take four inputs (current time, start value, change, duration). Mine take one, `u`, the fraction of the step that has passed (0 to 1), and return how far along the motion is. The shapes are the same.
- `easeOutBack` uses Penner's overshoot constant `s = 1.70158` (and `s + 1 = 2.70158`). He picked this value so the motion goes exactly 10% past its end (peaking at 1.10 around `u = 0.58`) before settling back.

### Browser libraries (web/)

**fabric.js 5.3.1.** [fabricjs.com](http://fabricjs.com/). The canvas scene graph `stage.js` draws with (the background, the cutouts, the shadows and the pivot dots). Loaded from the cdnjs CDN in `index.html`. Only its drawing is used, not its animation (see [Why fabric.js](#why-fabricjs)).

**gifenc 1.0.3.** [github.com/mattdesl/gifenc](https://github.com/mattdesl/gifenc). The GIF encoder `export.js` uses for **Export GIF** (`GIFEncoder`, and `quantize` / `applyPalette` to pick each frame's 256 colors). Loaded from the unpkg CDN the first time the button is pressed.

### Making the digital twins (tools/segment.py)

**SAM 2 (Segment Anything Model 2).** [github.com/facebookresearch/sam2](https://github.com/facebookresearch/sam2). Cuts out each object from the box (`rect`) in `twins_config.json`. I use the `sam2.1_hiera_small` checkpoint on the CPU.

**LaMa (Large Mask inpainting).** [github.com/advimman/lama](https://github.com/advimman/lama). Paints the background back in where the objects were, to make `background.png`. I run its `big-lama` model through the [`simple-lama-inpainting`](https://pypi.org/project/simple-lama-inpainting/) Python package.

**GrabCut (fallback cutout).** Used through OpenCV's `cv2.grabCut` when the SAM2 checkpoint is missing or `--grabcut` is passed.

**Telea inpainting (fallback background).** Used through OpenCV's `cv2.inpaint(..., cv2.INPAINT_TELEA)` when LaMa is not available or `--telea` is passed.

**Python libraries.** [OpenCV](https://opencv.org/) (mask cleanup, GrabCut, Telea), [PyTorch](https://pytorch.org/) (runs SAM2 and LaMa), [NumPy](https://numpy.org/) and [Pillow](https://python-pillow.org/) (image arrays and PNG files).
