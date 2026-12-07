import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  icon?: React.ReactNode;
  title?: string;
  align?: 'left' | 'right';
  className?: string;
  triggerClassName?: string;
}

/**
 * Accessible dark shadcn-style Select dropdown with Taskplus beveled glass surfaces.
 */
export const Select: React.FC<SelectProps> = React.memo(({
  value,
  onValueChange,
  options,
  placeholder = 'Select option',
  icon,
  title,
  align = 'left',
  className,
  triggerClassName,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <div ref={rootRef} className={cn('relative inline-flex', className)}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'inline-flex h-8 items-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 font-sans text-xs font-medium text-stone-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-[#4f7cff]',
          open && 'border-[#4f7cff]/60 bg-white/[0.08] text-white',
          triggerClassName,
        )}
      >
        {icon && <span className="shrink-0 text-[#8b94a5]">{icon}</span>}
        <span className="max-w-[165px] truncate">{selectedOption?.label ?? placeholder}</span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-[#8b94a5] transition-transform duration-150',
            open && 'rotate-180 text-white',
          )}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={cn(
            'animate-scale-in absolute top-full z-50 mt-1.5 max-h-72 min-w-[248px] overflow-y-auto rounded-xl border border-white/[0.12] bg-[#16181f] p-1.5 shadow-[0_16px_44px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.08)]',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <div className="space-y-0.5">
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onValueChange(opt.value);
                    setOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left font-sans text-xs transition',
                    isSelected
                      ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'border border-transparent text-stone-300 hover:bg-white/[0.06] hover:text-white',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{opt.label}</div>
                    {opt.description && (
                      <div className="mt-0.5 truncate text-[10.5px] text-stone-500">
                        {opt.description}
                      </div>
                    )}
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[#6094ff]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
Select.displayName = 'Select';
