import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#F7F3EC",
        ink: {
          DEFAULT: "#1E1B16",
          muted: "#6B6459",
        },
        ember: "#C2410C",
        moss: "#2F6F6B",
        ochre: "#8A6D3B",
        slateblue: "#5B6C8F",
        rust: "#9C4A4A",
        olive: "#6E7F4E",
      },
      fontFamily: {
        sans: [
          "system-ui",
          "-apple-system",
          "PingFang SC",
          "Microsoft YaHei",
          "Noto Sans SC",
          "sans-serif",
        ],
        serif: [
          "Noto Serif SC",
          "Source Han Serif SC",
          "Songti SC",
          "STSong",
          "SimSun",
          "serif",
        ],
      },
    },
  },
  plugins: [],
};

export default config;
