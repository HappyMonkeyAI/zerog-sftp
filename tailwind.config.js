/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/renderer/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        app: {
          base: 'var(--surface-0)',
          surface: 'var(--surface-1)',
          card: 'var(--surface-2)',
          cardActive: 'var(--surface-3)',
          border: 'var(--line-2)',
          borderSubtle: 'var(--line-1)',
          accent: 'var(--blue)',
          accentHover: 'var(--blue)',
          textMuted: 'var(--text-2)',
          rowHover: 'var(--app-row-hover)',
          selected: 'var(--app-selected)',
        },
        theme: {
          fg: {
            1: 'var(--text-1)',
            2: 'var(--text-2)',
            3: 'var(--text-3)',
            4: 'var(--text-4)',
          },
          line: 'var(--line-2)',
          accent: 'var(--blue)',
          green: 'var(--green)',
          red: 'var(--red)',
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Consolas', 'monospace'],
      }
    }
  },
  plugins: [],
}