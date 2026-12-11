// Meghna/Projects/FinalProject/web/js/export.js
// this file turns the current animation into a GIF the user can download
// it plays the animation frame by frame with the same stage.render(compiled, t) the page uses, copies each frame
// from the canvas, and hands the frames to a small GIF encoder library (gifenc)
// the library is loaded from a CDN only when the user presses the button, so the rest of the page works without it

// ───────────────────────────── constants ─────────────────────────────
const GIFENC_URL = 'https://unpkg.com/gifenc@1.0.3/dist/gifenc.esm.js';

const FRAMES_PER_SECOND = 25; // a GIF stores each delay in hundredths of a second, so 25 fps (40 ms) is exact
const MAX_SIZE = 480; // the longest side of the GIF in pixels (the full size image would make a huge file)
const MAX_COLORS = 256; // the most colors a GIF frame can have
const LAST_FRAME_HOLD = 600; // milliseconds to stay on the last frame before the GIF loops

// ───────────────────────────── export ─────────────────────────────
// plays compiled from 0 to its end and returns the GIF as a Blob
// onProgress(done, total) is called after every frame so the page can show how far along it is
export async function makeGif(stage, compiled, onProgress) {
  const { GIFEncoder, quantize, applyPalette } = await import(GIFENC_URL);
  const encoder = GIFEncoder();

  const frameDelay = 1000 / FRAMES_PER_SECOND;
  const numFrames = Math.ceil(compiled.duration * FRAMES_PER_SECOND) + 1;

  for (let frame = 0; frame < numFrames; frame++) {
    const t = Math.min(frame / FRAMES_PER_SECOND, compiled.duration);
    stage.render(compiled, t);

    // (captureFrame leaves the orange pivot dots out)
    const picture = stage.captureFrame(MAX_SIZE);

    // every frame gets its own 256 color palette, which keeps the colors close to the photo
    const palette = quantize(picture.data, MAX_COLORS);
    const pixels = applyPalette(picture.data, palette);
    const isLastFrame = frame === numFrames - 1;
    encoder.writeFrame(pixels, picture.width, picture.height, {
      palette: palette,
      delay: isLastFrame ? LAST_FRAME_HOLD : frameDelay,
      repeat: 0 // 0 = loop forever (only the first frame's value is used)
    });

    onProgress(frame + 1, numFrames);

    // let the browser update the page (the button text) before the next frame
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  encoder.finish();
  return new Blob([encoder.bytes()], { type: 'image/gif' });
}

// saves a Blob as a file download (like clicking a download link)
export function downloadBlob(blob, fileName) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(link.href);
}
