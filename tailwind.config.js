/** @type {import('tailwindcss').Config} */
export default {
  // En el teléfono no hay ratón: sin esto, el botón tocado se queda con el color de "pasar por encima"
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Verde "vecinal" (confianza, comunidad) + maíz (tortilla caliente) + barro (comal)
        vecinal: {
          50: '#ecfdf6', 100: '#d1fae8', 200: '#a7f3d4', 300: '#6ee7b9', 400: '#34d399',
          500: '#10b981', 600: '#059669', 700: '#047857', 800: '#065f46', 900: '#064e3b', 950: '#022c22',
        },
        maiz: { 50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24', 500: '#f59e0b', 600: '#d97706', 700: '#b45309' },
        crema: '#fffbf3',
        comal: { 400: '#f97316', 500: '#ea580c', 600: '#c2410c' },
      },
      fontFamily: {
        redonda: ['"Nunito Variable"', '"Segoe UI"', 'Roboto', 'system-ui', 'sans-serif'],
        sans: ['"Segoe UI"', 'Roboto', 'system-ui', '-apple-system', 'Helvetica Neue', 'Arial', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(6,78,59,.06), 0 4px 14px rgba(6,78,59,.06)',
      },
      keyframes: {
        'slide-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'translateY(0)' } },
        'slide-right': { from: { transform: 'translateX(-100%)' }, to: { transform: 'translateX(0)' } },
        'fade-in': { from: { opacity: 0 }, to: { opacity: 1 } },
        steam: { '0%,100%': { opacity: .4, transform: 'translateY(0)' }, '50%': { opacity: 1, transform: 'translateY(-2px)' } },
        onda: { '0%': { transform: 'scale(1)', opacity: .55 }, '100%': { transform: 'scale(1.9)', opacity: 0 } },
      },
      animation: {
        'slide-up': 'slide-up .25s ease-out',
        'slide-right': 'slide-right .2s ease-out',
        'fade-in': 'fade-in .2s ease-out',
        steam: 'steam 1.4s ease-in-out infinite',
        onda: 'onda 1.6s ease-out infinite',
        'onda-2': 'onda 1.6s ease-out .8s infinite',
      },
    },
  },
  plugins: [],
}
