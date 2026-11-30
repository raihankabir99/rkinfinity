import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from "react";
import "./robot-scroll/robot-scroll.css";
import {
  buildLoadPlan,
  clamp,
  computeDrawRect,
  frameUrl,
  nearestLoadedIndex,
  progressFromRect,
  smoothStep,
} from "./robot-scroll/frameMath";

export interface RobotScrollAnimationProps {
  /** Number of frames (frame_0001 ... frame_00NN). */
  frameCount?: number;
  /** Public URL folder that holds the frames. */
  basePath?: string;
  /** Initial-loading / error fallback image. Defaults to `${basePath}/poster.webp`. */
  posterSrc?: string;
  /** Zero padding of frame numbers (frame_0001 => 4). */
  digits?: number;
  extension?: string;
  /** Scroll distance of the whole section. Any CSS length. */
  sectionHeight?: string;
  /** Optional different height for mobile (<= 767px). */
  mobileSectionHeight?: string;
  /** Pixels reserved under the fixed navbar so the head is never covered. */
  safeTop?: number;
  mobileSafeTop?: number;
  /** 1-based frame shown as a static image when prefers-reduced-motion is on. */
  reducedMotionFrame?: number;
  /** 0.01..1, lower = floatier. 1 disables smoothing (frame follows scroll 1:1). */
  smoothing?: number;
  /** Mobile loads every Nth frame first. 1 = all frames (default, best quality). */
  mobileFrameStep?: number;
  ariaLabel?: string;
  className?: string;
  /** Render children in normal document flow while the animation stays pinned behind them. */
  flowContent?: boolean;
  /** Optional overlay content (pointer-events are off unless you enable them). */
  children?: ReactNode;
}

type Status = "loading" | "ready" | "error";

type NetworkInfo = { saveData?: boolean; effectiveType?: string };

const DEFAULT_LABEL =
  "Cinematic animation: a robot turns to face the viewer and locks its red eye on you.";

