import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        stream: {
          black: "#000000",
          dark: "#0c0c10",
          card: "#161620",
          muted: "#a1a1aa",
          // StreamCo brand blue (logo period, primary CTA)
          blue: "#0066ff",
          blueHover: "#1a78ff",
          blueDeep: "#0050cc",
          gold: "#d4af37",
          // Aliases kept for backwards compat with existing components
          red: "#0066ff",
          redHover: "#1a78ff",
        },
      },
      fontFamily: {
        sans: ["ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      backgroundImage: {
        "stream-hero":
          "linear-gradient(180deg, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.8) 60%, #000 100%), radial-gradient(ellipse at 30% 30%, rgba(0,102,255,0.25), transparent 55%), radial-gradient(ellipse at 75% 20%, rgba(180,40,200,0.18), transparent 50%)",
      },
    },
  },
  plugins: [],
};

export default config;
