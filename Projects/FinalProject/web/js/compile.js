// Meghna/Projects/FinalProject/web/js/compile.js
// this file is the animation engine. it has two jobs:
//    1. compile(script, twin) turns the high-level script into a flat list of simple "tracks"
//    2. sample(compiled, t) says where every object is at time t (seconds)
// everything here is pure math (no DOM, no fabric.js), so the same code drives play, scrub and export
//
// the order the script's settings are applied in is fixed (also written in docs/DSL.md):
//    1. weight         scales durations, squash depth, overshoot and anticipation length
//    2. exaggeration   scales how big the motion is (but never how far an object travels)
//    3. toggles        drops anticipation / follow_through / squash_stretch / secondary when switched off
//    4. anticipation   adds a small counter-motion (and a crouch) before the main motion
//    5. follow_through adds a damped spring after the main motion ends
//    6. timeline       works out the start time of every step from its "at" (after / with)

// borrows vocabulary from dsl.js:
// MOTIONS for labels and chips
// DEFAULT_SETTINGS for missing settings
// PRINCIPLES, which is passed on to stage.js

// script --compile--> for each step:
//                       weight -> main tracks (exaggeration, toggles)
//                       -> anticipation (edits the main track)
//                       -> follow-through (aimed by netMotion)
//                       -> findBlockStart (after/with + offset)
//                    --> { tracks with t0, duration, info, shadows }

// every frame: sample(t) --> for each started track: evaluateTrack(u) -> add to pose
//                            applySquash keeps the anchor fixed
//                         --> { objectId: pose } --> stage.render

import { MOTIONS, PRINCIPLES, DEFAULT_SETTINGS } from './dsl.js';

// ───────────────────────────── constants ─────────────────────────────
const TAU = Math.PI * 2; // one full turn in radians (2pi)

// multipliers for each weight
// how each weight changes the animation (1 = no change)
const WEIGHT_TABLE = {
  light: { time: 0.8, squash: 0.8, overshoot: 1.4, anticipation: 0.8 }, // time is faster, squash is shallower, overshoot is bouncier, anticipation is shorter
  medium: { time: 1, squash: 1, overshoot: 1, anticipation: 1 },
  heavy: { time: 1.35, squash: 1.25, overshoot: 0.5, anticipation: 1.2 } // time is slower, squash is deeper, overshoot is smaller (dead landing), anticipation is longer
};

// where a squash/stretch is anchored, as [x, y] fractions of the object (0,0 = top left, 1,1 = bottom right)
// "pivot" is not in the list because it comes from the object itself
const ANCHOR_POINTS = {
  base: [0.5, 1],
  center: [0.5, 0.5],
  top: [0.5, 0]
};

// only these motions get an anticipation (wind-up)
// fade or wobble has no direction to wind up against
const MOTIONS_THAT_ANTICIPATE = ['translate_arc', 'roll', 'rotate'];

// anticipation constants
const ANTICIPATION_SPIN_DEGREES = 40; // how much a rolling object winds up backwards per unit of anticipation
const ANTICIPATION_ROTATE_DEGREES = 60; // same for a rotating object
const ANTICIPATION_CROUCH = 1.2; // how much the object squashes down while winding up, per unit of anticipation

// how far above the floor (in body-heights) a falling object stops, so it does not sink into the floor
const FLOOR_GAP = 0.03;

