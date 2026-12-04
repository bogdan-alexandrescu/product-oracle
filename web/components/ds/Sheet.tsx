'use client';

import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';

import { useScrollInside } from '@/lib/fit-viewport';

import { Icon } from './Icon';

/*
 * The control last pressed: a tap on some browsers (Safari) does not focus the button, so
 * the sheet it opens finds <body> focused and returns focus here instead.
 */
let lastPressed: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (e) => {
      const el =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>('button, a[href], [role=button], [tabindex]')
          : null;
      if (el) lastPressed = el;
    },
    true,
  );
}

/** qa-docs-28: `side` wider than a phone: the right edge, full height, a readable width. */
const SIDE =
  'min-[601px]:h-dvh min-[601px]:max-h-dvh min-[601px]:w-[min(480px,100vw)] min-[601px]:rounded-none min-[601px]:rounded-l-inspector min-[601px]:border-t-0 min-[601px]:border-l';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A phone bottom sheet: a scrim, a handle, a title and a scrolling body. Escape, a tap on
 * the scrim, the close button and a swipe down on the handle close it; focus stays inside
 * while it is open and returns to what opened it. `above`: it sits above the phone tab bar
 * and a swipe down anywhere on it closes it (the More sheet, qa-shell-10).
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
  testId,
  tools,
  scroll = true,
  full = false,
  above = false,
  id,
  bare = false,
  side = false,
  tall = false,
  dialog = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  /** Right of the title, before the close button. */
  tools?: ReactNode;
  /** The body scrolls (default); false: the content scrolls a part of itself (a list under its filters). */
  scroll?: boolean;
  /** Full height (the head-of-product panel on a phone). */
  full?: boolean;
  /** Above the phone tab bar, which stays in reach; a swipe down anywhere on it closes it. */
  above?: boolean;
  /** The panel's id (a control's aria-controls). */
  id?: string;
  /** The whole screen with no handle or title row: the content draws its own head and close button (Simple's Ask sheet). */
  bare?: boolean;
  /** qa-docs-28: wider than a phone, a panel at the right edge (full height, no handle); a bottom sheet on a phone. */
  side?: boolean;
  /** On a phone the bottom sheet rises almost to the top (85dvh), however short its content (QD1 a, Held rewrites). */
  tall?: boolean;
  /** A form: a bottom sheet on a phone, a centred dialog of readable width (640 px) from 640 px up (qa-settings-33). */
  dialog?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number; captured?: boolean } | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement as HTMLElement | null;
    // Focus returns to what opened the sheet: the focused control, else the one just pressed.
    const opener = active && active !== document.body ? active : lastPressed;
    const p = panel.current;
    (p?.querySelector<HTMLElement>('[data-autofocus]') ?? p)?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A dialog opened from the sheet (portalled outside it) handles its own keys: its
      // Escape asks before dropping typed work, and its Tab stays inside it.
      const at = document.activeElement;
      if (
        p &&
        at &&
        at !== document.body &&
        !p.contains(at) &&
        at.closest('[role="dialog"], [role="alertdialog"]')
      )
        return;
      if (e.key === 'Escape') {
        // qa4-docs-share-1: a part of the sheet that closes on Escape itself (a picker inside
        // it, marked data-own-escape) takes the key, and the sheet with its edits stays open.
        if (p && at instanceof Element && p.contains(at) && at.closest('[data-own-escape]')) return;
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== 'Tab' || !p) return;
      const els = [...p.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) =>
        el.checkVisibility(),
      );
      if (els.length === 0) return;
      const first = els[0];
      const last = els[els.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === p)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const html = document.documentElement;
    const overflow = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      html.style.overflow = overflow;
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);
  // BGD (Nov 10): PageDown on the sheet and the wheel over its title scroll its body.
  useScrollInside(panel, open);

  if (!open) return null;

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, dy: 0, captured: true };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !panel.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y);
    panel.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  // `above`: a swipe anywhere; the pointer is captured only once it moves, so a tap still clicks.
  const onPanelDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!above || drag.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    drag.current = { y: e.clientY, dy: 0 };
  };
  const onPanelMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!above || !d || !panel.current) return;
    d.dy = Math.max(0, e.clientY - d.y);
    if (d.dy < 8 && !d.captured) return;
    if (!d.captured) {
      d.captured = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    panel.current.style.transform = `translateY(${d.dy}px)`;
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (panel.current) panel.current.style.transform = '';
    if (d && d.dy > 60) onClose();
  };

  return (
    <div
      className={`fixed inset-x-0 top-0 z-50 flex flex-col justify-end ${above ? 'bottom-[var(--phone-tab-bar)]' : 'bottom-0'} ${
        side ? 'min-[601px]:flex-row' : ''
      } ${dialog ? 'sm:items-center sm:justify-center sm:p-6' : ''}`}
      data-testid={testId}
      data-sheet=""
    >
      <div
        data-backdrop=""
        data-testid="sheet-scrim"
        aria-hidden
        className="absolute inset-0 bg-hero/50"
        onClick={onClose}
      />
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onPointerDown={above ? onPanelDown : undefined}
        onPointerMove={above ? onPanelMove : undefined}
        onPointerUp={above ? onUp : undefined}
        onPointerCancel={above ? onUp : undefined}
        className={
          bare
            ? 'relative flex h-dvh max-h-dvh min-h-0 flex-col bg-surface pt-[env(safe-area-inset-top)] text-text outline-none'
            : `relative flex ${full ? 'h-dvh max-h-dvh' : tall ? 'h-[85dvh] max-h-[85dvh]' : 'max-h-[85dvh]'} ${above ? 'touch-none' : ''} min-h-0 touch-44 flex-col rounded-t-inspector border-t border-line bg-surface text-text shadow-tip outline-none ${
                side ? SIDE : ''
              }`
        }
      >
        {!bare && (
          <>
            <div
              data-testid="sheet-handle"
              aria-hidden
              className={`${side ? 'min-[601px]:hidden' : ''} flex h-6 flex-none cursor-grab touch-none items-center justify-center ${dialog ? 'sm:hidden' : ''}`}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              <span className="h-1 w-10 rounded-full bg-line-strong" />
            </div>
            <div className="flex min-h-11 flex-none items-center gap-2 border-b border-line pr-1 pl-4">
              {/* A long title wraps onto a second line in bold, never cut (pc1-a-phone-390). */}
              <h2 className="min-w-0 flex-1 py-2 font-display text-lg leading-snug font-bold tracking-heading break-words">
                {title}
              </h2>
              {tools}
              <button
                type="button"
                onClick={onClose}
                aria-label={`Close ${title}`}
                className="grid size-11 flex-none place-items-center rounded-button text-text2 hover:bg-surface2 hover:text-text"
              >
                <Icon name="x" size={20} />
              </button>
            </div>
          </>
        )}
        <div
          data-fit-body={scroll ? '' : undefined}
          className={`relative min-h-0 flex-1 pb-[env(safe-area-inset-bottom)] ${scroll ? 'overflow-y-auto overscroll-contain' : 'flex flex-col'}`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
