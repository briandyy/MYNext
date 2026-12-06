import { describe, expect, it } from 'vitest';
import { CHATS_KEY, loadChats, MAX_CHATS, placeholderTitle, saveChats, storable, type Chat, type Msg } from '../../src/features/assistant/history';

class MemStorage {
  data = new Map<string, string>();
  quota = Infinity;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (v.length > this.quota) throw new DOMException('full', 'QuotaExceededError');
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const chat = (id: string, updatedAt: number, msgs: Msg[] = [{ id: 'm1', role: 'user', text: 'hello', files: [] }]): Chat => ({ id, title: id, titleSource: 'auto', createdAt: updatedAt, updatedAt, msgs });

describe('assistant chat history (local only)', () => {
  it('drops in-memory-only parts: progress rows and retry/cancel callbacks', () => {
    const msgs: Msg[] = [
      { id: 'a', role: 'user', text: 'hi', files: [{ name: 'timetable.pdf', kind: 'pdf' }] },
      { id: 'b', role: 'progress', label: 'Reading', done: 1, total: 2, failed: [], cancel: () => undefined },
      { id: 'c', role: 'error', text: 'AI is unavailable', retry: () => undefined },
    ];
    const out = storable(msgs);
    expect(out.map((m) => m.id)).toEqual(['a', 'c']);
    expect(out[1]).toEqual({ id: 'c', role: 'error', text: 'AI is unavailable' });
    expect(JSON.parse(JSON.stringify(out))).toEqual(out); // fully serialisable
  });

  it('round-trips newest first and caps the number of chats', () => {
    const s = new MemStorage();
    const many = Array.from({ length: MAX_CHATS + 5 }, (_, i) => chat(`c${i}`, i));
    saveChats(many, s);
    const back = loadChats(s);
    expect(back).toHaveLength(MAX_CHATS);
    expect(back[0]!.id).toBe(`c${MAX_CHATS + 4}`);
  });

  it('ignores corrupt or foreign data instead of crashing', () => {
    const s = new MemStorage();
    s.setItem(CHATS_KEY, '{not json');
    expect(loadChats(s)).toEqual([]);
    s.setItem(CHATS_KEY, JSON.stringify({ version: 2, chats: [] }));
    expect(loadChats(s)).toEqual([]);
    s.setItem(CHATS_KEY, JSON.stringify({ version: 1, chats: [{ id: 1 }, chat('ok', 5), { ...chat('bad', 6), msgs: [{ role: 'evil' }] }] }));
    const back = loadChats(s);
    expect(back.map((c) => c.id)).toEqual(['bad', 'ok']);
    expect(back[0]!.msgs).toEqual([]);
  });

  it('drops the oldest chats when the browser quota is full; removes the key when empty', () => {
    const s = new MemStorage();
    const big = (id: string, t: number) => chat(id, t, [{ id: 'm', role: 'user', text: 'x'.repeat(1000), files: [] }]);
    s.quota = 2500;
    const kept = saveChats([big('old', 1), big('mid', 2), big('new', 3)], s);
    expect(kept.map((c) => c.id)).toEqual(['new', 'mid']);
    saveChats([], s);
    expect(s.getItem(CHATS_KEY)).toBeNull();
  });

  it('placeholder title: first words, or the file names for an attachment-only turn', () => {
    expect(placeholderTitle('  move   my workout to tomorrow ', [])).toBe('move my workout to tomorrow');
    expect(placeholderTitle('', [{ name: 'timetable.pdf' }])).toBe('timetable.pdf');
    expect(placeholderTitle('a'.repeat(80), []).length).toBe(40);
  });
});