// ───────────────────────────── easing curves ─────────────────────────────
// each takes u (0 = start, 1 = end) and returns how far along the motion is (also 0 to 1, easeOutBack goes a bit past 1)
// the names and formulas are Robert Penner's easing equations (2001), the same ones used by CSS tools, jQuery, GSAP
// and easings.net. they are written here in the "u from 0 to 1" form (Penner's original also took start, change and duration)
export const EASE = {
  linear: u => u, // constant speed

  // same shape at three strengths:
  // sine: softest, most natural, gentle
  // quad (u^2): medium
  // cubic (u^3): strongest, slow parts are slower and middle is faster
  
  easeInQuad: u => u * u, // starts slow, ends fast (gentle)
  easeOutQuad: u => u * (2 - u), // starts fast, ends slow (used by anticipaition)
  easeInOutQuad: u => (u < 0.5 ? 2 * u * u : -1 + (4 - 2 * u) * u), // starts slow, speeds up, then slows down again (default ease for main motion)

  easeInCubic: u => u * u * u, // starts slow, ends fast (stronger)
  easeOutCubic: u => 1 - Math.pow(1 - u, 3), // starts fast, ends slow (stronger)
  easeInOutCubic: u => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2), // slow, fast, slow (stronger)

  easeInSine: u => 1 - Math.cos((u * Math.PI) / 2), // starts slow, ends fast (softest)
  easeOutSine: u => Math.sin((u * Math.PI) / 2), // starts fast, ends slow (softest)
  easeInOutSine: u => -(Math.cos(Math.PI * u) - 1) / 2, // slow, fast, slow (softest), (used by hop)

  // overshoots the end a little and comes back (Penner's "back" ease)
  // the formula is 1 + c3 * (u - 1)^3 + s * (u - 1)^2 with Penner's constants:
  //    s = 1.70158      how much overshoot. Penner picked this value so the overshoot is exactly 10% (peaks at 1.10, around u = 0.58)
  //    c3 = s + 1 = 2.70158   this makes the curve start at 0 when u = 0
  // a bigger s overshoots more, s = 0 gives a plain ease out with no overshoot
  easeOutBack: u => 1 + 2.70158 * Math.pow(u - 1, 3) + 1.70158 * Math.pow(u - 1, 2)
};

// keeps value inside range
function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

// the steps that the "squash & stretch" switch controls
function isSquashStep(step) {
  return step.motion === 'squash_stretch' || step.motion === 'elastic';
}

// ───────────────────────────── compile ─────────────────────────────
// turns a script into tracks. a track is one simple motion with a start time:
//    { kind: 'move' | 'rotate' | 'squash' | 'elastic' | 'wobble' | 'swing' | 'settle' | 'fade' | 'hold', target, t0, dur, ... }
// returns { tracks, duration, info, shadows, twin, settings }
//    info = one row per step for the step list in the UI, shadows = ids of objects that get a shadow
export function compile(script, twin) {
  const settings = { ...DEFAULT_SETTINGS, ...(script.settings || {}) };
  // bundles everything the helper functions need
  const rules = {
    settings: settings,
    weight: WEIGHT_TABLE[settings.weight] || WEIGHT_TABLE.medium,
    exaggeration: clamp(settings.exaggeration, 0, 2)
  };

  // lookup table for objects so we can find them by id
  const objectsById = {};
  for (const object of twin.objects) {
    objectsById[object.id] = object;
  }
  // default target is first object in twin, or the one specified in script
  const defaultTarget = script.target || twin.objects[0].id;

  const tracks = []; // output
  const info = []; // one row per step for the UI's step list
  const shadowTargets = new Set(); // a Set of objects that get a shadow
  const placedSteps = {}; // step id -> { mainStart, mainEnd }, so later steps can start "after" or "with" it
  let previousStepId = null; // for steps with no at

  for (const step of script.steps) {
    const targetId = step.target || defaultTarget;
    const object = objectsById[targetId];
    if (!object) {
      continue;
    }

    // build the three pieces of this step: the main motion, the anticipation before it, the follow-through after it
    const duration = clamp((step.duration ?? 0.5) * rules.weight.time, 0, 30);
    const main = buildMainTracks(step, object, twin, duration, rules);
    const netMotion = main.netMotion; // how far the main motion goes, follow-through swings in the same direction
    const mainTracks = main.tracks;

    const anticipation = buildAnticipation(step, mainTracks, object, rules);
    const followThrough = buildFollowThrough(step, netMotion, rules);

    // work out when everything starts
    // block start = where the anticipation starts, main start = where the real motion starts
    const blockStart = findBlockStart(step, placedSteps, previousStepId);
    const mainStart = blockStart + anticipation.duration;
    const mainDuration = mainTracks[0] ? mainTracks[0].dur : 0;
    const mainEnd = mainStart + mainDuration;
    placedSteps[step.id] = { mainStart: mainStart, mainEnd: mainEnd };
    previousStepId = step.id;

    // copies the track and adds target and t0 (start time) to it
    // anticipation tracks start at blockStart
    for (const track of anticipation.tracks) {
      tracks.push({ ...track, target: targetId, t0: blockStart });
    }
    // main tracks start at mainStart
    for (const track of mainTracks) {
      tracks.push({ ...track, target: targetId, t0: mainStart });
    }
    // follow-through tracks start at mainEnd
    for (const track of followThrough) {
      tracks.push({ ...track, target: targetId, t0: mainEnd });
    }

    // secondary action: a shadow under the object (hanging objects have no floor, so no shadow)
    const wantsShadow = step.secondary && step.secondary.includes('shadow');
    if (settings.secondary && wantsShadow && object.kind !== 'hanging') {
      shadowTargets.add(targetId);
    }

    // the row for the step list in the UI
    let stepEnd = mainEnd;
    for (const track of followThrough) {
      stepEnd = Math.max(stepEnd, mainEnd + track.dur);
    }
    info.push({
      id: step.id,
      target: targetId,
      label: step.label || MOTIONS[step.motion].label,
      start: blockStart,
      end: stepEnd,
      principles: findPrinciples(step, anticipation.duration > 0, rules),
      off: isSquashStep(step) && !settings.squash_stretch
    });
  }

  // latest end time of any track with min of 0.1 s
  let totalDuration = 0.1;
  for (const track of tracks) {
    totalDuration = Math.max(totalDuration, track.t0 + track.dur);
  }

  // turns the Set into array
  return {
    tracks: tracks,
    duration: totalDuration,
    info: info,
    shadows: [...shadowTargets],
    twin: twin,
    settings: settings
  };
}

