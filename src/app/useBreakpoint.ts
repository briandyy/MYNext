import { useMediaQuery } from '@mantine/hooks';

/**
 * Synchronous breakpoint hooks. Mantine's default reads the media query in an effect, so the first render after a
 * (re)mount reports "desktop" on phones and sheets briefly open at desktop size. This is a client-only app (no SSR),
 * so reading it during render is safe.
 */
export const usePhone = () => useMediaQuery('(max-width: 48em)', false, { getInitialValueInEffect: false });
