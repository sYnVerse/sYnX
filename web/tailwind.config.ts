import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/{**,.client,.server}/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      screens: {
        // Strictly mutually exclusive viewport pairs so portrait phones (< 640px)
        // and short landscape phones (<= 500px tall) share the compact layout.
        compact: { raw: "(max-width: 639px), (max-height: 500px)" },
        full: { raw: "(min-width: 640px) and (min-height: 501px)" },
        "full-lg": { raw: "(min-width: 1024px) and (min-height: 501px)" },
        // Sidebar docks only when both wide enough (>= 768px) and tall enough (>= 501px).
        drawer: { raw: "(max-width: 767px), (max-height: 500px)" },
        docked: { raw: "(min-width: 768px) and (min-height: 501px)" },
        "docked-lg": { raw: "(min-width: 1024px) and (min-height: 501px)" },
      },
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "sans-serif",
          "Apple Color Emoji",
          "Segoe UI Emoji",
          "Segoe UI Symbol",
          "Noto Color Emoji",
        ],
        display: [
          "Outfit",
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "sans-serif",
        ],
      },
      colors: {
        "slate-350": "#b2c1d3",
        themeBg: "var(--bg-main)",
        themeSidebar: "var(--bg-sidebar)",
        themeCard: "var(--bg-card)",
        themeCardHover: "var(--bg-card-hover)",
        themeBorder: "var(--border-color)",
        themeBorderStrong: "var(--border-color-strong)",
        themeAccentFrom: "var(--color-accent-from)",
        themeAccentTo: "var(--color-accent-to)",
        themeAccentBg: "var(--color-accent-bg)",
        themeAccentText: "var(--color-accent-text)",
        themeAccentRing: "var(--color-accent-ring)",
      },
    },
  },
  plugins: [],
} satisfies Config;