// builds the main track(s) for one step
// returns { tracks, netMotion } where netMotion = { x, y, deg } is the total movement (used to aim follow-through)
function buildMainTracks(step, object, twin, duration, rules) {
  const exaggeration = rules.exaggeration;
  const ease = step.ease || 'easeInOutQuad';
  const bodyHeight = object.h;
  const bodyWidth = object.w;
  const tracks = [];
  let netMotion = { x: 0, y: 0, deg: 0 };

  // the main motion is a move, rotate, squash/stretch, elastic, wobble, swing, settle, fade or hold
  if (step.motion === 'translate_arc' || step.motion === 'roll') {
    const dx = step.dx ?? 0;
    let dy = step.dy ?? 0;

    // "floor" means fall until the bottom of the object reaches the bottom of the image
    if (dy === 'floor') {
      const spaceBelow = twin.size[1] - (object.y + object.h);
      dy = spaceBelow / bodyHeight - FLOOR_GAP;
    }

    // distances in the script are in body-heights, here they become pixels
    const distanceX = dx * bodyHeight;
    const distanceY = dy * bodyHeight;

    let arcHeight = 0;
    let tilt = 0;
    let spin = 0;
    if (step.motion === 'translate_arc') {
      arcHeight = (step.arc ?? 0) * bodyHeight * exaggeration;
      tilt = (step.tilt ?? 0) * exaggeration;
    } else {
      // rolling without slipping (angle): the object turns by (distance / radius) radians
      const radius = bodyWidth / 2;
      spin = ((distanceX / radius) * 180) / Math.PI;
    }

    tracks.push({
      kind: 'move',
      dur: duration,
      x1: distanceX,
      y1: distanceY,
      arc: arcHeight,
      tilt: tilt,
      spin: spin,
      ease: ease,
      sgn: Math.sign(distanceX) || 1 // direction of the motion used by arc and tilt
    });
    netMotion = { x: distanceX, y: distanceY, deg: spin };
  }

  // track with deg x exaggeration
  if (step.motion === 'rotate') {
    const degrees = step.deg * exaggeration;
    tracks.push({ kind: 'rotate', dur: duration, deg: degrees, ease: ease });
    netMotion = { x: 0, y: 0, deg: degrees };
  }

  // only built if the switch is on
  if (step.motion === 'squash_stretch' && rules.settings.squash_stretch) {
    // a squash (negative amount) is deeper for heavy objects and shallower for light ones
    const isSquash = step.amount < 0;
    const weightScale = isSquash ? rules.weight.squash : 1;
    tracks.push({
      kind: 'squash',
      dur: duration,
      a: step.amount * exaggeration * weightScale,
      axis: step.axis || 'y',
      anchor: step.anchor || 'pivot',
      peak: step.peak ?? 0.5
    });
  }

  // only built if the switch is on
  // elastic: the object is pulled (stretched), let go, then bounces between stretch and squash, a bit less each time
  if (step.motion === 'elastic') {
    if (rules.settings.squash_stretch) {
      tracks.push({
        kind: 'elastic',
        dur: duration,
        a: step.amount * exaggeration,
        axis: step.axis || 'y',
        anchor: step.anchor || 'pivot',
        pull: step.pull ?? 0.2, // the part of the duration spent being pulled, before the release
        cycles: step.cycles ?? 3,
        damping: step.damping ?? 3
      });
    } else {
      // squash and stretch is switched off: wait the same time, so the A/B comparison lines up
      tracks.push({ kind: 'hold', dur: duration });
    }
  }

  // wobble: the object rotates back and forth, with a bit of tilt and a bit of vertical motion
  if (step.motion === 'wobble') {
    tracks.push({
      kind: 'wobble',
      dur: duration,
      ampDeg: (step.amp_deg ?? 4) * exaggeration,
      ampPx: (step.amp_px ?? 0.02) * bodyHeight * exaggeration, // converted from body-heights to pixels
      freq: step.freq ?? 8,
      decay: step.decay ?? 0,
      seed: step.seed ?? 1
    });
  }

  // swing: the object rotates back and forth like a pendulum, with a bit of tilt and a bit of vertical motion
  if (step.motion === 'swing') {
    tracks.push({
      kind: 'swing',
      dur: duration,
      deg: step.deg * exaggeration,
      cycles: step.cycles ?? 3,
      damping: step.damping ?? 2
    });
  }

  // fade: the object fades to a new opacity (0 = invisible, 1 = fully visible)
  if (step.motion === 'fade') {
    tracks.push({ kind: 'fade', dur: duration, to: step.to ?? 0, ease: ease });
  }

  // hold: the object does nothing for the duration (used to line up with other objects)
  if (step.motion === 'hold') {
    tracks.push({ kind: 'hold', dur: duration });
  }

  return { tracks: tracks, netMotion: netMotion };
}

