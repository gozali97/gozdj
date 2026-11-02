/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      screens: {
        'mobile-landscape': { raw: '(orientation: landscape) and (max-height: 31.25rem) and (max-width: 58.5rem)' },
      },
      keyframes: {
        'vinyl-spin': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
      },
      animation: {
        'vinyl-spin': 'vinyl-spin 2.6s linear infinite',
      },
    },
  },
  plugins: [],
}
