import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';

// Ink-blue scale; actual rendered colours come from tokens.css via the resolver below.
const ink: MantineColorsTuple = ['#eef2fd', '#dbe3fa', '#b5c5f3', '#8aa6ff', '#6688ea', '#4a6fe0', '#2d55d8', '#2447bd', '#1d3a9c', '#162d7a'];

export const theme = createTheme({
  primaryColor: 'ink',
  primaryShade: { light: 6, dark: 3 },
  colors: { ink },
  fontFamily: 'var(--mn-font)',
  headings: { fontFamily: 'var(--mn-font)', fontWeight: '650' },
  defaultRadius: 'sm',
  radius: { xs: '6px', sm: '8px', md: '10px', lg: '14px', xl: '18px' },
  fontSizes: { xs: '0.75rem', sm: '0.8125rem', md: '0.875rem', lg: '1rem', xl: '1.25rem' },
  focusRing: 'never', // global :focus-visible outline in global.css (consistent across Mantine + FullCalendar + custom)
  cursorType: 'pointer',
  components: {
    Button: {
      defaultProps: { radius: 'sm', fw: 550 },
      // filled primary buttons take their text colour from tokens (dark mode uses dark ink on a light accent)
      vars: (_t: unknown, props: { variant?: string; color?: string }) =>
        (!props.variant || props.variant === 'filled') && !props.color ? { root: { '--button-color': 'var(--mn-accent-ink)' } } : { root: {} },
    },
    ActionIcon: { defaultProps: { variant: 'subtle', color: 'gray', radius: 'sm' } },
    Modal: { defaultProps: { radius: 'lg', centered: true, overlayProps: { backgroundOpacity: 1, color: 'var(--mn-overlay)' } } },
    Drawer: { defaultProps: { overlayProps: { backgroundOpacity: 1, color: 'var(--mn-overlay)' } } },
    TextInput: { defaultProps: { radius: 'sm' } },
    Tooltip: { defaultProps: { openDelay: 400, withArrow: false } },
    Menu: { defaultProps: { radius: 'sm', shadow: 'md' } },
    // Dropdowns render in a portal above every modal/drawer layer (modals use z 1500–3000, toasts 4000).
    // bottom-start: Mantine computes the first position before `width="target"` applies, so a centred placement
    // lands half a field to the right inside full-screen mobile sheets.
    Popover: { defaultProps: { radius: 'sm', shadow: 'md', zIndex: 3500, position: 'bottom-start' } },
    Combobox: { defaultProps: { zIndex: 3500, position: 'bottom-start' } },
    SegmentedControl: { defaultProps: { radius: 'sm' } },
  },
});

const shared = {
  '--mantine-color-body': 'var(--mn-canvas)',
  '--mantine-color-text': 'var(--mn-text)',
  '--mantine-color-dimmed': 'var(--mn-text-muted)',
  '--mantine-color-placeholder': 'var(--mn-text-faint)',
  '--mantine-color-default': 'var(--mn-surface)',
  '--mantine-color-default-hover': 'var(--mn-surface-2)',
  '--mantine-color-default-color': 'var(--mn-text)',
  '--mantine-color-default-border': 'var(--mn-border-strong)',
  '--mantine-primary-color-filled': 'var(--mn-accent)',
  '--mantine-primary-color-filled-hover': 'var(--mn-accent-hover)',
  '--mantine-primary-color-light': 'var(--mn-accent-soft)',
  '--mantine-primary-color-light-hover': 'var(--mn-accent-soft)',
  '--mantine-primary-color-light-color': 'var(--mn-accent)',
  '--mantine-primary-color-contrast': 'var(--mn-accent-ink)',
  '--mantine-color-anchor': 'var(--mn-accent)',
  '--mantine-color-error': 'var(--mn-danger)',
};

export const cssVariablesResolver: CSSVariablesResolver = () => ({ variables: {}, light: shared, dark: shared });