// anticipation = the small move the opposite way (plus a crouch) before the real motion
// this changes the main track: the main motion now starts from the wound-up pose, so it has to travel a bit further
// returns { tracks, duration } (duration is 0 when the step has no anticipation)
function buildAnticipation(step, mainTracks, object, rules) {
  // when there is no wind-up
  // returns nothing if  step has no anticipation
  const none = { tracks: [], duration: 0 };

  const canAnticipate = MOTIONS_THAT_ANTICIPATE.includes(step.motion);
  if (!step.anticipation || !rules.settings.anticipation || !canAnticipate) {
    return none;
  }

  const weight = rules.weight;
  const duration = clamp(step.anticipation.duration * weight.time * weight.anticipation, 0.04, 2);
  const amount = step.anticipation.amount * rules.exaggeration * weight.anticipation;
  const mainTrack = mainTracks[0];
  const tracks = [];

  if (mainTrack.kind === 'move') {
    // step back, against the direction the object is about to go
    const length = Math.hypot(mainTrack.x1, mainTrack.y1) || 1; // Math.hypot(): square root of sum of squares of its arguments
    const backX = -(mainTrack.x1 / length) * amount * object.h;
    const backY = -(mainTrack.y1 / length) * amount * object.h;

    // a rolling object also winds up backwards (spin has the opposite sign of the roll)
    const spinDirection = mainTrack.spin ? Math.sign(mainTrack.spin) : 0;
    const windUp = spinDirection * amount * ANTICIPATION_SPIN_DEGREES;

    tracks.push({
      kind: 'move',
      dur: duration,
      x1: backX,
      y1: backY,
      arc: 0,
      tilt: 0,
      spin: -windUp,
      ease: 'easeOutQuad',
      sgn: 1
    });

    // main motion now starts from wound-up pose so it has to travel a bit further
    mainTrack.x1 -= backX;
    mainTrack.y1 -= backY;
    mainTrack.spin += windUp;
  } else if (mainTrack.kind === 'rotate') { // a rotating object winds up backwards
    const windUp = -Math.sign(mainTrack.deg || 1) * amount * ANTICIPATION_ROTATE_DEGREES;
    tracks.push({ kind: 'rotate', dur: duration, deg: windUp, ease: 'easeOutQuad' });
    mainTrack.deg -= windUp;
  }

  // crouch down while winding up
  if (rules.settings.squash_stretch) {
    tracks.push({
      kind: 'squash',
      dur: duration * 1.25,
      a: -amount * ANTICIPATION_CROUCH * weight.squash,
      axis: 'y',
      anchor: 'base',
      peak: 0.8
    });
  }

  return { tracks: tracks, duration: duration };
}

