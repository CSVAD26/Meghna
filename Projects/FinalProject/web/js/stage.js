// Meghna/Projects/FinalProject/web/js/stage.js
// this file is the picture: a fabric.js canvas with the clean background plate and one image per object (the cutouts)
// fabric.js only does the scene graph, the transforms and the drawing
// the time is NOT run by fabric (no fabric.util.animate). the pose of every object comes from sample(compiled, t),
// so playing, scrubbing and exporting all go through the same render(compiled, t) function

import { sample } from './compile.js';

// ───────────────────────────── constants ─────────────────────────────
const COLORS = {
  shadow: 'rgba(0,0,0,0.38)',
  pivotFill: '#e2674a', // color from previous p5 projects
  pivotOutline: '#ece3d0'
};

// the biggest the picture is drawn on the page (the twin is scaled down to fit)
const MAX_STAGE_WIDTH = 720;
const MAX_STAGE_HEIGHT = 620;

const PIVOT_RADIUS = 7; // pixels on the screen
const PIVOT_OUTLINE = 2;

// the shadow is a flat ellipse under the object
// ** shadow can use fine-tuning and masks of twin for shadow techniques, but for now it's just a flat ellipse that shrinks and fades as the object goes up **
const SHADOW_WIDTH = 0.45; // half the width of the object
const SHADOW_FLATNESS = 0.22; // height of the ellipse compared to its width
const SHADOW_OPACITY = 0.85;
const SHADOW_SHRINK_PER_LIFT = 1.6; // how fast the shadow shrinks as the object goes up

// ───────────────────────────── helpers ─────────────────────────────
// loads an image into fabric and waits for it (fabric loads with a callback, a promise is easier to await)
function loadFabricImage(url) {
  return new Promise((resolve, reject) => {
    fabric.Image.fromURL(
      url,
      image => {
        if (image && image.width) {
          resolve(image);
        } else {
          reject(new Error('cannot load ' + url));
        }
      },
      { crossOrigin: 'anonymous' }
    );
  });
}

// keeps pivot values in range 0-1
function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

// ───────────────────────────── the stage ─────────────────────────────
export class Stage {
  constructor(canvasElement) {
    this.canvas = new fabric.Canvas(canvasElement, {
      selection: false,
      renderOnAddRemove: false, // we ask for a redraw ourselves, once per frame
      preserveObjectStacking: true
    });

    this.twin = null; // loaded twin from twin.json
    this.scale = 1; // screen pixels per image pixel
    this.nodes = {}; // object id -> its fabric image
    this.shadows = {}; // object id -> its shadow ellipse
    this.markers = {}; // object id -> its draggable pivot dot
    this.handlesVisible = true; // whether orange dots should show

    // the app replaces this, it is called when the user drags a pivot dot: onPivot(objectId, [x, y])
    this.onPivot = () => {};
  }

  // builds the scene for one twin: the background plate, then each object's shadow, image and pivot dot
  // baseUrl is the folder of the twin (ex: twins/dice)
  async load(baseUrl, twin) {
    this.twin = twin;
    this.canvas.clear();

    // the canvas is drawn at screen size, but everything inside it uses the pixels of the original image (zoom does the conversion)
    const imageWidth = twin.size[0];
    const imageHeight = twin.size[1];
    this.scale = Math.min(MAX_STAGE_WIDTH / imageWidth, MAX_STAGE_HEIGHT / imageHeight);
    this.canvas.setDimensions({ width: imageWidth * this.scale, height: imageHeight * this.scale });
    this.canvas.setZoom(this.scale);

    // background can't be clicked or dragged, added first so is at bottom of stack
    const background = await loadFabricImage(baseUrl + '/' + twin.background);
    background.set({ left: 0, top: 0, selectable: false, evented: false });
    this.canvas.add(background);

    // reset three lookups for the new twin
    this.nodes = {};
    this.shadows = {};
    this.markers = {};

    // shadows first so they are drawn under the objects
    for (const object of twin.objects) {
      this.addShadow(object);
    }
    // images next so they are drawn on top of the shadows
    // await waits for each object to load before adding the next
    for (const object of twin.objects) {
      await this.addObjectImage(baseUrl, object);
    }
    // pivot dots last so they are drawn on top
    for (const object of twin.objects) {
      this.addPivotMarker(object);
    }

    // redraw on the next screen refresh
    this.canvas.requestRenderAll();
  }

  addShadow(object) {
    const shadow = new fabric.Ellipse({
      rx: 10,
      ry: 3,
      originX: 'center', // centering it under the object
      originY: 'center', // centering it under the object
      fill: COLORS.shadow,
      selectable: false,
      evented: false,
      visible: false // only shown for the objects that ask for one
    });
    this.shadows[object.id] = shadow;
    this.canvas.add(shadow);
  }

  // loads the cutout of the object and adds it to the canvas
  async addObjectImage(baseUrl, object) {
    const image = await loadFabricImage(baseUrl + '/' + object.src); // load cutout of the object
    image.set({ selectable: false, evented: false, objectCaching: false }); // can't drag object itself
    this.nodes[object.id] = image;
    this.canvas.add(image);
    this.placeAtRest(object);
  }

