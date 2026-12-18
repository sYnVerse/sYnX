import type { CSSProperties } from "react";
import {
  CHECKOFF_SPARKLES,
  CHRISTMAS_SNOWFLAKES,
} from "../christmas-theme";

export function ChristmasSnowflakeIcon({
  className = "w-4 h-4",
}: {
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2v20M4.93 6l14.14 12M19.07 6L4.93 18" />
      <path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5" />
      <path d="M4.5 9.5L7.5 8.5 6.5 5.5M19.5 14.5l-3 1 1 3" />
      <path d="M17.5 5.5l-1 3 3 1M6.5 18.5l1-3-3-1" />
    </svg>
  );
}

export function ChristmasSnowOverlay({
  active,
  paused,
}: {
  active: boolean;
  paused: boolean;
}) {
  if (!active) return null;

  return (
    <div
      data-testid="christmas-snow-overlay"
      data-paused={paused ? "true" : "false"}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30 overflow-hidden select-none"
    >
      {CHRISTMAS_SNOWFLAKES.map((flake) => {
        const style: CSSProperties & { "--snow-sway"?: string } = {
          left: `${flake.leftPercent}%`,
          width: `${flake.sizePx}px`,
          height: `${flake.sizePx}px`,
          opacity: flake.opacity,
          animationDuration: `${flake.durationSec}s`,
          animationDelay: `${flake.delaySec}s`,
          animationPlayState: paused ? "paused" : "running",
          "--snow-sway": `${flake.swayPx}px`,
        };
        return (
          <span
            key={flake.id}
            className="absolute -top-3 rounded-full bg-sky-100 shadow-[0_0_6px_rgba(186,230,253,0.75)] animate-christmas-snow-fall"
            style={style}
          />
        );
      })}
    </div>
  );
}

export function FrostSnowdriftTrim({
  className = "",
}: {
  className?: string;
}) {
  return (
    <div
      data-testid="christmas-frost-trim"
      aria-hidden="true"
      className={`pointer-events-none select-none overflow-hidden ${className}`}
    >
      <svg
        viewBox="0 0 320 22"
        preserveAspectRatio="none"
        className="w-full h-4 block"
        fill="none"
      >
        {/* Soft snowdrift cap along top border */}
        <path
          d="M0 0 H320 V7 C292 12 266 5 236 8 C206 11 182 4 152 7 C124 10 96 4 64 8 C38 11 18 5 0 7 Z"
          fill="rgba(224, 242, 254, 0.24)"
        />
        <path
          d="M0 0 H320 V4 C290 8 260 3 230 5 C195 8 165 2 135 5 C100 8 72 3 40 6 C20 8 8 4 0 5 Z"
          fill="rgba(240, 249, 255, 0.42)"
        />
        {/* Translucent icicles */}
        <path
          d="M22 7 L25 18 L28 7 Z M74 7 L76.5 15 L79 7 Z M138 6 L141 20 L144 6 Z M208 8 L210.5 16 L213 8 Z M276 7 L279 18 L282 7 Z"
          fill="rgba(186, 230, 253, 0.45)"
        />
      </svg>
    </div>
  );
}

