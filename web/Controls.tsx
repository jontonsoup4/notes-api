import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, X } from 'lucide-react';
import type { Page } from './api';

export function timestamp(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
export function Modal({
  children,
  close,
  title,
  busy,
}: {
  children: ReactNode;
  close: () => void;
  title: string;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <fieldset disabled={busy}>
        <div className="row">
          <h2>{title}</h2>
          <button className="push" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </fieldset>
    </dialog>
  );
}

export function Pager({ result, go }: { result?: Page<unknown>; go: (page: number) => void }) {
  if (!result || result.pagination.totalPages <= 1) return null;
  const { page, totalPages } = result.pagination;
  return (
    <div className="pager row">
      <button aria-label="Previous page" disabled={page === 1} onClick={() => go(page - 1)}>
        <ChevronLeft />
      </button>
      {page} / {totalPages}
      <button aria-label="Next page" disabled={page >= totalPages} onClick={() => go(page + 1)}>
        <ChevronRight />
      </button>
    </div>
  );
}

export function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <label>
      {label}
      <span className="input">
        <input readOnly value={value} onFocus={(e) => e.target.select()} />
        <button
          type="button"
          aria-label={'Copy ' + label}
          onClick={() => {
            void navigator.clipboard
              .writeText(value)
              .then(() => setCopied(true))
              .catch(() => alert('Select and copy the text manually.'));
          }}
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </span>
    </label>
  );
}
