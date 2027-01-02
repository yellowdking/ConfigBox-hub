import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface ModalShellProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  disabled?: boolean;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  title,
  subtitle,
  onClose,
  disabled = false,
  maxWidthClass = 'max-w-xl',
  children,
  footer,
}) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setVisible(true));
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const triggerClose = useCallback(() => {
    if (disabled) return;
    setVisible(false);
    window.setTimeout(() => {
      onClose();
    }, 280);
  }, [disabled, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disabled && !e.defaultPrevented) {
        e.preventDefault();
        triggerClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerClose, disabled]);

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/35 dark:bg-black/72 backdrop-blur-md p-0 sm:p-4 transition-opacity duration-300 ease-out ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !disabled) triggerClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} cb-popover rounded-b-none sm:rounded-[24px] rounded-t-[24px] flex flex-col max-h-[92dvh] sm:max-h-[90vh] overflow-hidden transition-all duration-[360ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
          visible
            ? 'opacity-100 translate-y-0 scale-100'
            : 'opacity-0 translate-y-6 sm:translate-y-5 sm:scale-[0.94]'
        }`}
      >
        <div className="px-5 sm:px-6 py-4 border-b border-line flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold text-ink truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[13.5px] text-muted truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={triggerClose}
            aria-label="关闭"
            className="h-9 w-9 rounded-full inline-flex items-center justify-center text-muted hover:text-ink hover:bg-hover shrink-0 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto overscroll-y-contain flex-1">
          {children}
        </div>

        {footer && (
          <div className="px-5 sm:px-6 py-3.5 border-t border-line bg-panel flex flex-wrap items-center justify-end gap-2.5 shrink-0 safe-pb">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
