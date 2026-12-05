import { usePhone } from '@/app/useBreakpoint';
import { Modal, UnstyledButton } from '@mantine/core';
import { CalendarPlus, CheckSquare, Footprints, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useUi } from '@/app/ui';
import classes from './Editor.module.css';

/** Quick Add: a short choice, then the relevant short form (PRD §4.3). */
export function AddMenu() {
  const { t } = useTranslation();
  const ui = useUi();
  const mobile = usePhone();
  const pick = (fn: () => void) => {
    ui.setAddMenuOpen(false);
    fn();
  };
  const items = [
    { icon: CalendarPlus, label: t('add.event'), hint: t('add.eventHint'), run: () => ui.openEditor({ kind: 'event' }) },
    { icon: CheckSquare, label: t('add.task'), hint: t('add.taskHint'), run: () => ui.openEditor({ kind: 'task' }) },
    { icon: Footprints, label: t('add.travel'), hint: t('add.travelHint'), run: () => ui.openEditor({ kind: 'journey' }) },
    { icon: Upload, label: t('add.import'), hint: t('add.importHint'), run: () => ui.openAssistant({ mode: 'import' }) },
  ];
  return (
    <Modal opened={ui.addMenuOpen} onClose={() => ui.setAddMenuOpen(false)} title={t('add.title')} size="sm" yOffset={mobile ? 'auto' : undefined} zIndex={1900}>
      <div className={classes.addList}>
        {items.map(({ icon: Icon, label, hint, run }, i) => (
          <UnstyledButton key={label} className={classes.addItem} onClick={() => pick(run)} data-autofocus={i === 0 || undefined}>
            <Icon size={20} strokeWidth={1.8} aria-hidden />
            <span>
              <span className={classes.addLabel}>{label}</span>
              <span className={classes.addHint}>{hint}</span>
            </span>
          </UnstyledButton>
        ))}
      </div>
    </Modal>
  );
}
