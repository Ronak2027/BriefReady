/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  safelist: ['btn-primary', 'btn-secondary', 'btn-danger', 'btn-danger-outline', 'btn-ghost'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        page: '#F8FAFC',
        ink: '#0F172A',
        muted: '#64748B',
        faint: '#94A3B8',
        line: '#E2E8F0',
        soft: '#F1F5F9',
        brand: { DEFAULT: '#4F46E5', hover: '#4338CA', tint: '#EEF2FF', ring: '#A5B4FC' },
        ok: { DEFAULT: '#10B981', tint: '#ECFDF5', ink: '#047857' },
        warn: { DEFAULT: '#F59E0B', tint: '#FFFBEB', ink: '#B45309' },
        bad: { DEFAULT: '#EF4444', tint: '#FEF2F2', ink: '#B91C1C' },
      },
      borderRadius: { card: '10px' },
      boxShadow: { card: '0 1px 2px rgba(15,23,42,0.04)', pop: '0 10px 30px rgba(15,23,42,0.12)' },
      keyframes: {
        pulseField: { '0%': { boxShadow: '0 0 0 0 rgba(79,70,229,.45)' }, '100%': { boxShadow: '0 0 0 10px rgba(79,70,229,0)' } },
        fadeUp: { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
      },
      animation: { pulseField: 'pulseField 1s ease-out 1', fadeUp: 'fadeUp .18s ease-out', },
    },
  },
  plugins: [],
};
