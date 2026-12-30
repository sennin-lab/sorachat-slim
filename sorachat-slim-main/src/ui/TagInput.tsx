import { useState, type KeyboardEvent } from 'react';

type Tag = { id: number; text: string; out?: boolean };

export type TagInputProps = {
  initial?: string[];
  onChange?: (tags: string[]) => void;
  placeholder?: string;
  /** Maximum number of tags. Extra input is ignored once reached. */
  maxTags?: number;
  ariaLabel?: string;
  className?: string;
};

/** Tag input: Enter adds, Backspace removes the last tag, chips animate in and out. */
export function TagInput({
  initial = [],
  onChange,
  placeholder = 'Enter で追加',
  maxTags = Infinity,
  ariaLabel = 'タグ',
  className = '',
}: TagInputProps) {
  const [tags, setTags] = useState<Tag[]>(() => initial.map((text, id) => ({ id, text })));
  const [draft, setDraft] = useState('');
  const [nextId, setNextId] = useState(initial.length);

  const live = (list: Tag[]) => list.filter((t) => !t.out);
  const emit = (list: Tag[]) => onChange?.(live(list).map((t) => t.text));

  const add = () => {
    const text = draft.trim();
    if (!text || live(tags).length >= maxTags) return;
    const next = [...tags, { id: nextId, text }];
    setTags(next);
    setNextId(nextId + 1);
    setDraft('');
    emit(next);
  };

  const remove = (id: number) => {
    const next = tags.map((t) => (t.id === id ? { ...t, out: true } : t));
    setTags(next);
    emit(next);
    setTimeout(() => setTags((ts) => ts.filter((t) => t.id !== id)), 300);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
    if (e.key === 'Backspace' && !draft) {
      const last = [...tags].reverse().find((t) => !t.out);
      if (last) remove(last.id);
    }
  };

  return (
    <div className={`ui-tagin ${className}`}>
      {tags.map((t) => (
        <span key={t.id} className={`ui-tag ${t.out ? 'out' : ''}`}>
          {t.text}
          <button type="button" aria-label={`${t.text} を削除`} onClick={() => remove(t.id)}>
            ×
          </button>
        </span>
      ))}
      <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={placeholder} aria-label={ariaLabel} />
    </div>
  );
}