// follow-through = a damped spring that keeps moving after the main motion has stopped
// returns a list of tracks (empty when the step has no follow-through)
function buildFollowThrough(step, netMotion, rules) {
  const settings = step.follow_through;

  // if no follow_through, return empty list
  if (!settings || !rules.settings.follow_through) {
    return [];
  }

  const duration = clamp(settings.duration * rules.weight.time, 0.05, 3);
  const overshoot = settings.overshoot * rules.exaggeration * rules.weight.overshoot;
  const spring = {
    kind: 'settle',
    dur: duration,
    damping: settings.damping ?? 5,
    cycles: settings.cycles ?? 1.5
  };

  // which way to overshoot
  const onlyRotates = netMotion.deg && !netMotion.x && !netMotion.y;
  const mostlyHorizontal = Math.abs(netMotion.x) >= Math.abs(netMotion.y);

  // overshoot roations
  if (onlyRotates) {
    return [{ ...spring, x: 0, y: 0, rot: netMotion.deg * overshoot, a: 0 }];
  }
  // mostly horizontal (a jump or a roll): the object overshoots sideways + roll spin
  if (mostlyHorizontal) {
    return [{ ...spring, x: netMotion.x * overshoot, y: 0, rot: netMotion.deg * overshoot, a: 0 }];
  }
  // mostly vertical (a landing): the object squashes a little at its base and springs back
  if (rules.settings.squash_stretch) {
    return [{ ...spring, x: 0, y: 0, rot: 0, a: -overshoot * 0.6, anchor: 'base' }];
  }
  return [];
}

// this step's block (anticipation + main motion) starts:
//    "after" = when the referenced step's main motion ends, "with" = when it starts
//    no "at" = right after the previous step
function findBlockStart(step, placedSteps, previousStepId) {
  let start = 0;

  if (step.at) {
    const isAfter = step.at.after !== undefined;
    const referenced = placedSteps[isAfter ? step.at.after : step.at.with];
    const referencedTime = isAfter ? referenced.mainEnd : referenced.mainStart;
    start = referencedTime + (step.at.offset ?? 0);
  } else if (previousStepId) {
    start = placedSteps[previousStepId].mainEnd;
  }

  return Math.max(0, start); // stops a negative offset from starting before 0
}

// which principles of animation this step is showing (for the little chips in the UI)
function findPrinciples(step, hasAnticipation, rules) {
  const settings = rules.settings;
  const principles = new Set(MOTIONS[step.motion].principles);

  if (hasAnticipation) {
    principles.add('anticipation');
  }
  if (step.follow_through && settings.follow_through) {
    principles.add('follow_through');
  }
  if (step.secondary && settings.secondary) {
    principles.add('secondary_action');
  }
  if (isSquashStep(step) && !settings.squash_stretch) {
    principles.delete('squash_stretch');
  }
  if (rules.exaggeration > 1.2 || rules.exaggeration < 0.8) {
    principles.add('exaggeration');
  }

  return [...principles];
}