export function ChristmasSleighGlide({
  active,
  paused = false,
}: {
  active: boolean;
  paused?: boolean;
}) {
  if (!active) return null;

  return (
    <div
      data-testid="christmas-sleigh-glide"
      data-paused={paused ? "true" : "false"}
      aria-hidden="true"
      className="pointer-events-none select-none relative h-5 w-full overflow-hidden mb-1"
    >
      <div
        className="absolute top-0.5 left-0 animate-christmas-sleigh-glide"
        style={{ animationPlayState: paused ? "paused" : "running" }}
      >
        <svg
          width="66"
          height="18"
          viewBox="0 0 66 18"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Reins */}
          <path
            d="M25 11 C31 11.5 36 10.5 42 9"
            stroke="#FBBF24"
            strokeOpacity="0.65"
            strokeWidth="0.9"
          />
          {/* Sleigh runner & body */}
          <path
            d="M3 15.5 H22 C24.5 15.5 26 14 26 12.2"
            stroke="#F59E0B"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M5 13.5 L8 8 H16 L18 11 H23 C24.2 11 25 11.8 25 12.8 L22.5 13.5 H5 Z"
            fill="#E11D48"
          />
          {/* Santa silhouette + hat */}
          <circle cx="13.5" cy="6.2" r="2" fill="#FDE68A" />
          <path d="M11.6 5.5 L13.8 2.3 L15.7 5.5 Z" fill="#DC2626" />
          <circle cx="14" cy="2.1" r="0.8" fill="#F8FAFC" />
          {/* Reindeer */}
          <ellipse cx="47" cy="10.5" rx="5.5" ry="2.7" fill="#D97706" />
          <path
            d="M43 12.8 L42 16.2 M46 12.8 L46 16.2 M49.5 12.8 L49 16.2 M51.5 12.8 L53 16"
            stroke="#B45309"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <path
            d="M51 9.5 L54.5 6.2 L57.5 6.8"
            stroke="#D97706"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Antlers */}
          <path
            d="M54.2 6 L53 3 M54.2 4.6 L55.6 3.5 M55.4 6.2 L56.8 3.2"
            stroke="#FDE68A"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
          {/* Rudolph nose */}
          <circle cx="58.2" cy="6.8" r="1.1" fill="#F43F5E" />
        </svg>
      </div>
    </div>
  );
}

export function ChristmasSnowman({
  bounceSeq,
  animate,
}: {
  bounceSeq: number;
  animate: boolean;
}) {
  const shouldBounce = animate && bounceSeq > 0;
  return (
    <div
      data-testid="christmas-snowman"
      data-bouncing={shouldBounce ? "true" : "false"}
      aria-hidden="true"
      className="pointer-events-none select-none inline-flex items-center justify-center shrink-0"
      title="Festive snowman"
    >
      <div
        key={shouldBounce ? bounceSeq : 0}
        className={shouldBounce ? "animate-christmas-snowman-bounce" : undefined}
      >
        <svg
          width="22"
          height="26"
          viewBox="0 0 22 26"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Top hat */}
          <rect x="6" y="4.2" width="10" height="1.5" rx="0.75" fill="#1E293B" />
          <rect x="7.5" y="1" width="7" height="3.5" rx="0.8" fill="#0F172A" />
          <rect x="7.5" y="3.3" width="7" height="1" fill="#E11D48" />
          {/* Head */}
          <circle cx="11" cy="9.2" r="4" fill="#F8FAFC" />
          {/* Eyes & carrot nose */}
          <circle cx="9.6" cy="8.5" r="0.65" fill="#0F172A" />
          <circle cx="12.4" cy="8.5" r="0.65" fill="#0F172A" />
          <path d="M11 9.4 L14 10 L11 10.6 Z" fill="#F59E0B" />
          {/* Scarf */}
          <rect x="7.4" y="12.4" width="7.2" height="2" rx="1" fill="#E11D48" />
          <path d="M12.5 14 L14 17.2" stroke="#DC2626" strokeWidth="1.6" strokeLinecap="round" />
          {/* Body */}
          <circle cx="11" cy="18.8" r="5.5" fill="#F1F5F9" />
          {/* Buttons */}
          <circle cx="11" cy="17.2" r="0.7" fill="#16A34A" />
          <circle cx="11" cy="19.8" r="0.7" fill="#16A34A" />
        </svg>
      </div>
    </div>
  );
}

export function ChristmasSparkleBurst() {
  return (
    <span
      data-testid="christmas-sparkle-burst"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible z-20"
    >
      {CHECKOFF_SPARKLES.map((sparkle) => {
        const style: CSSProperties & {
          "--sparkle-x"?: string;
          "--sparkle-y"?: string;
        } = {
          width: `${sparkle.sizePx}px`,
          height: `${sparkle.sizePx}px`,
          color: sparkle.color,
          animationDelay: `${sparkle.delayMs}ms`,
          "--sparkle-x": `${sparkle.xPx}px`,
          "--sparkle-y": `${sparkle.yPx}px`,
        };
        return (
          <svg
            key={sparkle.id}
            viewBox="0 0 12 12"
            fill="currentColor"
            className="absolute animate-christmas-sparkle-burst"
            style={style}
          >
            <path d="M6 0L7.4 4.6L12 6L7.4 7.4L6 12L4.6 7.4L0 6L4.6 4.6Z" />
          </svg>
        );
      })}
    </span>
  );
}
