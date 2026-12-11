// Meghna/Projects/FinalProject/web/js/dsl.js
// this file is the vocabulary of the animation DSL (domain specific language) and a validator for it
// a "script" is a small piece of JSON that describes an animation:
//    { name, title, target, settings, steps: [ { id, motion, duration, ... }, ... ] }
// this file is only data and checks. it never touches the page (no DOM) and never touches fabric.js
// see docs/DSL.md for the full spec

// ───────────────────────────── constants ─────────────────────────────
// the 12 principles of animation the tool can show (the tool does not use "staging" and "pose_to_pose" yet, they are listed for the UI chips)
export const PRINCIPLES = {
  squash_stretch: 'Squash & stretch',
  anticipation: 'Anticipation',
  staging: 'Staging',
  straight_ahead: 'Straight-ahead action',
  pose_to_pose: 'Pose-to-pose',
  follow_through: 'Follow-through',
  slow_in_out: 'Slow in / slow out',
  arcs: 'Arcs',
  secondary_action: 'Secondary action',
  timing: 'Timing',
  exaggeration: 'Exaggeration'
};

// every motion a step can use, with a label for the UI and the principles that motion shows by itself
export const MOTIONS = {
  hold: { label: 'Hold', principles: ['timing'] },
  translate_arc: { label: 'Move along an arc', principles: ['arcs', 'slow_in_out'] },
  rotate: { label: 'Rotate about pivot', principles: ['arcs', 'slow_in_out'] },
  roll: { label: 'Roll', principles: ['arcs', 'slow_in_out'] },
  squash_stretch: { label: 'Squash / stretch', principles: ['squash_stretch'] },
  elastic: { label: 'Elastic bounce', principles: ['squash_stretch', 'follow_through'] },
  wobble: { label: 'Wobble (procedural)', principles: ['straight_ahead', 'secondary_action'] },
  swing: { label: 'Swing (damped pendulum)', principles: ['arcs', 'follow_through'] },
  fade: { label: 'Fade', principles: ['staging'] }
};

// the easing curves a step can ask for (the math for each one is in compile.js)
export const EASES = [
  'linear',
  'easeInQuad', 'easeOutQuad', 'easeInOutQuad',
  'easeInCubic', 'easeOutCubic', 'easeInOutCubic',
  'easeInSine', 'easeOutSine', 'easeInOutSine',
  'easeOutBack'
];

// where a squash/stretch is anchored (the part of the object that stays put)
export const ANCHORS = ['pivot', 'base', 'center', 'top'];

export const WEIGHTS = ['light', 'medium', 'heavy'];

// extra things that can happen next to the main motion (only the shadow is built so far)
export const SECONDARY = ['shadow'];

// what a script gets when it does not say otherwise (default values)
export const DEFAULT_SETTINGS = {
  exaggeration: 1, // 0 - 2, multiplies how big the motion is
  weight: 'medium', // light / medium / heavy changes the timing, squash and overshoot
  anticipation: true, // the 4 true/false switches are for the A/B comparison in the UI
  follow_through: true,
  squash_stretch: true,
  secondary: true
};

const MAX_DURATION = 20; // seconds, so a typo like 500 does not freeze the page

// ───────────────────────────── helpers ─────────────────────────────
function isNumber(value) {
  // isFinite() returns false for NaN, Infinity or -Infinity
  // value cannot be deciaml val either 
  return typeof value === 'number' && isFinite(value); 
}

// returns a copy of the script where every missing setting is filled in with its default
export function withDefaults(script) {
  return {
    // ...script copies every field into a new object so orig isn't changed
    ...script,
    // settings is rebuilt by copying defaults first then script's own settings on top
    // user's values override the defaults
    settings: { ...DEFAULT_SETTINGS, ...(script.settings || {}) }
  };
}

