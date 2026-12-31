/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: '#09090D',
        surface: '#111116',
        card: '#19191F',
        ink: '#F8FAFC',
        muted: '#9CA3AF',
        border: '#292930',
        positive: '#22C55E',
        negative: '#EF4444',
        accent: 'rgb(var(--accent) / <alpha-value>)',
        'accent-bright': 'rgb(var(--accent-bright) / <alpha-value>)',
        'accent-dark': 'rgb(var(--accent-dark) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 20px 50px -28px rgba(0, 0, 0, 0.9)',
        glow: '0 0 28px -8px rgb(var(--accent-bright) / 0.5)',
        'glow-sm': '0 0 16px -6px rgb(var(--accent-bright) / 0.55)',
        inset: 'inset 0 1px 0 0 rgba(255, 255, 255, 0.04)',
      },
      backgroundImage: {
        'accent-gradient': 'linear-gradient(135deg, rgb(var(--accent-dark)) 0%, rgb(var(--accent)) 50%, rgb(var(--accent-bright)) 100%)',
        'card-gradient': 'linear-gradient(160deg, rgba(255,255,255,0.045) 0%, rgba(255,255,255,0.01) 45%, rgba(255,255,255,0) 100%)',
        'grid-faint':
          'linear-gradient(rgba(255,255,255,0.028) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.028) 1px, transparent 1px)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        rise: {
          from: { opacity: '0', transform: 'translateY(18px) scale(0.985)', filter: 'blur(5px)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)', filter: 'blur(0)' },
        },
        'page-in': {
          from: { opacity: '0', transform: 'translateY(10px) scale(0.995)', filter: 'blur(6px)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)', filter: 'blur(0)' },
        },
        'drift-slow': {
          '0%, 100%': { transform: 'translate3d(0, 0, 0) scale(1)' },
          '33%': { transform: 'translate3d(4%, -4%, 0) scale(1.07)' },
          '66%': { transform: 'translate3d(-4%, 3%, 0) scale(0.95)' },
        },
        'float-soft': {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-9px)' },
        },
        'glow-breathe': {
          '0%, 100%': { opacity: '0.35' },
          '50%': { opacity: '0.75' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.97)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'slide-in-right': {
          from: { opacity: '0', transform: 'translateX(24px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        'pulse-soft': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.45' },
        },
        'ping-slow': {
          '0%': { transform: 'scale(1)', opacity: '0.5' },
          '75%, 100%': { transform: 'scale(1.9)', opacity: '0' },
        },
        'blink-dot': {
          '0%, 80%, 100%': { opacity: '0.25', transform: 'translateY(0)' },
          '40%': { opacity: '1', transform: 'translateY(-2px)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 0.35s ease-out both',
        'fade-up': 'fade-up 0.45s cubic-bezier(0.22, 1, 0.36, 1) both',
        rise: 'rise 0.6s cubic-bezier(0.22, 1, 0.36, 1) both',
        'page-in': 'page-in 0.5s cubic-bezier(0.22, 1, 0.36, 1) both',
        'scale-in': 'scale-in 0.24s cubic-bezier(0.22, 1, 0.36, 1) both',
        'slide-in-right': 'slide-in-right 0.36s cubic-bezier(0.22, 1, 0.36, 1) both',
        'drift-slow': 'drift-slow 26s ease-in-out infinite',
        'float-soft': 'float-soft 6s ease-in-out infinite',
        'glow-breathe': 'glow-breathe 5s ease-in-out infinite',
        shimmer: 'shimmer 1.6s infinite',
        'pulse-soft': 'pulse-soft 2.2s ease-in-out infinite',
        'ping-slow': 'ping-slow 2.4s cubic-bezier(0, 0, 0.2, 1) infinite',
        'blink-dot': 'blink-dot 1.2s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
