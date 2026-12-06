import { usePhone } from '@/app/useBreakpoint';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Button, Checkbox, Drawer, Group, Loader, Modal, Progress, Stack, Textarea, TextInput, UnstyledButton } from '@mantine/core';
import { ArrowLeft, ArrowUp, Check, FileText, History, Image as ImageIcon, Paperclip, Pencil, RotateCcw, SquarePen, Table, Trash2, CalendarDays, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Action, ExtractedCandidate, ImportIntent, ReviewedDocumentContext, Workspace, WorkspaceSnapshot } from '@shared/contracts';
import { IMPORT_LIMITS } from '@shared/contracts';
import { formatClock, formatLocalDate, guardProposal, localDateOf, newId, parseCsv, parseIcs, eventsInRange, type FormatCtx } from '@shared/domain';
import { useStore } from '@/app/store';
import { useUi } from '@/app/ui';
import { useRoute } from '@/app/router';
import { api } from '@/data/api';
import { Mascot } from '@/components/Mascot';
import { SourceBadge } from '@/components/SourceBadge';
import { ProposalReview } from './ProposalReview';
import { CandidateReview } from './CandidateReview';
import { expandProposal } from './expand';
import { closePdf, formatBytes, imageThumb, openPdf, pagePayload, pdfThumb, sniffKind, type PendingDoc } from './documents';
import { loadChats, MAX_TITLE, placeholderTitle, saveChats, type Chat, type Msg } from './history';
import classes from './Assistant.module.css';

/** Minimized snapshot for the AI endpoint: no notes, no coordinates, bounded window (PRD §11). */
function snapshot(ws: Workspace, nowMs: number): WorkspaceSnapshot {
  const from = new Date(nowMs - 7 * 86400000).toISOString();
  const to = new Date(nowMs + 42 * 86400000).toISOString();
  const evIds = new Set(eventsInRange(ws, from, to).map((e) => e.id));
  const events = ws.events.filter((e) => evIds.has(e.id)).slice(0, 400).map(({ notes: _n, ...e }) => e);
  const series = ws.series.slice(0, 100).map((s) => ({ ...s, template: (({ notes: _n, ...rest }) => rest)(s.template) }));
  const tasks = ws.tasks.filter((x) => x.status === 'open').slice(0, 300).map(({ notes: _n, ...x }) => x);
  return { revision: ws.revision, events, series, tasks, allowedIds: [...events.map((e) => e.id), ...series.map((s) => s.id), ...tasks.map((x) => x.id)].slice(0, 1000) };
}

function intentOf(text: string): ImportIntent {
  const s = text.toLowerCase();
  if (!s.trim()) return 'add';
  if (/replace|ganti|gantikan|替换/.test(s)) return 'replace';
  if (/compare|bandingkan|比较|update|kemas ?kini|perbarui|更新|revis/.test(s)) return 'reconcile';
  if (/cancel|batal|取消/.test(s)) return 'cancel';
  if (/plan|rancang|rencana|安排|计划|around/.test(s)) return 'planAround';
  if (/^(add|tambah|添加)\b/.test(s)) return 'add';
  return 'unspecified';
}

