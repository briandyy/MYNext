import { useUi } from '@/app/ui';
import { EventEditor } from './EventEditor';
import { TaskEditor } from './TaskEditor';
import { EventDetails } from './EventDetails';
import { ManualJourneyForm } from '../explore/ManualJourneyForm';

/** Single host for editors so any view (Next / Plan / Explore / assistant) can open them over the current state. */
export function EditorHost() {
  const { editor, closeEditor } = useUi();
  if (!editor) return null;
  switch (editor.kind) {
    case 'event':
      return <EventEditor key={JSON.stringify(editor.target ?? editor.prefill ?? {})} target={editor.target} prefill={editor.prefill} onClose={closeEditor} />;
    case 'task':
      return <TaskEditor key={editor.task?.id ?? 'new'} task={editor.task} prefill={editor.prefill} onClose={closeEditor} />;
    case 'details':
      return <EventDetails target={editor.target} onClose={closeEditor} />;
    case 'journey':
      return <ManualJourneyForm eventId={editor.eventId} prefill={editor.prefill} onClose={closeEditor} />;
  }
}
