import { usePhone } from './useBreakpoint';
import { MantineProvider, localStorageColorSchemeManager } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { DatesProvider } from '@mantine/dates';
import { useTranslation } from 'react-i18next';
import { theme, cssVariablesResolver } from './theme';
import { StoreProvider } from './store';
import { UiProvider } from './ui';
import { Shell } from './Shell';
import { localeEntry } from './i18n';

const colorSchemeManager = localStorageColorSchemeManager({ key: 'mynext.appearance' });

export function App() {
  const { i18n } = useTranslation();
  const entry = localeEntry(i18n.language);
  const phone = usePhone(); // bottom of the screen is the tab bar and the assistant composer on phones
  return (
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} colorSchemeManager={colorSchemeManager} defaultColorScheme="auto">
      <DatesProvider settings={{ locale: entry.intl, firstDayOfWeek: entry.weekStartsOn as 0 | 1 | 2 | 3 | 4 | 5 | 6 }}>
        <Notifications position={phone ? 'top-center' : 'bottom-center'} limit={3} zIndex={4000} />
        <StoreProvider>
          <UiProvider>
            <Shell />
          </UiProvider>
        </StoreProvider>
      </DatesProvider>
    </MantineProvider>
  );
}
