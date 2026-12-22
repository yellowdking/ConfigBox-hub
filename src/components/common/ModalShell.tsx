import React, { useEffect } from 'react';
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
  maxWidthClass = 'max-w-lg',
  children,
  footer,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disabled) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, disabled]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1B2C2E]/28 backdrop-blur-[2px] p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !disabled) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} bg-[#F3F6F6] border-t sm:border border-[#C4D2D0] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[92dvh] sm:max-h-[90vh] overflow-hidden`}
      >
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-[#C4D2D0] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[#1B2C2E] truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[12px] text-[#4C6366] truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={onClose}
            aria-label="关闭"
            className="h-8 w-8 sm:h-7 sm:w-7 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#1B2C2E] hover:bg-[#DCE5E4] shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto overscroll-y-contain flex-1">
          {children}
        </div>

        {footer && (
          <div className="px-4 sm:px-5 py-3 border-t border-[#C4D2D0] bg-[#E8EEED] flex flex-wrap items-center justify-end gap-2 shrink-0 safe-pb">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
