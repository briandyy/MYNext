import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { EventTarget, Task } from '@shared/contracts';

export type EditorState =
  | { kind: 'event'; target?: EventTarget; prefill?: { date?: string; start?: string; end?: string; allDay?: boolean; title?: string } }
  | { kind: 'task'; task?: Task; prefill?: { title?: string } }
  | { kind: 'journey'; eventId?: string; prefill?: { title?: string; origin?: string; destination?: string } }
  | { kind: 'details'; target: EventTarget }
  | null;

export interface AssistantRequest {
  prompt?: string;
  files?: File[];
  mode?: 'chat' | 'import';
  nonce: number;
}

interface UiValue {
  editor: EditorState;
  openEditor: (s: EditorState) => void;
  closeEditor: () => void;
  assistantOpen: boolean;
  assistantRequest: AssistantRequest | null;
  openAssistant: (r?: Omit<AssistantRequest, 'nonce'>) => void;
  closeAssistant: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
  addMenuOpen: boolean;
  setAddMenuOpen: (v: boolean) => void;
  /** Plan view's focused date (kept when the assistant opens/closes) */
  planDate: string | null;
  setPlanDate: (d: string | null) => void;
}

const Ctx = createContext<UiValue | null>(null);

export function UiProvider({ children }: { children: ReactNode }) {
  const [editor, setEditor] = useState<EditorState>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantRequest, setAssistantRequest] = useState<AssistantRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [planDate, setPlanDate] = useState<string | null>(null);

  const openAssistant = useCallback((r?: Omit<AssistantRequest, 'nonce'>) => {
    if (r && (r.prompt || r.files?.length || r.mode)) setAssistantRequest({ ...r, nonce: Date.now() });
    setAssistantOpen(true);
  }, []);
  const value = useMemo<UiValue>(
    () => ({
      editor,
      openEditor: setEditor,
      closeEditor: () => setEditor(null),
      assistantOpen,
      assistantRequest,
      openAssistant,
      closeAssistant: () => setAssistantOpen(false),
      settingsOpen,
      setSettingsOpen,
      addMenuOpen,
      setAddMenuOpen,
      planDate,
      setPlanDate,
    }),
    [editor, assistantOpen, assistantRequest, openAssistant, settingsOpen, addMenuOpen, planDate],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUi(): UiValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('UiProvider missing');
  return v;
}
