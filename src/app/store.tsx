import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { notifications } from '@mantine/notifications';
import { Button, Group, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { ChangeSet, PlanProposal, Preferences, Workspace, WorkspaceAction } from '@shared/contracts';
import { applyActions, applyProposal as applyProposalTx, newId, TransactionError, undoLatest, type FormatCtx } from '@shared/domain';
import { loadWorkspace, saveWorkspace, STORAGE_KEY, migrate } from '@/data/storage';
import { localeEntry } from './i18n';

export type CommitResult = { ok: true; changeSet: ChangeSet } | { ok: false; code: TransactionError['code'] | 'UNKNOWN'; detail?: string };

interface StoreValue {
  ws: Workspace;
  nowMs: number;
  fmt: FormatCtx;
  weekStartsOn: number;
  recovered: boolean;
  commit: (actions: WorkspaceAction[], o?: { proposalId?: string; message?: string; silent?: boolean }) => CommitResult;
  applyProposal: (p: PlanProposal, o?: { message?: string }) => CommitResult;
  undo: () => CommitResult;
  replaceWorkspace: (ws: Workspace) => void;
  setPreferences: (patch: Partial<Preferences>) => void;
}

const Ctx = createContext<StoreValue | null>(null);

let toastSeq = 0;

export function StoreProvider({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const initial = useRef(loadWorkspace());
  const [ws, setWs] = useState<Workspace>(initial.current.workspace);
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const [nowMs, setNow] = useState(() => Date.now());

  // clock: ticks every 15s; recomputed on visibility return (no stale countdowns after sleep)
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 15000);
    const vis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);

  // another tab changed the workspace → adopt it (pending proposals become stale by revision)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      try {
        setWs(migrate(JSON.parse(e.newValue)));
      } catch {
        /* ignore unreadable */
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const persist = useCallback((next: Workspace) => {
    wsRef.current = next;
    saveWorkspace(next);
    setWs(next);
  }, []);

  const undoRef = useRef<() => CommitResult>(() => ({ ok: false, code: 'UNKNOWN' }));

  const toast = useCallback(
    (message: string, withUndo: boolean) => {
      const id = `chg-${++toastSeq}`;
      notifications.show({
        id,
        message: (
          <Group justify="space-between" wrap="nowrap" gap="sm">
            <Text size="sm">{message}</Text>
            {withUndo && (
              <Button
                size="compact-sm"
                variant="subtle"
                onClick={() => {
                  undoRef.current();
                  notifications.hide(id);
                }}
              >
                {t('common.undo')}
              </Button>
            )}
          </Group>
        ),
        autoClose: 6000,
        withCloseButton: true,
      });
    },
    [t],
  );

  const fail = useCallback(
    (e: unknown): CommitResult => {
      const code = e instanceof TransactionError ? e.code : 'UNKNOWN';
      const detail = e instanceof Error ? e.message : String(e);
      if (import.meta.env.DEV) console.warn('[transaction]', detail);
      notifications.show({ color: 'red', message: t(`errors.tx.${code}`), autoClose: 7000 });
      return { ok: false, code, detail };
    },
    [t],
  );

  const commit = useCallback<StoreValue['commit']>(
    (actions, o) => {
      try {
        const res = applyActions(wsRef.current, actions, { now: new Date().toISOString(), newId, ...(o?.proposalId ? { proposalId: o.proposalId } : {}) });
        persist(res.workspace);
        if (!o?.silent) toast(o?.message ?? t('toast.saved'), true);
        return { ok: true, changeSet: res.changeSet };
      } catch (e) {
        return fail(e);
      }
    },
    [persist, toast, fail, t],
  );

  const applyProposal = useCallback<StoreValue['applyProposal']>(
    (p, o) => {
      try {
        const res = applyProposalTx(wsRef.current, p, { now: new Date().toISOString(), newId });
        persist(res.workspace);
        toast(o?.message ?? t('toast.applied'), true);
        return { ok: true, changeSet: res.changeSet };
      } catch (e) {
        return fail(e);
      }
    },
    [persist, toast, fail, t],
  );

  const undo = useCallback((): CommitResult => {
    try {
      const res = undoLatest(wsRef.current, { now: new Date().toISOString(), newId });
      persist(res.workspace);
      notifications.show({ message: t('toast.undone'), autoClose: 3000 });
      return { ok: true, changeSet: res.changeSet };
    } catch (e) {
      return fail(e);
    }
  }, [persist, fail, t]);
  undoRef.current = undo;

  const replaceWorkspace = useCallback(
    (next: Workspace) => {
      persist({ ...next, revision: Math.max(next.revision, wsRef.current.revision) + 1 });
    },
    [persist],
  );

  const setPreferences = useCallback(
    (patch: Partial<Preferences>) => {
      commit([{ type: 'UPDATE_PREFERENCES', patch }], { silent: true });
    },
    [commit],
  );

  const entry = localeEntry(i18n.language);
  const fmt = useMemo<FormatCtx>(() => ({ locale: entry.intl, timeLocale: entry.timeLocale, timezone: ws.preferences.timezone }), [entry.intl, entry.timeLocale, ws.preferences.timezone]);

  const value = useMemo<StoreValue>(
    () => ({ ws, nowMs, fmt, weekStartsOn: entry.weekStartsOn, recovered: initial.current.recovered, commit, applyProposal, undo, replaceWorkspace, setPreferences }),
    [ws, nowMs, fmt, entry.weekStartsOn, commit, applyProposal, undo, replaceWorkspace, setPreferences],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): StoreValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('StoreProvider missing');
  return v;
}
