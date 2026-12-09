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
          surface: {
            0: 'var(--surface-0)',
            1: 'var(--surface-1)',
            2: 'var(--surface-2)',
            3: 'var(--surface-3)',
            4: 'var(--surface-4)',
          },
          line: {
            1: 'var(--line-1)',
            2: 'var(--line-2)',
            3: 'var(--line-3)',
          },
          accent: 'var(--blue)',
          green: 'var(--green)',
          red: 'var(--red)',
          yellow: 'var(--yellow)',
          cyan: 'var(--cyan)',
          teal: 'var(--teal)',
          icon: 'var(--icon)',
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