export function RobotScrollAnimation({
  frameCount = 90,
  basePath = "/robot-frames",
  posterSrc,
  digits = 4,
  extension = "webp",
  sectionHeight = "280vh",
  mobileSectionHeight,
  safeTop = 96,
  mobileSafeTop = 84,
  reducedMotionFrame = 75,
  smoothing = 0.2,
  mobileFrameStep = 1,
  flowContent = false,
  ariaLabel = DEFAULT_LABEL,
  className,
  children,
}: RobotScrollAnimationProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [reduced, setReduced] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [resolved, setResolved] = useState(false); // media queries evaluated (client only)
  const [status, setStatus] = useState<Status>("loading");
  const [loadPct, setLoadPct] = useState(0);

  const poster = posterSrc ?? `${basePath.replace(/\/+$/, "")}/poster.webp`;
  const topInset = mobile ? mobileSafeTop : safeTop;

  /* ---- media queries (SSR-safe: nothing touches window during render) ---- */
  useEffect(() => {
    const rm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mb = window.matchMedia("(max-width: 767px)");
    const sync = () => {
      setReduced(rm.matches);
      setMobile(mb.matches);
      setResolved(true);
    };
    sync();
    rm.addEventListener("change", sync);
    mb.addEventListener("change", sync);
    return () => {
      rm.removeEventListener("change", sync);
      mb.removeEventListener("change", sync);
    };
  }, []);

  /* ---- the animation engine ---- */
  useEffect(() => {
    if (reduced || !resolved) return;
    const section = sectionRef.current;
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!section || !stage || !canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      setStatus("error");
      return;
    }

    setStatus("loading");
    setLoadPct(0);

    let cancelled = false;
    let visible = false;
    let raf = 0;
    let hasDrawn = false;
    let sizeDirty = true;
    let lastDrawn = -2;
    let cssW = 0;
    let cssH = 0;
    let dpr = 1;
    let display = 0; // fractional frame position actually shown
    let target = 0; // fractional frame position requested by scroll
    const last = frameCount - 1;

    // Holds compressed image data only; the browser owns/evicts decoded bitmaps.
    const images: (HTMLImageElement | null)[] = new Array(frameCount).fill(null);
    const warmed = new Uint8Array(frameCount);
    const isLoaded = (i: number) => images[i] !== null;

    const net = (navigator as Navigator & { connection?: NetworkInfo }).connection;
    const saveData = !!net?.saveData;
    const slowNet = /(^|-)(2g|3g)$/.test(net?.effectiveType ?? "");
    const step = mobile ? (saveData ? Math.max(2, mobileFrameStep) : mobileFrameStep) : 1;
    const plan = buildLoadPlan(frameCount, step);

    /* -- sizing -- */
    const measure = () => {
      const r = stage.getBoundingClientRect();
      cssW = Math.max(1, Math.round(r.width));
      cssH = Math.max(1, Math.round(r.height));
      dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      sizeDirty = true;
    };

    const readTarget = () => {
      const r = section.getBoundingClientRect();
      target = progressFromRect(r.top, r.height, cssH) * last;
    };

    const draw = (idx: number) => {
      const img = images[idx];
      if (!img) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const rect = computeDrawRect(cssW, cssH, img.naturalWidth, img.naturalHeight, {
        safeTop: topInset,
        // Desktop: gently zoom into the robot to reduce empty frame margins.
        // Mobile keeps the existing fit because its portrait crop is already tuned.
        maxWideZoom: mobile ? 1 : 1.12,
      });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, rect.dx * dpr, rect.dy * dpr, rect.dw * dpr, rect.dh * dpr);
      if (sizeDirty) {
        // Edge fades follow the drawn image box. Updated on (re)size only, never per frame.
        const st = stage.style;
        st.setProperty("--rs-img-top", `${rect.dy}px`);
        st.setProperty("--rs-img-bottom", `${rect.dy + rect.dh}px`);
        st.setProperty("--rs-img-left", `${rect.dx}px`);
        st.setProperty("--rs-img-right", `${rect.dx + rect.dw}px`);
        st.setProperty("--rs-fade-y", `${rect.dh * 0.05}px`);
        st.setProperty("--rs-fade-x", `${rect.dw * 0.04}px`);
      }
      lastDrawn = idx;
      sizeDirty = false;
      if (!hasDrawn) {
        hasDrawn = true;
        setStatus("ready");
      }
    };

    /** Pre-decode only a small window around the playhead (bounded memory/CPU). */
    const warm = (center: number) => {
      for (let k = -3; k <= 8; k++) {
        const j = center + k;
        if (j < 0 || j > last || warmed[j]) continue;
        const img = images[j];
        if (!img) continue;
        warmed[j] = 1;
        img.decode().catch(() => {});
      }
    };

    const tick = () => {
      raf = 0;
      if (cancelled || !visible) return; // paused while off-screen
      readTarget();
      display = smoothStep(display, target, smoothing);
      const want = clamp(Math.round(display), 0, last);
      const idx = nearestLoadedIndex(want, isLoaded, frameCount);
      if (idx >= 0 && (idx !== lastDrawn || sizeDirty)) draw(idx);
      if (idx >= 0) warm(idx);
      if (display !== target) request();
    };

    function request() {
      if (!raf && !cancelled) raf = requestAnimationFrame(tick);
    }

    const onScroll = () => {
      if (visible) request();
    };

    measure();
    readTarget();
    display = target;

    /* -- visibility: no work while the section is off-screen -- */
    let nearResolve: () => void = () => {};
    const near = new Promise<void>((res) => (nearResolve = res));
    const observers: IntersectionObserver[] = [];
    if (typeof IntersectionObserver === "undefined") {
      visible = true;
      nearResolve();
    } else {
      const vis = new IntersectionObserver((entries) => {
        const was = visible;
        visible = entries.some((e) => e.isIntersecting);
        if (visible && !was) {
          readTarget();
          display = target; // snap after being away so we never replay a long catch-up
          sizeDirty = true;
          request();
        }
      });
      vis.observe(section);
      const nr = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) nearResolve();
        },
        { rootMargin: "200% 0px 200% 0px" },
      );
      nr.observe(section);
      observers.push(vis, nr);
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    let ro: ResizeObserver | null = null;
    const onResize = () => {
      measure();
      request();
    };
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onResize);
      ro.observe(stage);
    } else {
      window.addEventListener("resize", onResize);
    }

    /* -- progressive loading -- */
    let settledRequired = 0;
    const requiredSet = new Set(plan.required);
    let lastPct = -1;

    const loadFrame = (i: number, attempt = 0): Promise<void> =>
      new Promise((resolve) => {
        if (cancelled) return resolve();
        const img = new Image();
        img.decoding = "async";
        img.onload = () => {
          if (!cancelled) {
            images[i] = img;
            if (visible) request();
          }
          resolve();
        };
        img.onerror = () => {
          if (!cancelled && attempt < 1) {
            window.setTimeout(() => loadFrame(i, attempt + 1).then(resolve), 700);
          } else {
            resolve();
          }
        };
        img.src = frameUrl(basePath, i, digits, extension);
      });

    const track = (i: number) =>
      loadFrame(i).then(() => {
        if (cancelled || !requiredSet.has(i)) return;
        settledRequired++;
        const pct = Math.floor((settledRequired / plan.required.length) * 100);
        if (pct !== lastPct) {
          lastPct = pct;
          setLoadPct(pct);
        }
      });

    const pool = async (list: number[], concurrency: number) => {
      let cursor = 0;
      const worker = async () => {
        while (!cancelled && cursor < list.length) await track(list[cursor++]);
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
    };

    (async () => {
      const burstSize = mobile ? 4 : 8;
      const burst = plan.required.slice(0, burstSize);
      await Promise.all(burst.map(track)); // first frames: immediately
      if (cancelled) return;
      if (!images.some(Boolean)) {
        setStatus("error"); // poster stays visible as the fallback
        return;
      }
      // Prime the canvas once (even if still off-screen) so there is no flash
      // when the section scrolls into view. Normal redraws stay paused off-screen.
      readTarget();
      display = target;
      const first = nearestLoadedIndex(clamp(Math.round(display), 0, last), isLoaded, frameCount);
      if (first >= 0 && !hasDrawn) draw(first);
      request();
      await near; // remaining frames: once the section is close to the viewport
      if (cancelled) return;
      const anchor = clamp(Math.round(target), 0, last);
      const rest = plan.required
        .slice(burstSize)
        .sort((a, b) => Math.abs(a - anchor) - Math.abs(b - anchor));
      await pool(rest, mobile ? 3 : 5);
      if (cancelled || saveData || slowNet) return;
      await pool(plan.optional, mobile ? 2 : 4); // only non-empty when step > 1
    })();

    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
      observers.forEach((o) => o.disconnect());
      images.fill(null); // release references so memory can be reclaimed
    };
  }, [reduced, resolved, mobile, frameCount, basePath, digits, extension, smoothing, mobileFrameStep, topInset]);

  const styleVars = { "--rs-safe-top": `${topInset}px` } as CSSProperties;
  const cls = ["robot-scroll", reduced ? "robot-scroll--static" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  /* ---- reduced motion: one static image, normal document flow ---- */
  if (reduced) {
    const idx = clamp(reducedMotionFrame - 1, 0, frameCount - 1);
    return (
      <section className={`${cls} ${flowContent ? "robot-scroll--flow" : ""}`} style={styleVars} aria-label={ariaLabel}>
        <div className="robot-scroll__stage">
          <img
            className="robot-scroll__static-img"
            src={frameUrl(basePath, idx, digits, extension)}
            alt={ariaLabel}
            decoding="async"
            onError={(e: SyntheticEvent<HTMLImageElement>) => {
              if (e.currentTarget.src !== new URL(poster, window.location.href).href) {
                e.currentTarget.src = poster;
              }
            }}
          />
          <div className="robot-scroll__vignette" aria-hidden="true" />
          {!flowContent && children ? <div className="robot-scroll__content">{children}</div> : null}
        </div>
        {flowContent && children ? <div className="robot-scroll__flow-content">{children}</div> : null}
      </section>
    );
  }

  const height = mobile && mobileSectionHeight ? mobileSectionHeight : sectionHeight;
  const showLoader = status !== "error" && loadPct < 100; // tracks real download progress

  return (
    <section
      ref={sectionRef}
      className={`${cls} ${flowContent ? "robot-scroll--flow" : ""}`}
      style={{ ...styleVars, ...(flowContent ? {} : { height }) }}
      aria-label={ariaLabel}
      data-robot-scroll-status={status}
    >
      <div ref={stageRef} className="robot-scroll__stage">
        <img
          className="robot-scroll__poster"
          src={poster}
          alt=""
          aria-hidden="true"
          data-hidden={status === "ready"}
          decoding="async"
          fetchPriority="high"
        />
        <canvas ref={canvasRef} className="robot-scroll__canvas" role="img" aria-label={ariaLabel} />
        <div className="robot-scroll__vignette" aria-hidden="true" />
        {!flowContent && children ? <div className="robot-scroll__content">{children}</div> : null}
        {showLoader ? (
          <div
            className="robot-scroll__loader"
            role="progressbar"
            aria-label="Loading animation"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={loadPct}
            style={{ "--rs-progress": loadPct / 100 } as CSSProperties}
          >
            Loading {loadPct}%
            <div className="robot-scroll__loader-track">
              <div className="robot-scroll__loader-fill" />
            </div>
          </div>
        ) : null}
      </div>
      {flowContent && children ? <div className="robot-scroll__flow-content">{children}</div> : null}
    </section>
  );
}

export default RobotScrollAnimation;