// ───────────────────────────── sampling ─────────────────────────────
// a smooth "random-looking" wiggle between -1 and 1 (3 sine waves with different speeds added together)
// the seed gives each object its own wiggle so each object wiggles differently
function noise(time, seed) {
  const wave1 = Math.sin(TAU * time + seed);
  const wave2 = 0.6 * Math.sin(TAU * 2.31 * time + 1.3 + seed * 1.7);
  const wave3 = 0.4 * Math.sin(TAU * 3.73 * time + 2.1 + seed * 2.3);
  return (wave1 + wave2 + wave3) / 2;
}

// how much one track moves its object at one moment
// u = how far through the track we are (0 to 1, stays at 1 after the track ends so the object holds its final pose)
// timeInTrack = seconds since the track started
// returns only the parts the track changes: x, y, rot (degrees), a (squash amount), axis, anchor, op (opacity)
function evaluateTrack(track, u, timeInTrack) {

  // formula: x = x1 * eased, y = y1 * eased - arcLift, rot = spin * eased - tilt * sgn * sin(TAU * u)
  // effect: path that rises in a parabola and lands, leaning forward then back
  if (track.kind === 'move') {
    const eased = EASE[track.ease](u);
    const arcLift = 4 * track.arc * u * (1 - u); // a parabola that is 0 at both ends and highest in the middle
    return {
      x: track.x1 * eased,
      y: track.y1 * eased - arcLift,
      rot: track.spin * eased - track.tilt * track.sgn * Math.sin(TAU * u)
    };
  }

  // formula: rot = deg * eased
  // effect: smooth rotation from 0 to deg
  if (track.kind === 'rotate') {
    return { rot: track.deg * EASE[track.ease](u) };
  }

  // formula: a = a * eased, axis = axis, anchor = anchor
  // effect: object squashes or stretches and then returns to normal
  if (track.kind === 'squash') {
    // goes up to the full amount at "peak", then back down to 0
    const peak = clamp(track.peak, 0.05, 0.95);
    let strength;
    if (u < peak) {
      strength = EASE.easeInOutSine(u / peak);
    } else {
      strength = EASE.easeInOutSine(1 - (u - peak) / (1 - peak));
    }
    return { a: track.a * strength, axis: track.axis, anchor: track.anchor };
  }

  // formula: a = a * decay * cos(TAU * cycles * v), axis = axis, anchor = anchor
  // effect: object is pulled (stretched), let go, then bounces between stretch and squash, a bit less each time
  // ** i need to finetune the swinging spring so it makes more sense with "animation phsycis", doesn't look quite right yet **
  if (track.kind === 'elastic') {
    // first the pull: ease from 0 up to the full stretch
    if (u < track.pull) {
      const pulled = EASE.easeInOutSine(u / track.pull);
      return { a: track.a * pulled, axis: track.axis, anchor: track.anchor };
    }
    // then the release: a spring that starts at the full stretch, swings through squash and back, and dies out
    // (cosine starts at 1, so there is no jump where the pull ends)
    const v = (u - track.pull) / (1 - track.pull);
    const decay = Math.exp(-track.damping * v);
    return { a: track.a * decay * Math.cos(TAU * track.cycles * v), axis: track.axis, anchor: track.anchor };
  }

  // formula: rot = ampDeg * envelope * noise(time), x = ampPx * envelope * noise(time + 7.1), y = ampPx * 0.5 * envelope * noise(time + 13.7)
  // effect: object wobbles back and forth, with a bit of tilt and a bit of vertical motion, and dies out at the ends
  if (track.kind === 'wobble') {
    // fade the wobble in and out at the ends so it does not jump
    const fadeIn = Math.min(1, u * 6);
    const fadeOut = Math.min(1, (1 - u) * 6);
    const envelope = fadeIn * fadeOut * (1 - track.decay * u);
    const time = (timeInTrack * track.freq) / 3;
    return {
      rot: track.ampDeg * envelope * noise(time, track.seed),
      x: track.ampPx * envelope * noise(time + 7.1, track.seed + 3),
      y: track.ampPx * 0.5 * envelope * noise(time + 13.7, track.seed + 5)
    };
  }

  // formula: rot = deg * decay * sin(TAU * cycles * u)
  // effect: object rotates back and forth like a pendulum, with a bit of tilt and a bit of vertical motion, and dies out at the ends
  if (track.kind === 'swing') {
    // a pendulum: a sine wave that dies out
    const decay = Math.exp(-track.damping * u);
    return { rot: track.deg * decay * Math.sin(TAU * track.cycles * u) };
  }

  // formula: x = x * spring, y = y * spring, rot = rot * spring, a = a * spring
  // effect: a damped spring that keeps moving after the main motion has stopped, with a bit of tilt and a bit of vertical motion
  if (track.kind === 'settle') {
    // the follow-through spring, same idea as the swing
    const spring = Math.exp(-track.damping * u) * Math.sin(TAU * track.cycles * u);
    return {
      x: track.x * spring,
      y: track.y * spring,
      rot: track.rot * spring,
      a: track.a * spring,
      axis: 'y',
      anchor: track.anchor
    };
  }

  // formula: op = 1 + (to - 1) * eased
  // effect: opacity multiplier (0 = invisible, 1 = fully visible)
  if (track.kind === 'fade') {
    return { op: 1 + (track.to - 1) * EASE[track.ease](u) };
  }

  // 'hold' does nothing
  return {};
}

