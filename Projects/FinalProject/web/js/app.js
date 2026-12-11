// Meghna/Projects/FinalProject/web/js/app.js
// this file connects the page (buttons, sliders, lists) to the engine and the stage
// the user picks a twin (a still image split into a background + objects), picks a preset animation (a script),
// and can then change the settings, reorder the steps, edit the JSON, and play or scrub the animation
//
// data: twins/<id>/twin.json + images, presets/<name>.json (listed in twins/index.json and presets/index.json)

import { validate, withDefaults, PRINCIPLES } from './dsl.js';
import { compile } from './compile.js';
import { Stage } from './stage.js';
import { makeGif, downloadBlob } from './export.js';

// ───────────────────────────── global variables ─────────────────────────────
const stage = new Stage(getElement('#stage'));

const state = {
  twin: null, // the twin that is loaded (size, objects, pivots)
  presets: [], // every preset script from presets/
  script: null, // the script that is playing right now
  compiled: null, // the script after compile(), what the stage draws
  t: 0, // the current time in seconds
  playing: false,
  lastFrameTime: 0, // when the last animation frame ran (ms), used to know how much time passed
  exporting: false // true while a GIF is being made (the page does not draw then, so it cannot disturb the export)
};

// ───────────────────────────── small helpers ─────────────────────────────
function getElement(selector) {
  return document.querySelector(selector);
}

function getAllElements(selector) {
  return document.querySelectorAll(selector);
}

// fetches a json file and gives back the parsed data
async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(url + ' ' + response.status);
  }
  return response.json();
}

// shows a message under the controls (red if it is an error)
function showMessage(text, isError) {
  const messageElement = getElement('#msg');
  messageElement.textContent = text || '';
  messageElement.className = isError ? 'err' : '';
}

// the little labels that say which principles of animation a preset or step shows
function principleChips(principleKeys) {
  return principleKeys
    .map(key => '<span class="chip">' + (PRINCIPLES[key] || key) + '</span>')
    .join('');
}

// ───────────────────────────── load ─────────────────────────────
async function init() {
  const twinIndex = await getJSON('twins/index.json');
  const presetNames = await getJSON('presets/index.json');
  state.presets = await Promise.all(presetNames.map(name => getJSON('presets/' + name + '.json')));

  getElement('#twinSel').innerHTML = twinIndex
    .map(twin => '<option value="' + twin.id + '">' + twin.title + '</option>')
    .join('');

  // a link like index.html?twin=dice opens that twin first
  const wantedTwin = new URLSearchParams(location.search).get('twin');
  if (wantedTwin) {
    getElement('#twinSel').value = wantedTwin;
  }

  await loadTwin(getElement('#twinSel').value);
}

async function loadTwin(twinId) {
  // stop the animation loop from drawing while the stage reloads
  state.compiled = null;
  state.playing = false;

  const baseUrl = 'twins/' + twinId;
  const twin = await getJSON(baseUrl + '/twin.json');
  await stage.load(baseUrl, twin);
  state.twin = twin;

  // when the user drags a pivot dot, move the pivot and rebuild the animation around the new pivot
  stage.onPivot = (objectId, pivot) => {
    stage.setPivot(objectId, pivot);
    recompile();
    render();
  };

  getElement('#targetSel').innerHTML = twin.objects
    .map(object => '<option>' + object.id + '</option>')
    .join('');

  renderPresetList();

  const firstPreset = presetsForThisTwin()[0];
  if (firstPreset) {
    pickPreset(firstPreset.name, false);
  }
}

// ───────────────────────────── presets ─────────────────────────────
// the presets that make sense for the loaded twin
// a preset can list "twins" (only these), "not_twins" (never these) and "kinds" (needs an object of one of these kinds, ex: hanging)
function presetsForThisTwin() {
  return state.presets.filter(preset => {
    const rules = preset.applies_to || {};

    if (rules.twins && !rules.twins.includes(state.twin.id)) {
      return false;
    }
    if (rules.not_twins && rules.not_twins.includes(state.twin.id)) {
      return false;
    }
    if (rules.kinds) {
      const hasMatchingObject = state.twin.objects.some(object => rules.kinds.includes(object.kind));
      if (!hasMatchingObject) {
        return false;
      }
    }
    return true;
  });
}

