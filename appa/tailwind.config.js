/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        appa: {
          black: "#04040a",
          ink: "#080711",
          panel: "#100b18",
          panelSoft: "#171020",
          elevated: "#20152c",
          gold: "#ff3658",
          goldSoft: "#ff8ba0",
          blue: "#3f82ff",
          blueSoft: "#8fb6ff",
          soft: "#f7eff7",
          muted: "#ad9cac",
          subtle: "#786879",
          line: "rgba(255, 54, 88, 0.22)",
          green: "#5ff3bd",
          red: "#ff7189"
        }
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(255, 54, 88, 0.12), 0 18px 52px rgba(255, 25, 71, 0.14)",
        panel: "0 24px 90px rgba(0, 0, 0, 0.52), 0 0 38px rgba(49, 104, 255, 0.035)"
      },
      borderRadius: {
        appa: "4px"
      },
      fontFamily: {
        sans: ["Inter", "Aptos", "ui-sans-serif", "system-ui", "Segoe UI", "sans-serif"],
        tech: ["Bahnschrift", "Aptos Display", "Segoe UI", "sans-serif"],
        mono: ["Cascadia Code", "Cascadia Mono", "Consolas", "monospace"]
      }
    }
  },
  plugins: []
};