// the pose of every object at time t (seconds)
// returns { objectId: { x, y, rot, sx, sy, opacity, cx, cy } }
// x and y are in pixels of the source image, rot is in degrees, sx and sy are the scale
function sample(compiled, t) {
  const poses = {};
  const objectsById = {};
  for (const object of compiled.twin.objects) {
    objectsById[object.id] = object;
    poses[object.id] = { x: 0, y: 0, rot: 0, sx: 1, sy: 1, opacity: 1, cx: 0, cy: 0 };
  }

  // every track that has started adds its movement to its object's pose
  for (const track of compiled.tracks) {
    if (t < track.t0) {
      continue;
    }

    const timeInTrack = t - track.t0;
    const u = track.dur > 0 ? Math.min(1, timeInTrack / track.dur) : 1;
    const change = evaluateTrack(track, u, timeInTrack);
    const pose = poses[track.target];
    const object = objectsById[track.target];

    pose.x += change.x || 0;
    pose.y += change.y || 0;
    pose.rot += change.rot || 0;

    if (change.op !== undefined) {
      pose.opacity *= change.op;
    }

    if (change.a) {
      applySquash(pose, object, change);
    }
  }

  // the squash shifts the object (cx, cy) in its own rotated space, so turn that shift into image space
  for (const id in poses) {
    const pose = poses[id];
    const radians = (pose.rot * Math.PI) / 180;
    pose.x += pose.cx * Math.cos(radians) - pose.cy * Math.sin(radians);
    pose.y += pose.cx * Math.sin(radians) + pose.cy * Math.cos(radians);
  }

  return poses;
}

// squash/stretch keeps the volume the same: if the object gets taller it gets thinner (and the other way around)
// the anchor point stays where it is, so a squash at the "base" pushes the object into the floor instead of shrinking toward its middle
function applySquash(pose, object, change) {
  const factor = 1 + change.a;
  const scaleX = change.axis === 'x' ? factor : 1 / factor;
  const scaleY = change.axis === 'x' ? 1 / factor : factor;
  pose.sx *= scaleX;
  pose.sy *= scaleY;

  const anchor = ANCHOR_POINTS[change.anchor] || object.pivot;
  const pivot = object.pivot;
  pose.cx += (1 - scaleX) * (anchor[0] - pivot[0]) * object.w;
  pose.cy += (1 - scaleY) * (anchor[1] - pivot[1]) * object.h;
}

// the principles of animation are passed on to stage.js so it can show them in the UI
export { sample, PRINCIPLES };