// ───────────────────────────── validation ─────────────────────────────
// checks a script (and the twin it will run on) and returns { errors, warnings }
// it collects every error and warning into lists instead of throwing, so the UI can show them all at once
export function validate(script, twin) {
  const errors = [];
  const warnings = [];

  // script must be an object, not null or string or number
  if (!script || typeof script !== 'object') {
    errors.push('script must be an object');
    return { errors, warnings };
  }

  // length check require at least one step
  if (!Array.isArray(script.steps) || script.steps.length === 0) {
    errors.push('steps must be a non-empty array');
  }

  // call validateSettings() to check the settings object, even if it is missing
  validateSettings(script.settings || {}, errors);

  // the ids of the objects in this twin (null when we have no twin to check against)
  const objectIds = twin ? twin.objects.map(object => object.id) : null;

  if (script.target && objectIds && !objectIds.includes(script.target)) {
    errors.push('target "' + script.target + '" is not an object in this twin');
  }

  // ids of the steps checked so far, used to catch duplicates and to check "at" references
  const earlierStepIds = new Set();
  const steps = script.steps || [];

  steps.forEach((step, index) => {
    const wasChecked = validateStep(step, index, objectIds, earlierStepIds, errors, warnings);
    if (wasChecked && step.id) {
      earlierStepIds.add(step.id);
    }
  });

  return { errors, warnings };
}

// checks the settings object and adds any problems to errors
function validateSettings(settings, errors) {

  // exaggeration is a number 0..2 where 1 is normal and 2 is double 
  if (settings.exaggeration !== undefined) {
    const isValid = isNumber(settings.exaggeration) && settings.exaggeration >= 0 && settings.exaggeration <= 2;
    if (!isValid) {
      errors.push('settings.exaggeration must be a number 0..2');
    }
  }

  // weight is a string that must be one of the WEIGHTS list (light|medium|heavy)
  if (settings.weight !== undefined && !WEIGHTS.includes(settings.weight)) {
    errors.push('settings.weight must be one of ' + WEIGHTS.join('|'));
  }
}

// checks one step and adds any problems to errors / warnings
// returns false if the step was so broken that we stopped checking it early
function validateStep(step, index, objectIds, earlierStepIds, errors, warnings) {
  // where = a label for the error messages, ex: steps[1] (b)
  let where = 'steps[' + index + ']';
  if (step && step.id) {
    where = where + ' (' + step.id + ')';
  }

  // step must be an object
  if (!step || typeof step !== 'object') {
    errors.push(where + ': must be an object');
    return false;
  }

  // id must be a string and unique among the steps
  if (!step.id || typeof step.id !== 'string') {
    errors.push(where + ': missing string id');
  } else if (earlierStepIds.has(step.id)) {
    errors.push(where + ': duplicate id');
  }

  // motion must be a string and one of the MOTIONS list
  if (!MOTIONS[step.motion]) {
    errors.push(where + ': unknown motion "' + step.motion + '" (have: ' + Object.keys(MOTIONS).join(', ') + ')');
    return false;
  }

  // ease must be a string and one of the EASES list (optional, default is linear)
  if (step.ease !== undefined && !EASES.includes(step.ease)) {
    errors.push(where + ': unknown ease "' + step.ease + '"');
  }

  // per-step target must exist in the twin
  if (step.target && objectIds && !objectIds.includes(step.target)) {
    errors.push(where + ': target "' + step.target + '" not in this twin');
  }

  // duration must be a number 0 to MAX_DURATION (optional, default is 1)
  if (step.duration !== undefined) {
    const isValid = isNumber(step.duration) && step.duration >= 0 && step.duration <= MAX_DURATION;
    if (!isValid) {
      errors.push(where + ': duration must be 0..' + MAX_DURATION + ' seconds');
    }
  }

  // hands off parameters to three checks
  validateMotionFields(step, where, errors);
  validateModifiers(step, where, errors, warnings);
  validateTimelinePlacement(step, where, earlierStepIds, errors);

  return true;
}

