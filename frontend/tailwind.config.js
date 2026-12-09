/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F3EEE4',
        cream: '#FFFAF3',
        ink: '#3F3A33',
        line: '#C9BEB0',
        butter: '#F0DC8C',
        sage: '#D7E4C8',
        brand: {
          50: '#ecfdf5',
          100: '#d1fae5',
          200: '#a7f3d0',
          300: '#6ee7b7',
          400: '#34d399',
          500: '#10b981',
          600: '#059669',
          700: '#047857',
          800: '#065f46',
          900: '#064e3b',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        neo: '2px 3px 0 0 #E4DACE',
        'neo-sm': '1px 2px 0 0 #E4DACE',
      },
    },
  },
  plugins: [],
};
