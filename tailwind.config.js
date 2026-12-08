/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#0b0c10',
          panel: '#1f2833',
          panelHover: '#2c394b',
          border: '#303c4a',
          textPrimary: '#c5c6c7',
          textMuted: '#8a95a5',
          accent: '#66fcf1',
          accentHover: '#45a29e',
          success: '#4ade80',
          error: '#f87171',
          warning: '#fbbf24',
          header: '#161a22'
        }
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace']
      }
    },
  },
  plugins: [],
}