function renderPresetList() {
  const listElement = getElement('#presets');

  listElement.innerHTML = presetsForThisTwin()
    .map(preset =>
      '<button class="preset" data-n="' + preset.name + '">' +
      '<b>' + preset.title + '</b>' +
      '<small>' + preset.description + '</small>' +
      principleChips(preset.principles) +
      '</button>'
    )
    .join('');

  listElement.querySelectorAll('button').forEach(button => {
    button.addEventListener('click', () => pickPreset(button.dataset.n, true));
  });
}

// loads a preset as the current script. if play is true it also starts from the beginning
function pickPreset(presetName, play) {
  const original = state.presets.find(preset => preset.name === presetName);
  const preset = structuredClone(original); // a copy, so editing the script never changes the preset itself

  // a preset whose steps do not name their own targets animates the object picked in the target dropdown
  const stepsNameTheirTargets = preset.steps.some(step => step.target);
  if (!stepsNameTheirTargets) {
    preset.target = findTargetForPreset(preset);
  }

  for (const button of getAllElements('.preset')) {
    button.classList.toggle('on', button.dataset.n === presetName);
  }

  setScript(preset);

  if (play) {
    state.t = 0;
    state.playing = true;
  }
}

// uses the object picked in the dropdown, unless the preset does not work on that kind of object (then the first one that works)
function findTargetForPreset(preset) {
  const allowedKinds = (preset.applies_to || {}).kinds;
  const isAllowed = object => !allowedKinds || allowedKinds.includes(object.kind);

  const pickedId = getElement('#targetSel').value;
  const pickedObject = state.twin.objects.find(object => object.id === pickedId);
  if (pickedObject && isAllowed(pickedObject)) {
    return pickedObject.id;
  }

  return state.twin.objects.find(isAllowed).id;
}

// ───────────────────────────── script <-> engine ─────────────────────────────
// checks a script and, if it is fine, makes it the current script. returns true if it was accepted
function setScript(script) {
  const result = validate(script, state.twin);

  if (result.errors.length > 0) {
    showMessage(result.errors.join('\n'), true);
    return false;
  }

  state.script = withDefaults(script);
  showMessage(result.warnings.join('\n'));
  recompile();
  syncControls();
  return true;
}

// rebuilds the animation from the current script (call this after anything in the script or the pivots changes)
function recompile() {
  state.compiled = compile(state.script, state.twin);
  state.t = Math.min(state.t, state.compiled.duration);
  renderStepList();
}

// makes the controls show what the script says (checkboxes, slider, dropdown, json box)
function syncControls() {
  const settings = state.script.settings;

  for (const checkbox of getAllElements('#controls input[data-k]')) {
    checkbox.checked = !!settings[checkbox.dataset.k];
  }

  getElement('#exag').value = settings.exaggeration;
  getElement('#exagOut').textContent = settings.exaggeration.toFixed(2);
  getElement('#weight').value = settings.weight;

  // do not overwrite the json while the user is typing in it
  const jsonBox = getElement('#json');
  if (document.activeElement !== jsonBox) {
    jsonBox.value = JSON.stringify(state.script, null, 2);
  }
}