// each motion needs its own numbers (a rotate needs "deg", a roll needs "dx", ...)
function validateMotionFields(step, where, errors) {
  // an elastic step is a squash_stretch that bounces: it also needs an amount (the size of the first stretch)
  // a squash_stretch step needs an amount (negative = squash, positive = stretch) and an optional anchor
  if (step.motion === 'squash_stretch' || step.motion === 'elastic') {
    if (!isNumber(step.amount)) {
      errors.push(where + ': ' + step.motion + ' needs numeric amount (negative = squash)');
    }
    // anchor is optional, but if it is present it must be one of the ANCHORS list
    if (step.anchor !== undefined && !ANCHORS.includes(step.anchor)) {
      errors.push(where + ': anchor must be one of ' + ANCHORS.join('|'));
    }
  }

  if (step.motion === 'translate_arc') {
    // distances are in body-heights, and dy can also be the word "floor" (fall until the object reaches the floor)
    // dx: how far object moves sideways (positive = right, negative = left)
    // dy: how far object moves up or down (positive = down,bc screen y grows downward. It can also be the word "floor")
    for (const key of ['dx', 'dy']) {
      const value = step[key];
      if (value !== undefined && !isNumber(value) && value !== 'floor') {
        errors.push(where + ': ' + key + ' must be a number (body-heights) or "floor"');
      }
    }
  }

  // rotate needs deg (positive = clockwise, negative = counterclockwise)
  if (step.motion === 'rotate' && !isNumber(step.deg)) {
    errors.push(where + ': rotate needs numeric deg');
  }

  // roll needs dx (how far the object rolls sideways, roll is always horizontal)
  if (step.motion === 'roll' && !isNumber(step.dx)) {
    errors.push(where + ': roll needs numeric dx');
  }

  // swing needs deg (max angle of swing, positive = clockwise, negative = counterclockwise)
  if (step.motion === 'swing' && !isNumber(step.deg)) {
    errors.push(where + ': swing needs numeric deg');
  }

  // wobble, fade and hold have no required fields, because everything has defaults in compile.js
}

// anticipation, follow_through and secondary are optional add-ons on top of a motion
function validateModifiers(step, where, errors, warnings) {
  // anicipation needs numeric amount and duration
  if (step.anticipation) {
    const isValid = isNumber(step.anticipation.amount) && isNumber(step.anticipation.duration);
    if (!isValid) {
      errors.push(where + ': anticipation needs {amount, duration}');
    }
  }

  // follow_through needs numeric overshoot and duration, damping is optional
  if (step.follow_through) {
    const isValid = isNumber(step.follow_through.overshoot) && isNumber(step.follow_through.duration);
    if (!isValid) {
      errors.push(where + ': follow_through needs {overshoot, damping?, duration}');
    }
  }

  // secondary is a list of strings, each of which must be in the SECONDARY list
  if (step.secondary) {
    for (const name of step.secondary) {
      if (!SECONDARY.includes(name)) {
        warnings.push(where + ': secondary "' + name + '" not implemented yet');
      }
    }
  }
}

// "at" says when a step starts: right after an earlier step ("after") or at the same time as one ("with")
function validateTimelinePlacement(step, where, earlierStepIds, errors) {
  // with no at, there's nothing to check, so it returns
  if (!step.at) {
    return;
  }

  // hasAfter and hasWith say which keys are present
  // referencedId is whichever one is given
  const hasAfter = step.at.after !== undefined;
  const hasWith = step.at.with !== undefined;
  const referencedId = hasAfter ? step.at.after : step.at.with;

  // two error cases in one: neither key (referencedId === undefined) or both (hasAfter && hasWith)
  // message says "exactly one".
  if (referencedId === undefined || (hasAfter && hasWith)) {
    errors.push(where + ': at needs exactly one of {after|with}');
  } else if (!earlierStepIds.has(referencedId)) { // referenced step must already be in earlierStepIds
    // stops forward references and cycles since a step can only depend on one before it
    errors.push(where + ': at references "' + referencedId + '", which must be an earlier step');
  }
}