  // the pivot dot the user can drag to move the pivot (the point the object rotates around)
  addPivotMarker(object) {
    const marker = new fabric.Circle({
      radius: PIVOT_RADIUS / this.scale,
      originX: 'center',
      originY: 'center',
      fill: COLORS.pivotFill,
      stroke: COLORS.pivotOutline,
      strokeWidth: PIVOT_OUTLINE / this.scale,
      hasControls: false,
      hasBorders: false,
      hoverCursor: 'move'
    });

    marker.on('moving', () => {
      // the pivot is saved as a fraction of the object (0 - 1), not as a pixel position
      const pivotX = clamp((marker.left - object.x) / object.w, 0, 1);
      const pivotY = clamp((marker.top - object.y) / object.h, 0, 1);
      this.onPivot(object.id, [pivotX, pivotY]);
    });

    this.markers[object.id] = marker;
    this.canvas.add(marker);
  }

  // the object's rest position in image pixels
  // the image's origin is set to the pivot, so rotating and scaling happen around the pivot
  placeAtRest(object) {
    const image = this.nodes[object.id];
    image.set({
      originX: object.pivot[0],
      originY: object.pivot[1],
      left: object.x + object.pivot[0] * object.w,
      top: object.y + object.pivot[1] * object.h
    });
  }

  // updates the pivot point for an object and repositions it
  setPivot(objectId, pivot) {
    const object = this.twin.objects.find(candidate => candidate.id === objectId);
    object.pivot = pivot; // saves the new pivot on the twin object itself
    this.placeAtRest(object); // replaces the image around the new pivot.
  }

  // flag for showing or hiding orange pivot dots
  showHandles(isVisible) {
    this.handlesVisible = isVisible;
  }

  // draws the scene at time t
  // this is the only function that moves things on the canvas 
  // with no compiled script it draws every object at rest
  render(compiled, t) {
    const poses = compiled ? sample(compiled, t) : {};
    const restPose = { x: 0, y: 0, rot: 0, sx: 1, sy: 1, opacity: 1 };

    for (const object of this.twin.objects) {
      const pose = poses[object.id] || restPose;
      const restLeft = object.x + object.pivot[0] * object.w;
      const restTop = object.y + object.pivot[1] * object.h;

      const image = this.nodes[object.id];
      image.set({
        left: restLeft + pose.x,
        top: restTop + pose.y,
        angle: pose.rot,
        scaleX: pose.sx,
        scaleY: pose.sy,
        opacity: pose.opacity
      });
      image.setCoords();

      const wantsShadow = compiled && compiled.shadows.includes(object.id);
      this.drawShadow(object, pose, wantsShadow);

      // the pivot dot sits on the object's pivot, so it follows the object while the animation is paused partway
      // it can only be dragged at the very start (t = 0), where the pivot is at its rest position
      const isAtStart = t === 0;
      const marker = this.markers[object.id];
      marker.set({
        visible: this.handlesVisible,
        left: restLeft + pose.x,
        top: restTop + pose.y,
        selectable: isAtStart,
        evented: isAtStart
      });
      marker.setCoords();
    }

    this.canvas.requestRenderAll();
  }

  // a shadow on the floor under the object. the higher the object is lifted, the smaller and lighter the shadow
  drawShadow(object, pose, wantsShadow) {
    const shadow = this.shadows[object.id];
    if (!wantsShadow) {
      shadow.set({ visible: false });
      return;
    }

    const lift = Math.max(0, -pose.y); // pose.y is negative when the object goes up
    const shrink = 1 / (1 + (lift / object.h) * SHADOW_SHRINK_PER_LIFT);
    const radiusX = object.w * SHADOW_WIDTH * shrink * pose.sx;

    shadow.set({
      visible: true,
      rx: radiusX,
      ry: radiusX * SHADOW_FLATNESS,
      left: object.x + object.w / 2 + pose.x,
      top: object.y + object.h - radiusX * 0.05,
      opacity: SHADOW_OPACITY * shrink * pose.opacity
    });
  }

  // the scene as raw pixels (an ImageData), scaled so the longest side is at most maxSize pixels
  // render() has to be called first, this only copies what is on the canvas
  // the GIF export uses it once per frame
  // the orange pivot dots are always left out of the copy, whatever showHandles() says
  captureFrame(maxSize) {
    const imageWidth = this.twin.size[0];
    const imageHeight = this.twin.size[1];
    const shrink = Math.min(1, maxSize / Math.max(imageWidth, imageHeight));

    // hide every pivot dot just for the copy, then put each one back how it was
    const markers = Object.values(this.markers);
    const wasVisible = markers.map(marker => marker.visible);
    for (const marker of markers) {
      marker.visible = false;
    }

    // fabric's multiplier is relative to the size the canvas has on the screen
    const multiplier = (imageWidth * shrink) / this.canvas.getWidth();
    const copy = this.canvas.toCanvasElement(multiplier);
    const picture = copy.getContext('2d').getImageData(0, 0, copy.width, copy.height);

    markers.forEach((marker, index) => {
      marker.visible = wasVisible[index];
    });
    return picture;
  }

  // a PNG (as a data url) of the scene at the full resolution of the original image, with the pivot dots hidden
  snapshot() {
    const handlesWereVisible = this.handlesVisible;

    for (const marker of Object.values(this.markers)) {
      marker.visible = false;
    }
    const dataUrl = this.canvas.toDataURL({ format: 'png', multiplier: 1 / this.scale });
    for (const marker of Object.values(this.markers)) {
      marker.visible = handlesWereVisible;
    }

    return dataUrl;
  }
}