// the list of steps with their times, principle chips and the up / down / delete buttons
function renderStepList() {
  const listElement = getElement('#steps');

  listElement.innerHTML = state.compiled.info
    .map(stepInfo => {
      const principleNames = stepInfo.principles.map(key => PRINCIPLES[key]).join(', ');
      const times = stepInfo.start.toFixed(2) + '–' + stepInfo.end.toFixed(2) + 's';
      const offClass = stepInfo.off ? 'off' : '';
      return '<li data-id="' + stepInfo.id + '" class="' + offClass + '" title="' + principleNames + '">' +
        '<div class="top"><b>' + stepInfo.label + '</b><span class="t">' + times + '</span>' +
        '<button data-a="up" title="move earlier">↑</button>' +
        '<button data-a="down" title="move later">↓</button>' +
        '<button data-a="del" title="delete">✕</button></div>' +
        principleChips(stepInfo.principles) +
        '</li>';
    })
    .join('');

  for (const item of listElement.querySelectorAll('li')) {
    for (const button of item.querySelectorAll('button')) {
      button.addEventListener('click', () => editStep(item.dataset.id, button.dataset.a));
    }
  }
}

// moves a step up or down, or deletes it, then rebuilds the script
function editStep(stepId, action) {
  const steps = structuredClone(state.script.steps);
  const index = steps.findIndex(step => step.id === stepId);

  if (action === 'del') {
    steps.splice(index, 1);
  } else {
    const otherIndex = action === 'up' ? index - 1 : index + 1;
    if (otherIndex < 0 || otherIndex >= steps.length) {
      return; // already first / last
    }
    [steps[index], steps[otherIndex]] = [steps[otherIndex], steps[index]];
  }

  // a step can only start "after" or "with" an earlier step, so remove any "at" that now points to a later one
  const earlierStepIds = new Set();
  for (const step of steps) {
    if (step.at) {
      const referencedId = step.at.after ?? step.at.with;
      if (referencedId !== undefined && !earlierStepIds.has(referencedId)) {
        delete step.at;
      }
    }
    earlierStepIds.add(step.id);
  }

  if (steps.length === 0) {
    showMessage('a script needs at least one step', true);
    return;
  }

  setScript({ ...state.script, steps: steps });
}

// ───────────────────────────── drawing + time ─────────────────────────────
// draws the current time on the stage and updates the time label, scrub bar, play button and the highlighted step
function render() {
  // the pivot dots are hidden while the animation plays, and shown whenever it is paused
  const showPivots = getElement('#handles').checked && !state.playing;
  stage.showHandles(showPivots);
  stage.render(state.compiled, state.t);

  const duration = state.compiled.duration;
  getElement('#time').textContent = state.t.toFixed(2) + ' / ' + duration.toFixed(2) + 's';

  // do not move the slider while the user is dragging it
  const scrubBar = getElement('#scrub');
  if (document.activeElement !== scrubBar) {
    scrubBar.value = (state.t / duration) * 1000;
  }

  getElement('#play').textContent = state.playing ? '❚❚' : '▶';

  // highlight the steps that are happening right now
  const stepItems = getAllElements('#steps li');
  stepItems.forEach((item, index) => {
    const stepInfo = state.compiled.info[index];
    const isHappening = state.t >= stepInfo.start && state.t <= stepInfo.end;
    item.classList.toggle('now', isHappening);
  });
}

// runs every animation frame (about 60 times a second)
function tick(now) {
  if (state.playing && state.compiled) {
    state.t += (now - state.lastFrameTime) / 1000;

    const duration = state.compiled.duration;
    if (state.t >= duration) {
      if (getElement('#loop').checked) {
        state.t = 0;
      } else {
        state.t = duration;
        state.playing = false;
      }
    }
  }
  state.lastFrameTime = now;

  // if drawing breaks, stop playing instead of crashing every frame
  try {
    if (state.compiled && !state.exporting) {
      render();
    }
  } catch (error) {
    console.error(error);
    state.playing = false;
  }

  requestAnimationFrame(tick);
}

// ───────────────────────────── controls ─────────────────────────────
function togglePlay() {
  const isAtEnd = state.t >= state.compiled.duration - 0.001;
  if (!state.playing && isAtEnd) {
    state.t = 0; // pressing play at the end starts over
  }
  state.playing = !state.playing;
}

// replay = go back to the very start and wait there (press play or space to start again)
function replay() {
  state.playing = false;
  state.t = 0;
}