export default function AssistantPanel() {
  const { t, i18n } = useTranslation();
  const ui = useUi();
  const { dest } = useRoute();
  const { ws, nowMs, fmt, applyProposal, commit } = useStore();
  const mobile = usePhone();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [docs, setDocs] = useState<PendingDoc[]>([]);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState<null | { resolve: (ok: boolean) => void; pages: number }>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const handled = useRef<number | null>(null);
  const fixture = api().mode === 'fixture';

  // ---------- saved conversations (local only) ----------
  const [chats, setChats] = useState<Chat[]>(() => loadChats());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const skipSave = useRef(false); // set when msgs are replaced by switching chats (not new activity)
  const titleAsked = useRef(new Set<string>());

  const push = useCallback((m: Msg) => setMsgs((ms) => [...ms, m]), []);
  const patch = useCallback((id: string, p: Partial<Msg>) => setMsgs((ms) => ms.map((m) => (m.id === id ? ({ ...m, ...p } as Msg) : m))), []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [msgs]);
  useEffect(() => () => docs.forEach((d) => d.kind === 'pdf' && closePdf(d.id)), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Every change to the visible conversation is saved; the first user message creates the chat and asks once
  // for a short AI title (the placeholder is the first words until then; a user rename always wins).
  useEffect(() => {
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    const first = msgs.find((m): m is Extract<Msg, { role: 'user' }> => m.role === 'user');
    if (!first) return;
    const chatId = activeId ?? newId('chat');
    if (!activeId) setActiveId(chatId);
    const now = Date.now();
    setChats((prev) => {
      const exists = prev.some((c) => c.id === chatId);
      const next = exists
        ? prev.map((c) => (c.id === chatId ? { ...c, msgs, updatedAt: now } : c))
        : [{ id: chatId, title: placeholderTitle(first.text, first.files) || t('assistant.untitled'), titleSource: 'auto' as const, createdAt: now, updatedAt: now, msgs }, ...prev];
      return saveChats(next);
    });
    if (!titleAsked.current.has(chatId) && first.text.trim()) {
      titleAsked.current.add(chatId);
      void api()
        .aiTitle({ text: first.text.slice(0, 500), locale: i18n.language })
        .then((r) => {
          if (!r.ok) return;
          setChats((prev) => saveChats(prev.map((c) => (c.id === chatId && c.titleSource !== 'user' ? { ...c, title: r.data.title.slice(0, MAX_TITLE), titleSource: 'ai' as const } : c))));
        })
        .catch(() => undefined);
    }
  }, [msgs]); // eslint-disable-line react-hooks/exhaustive-deps

  const newChat = useCallback(() => {
    if (busy) return;
    skipSave.current = true;
    setMsgs([]);
    setActiveId(null);
    setView('chat');
  }, [busy]);

  const openChat = useCallback(
    (c: Chat) => {
      if (busy) return;
      setView('chat');
      if (c.id === activeId) return;
      skipSave.current = true;
      setMsgs([...c.msgs]);
      setActiveId(c.id);
    },
    [busy, activeId],
  );

  const renameChat = (id: string, title: string) => {
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
    if (!clean) return;
    setChats((prev) => saveChats(prev.map((c) => (c.id === id ? { ...c, title: clean, titleSource: 'user' as const } : c))));
  };

  const deleteChat = (id: string) => {
    setChats((prev) => saveChats(prev.filter((c) => c.id !== id)));
    if (id === activeId) {
      skipSave.current = true;
      setMsgs([]);
      setActiveId(null);
    }
  };

  const clearChats = () => {
    setChats(saveChats([]));
    skipSave.current = true;
    setMsgs([]);
    setActiveId(null);
  };

  // ---------- attachments ----------
  const addFiles = useCallback(
    async (files: File[]) => {
      const next: PendingDoc[] = [];
      for (const file of files) {
        const id = newId('doc');
        const base: PendingDoc = { id, file, kind: 'image', name: file.name || t('import.pasted'), size: file.size, pageCount: 1, selectedPages: [1], thumbs: {} };
        if (file.size > IMPORT_LIMITS.maxOriginalBytesPerTurn) {
          next.push({ ...base, error: t('import.tooLarge', { max: formatBytes(IMPORT_LIMITS.maxOriginalBytesPerTurn) }) });
          continue;
        }
        const kind = await sniffKind(file);
        if (!kind) {
          next.push({ ...base, error: t('import.unsupported') });
          continue;
        }
        next.push({ ...base, kind });
      }
      setDocs((d) => [...d, ...next].slice(0, 5));
      // thumbnails + page counts, sequentially to bound memory
      for (const d of next) {
        if (d.error) continue;
        try {
          if (d.kind === 'pdf') {
            const doc = await openPdf(d.id, d.file);
            const count = doc.numPages;
            const pages = Array.from({ length: Math.min(count, IMPORT_LIMITS.maxPagesPerTurn) }, (_, i) => i + 1);
            setDocs((ds) => ds.map((x) => (x.id === d.id ? { ...x, pageCount: count, selectedPages: pages } : x)));
            for (const p of Array.from({ length: Math.min(count, 12) }, (_, i) => i + 1)) {
              const url = await pdfThumb(d.id, d.file, p);
              setDocs((ds) => ds.map((x) => (x.id === d.id ? { ...x, thumbs: { ...x.thumbs, [p]: url } } : x)));
            }
          } else if (d.kind === 'image') {
            const url = await imageThumb(d.file);
            setDocs((ds) => ds.map((x) => (x.id === d.id ? { ...x, thumbs: { 1: url } } : x)));
          }
        } catch {
          setDocs((ds) => ds.map((x) => (x.id === d.id ? { ...x, error: t('import.unreadable') } : x)));
        }
      }
    },
    [t],
  );

  const removeDoc = (id: string) => {
    closePdf(id);
    setDocs((d) => d.filter((x) => x.id !== id));
  };
  const togglePage = (id: string, p: number) =>
    setDocs((ds) =>
      ds.map((d) => {
        if (d.id !== id) return d;
        const has = d.selectedPages.includes(p);
        return { ...d, selectedPages: has ? d.selectedPages.filter((x) => x !== p) : [...d.selectedPages, p].sort((a, b) => a - b) };
      }),
    );

  const visionPages = docs.filter((d) => !d.error && (d.kind === 'pdf' || d.kind === 'image')).reduce((n, d) => n + d.selectedPages.length, 0);
  const totalBytes = docs.reduce((n, d) => n + (d.error ? 0 : d.size), 0);
  const overLimit = visionPages > IMPORT_LIMITS.maxPagesPerTurn || totalBytes > IMPORT_LIMITS.maxOriginalBytesPerTurn;

  // ---------- AI command ----------
  const runCommand = useCallback(
    async (command: string, documentContext?: ReviewedDocumentContext) => {
      setBusy(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const r = await api().aiCommand(
        {
          revision: ws.revision,
          context: snapshot(ws, nowMs),
          command,
          now: new Date().toISOString(),
          locale: i18n.language,
          timezone: fmt.timezone,
          strategy: ws.preferences.strategy,
          ...(documentContext ? { documentContext } : {}),
          conversation: msgs
            .filter((m): m is Extract<Msg, { role: 'user' }> => m.role === 'user')
            .slice(-6)
            .map((m) => ({ role: 'user' as const, text: m.text.slice(0, 2000) })),
        },
        ctrl.signal,
      );
      setBusy(false);
      if (!r.ok) {
        push({ id: newId('m'), role: 'error', text: t(`errors.api.${r.error.code}`), ...(r.error.retryable ? { retry: () => runCommand(command, documentContext) } : {}) });
        return;
      }
      const g = guardProposal(ws, r.data);
      if ('error' in g) {
        push({ id: newId('m'), role: 'error', text: t(`errors.tx.${g.error}`), retry: () => runCommand(command, documentContext) });
        return;
      }
      const expanded = expandProposal(ws, g.proposal, new Date().toISOString());
      if ('error' in expanded) {
        push({ id: newId('m'), role: 'error', text: t(`errors.tx.${expanded.error}`) });
        return;
      }
      const p = expanded;
      push({
        id: newId('m'),
        role: 'assistant',
        text: p.explanation,
        ...(p.actions.length ? { proposal: p } : {}),
        ...(p.clarification ? { clarification: { ...p.clarification, base: command } } : {}),
      });
      if (g.issues.length) push({ id: newId('m'), role: 'error', text: t('assistant.droppedActions', { count: g.issues.length }) });
    },
    [ws, nowMs, i18n.language, fmt.timezone, msgs, push, t],
  );

  // ---------- document turn ----------
  const askConsent = (pages: number) => new Promise<boolean>((resolve) => setConsent({ resolve, pages }));

  const runDocuments = useCallback(
    async (prompt: string, turnDocs: PendingDoc[]) => {
      const intent = intentOf(prompt);
      const candidates: ExtractedCandidate[] = [];
      const ctxDocs: ReviewedDocumentContext['documents'] = [];
      let incomplete = false;
      let usedVision = false;
      let usedLocal = false;

      // local formats first — never sent anywhere
      for (const d of turnDocs.filter((x) => x.kind === 'ics' || x.kind === 'csv')) {
        const txt = await d.file.text();
        const res = d.kind === 'ics' ? parseIcs(txt, d.id, fmt.timezone) : parseCsv(txt, d.id);
        candidates.push(...res.candidates);
        ctxDocs.push({ documentId: d.id, label: d.name.slice(0, 120), selectedPages: [1], processedPages: [1], complete: true });
        usedLocal = true;
        if (res.warnings.length) push({ id: newId('m'), role: 'error', text: res.warnings.map((w) => t(`import.warn.${w.code}`, { ...(w.params ?? {}), defaultValue: w.code })).join(' · ') });
      }

      const visual = turnDocs.filter((x) => x.kind === 'pdf' || x.kind === 'image');
      const total = visual.reduce((n, d) => n + d.selectedPages.length, 0);
      if (total > 0) {
        const ok = await askConsent(total);
        if (!ok) {
          push({ id: newId('m'), role: 'error', text: t('import.consentDeclined') });
          if (!candidates.length) return;
        } else {
          usedVision = true;
          const ctrl = new AbortController();
          abortRef.current = ctrl;
          const pid = newId('m');
          push({ id: pid, role: 'progress', label: t('import.reading', { done: 0, total }), done: 0, total, failed: [], cancel: () => ctrl.abort() });
          let done = 0;
          const failed: number[] = [];
          if (fixture) {
            const { registerFixtureDocument } = await import('@/data/fixtures/vision');
            visual.forEach((d) => registerFixtureDocument(d.id, d.name));
          }
          for (const d of visual) {
            const processed: number[] = [];
            for (const p of d.selectedPages) {
              if (ctrl.signal.aborted) break;
              patch(pid, { label: t('import.readingPage', { page: p, name: d.name, done: done + 1, total }) } as Partial<Msg>);
              try {
                const page = await pagePayload(d, p);
                let r = await api().interpretImport({ consent: true, documentId: d.id, pages: [page], locale: i18n.language, timezone: fmt.timezone }, ctrl.signal);
                if (!r.ok && r.error.retryable && !ctrl.signal.aborted) r = await api().interpretImport({ consent: true, documentId: d.id, pages: [page], locale: i18n.language, timezone: fmt.timezone }, ctrl.signal);
                if (r.ok) {
                  candidates.push(...r.data.candidates);
                  processed.push(p);
                  for (const w of r.data.warnings) if (w.code === 'EMBEDDED_INSTRUCTION_IGNORED') push({ id: newId('m'), role: 'error', text: t('import.injectionIgnored') });
                } else failed.push(p);
              } catch {
                failed.push(p);
              }
              done++;
              patch(pid, { done, failed: [...failed] } as Partial<Msg>);
            }
            const complete = processed.length === d.selectedPages.length && d.selectedPages.length === Math.min(d.pageCount, IMPORT_LIMITS.maxPagesPerTurn) && d.pageCount <= IMPORT_LIMITS.maxPagesPerTurn;
            if (!complete) incomplete = true;
            ctxDocs.push({ documentId: d.id, label: d.name.slice(0, 120), selectedPages: d.selectedPages, processedPages: processed, complete });
          }
          patch(pid, { label: ctrl.signal.aborted ? t('import.cancelled', { done, total }) : failed.length ? t('import.partial', { done: done - failed.length, total }) : t('import.readAll', { total }), cancel: undefined } as Partial<Msg>);
        }
      }

      if (!candidates.length) {
        push({ id: newId('m'), role: 'assistant', text: t('import.nothingFound') });
        return;
      }
      const sourceKind = usedVision ? (fixture ? 'demoExtraction' : 'live') : usedLocal ? 'local' : 'local';
      if (intent === 'add' || intent === 'unspecified') {
        push({ id: newId('m'), role: 'candidates', candidates, intent: 'add', sourceKind, incomplete, docs: ctxDocs, prompt });
      } else {
        await runCommand(prompt, { documents: ctxDocs, candidates: candidates.slice(0, IMPORT_LIMITS.maxCandidatesPerDocument), intent });
      }
    },
    [fmt.timezone, i18n.language, fixture, push, patch, runCommand, t],
  );

  // ---------- send ----------
  const send = useCallback(
    async (overrideText?: string) => {
      const prompt = (overrideText ?? text).trim();
      const turnDocs = docs.filter((d) => !d.error);
      if (!prompt && !turnDocs.length) return;
      if (overLimit && !overrideText) return;
      push({ id: newId('m'), role: 'user', text: prompt, files: turnDocs.map((d) => ({ name: d.name, kind: d.kind })) });
      setText('');
      setDocs([]);
      if (turnDocs.length) await runDocuments(prompt, turnDocs);
      else await runCommand(prompt);
      turnDocs.forEach((d) => d.kind === 'pdf' && closePdf(d.id));
    },
    [text, docs, overLimit, push, runDocuments, runCommand],
  );

  // handle requests from other views (chips, Add → Import, files)
  useEffect(() => {
    const r = ui.assistantRequest;
    if (!r || handled.current === r.nonce) return;
    handled.current = r.nonce;
    if (r.files?.length) addFiles(r.files);
    if (r.mode === 'import' && !r.files?.length) setTimeout(() => fileRef.current?.click(), 50);
    if (r.prompt) void send(r.prompt);
  }, [ui.assistantRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  const suggestions = useMemo(() => {
    const k = dest === 'plan' ? ['planWeek', 'blockStudy', 'prioritiseWeek'] : dest === 'explore' ? ['tripKlcc', 'planWeek', 'missedClass'] : ['moveTomorrow', 'missedClass', 'planWeek'];
    return k.map((x) => t(`assistant.prompts.${x}`));
  }, [dest, t]);

  const onPaste = (e: React.ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  };

  const today = localDateOf(nowMs, fmt.timezone);
  void today;

  return (
    <Drawer.Root opened={ui.assistantOpen} onClose={ui.closeAssistant} position={mobile ? 'bottom' : 'right'} size={mobile ? '100%' : 460} zIndex={1800} trapFocus classNames={{ content: classes.drawerContent, body: classes.drawerBody }}>
      <Drawer.Overlay backgroundOpacity={1} color="var(--mn-overlay)" />
      <Drawer.Content aria-label={t('assistant.title')}>
      <Drawer.Body>
      <div
        className={classes.root}
        data-dragging={dragging || undefined}
        onDragOver={(e) => {
          if ([...e.dataTransfer.types].includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles([...e.dataTransfer.files]);
        }}
      >
        <header className={classes.head}>
          <Mascot state="ready" size={34} />
          <div className={classes.headText}>
            <strong>{t('assistant.title')}</strong>
            {fixture ? <SourceBadge kind="demoAssistant" /> : <span className={classes.fine}>{t('assistant.subtitle')}</span>}
          </div>
          <ActionIcon size={40} aria-label={t('assistant.history')} title={t('assistant.history')} onClick={() => setView((v) => (v === 'history' ? 'chat' : 'history'))} disabled={busy} data-active={view === 'history' || undefined}>
            <History size={19} />
          </ActionIcon>
          <ActionIcon size={40} aria-label={t('assistant.newChat')} title={t('assistant.newChat')} onClick={newChat} disabled={busy || (msgs.length === 0 && view === 'chat')}>
            <SquarePen size={18} />
          </ActionIcon>
          <ActionIcon size={40} aria-label={t('common.close')} onClick={ui.closeAssistant}>
            <X size={20} />
          </ActionIcon>
        </header>

        {view === 'history' && (
          <HistoryList chats={chats} activeId={activeId} fmt={fmt} onBack={() => setView('chat')} onOpen={openChat} onRename={renameChat} onDelete={deleteChat} onClear={clearChats} />
        )}

        <div className={classes.list} ref={listRef} aria-live="polite" hidden={view === 'history'}>
          {msgs.length === 0 && (
            <div className={classes.welcome}>
              <Mascot state="rest" size={96} />
              <p className={classes.welcomeTitle}>{t('assistant.welcome')}</p>
              <p className={classes.fine}>{fixture ? t('assistant.demoNote') : t('assistant.reviewNote')}</p>
              <div className={classes.chips}>
                {suggestions.map((s) => (
                  <UnstyledButton key={s} className={classes.chip} onClick={() => send(s)}>
                    {s}
                  </UnstyledButton>
                ))}
                <UnstyledButton className={classes.chip} onClick={() => fileRef.current?.click()}>
                  <Paperclip size={14} aria-hidden /> {t('assistant.prompts.importTimetable')}
                </UnstyledButton>
              </div>
            </div>
          )}
          {msgs.map((m) => {
            switch (m.role) {
              case 'user':
                return (
                  <div key={m.id} className={classes.user}>
                    {m.files.length > 0 && (
                      <div className={classes.userFiles}>
                        {m.files.map((f, i) => (
                          <span key={i} className={classes.fileTag}>
                            <FileIcon kind={f.kind} /> {f.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.text && <p>{m.text}</p>}
                  </div>
                );
              case 'assistant':
                return (
                  <div key={m.id} className={classes.bot}>
                    {m.text && <p className={classes.botText}>{m.text}</p>}
                    {m.clarification && (
                      <div>
                        <p className={classes.botText}>{m.clarification.question}</p>
                        {m.clarification.options && (
                          <div className={classes.chips}>
                            {m.clarification.options.map((o) => (
                              <UnstyledButton key={o} className={classes.chip} onClick={() => send(`${m.clarification!.base} ${o}`)} disabled={busy}>
                                {o}
                              </UnstyledButton>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {m.proposal && (
                      <ProposalReview
                        proposal={m.proposal}
                        applied={m.applied}
                        onDiscard={() => patch(m.id, { proposal: undefined, text: t('assistant.discarded') } as Partial<Msg>)}
                        onApply={(p) => {
                          const r = applyProposal(p, { message: t('toast.applied') });
                          if (r.ok) patch(m.id, { applied: true } as Partial<Msg>);
                        }}
                      />
                    )}
                    {m.applied && <p className={classes.fine}>{t('assistant.appliedNote')}</p>}
                  </div>
                );
              case 'error':
                return (
                  <div key={m.id} className={classes.err} role="alert">
                    <Mascot state="concern" size={28} />
                    <span>{m.text}</span>
                    {m.retry && (
                      <Button size="compact-xs" variant="default" leftSection={<RotateCcw size={12} />} onClick={m.retry}>
                        {t('common.retry')}
                      </Button>
                    )}
                  </div>
                );
              case 'progress':
                return (
                  <div key={m.id} className={classes.progress}>
                    <span>{m.label}</span>
                    <Progress value={(m.done / m.total) * 100} size="sm" aria-label={m.label} />
                    {m.failed.length > 0 && <span className={classes.fine}>{t('import.failedPages', { pages: m.failed.join(', ') })}</span>}
                    {m.cancel && (
                      <Button size="compact-xs" variant="subtle" color="gray" onClick={m.cancel}>
                        {t('common.cancel')}
                      </Button>
                    )}
                  </div>
                );
              case 'candidates':
                return (
                  <CandidateReview
                    key={m.id}
                    candidates={m.candidates}
                    intent={m.intent}
                    sourceKind={m.sourceKind}
                    incomplete={m.incomplete}
                    applied={m.applied}
                    onDiscard={() => setMsgs((ms) => ms.filter((x) => x.id !== m.id))}
                    onApply={(actions: Action[]) => {
                      const r = commit(actions, { message: t('toast.imported', { count: actions.length }) });
                      if (r.ok) patch(m.id, { applied: true } as Partial<Msg>);
                    }}
                    onAskTapir={(cands) => runCommand(m.prompt || t('import.defaultAsk'), { documents: m.docs, candidates: cands, intent: 'reconcile' })}
                  />
                );
            }
          })}
          {busy && (
            <div className={classes.thinking}>
              <Loader size="xs" type="dots" /> {t('assistant.thinking')}
              <Button size="compact-xs" variant="subtle" color="gray" onClick={() => abortRef.current?.abort()}>
                {t('common.cancel')}
              </Button>
            </div>
          )}
        </div>

        <div className={classes.composer} hidden={view === 'history'}>
          {docs.length > 0 && (
            <div className={classes.attachments}>
              {docs.map((d) => (
                <div key={d.id} className={classes.att} data-error={!!d.error || undefined}>
                  <div className={classes.attHead}>
                    <FileIcon kind={d.kind} />
                    <span className={classes.attName}>{d.name}</span>
                    <span className={classes.fine}>{formatBytes(d.size)}{d.kind === 'pdf' && !d.error ? ` · ${t('import.pages', { count: d.pageCount })}` : ''}</span>
                    <ActionIcon size={28} aria-label={t('common.remove')} onClick={() => removeDoc(d.id)}>
                      <X size={14} />
                    </ActionIcon>
                  </div>
                  {d.error && <span className={classes.attErr}>{d.error}</span>}
                  {!d.error && d.kind === 'pdf' && (
                    <div className={classes.pages}>
                      {Array.from({ length: Math.min(d.pageCount, 12) }, (_, i) => i + 1).map((p) => (
                        <label key={p} className={classes.page} data-selected={d.selectedPages.includes(p) || undefined}>
                          {d.thumbs[p] ? <img src={d.thumbs[p]} alt={t('import.page', { n: p })} /> : <span className={classes.pageStub} />}
                          <Checkbox size="xs" checked={d.selectedPages.includes(p)} onChange={() => togglePage(d.id, p)} label={p} />
                        </label>
                      ))}
                      {d.pageCount > 12 && <span className={classes.fine}>{t('import.morePages', { count: d.pageCount - 12 })}</span>}
                    </div>
                  )}
                  {!d.error && d.kind === 'image' && d.thumbs[1] && <img className={classes.imgThumb} src={d.thumbs[1]} alt={d.name} />}
                  {!d.error && (d.kind === 'ics' || d.kind === 'csv') && <span className={classes.fine}>{t('import.localParse')}</span>}
                </div>
              ))}
              {overLimit && <p className={classes.attErr}>{t('import.overLimit', { pages: IMPORT_LIMITS.maxPagesPerTurn, size: formatBytes(IMPORT_LIMITS.maxOriginalBytesPerTurn) })}</p>}
            </div>
          )}
          <div className={classes.inputRow}>
            <ActionIcon size={40} aria-label={t('assistant.attach')} onClick={() => fileRef.current?.click()}>
              <Paperclip size={19} />
            </ActionIcon>
            <Textarea
              className={classes.input}
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              onPaste={onPaste}
              placeholder={docs.length ? t('assistant.placeholderDocs') : t('assistant.placeholder')}
              autosize
              minRows={1}
              maxRows={5}
              maxLength={2000}
              aria-label={t('assistant.inputLabel')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              data-autofocus
            />
            <ActionIcon size={40} variant="filled" aria-label={t('assistant.send')} onClick={() => send()} disabled={busy || (!text.trim() && !docs.some((d) => !d.error)) || overLimit}>
              <ArrowUp size={19} />
            </ActionIcon>
          </div>
          <p className={classes.fine}>{t('assistant.footer')}</p>
          <input
            ref={fileRef}
            type="file"
            hidden
            multiple
            accept={[...IMPORT_LIMITS.acceptedExtensions, 'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/calendar', 'text/csv'].join(',')}
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = '';
              if (files.length) addFiles(files);
            }}
          />
        </div>
        {dragging && <div className={classes.dropHint}>{t('assistant.dropHere')}</div>}
      </div>
      </Drawer.Body>
      </Drawer.Content>

      <Modal opened={!!consent} onClose={() => { consent?.resolve(false); setConsent(null); }} title={t('import.consentTitle')} size="sm" zIndex={2600}>
        <Stack gap="md">
          <p className={classes.p}>{fixture ? t('import.consentFixture', { count: consent?.pages ?? 0 }) : t('import.consentLive', { count: consent?.pages ?? 0 })}</p>
          <Group justify="flex-end" gap={8}>
            <Button variant="default" onClick={() => { consent?.resolve(false); setConsent(null); }}>
              {t('common.notNow')}
            </Button>
            <Button onClick={() => { consent?.resolve(true); setConsent(null); }}>{t('import.consentYes')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Drawer.Root>
  );
}

function FileIcon({ kind }: { kind: PendingDoc['kind'] }) {
  const I = kind === 'pdf' ? FileText : kind === 'image' ? ImageIcon : kind === 'ics' ? CalendarDays : Table;
  return <I size={14} aria-hidden />;
}

function HistoryList({
  chats,
  activeId,
  fmt,
  onBack,
  onOpen,
  onRename,
  onDelete,
  onClear,
}: {
  chats: Chat[];
  activeId: string | null;
  fmt: FormatCtx;
  onBack: () => void;
  onOpen: (c: Chat) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const when = (ms: number) => `${formatLocalDate(localDateOf(ms, fmt.timezone), fmt.locale, { day: 'numeric', month: 'short' })} · ${formatClock(ms, fmt)}`;
  const save = (id: string) => {
    onRename(id, draft);
    setEditing(null);
  };

  return (
    <div className={classes.list} aria-label={t('assistant.history')}>
      <div className={classes.historyHead}>
        <Button variant="subtle" color="gray" size="compact-sm" leftSection={<ArrowLeft size={14} />} onClick={onBack}>
          {t('assistant.backToChat')}
        </Button>
      </div>
      <p className={classes.fine}>{t('assistant.historyNote')}</p>
      {chats.length === 0 && <p className={classes.historyEmpty}>{t('assistant.historyEmpty')}</p>}
      <ul className={classes.historyList}>
        {chats.map((c) => (
          <li key={c.id} className={classes.historyItem} data-active={c.id === activeId || undefined}>
            {editing === c.id ? (
              <form
                className={classes.historyEdit}
                onSubmit={(e) => {
                  e.preventDefault();
                  save(c.id);
                }}
              >
                <TextInput
                  size="sm"
                  value={draft}
                  maxLength={MAX_TITLE}
                  onChange={(e) => setDraft(e.currentTarget.value)}
                  onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setEditing(null))}
                  aria-label={t('assistant.renameChat')}
                  autoFocus
                  className={classes.historyInput}
                />
                <ActionIcon size={34} type="submit" aria-label={t('common.save')} disabled={!draft.trim()}>
                  <Check size={16} />
                </ActionIcon>
                <ActionIcon size={34} aria-label={t('common.cancel')} onClick={() => setEditing(null)}>
                  <X size={16} />
                </ActionIcon>
              </form>
            ) : confirming === c.id ? (
              <div className={classes.historyConfirm} role="alert">
                <span className={classes.historyConfirmText}>{t('assistant.deleteChatConfirm', { title: c.title })}</span>
                <Group gap={6}>
                  <Button size="compact-xs" variant="default" onClick={() => setConfirming(null)}>
                    {t('common.cancel')}
                  </Button>
                  <Button size="compact-xs" color="red" onClick={() => (onDelete(c.id), setConfirming(null))}>
                    {t('common.delete')}
                  </Button>
                </Group>
              </div>
            ) : (
              <>
                <UnstyledButton className={classes.historyMain} onClick={() => onOpen(c)} aria-current={c.id === activeId ? 'true' : undefined}>
                  <span className={classes.historyTitle}>{c.title || t('assistant.untitled')}</span>
                  <span className={classes.fine}>{when(c.updatedAt)}</span>
                </UnstyledButton>
                <ActionIcon size={34} aria-label={t('assistant.renameChat')} title={t('assistant.renameChat')} onClick={() => (setDraft(c.title), setEditing(c.id), setConfirming(null))}>
                  <Pencil size={15} />
                </ActionIcon>
                <ActionIcon size={34} aria-label={t('assistant.deleteChat')} title={t('assistant.deleteChat')} onClick={() => (setConfirming(c.id), setEditing(null))}>
                  <Trash2 size={15} />
                </ActionIcon>
              </>
            )}
          </li>
        ))}
      </ul>
      {chats.length > 0 &&
        (confirmAll ? (
          <div className={classes.historyConfirm} role="alert">
            <span className={classes.historyConfirmText}>{t('assistant.clearHistoryConfirm')}</span>
            <Group gap={6}>
              <Button size="compact-xs" variant="default" onClick={() => setConfirmAll(false)}>
                {t('common.cancel')}
              </Button>
              <Button size="compact-xs" color="red" onClick={() => (onClear(), setConfirmAll(false))}>
                {t('assistant.clearHistory')}
              </Button>
            </Group>
          </div>
        ) : (
          <Button variant="subtle" color="red" size="compact-sm" leftSection={<Trash2 size={14} />} onClick={() => setConfirmAll(true)} className={classes.historyClear}>
            {t('assistant.clearHistory')}
          </Button>
        ))}
    </div>
  );
}
