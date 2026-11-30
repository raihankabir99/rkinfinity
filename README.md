# RobotScrollAnimation

Scroll-driven cinematic canvas sequence. Scrolling down plays the frames forward,
scrolling up plays them backward. Used on the home page between the hero and `#services`.

```
src/components/RobotScrollAnimation.tsx      component
src/components/robot-scroll/frameMath.ts     pure helpers (mapping, fit, load order)
src/components/robot-scroll/robot-scroll.css scoped styles (.robot-scroll*)
public/robot-frames/frame_0001..0090.webp    the frames (external files, never inlined)
public/robot-frames/poster.webp              loading + error fallback image
```

## Replace the frame sequence

1. Export your new frames as WebP, **all the same size**, 16:9 recommended (current: 1280x720).
2. Name them sequentially with 4-digit numbers: `frame_0001.webp`, `frame_0002.webp`, ...
3. Put them in `public/robot-frames/`, replacing the old files. Delete leftover higher-numbered
   files if the new sequence is shorter.
4. Replace `public/robot-frames/poster.webp` with a copy of the new first frame
   (it is shown while loading and if loading fails).
5. If the frame count is not 90, pass it in `src/routes/index.tsx`:

```tsx
<RobotScrollAnimation frameCount={120} />
```

Do not re-compress WebP frames that are already optimized. Roughly 40-70 KB per
1280x720 frame is a good target; total payload = sum of all files.

When changing frames, the browser may keep old copies in its cache. Rename the folder
(and pass `basePath`) or add cache-busting at your CDN to force updates:

```tsx
<RobotScrollAnimation basePath="/robot-frames-v2" />
```

## Props (all optional)

| Prop | Default | Meaning |
|---|---|---|
| `frameCount` | `90` | Number of frames |
| `basePath` | `/robot-frames` | Public folder containing the frames |
| `posterSrc` | `${basePath}/poster.webp` | Loading / error fallback |
| `sectionHeight` | `280vh` | Total scroll distance (any CSS length, e.g. `250vh`, `300svh`) |
| `mobileSectionHeight` | same | Different height for screens <= 767px |
| `safeTop` / `mobileSafeTop` | `96` / `84` | px kept clear under the fixed navbar |
| `smoothing` | `0.2` | 0.01-1. Lower = floatier. `1` = frame follows scroll exactly |
| `mobileFrameStep` | `1` | `1` loads every frame on mobile. `2` loads every 2nd first |
| `reducedMotionFrame` | `75` | 1-based frame shown statically for `prefers-reduced-motion` |
| `children` | none | Optional overlay content (pointer-events are off by default) |

## Behaviour notes

- Frame 1 is shown at the start of the section, frame N at the end.
- The first frames load immediately; the rest load progressively once the section is
  within two screens of the viewport. Failed frames are retried once, then skipped
  (the nearest loaded frame is drawn instead, so there are no blank frames).
- The canvas only redraws when the visible frame (or the canvas size) changes, and
  all work stops while the section is off-screen.
- `prefers-reduced-motion: reduce` shows one static image, no pinning, no frame sequence.
- The canvas has `pointer-events: none` and sits in its own stacking context at z-index 0,
  below the Navbar (z-50), WhatsApp/chat buttons (z-60) and chat panel (z-70).
- The source is landscape. On portrait phones the robot is shown centered and enlarged
  as far as the layout allows; for a full-height mobile composition, supply 9:16 frames.
- The last frames of the current sequence fade to black, so the section hands off
  cleanly to the dark page.