// after a click the buttons let go of the keyboard focus, so pressing space does not "click" them a second time
getElement('#play').addEventListener('click', event => {
  togglePlay();
  event.currentTarget.blur();
});

getElement('#replay').addEventListener('click', event => {
  replay();
  event.currentTarget.blur();
});

// space = play / pause (unless the user is typing in a box)
document.addEventListener('keydown', event => {
  const isTyping = ['TEXTAREA', 'SELECT', 'INPUT'].includes(event.target.tagName);
  if (event.code === 'Space' && !isTyping) {
    event.preventDefault();
    togglePlay();
  }
});

// dragging the scrub bar pauses and jumps to that time (the bar goes 0 - 1000)
getElement('#scrub').addEventListener('input', event => {
  state.playing = false;
  state.t = (event.target.value / 1000) * state.compiled.duration;
});

// the Export GIF button: plays the animation into a GIF and downloads it
// while it works the page stops playing and the button is switched off, so frames cannot be mixed up
async function exportGif() {
  // if the user changed the Script box and did not press Apply, export what is in the box
  // (it has to be valid, the same checks as Apply. if it is not, the error is shown and nothing is exported)
  const boxText = getElement('#json').value;
  const currentText = JSON.stringify(state.script, null, 2);
  if (boxText !== currentText) {
    const script = readScriptBox();
    if (!script || !setScript(script)) {
      return;
    }
  }

  const button = getElement('#exportGif');
  button.disabled = true;
  state.playing = false;
  state.exporting = true;

  try {
    const blob = await makeGif(stage, state.compiled, (done, total) => {
      button.textContent = done + '/' + total;
    });
    // the script's name comes from the user's JSON, so keep only letters, numbers, - and _ in the file name
    const safeName = String(state.script.name || 'animation').replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadBlob(blob, state.twin.id + '_' + safeName + '.gif');
    showMessage('saved ' + (blob.size / 1024).toFixed(0) + ' KB GIF');
  } catch (error) {
    console.error(error);
    showMessage('GIF export failed: ' + error.message, true);
  }

  state.exporting = false; // the page draws again, which also puts the stage back at the current time
  button.textContent = 'Export GIF';
  button.disabled = false;
}

getElement('#exportGif').addEventListener('click', event => {
  exportGif();
  event.currentTarget.blur();
});

getElement('#twinSel').addEventListener('change', event => {
  state.playing = false;
  state.t = 0;
  loadTwin(event.target.value);
});

// changing the target object restarts the current preset on the new object
getElement('#targetSel').addEventListener('change', () => {
  const currentName = state.script.name;
  const stillAvailable = presetsForThisTwin().some(preset => preset.name === currentName);
  if (stillAvailable) {
    pickPreset(currentName, true);
  }
});

// the 4 principle switches (anticipation, follow-through, squash and stretch, secondary)
for (const checkbox of getAllElements('#controls input[data-k]')) {
  checkbox.addEventListener('change', () => {
    state.script.settings[checkbox.dataset.k] = checkbox.checked;
    recompile();
    syncControls();
  });
}

getElement('#exag').addEventListener('input', event => {
  state.script.settings.exaggeration = Number(event.target.value);
  recompile();
  syncControls();
});

getElement('#weight').addEventListener('change', event => {
  state.script.settings.weight = event.target.value;
  recompile();
  syncControls();
});

// reads the Script box as JSON. returns the script, or null (and shows the error) if the text is not valid JSON
function readScriptBox() {
  try {
    return JSON.parse(getElement('#json').value);
  } catch (error) {
    showMessage('JSON parse error: ' + error.message, true);
    return null;
  }
}

// the Apply button reads the json box as a new script
getElement('#apply').addEventListener('click', () => {
  const script = readScriptBox();
  if (script && setScript(script)) {
    state.t = 0;
    state.playing = true;
  }
});

// ───────────────────────────── start ─────────────────────────────
init()
  .then(() => requestAnimationFrame(tick))
  .catch(error => showMessage(String(error), true));

// handy for poking around in the browser console
window.__app = { state: state, stage: stage };
